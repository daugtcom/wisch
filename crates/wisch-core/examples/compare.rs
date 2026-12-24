//! The Rust half of scripts/compare-engines.mjs: run each case of a cases
//! file through the Rust core and print the results as JSON.
//!
//!   cargo run -q -p wisch-core --example compare -- fixtures/core/compare-cases.json
use serde_json::{Value, json};
use std::collections::BTreeMap;
use wisch_core::pipeline::{self, Input};
use wisch_core::{document, formulas, markdown, placeholders};

/// The profile every document case can select as `profile: daugt`.
const PROFILE: &str =
    r#"{"name":"Daugt GmbH","address":"Hauptstraße 1\n1010 Wien","theme":"classic"}"#;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args()
        .nth(1)
        .ok_or("usage: compare <cases.json>")?;
    let cases: Vec<Value> = serde_json::from_str(&std::fs::read_to_string(path)?)?;
    let results: Vec<Value> = cases.iter().map(run).collect();
    println!("{}", serde_json::to_string(&results)?);
    Ok(())
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn run(case: &Value) -> Value {
    match text(&case["kind"]) {
        "fill" => placeholders::fill(
            text(&case["template"]),
            &json!({
                "data": case["data"],
                "profile": case.get("profile").cloned().unwrap_or(Value::Null),
                "locale": case.get("locale").cloned().unwrap_or(json!("en-GB")),
                "currency": case["currency"],
            }),
        ),
        "markdown" => {
            let mut result = markdown::to_typst(text(&case["source"]));
            if let Some(fields) = result.as_object_mut() {
                fields.remove("lineMap");
            }
            result
        }
        "formulas" => formulas::compute(&case["data"]),
        "parse" => document::parse(text(&case["source"]), "doc.md"),
        "document" => analyze(case),
        other => json!({"error": format!("unknown kind {other:?}")}),
    }
}

/// A whole document in a workspace with the `daugt` profile and any extra
/// files, checked on 2026-12-21.
fn analyze(case: &Value) -> Value {
    let path = case["path"].as_str().unwrap_or("doc.md");
    let source = text(&case["source"]);
    let mut workspace: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    workspace.insert("profiles/daugt.json".into(), PROFILE.as_bytes().to_vec());
    for (name, content) in case["files"].as_object().into_iter().flatten() {
        workspace.insert(name.clone(), text(content).as_bytes().to_vec());
    }
    workspace.insert(path.into(), source.as_bytes().to_vec());
    let files: Vec<String> = workspace.keys().cloned().collect();
    let input = Input {
        workspace: &workspace,
        files: &files,
        path,
        source,
        browser_locale: "en-GB",
        today: "2026-12-21",
    };
    match pipeline::analyze(&input) {
        Ok(analysis) => {
            let project = pipeline::compose(&analysis);
            json!({
                "diagnostics": analysis.diagnostics,
                "markdown": analysis.markdown,
                "body": project.body,
                "canExport": analysis.can_export,
            })
        }
        Err(error) => json!({"error": error.to_string()}),
    }
}
