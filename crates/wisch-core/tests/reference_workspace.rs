//! Replay the recorded TypeScript calls of the workspace, history, move,
//! template and agent parts (fixtures/core/calls.jsonl). Intended
//! differences are listed with a reason in
//! reference_workspace_differences.json; anything else fails.
//!
//! TypeScript offsets count UTF-16 units and Rust offsets count bytes;
//! they are converted here. Copy for AI and AGENTS.md embed the format
//! guide, which is the Liquid one in TypeScript and the MiniJinja one in
//! Rust, so the guide text is swapped before comparing.
use serde_json::{Value, json};
use wisch_core::agent_commands::{add_template_field, replace_exact_text, set_frontmatter_field};
use wisch_core::agents;
use wisch_core::history::{self, Entry, Kind, Timestamp};
use wisch_core::move_files::{self, find_link_occurrences, find_media_occurrences};
use wisch_core::{templates, workspace};

// The guide the recorded calls contain.
const TYPESCRIPT_GUIDE: &str = include_str!("../../../fixtures/core/typescript-format-guide.md");

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn utf16_offset(text: &str, byte: usize) -> usize {
    text.get(..byte)
        .map_or(0, |before| before.encode_utf16().count())
}

fn byte_offset(text: &str, utf16: usize) -> usize {
    let mut units = 0;
    for (byte, c) in text.char_indices() {
        if units >= utf16 {
            return byte;
        }
        units += c.len_utf16();
    }
    text.len()
}

fn time(value: &Value) -> Timestamp {
    match value.as_i64() {
        Some(millis) => Timestamp(millis),
        None => Timestamp::parse_iso(text(value)).unwrap_or(Timestamp(0)),
    }
}

fn entry(value: &Value) -> Entry {
    let optional = |key: &str| value[key].as_str().map(str::to_owned);
    Entry {
        id: text(&value["id"]).into(),
        created_at: text(&value["createdAt"]).into(),
        kind: Kind::from_name(text(&value["kind"])).unwrap_or(Kind::Idle),
        name: optional("name"),
        note: optional("note"),
        file: text(&value["file"]).into(),
    }
}

fn occurrences(body: &str, found: Vec<move_files::UrlOccurrence>) -> Value {
    let list: Vec<Value> = found
        .iter()
        .map(|o| json!({"start": utf16_offset(body, o.start), "end": utf16_offset(body, o.end), "url": o.url, "line": o.line}))
        .collect();
    json!(list)
}

fn or_null(value: Option<String>) -> Value {
    value.map_or(Value::Null, Value::String)
}

/// The edit results as the TypeScript functions return them.
fn edit_result(
    result: Result<String, wisch_core::agent_commands::AgentError>,
    replaced: bool,
) -> Value {
    match result {
        Ok(source) if replaced => json!({"ok": true, "source": source, "replaced": 1}),
        Ok(source) => json!({"ok": true, "source": source}),
        Err(error) => json!({"ok": false, "error": error.to_json()}),
    }
}

fn replay(name: &str, inputs: &Value) -> Option<Value> {
    let first = text(&inputs[0]);
    let second = text(&inputs[1]);
    Some(match name {
        "normalizePath" => match wisch_core::storage::normalize(first) {
            Ok(path) => json!({"ok": true, "value": path}),
            Err(_) => json!({"ok": false, "error": {"code": "invalid-path", "path": first}}),
        },
        "classifyFile" => {
            let entry = workspace::classify_file(first);
            match entry.id() {
                Some(id) => json!({"kind": entry.kind.name(), "id": id, "path": entry.path}),
                None => json!({"kind": entry.kind.name(), "path": entry.path}),
            }
        }
        "selectEntriesToKeep" => {
            let entries: Vec<Entry> = inputs[0].as_array()?.iter().map(entry).collect();
            let kept = history::select_entries_to_keep(&entries, time(&inputs[1]));
            json!(kept.iter().map(Entry::to_json).collect::<Vec<_>>())
        }
        "isoWeekKey" => json!(history::iso_week_key(time(&inputs[0]))),
        "utcDayKey" => json!(history::utc_day_key(time(&inputs[0]))),
        "compareSources" => history::compare_sources(first, second, text(&inputs[2])).to_json(),
        "dirname" => json!(move_files::dirname(first)),
        "basename" => json!(move_files::basename(first)),
        "isRemoteUrl" => json!(move_files::is_remote_url(first)),
        "splitUrlSuffix" => {
            let (path, suffix) = move_files::split_url_suffix(first);
            json!({"path": path, "suffix": suffix})
        }
        "resolveTarget" => match move_files::resolve_target(first, second) {
            Some(t) => {
                json!({"workspacePath": t.workspace_path, "suffix": t.suffix, "encoded": t.encoded})
            }
            None => Value::Null,
        },
        "relativePath" => json!(move_files::relative_path(first, second)),
        "joinRelative" => or_null(move_files::join_relative(first, second)),
        "encodeRelativePath" => json!(move_files::encode_relative_path(
            first,
            inputs[1].as_bool()?
        )),
        "findMediaOccurrences" => occurrences(first, find_media_occurrences(first)),
        "findLinkOccurrences" => occurrences(first, find_link_occurrences(first)),
        "applyReplacements" => json!(apply_replacements(first, &inputs[1])),
        "setTemplateField" => json!(templates::set_template_field(first, second)),
        "removeTemplateField" => json!(templates::remove_template_field(first)),
        "setFrontmatterField" => edit_result(
            set_frontmatter_field(first, second, text(&inputs[2]), &inputs[3]),
            false,
        ),
        "replaceExactText" => {
            let occurrence = inputs.get(3).and_then(Value::as_u64);
            edit_result(
                replace_exact_text(first, second, text(&inputs[2]), occurrence),
                true,
            )
        }
        "addTemplateField" => json!(add_template_field(first, second)),
        "fenceFor" => json!(agents::fence_for(first, second)),
        "buildCopyForAiText" => json!(copy_for_ai(&inputs[0])),
        "extractMarkdownFromAiAnswer" => json!(agents::extract_markdown_from_ai_answer(first)),
        "agentsMdContent" => json!(agents::agents_md_content(inputs[0].as_str())),
        _ => return None,
    })
}

