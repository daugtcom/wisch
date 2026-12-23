use serde_json::{Value, json};
use wisch_core::*;
fn s(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn replay(name: &str, a: &Value) -> Option<Value> {
    let first = s(&a[0]);
    let second = s(&a[1]);
    Some(match name {
        "computeFormulas" => formulas::compute(&a[0]),
        "parseDocument" => document::parse(first, second),
        "recordSettings" => {
            let source = document::record(first, second, &a[2]);
            json!({"source":source,"changed":source!=first})
        }
        "resolveSettings" => settings::resolve(&a[0]),
        "collect" => diagnostics::collect(a.as_array()?),
        "canExport" => diagnostics::can_export(&a[0]),
        "isBlocking" => json!(diagnostics::blocking(&a[0])),
        "fromMarkdown" => {
            diagnostics::adapt("markdown", &a[0], a[1].as_u64().unwrap_or(1) as usize, "")
        }
        "fromFrontmatter" => diagnostics::adapt("frontmatter", &a[0], 1, ""),
        "fromWorkspace" => diagnostics::adapt("workspace", &a[0], 1, ""),
        "fromTheme" => diagnostics::adapt("theme", &a[0], 1, a[1].as_str().unwrap_or("theme.json")),
        _ => return None,
    })
}
#[test]
fn reference() -> Result<(), serde_json::Error> {
    let mut failures = 0;
    let mut count = 0;
    for (i, line) in include_str!("../../../fixtures/core/calls.jsonl")
        .lines()
        .enumerate()
    {
        let case: Value = serde_json::from_str(line)?;
        let name = s(&case["name"]);
        let Some(actual) = replay(name, &case["inputs"]) else {
            continue;
        };
        count += 1;
        if actual != case["expected"] {
            eprintln!("{} {name} {}: {actual}", i + 1, case["test"]);
            failures += 1
        }
    }
    println!("{count} calls");
    assert_eq!(failures, 0);
    Ok(())
}
