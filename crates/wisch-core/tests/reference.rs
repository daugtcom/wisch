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

    let mut listed: Vec<Value> = serde_json::from_str(include_str!("differences.json"))?;
    for entry in &mut listed {
        let reason = entry.as_object_mut().and_then(|e| e.remove("reason"));
        assert!(reason.is_some_and(|r| r.as_str().is_some_and(|r| !r.is_empty())));
    }
    assert_eq!(json!(differences), json!(listed));
    Ok(())
}