/// `applyReplacements` with UTF-16 offsets, through the move module's own
/// replacement step on a one-line Markdown link per replacement.
fn apply_replacements(source: &str, replacements: &Value) -> String {
    let mut list: Vec<(usize, usize, String)> = replacements
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .map(|r| {
            let start = byte_offset(source, r["start"].as_u64().unwrap_or(0) as usize);
            let end = byte_offset(source, r["end"].as_u64().unwrap_or(0) as usize);
            (start, end, text(&r["text"]).to_owned())
        })
        .collect();
    // The same rule as the TypeScript function: from the end, skipping
    // replacements that overlap one already applied.
    list.sort_by_key(|r| std::cmp::Reverse(r.0));
    let mut out = source.to_owned();
    let mut last_start = usize::MAX;
    for (start, end, replacement) in list {
        if end > last_start {
            continue;
        }
        out.replace_range(start..end, &replacement);
        last_start = start;
    }
    out
}

fn copy_for_ai(input: &Value) -> String {
    let layout = input["layout"]
        .as_object()
        .map(|l| (text(&l["id"]), &l["declaration"]));
    let profile = input["profile"]
        .as_object()
        .map(|p| (text(&p["id"]), &p["data"]));
    agents::build_copy_for_ai_text(&agents::CopyForAi {
        document_path: text(&input["documentPath"]),
        source: text(&input["source"]),
        layout,
        profile,
    })
}

/// The expected value with the TypeScript guide replaced by the Rust one.
fn with_rust_guide(name: &str, expected: &Value) -> Value {
    match (name, expected.as_str()) {
        ("buildCopyForAiText" | "agentsMdContent", Some(text)) => {
            json!(text.replace(TYPESCRIPT_GUIDE.trim_end(), agents::FORMAT_GUIDE.trim_end()))
        }
        _ => expected.clone(),
    }
}

#[test]
fn reference_workspace() -> Result<(), serde_json::Error> {
    let names: Vec<&str> = include_str!("reference_workspace_names.txt")
        .split_whitespace()
        .collect();
    let mut count = 0;
    let mut differences = Vec::new();
    for line in include_str!("../../../fixtures/core/calls.jsonl").lines() {
        let case: Value = serde_json::from_str(line)?;
        let name = text(&case["name"]);
        if !names.contains(&name) {
            continue;
        }
        let actual = replay(name, &case["inputs"]).unwrap_or(Value::Null);
        count += 1;
        if actual != with_rust_guide(name, &case["expected"]) {
            differences.push(json!({"name": name, "inputs": case["inputs"], "rust": actual}));
        }
    }
    println!("{count} workspace calls replayed");
    assert!(count > 1000);
    let mut listed: Vec<Value> =
        serde_json::from_str(include_str!("reference_workspace_differences.json"))?;
    for entry in &mut listed {
        let reason = entry.as_object_mut().and_then(|e| e.remove("reason"));
        assert!(reason.is_some_and(|r| r.as_str().is_some_and(|r| !r.is_empty())));
    }
    if json!(differences) != json!(listed) {
        let unlisted: Vec<&Value> = differences.iter().filter(|d| !listed.contains(d)).collect();
        let stale: Vec<&Value> = listed.iter().filter(|l| !differences.contains(l)).collect();
        panic!(
            "unlisted differences:\n{}\nlisted but not found:\n{}",
            serde_json::to_string_pretty(&unlisted)?,
            serde_json::to_string_pretty(&stale)?
        );
    }
    Ok(())
}
