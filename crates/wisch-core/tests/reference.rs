//! Replay every call recorded from the TypeScript core (fixtures/core) and
//! compare the result. Intended differences are listed with a reason in
//! differences.json; anything else fails.
use serde_json::{Value, json};
use std::collections::BTreeSet;
use wisch_core::*;

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn replay(name: &str, inputs: &Value) -> Option<Value> {
    let first = text(&inputs[0]);
    let second = text(&inputs[1]);
    Some(match name {
        "fillPlaceholders" => placeholders::fill(first, &inputs[1]),
        "escapeMarkdown" => {
            let at_line_start = inputs[1].as_bool().unwrap_or(true);
            json!(placeholders::escape(first, at_line_start))
        }
        "markdownToTypst" => markdown::to_typst(first),
        "markdownToHtml" => json!(markdown::to_html(first)),
        "parseTheme" => theme::parse(&inputs[0]),
        "themeToTypst" => json!(theme::preamble(
            &inputs[0],
            inputs[1].as_str().unwrap_or("a4")
        )),
        "typstString" => json!(theme::string(first)),
        "parseLayoutFields" => layouts::parse(first),
        "validateAgainstLayout" => layouts::validate(&inputs[0], &inputs[1], &inputs[2]),
        "collectMediaReferences" => {
            let found = assets::collect_media_references(first);
            json!(
                found
                    .iter()
                    .map(|m| json!({"path": m.path, "line": m.line}))
                    .collect::<Vec<_>>()
            )
        }
        "rewriteTypstImagePaths" => {
            let map = inputs[1].as_object().cloned().unwrap_or_default();
            json!(assets::rewrite_image_paths(first, &map))
        }
        "resolveRenderAssets" => resolve_assets(inputs),
        "typstValue" => json!(pipeline::typst_value(&inputs[0])),
        "computeFormulas" => formulas::compute(&inputs[0]),
        "parseDocument" => document::parse(first, second),
        "recordSettings" => {
            let source = document::record(first, second, &inputs[2]);
            json!({"source": source, "changed": source != first})
        }
        "resolveSettings" => settings::resolve(&inputs[0]),
        "collect" => diagnostics::collect(inputs.as_array()?),
        "canExport" => diagnostics::can_export(&inputs[0]),
        "isBlocking" => json!(diagnostics::blocking(&inputs[0])),
        "fromMarkdown" => {
            let line = inputs[1].as_u64().unwrap_or(1) as usize;
            diagnostics::adapt("markdown", &inputs[0], line, "")
        }
        "fromFrontmatter" => diagnostics::adapt("frontmatter", &inputs[0], 1, ""),
        "fromWorkspace" => diagnostics::adapt("workspace", &inputs[0], 1, ""),
        "fromTheme" => {
            let path = inputs[1].as_str().unwrap_or("theme.json");
            diagnostics::adapt("theme", &inputs[0], 1, path)
        }
        _ => return None,
    })
}

/// Replay recorded workspace reads.
struct Recorded(Value);

impl assets::Workspace for Recorded {
    fn read(&self, path: &str) -> Result<Vec<u8>, assets::ReadError> {
        let read = &self.0[path];
        if read["ok"] != true {
            return Err(match read["error"]["code"].as_str() {
                Some("invalid-path") => assets::ReadError::InvalidPath,
                Some("conflict") => assets::ReadError::Conflict,
                Some("not-found") | None => assets::ReadError::NotFound,
                Some(_) => assets::ReadError::AccessLost,
            });
        }
        let bytes = &read["value"]["bytes"];
        if let Some(encoded) = bytes["base64"].as_str() {
            return Ok(base64_decode(encoded));
        }
        let list = bytes.as_array().cloned().unwrap_or_default();
        Ok(list
            .iter()
            .map(|b| b.as_u64().unwrap_or_default() as u8)
            .collect())
    }
}

// The recorder stores byte arrays over 4096 bytes as base64.
const BASE64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_decode(text: &str) -> Vec<u8> {
    let values: Vec<u32> = text
        .bytes()
        .filter_map(|c| BASE64.iter().position(|b| *b == c))
        .map(|v| v as u32)
        .collect();
    let mut out = Vec::new();
    for chunk in values.chunks(4) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0, |n, (i, v)| n | v << (18 - 6 * i));
        out.extend(n.to_be_bytes()[1..chunk.len()].iter());
    }
    out
}

fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | u32::from(*b) << (16 - 8 * i));
        for i in 0..4 {
            let c = if i <= chunk.len() {
                BASE64[(n >> (18 - 6 * i) & 63) as usize] as char
            } else {
                '='
            };
            out.push(c);
        }
    }
    out
}

/// Byte lists in the shape the recorder writes them.
fn recorded_bytes(bytes: &[u8]) -> Value {
    if bytes.len() > 4096 {
        json!({"base64": base64_encode(bytes)})
    } else {
        json!(bytes)
    }
}

fn resolve_assets(inputs: &Value) -> Value {
    let input = &inputs[1];
    let media: Vec<assets::MediaReference> = input["media"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .map(|m| assets::MediaReference {
            path: text(&m["path"]).into(),
            line: m["line"].as_u64().unwrap_or(1) as usize,
        })
        .collect();
    let theme = input["theme"].as_object().map(|t| assets::ThemeFiles {
        id: text(&t["id"]).into(),
        logo: t.get("logo").and_then(Value::as_str).map(str::to_owned),
        fonts: input["theme"]["fonts"]["files"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .map(|f| text(f).to_owned())
            .collect(),
    });
    let workspace = Recorded(inputs[0].clone());
    let resolved = assets::resolve(
        &workspace,
        text(&input["documentPath"]),
        &media,
        theme.as_ref(),
    );
    let mut result = resolved.to_json();
    for (path, bytes) in &resolved.files {
        result["files"][path] = recorded_bytes(bytes);
    }
    result["fonts"] = json!(
        resolved
            .fonts
            .iter()
            .map(|f| recorded_bytes(f))
            .collect::<Vec<_>>()
    );
    result
}

/// Recorded calls whose input JSON cannot express what TypeScript passed,
/// with the reason. The recorder writes a `Date` as an ISO string and `NaN`
/// as `null`; neither can come from YAML or JSON input in Rust.
const NOT_APPLICABLE: [(&str, &str); 2] = [
    ("typstValue", r#"["2026-12-21T00:00:00.000Z"]"#),
    (
        "typstValue",
        r#"[{"a":[1,null],"b":[],"c":{},"d":null,"e":"x\"y","f":true,"g":1e+21,"h":null,"i":" "}]"#,
    ),
];

fn not_applicable(name: &str, line: &str) -> bool {
    NOT_APPLICABLE
        .iter()
        .any(|(n, inputs)| *n == name && line.contains(&format!("\"inputs\":{inputs}")))
}

#[test]
fn reference() -> Result<(), serde_json::Error> {
    let mut failures = 0;
    let mut count = 0;
    let mut differences = Vec::new();
    let mut not_replayed = BTreeSet::new();
    for (index, line) in include_str!("../../../fixtures/core/calls.jsonl")
        .lines()
        .enumerate()
    {
        let case: Value = serde_json::from_str(line)?;
        let name = text(&case["name"]);
        if not_applicable(name, line) {
            continue;
        }
        let Some(actual) = replay(name, &case["inputs"]) else {
            not_replayed.insert(name.to_owned());
            continue;
        };
        count += 1;
        if actual == case["expected"] {
            continue;
        }
        if name == "fillPlaceholders" {
            differences.push(json!({"input": case["inputs"][0], "rust": actual}));
            continue;
        }
        eprintln!("line {} {name} {}: {actual}", index + 1, case["test"]);
        failures += 1;
    }
    println!("{count} calls replayed; not replayed: {not_replayed:?}");
    assert_eq!(failures, 0);
    // These are replayed by the frontmatter crate's own tests, and the
    // workspace, history and agent parts by tests/reference_workspace.rs.
    let elsewhere = [
        "formatScalar",
        "frontmatterRegion",
        "getFieldValue",
        "replaceFrontmatterText",
        "setFieldValue",
    ];
    let workspace_parts = include_str!("reference_workspace_names.txt");
    let expected: BTreeSet<String> = elsewhere
        .iter()
        .copied()
        .chain(workspace_parts.split_whitespace())
        .map(str::to_owned)
        .collect();
    assert_eq!(not_replayed, expected);

    let mut listed: Vec<Value> = serde_json::from_str(include_str!("differences.json"))?;
    for entry in &mut listed {
        let reason = entry.as_object_mut().and_then(|e| e.remove("reason"));
        assert!(reason.is_some_and(|r| r.as_str().is_some_and(|r| !r.is_empty())));
    }
    assert_eq!(json!(differences), json!(listed));
    Ok(())
}
