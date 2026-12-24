//! `wisch fields <layout>`: the document and profile fields a layout reads.
use super::{Context, json_exit};
use crate::failure::{Failure, Result};
use crate::terminal::{bold, dim};
use futures_lite::future::block_on;
use serde_json::{Map, Value, json};
use std::process::ExitCode;

pub fn run(context: &Context, layout: &str) -> Result<ExitCode> {
    let workspace = context.open()?;
    let commands = context.commands(&workspace);
    let result = block_on(commands.get_layout_fields(&json!({"layout": layout})));
    if context.json {
        context.print_json(&result);
        return Ok(json_exit(&result));
    }
    let value = result.map_err(Failure::from)?;
    let empty = Map::new();
    let section = |key: &str| value[key].as_object().unwrap_or(&empty).clone();
    let (fields, profile) = (section("fields"), section("profile"));
    if fields.is_empty() && profile.is_empty() {
        println!("The layout {layout} declares no fields.");
        return Ok(ExitCode::SUCCESS);
    }
    let mut rows = Vec::new();
    collect(&fields, 0, &mut rows);
    let profile_start = rows.len();
    collect(&profile, 0, &mut rows);
    let name_width = rows
        .iter()
        .map(|r| r.name.chars().count())
        .max()
        .unwrap_or(0)
        + 3;
    let kind_width = rows
        .iter()
        .map(|r| r.kind.chars().count())
        .max()
        .unwrap_or(0)
        + 3;
    let print_rows = |rows: &[Row]| {
        for row in rows {
            let line = format!(
                "  {:<name_width$}{:<kind_width$}{}",
                row.name,
                row.kind,
                dim(&row.label, false)
            );
            println!("{}", line.trim_end());
        }
    };
    if !fields.is_empty() {
        println!("{}", bold("Document fields", false));
        print_rows(&rows[..profile_start]);
    }
    if !profile.is_empty() {
        if !fields.is_empty() {
            println!();
        }
        println!("{}", bold("Profile fields", false));
        print_rows(&rows[profile_start..]);
    }
    print_problems(&value["diagnostics"]);
    Ok(ExitCode::SUCCESS)
}

/// One field: its name, indented under its parent, what it is, and its
/// label and help.
struct Row {
    name: String,
    kind: String,
    label: String,
}

fn collect(fields: &Map<String, Value>, depth: usize, rows: &mut Vec<Row>) {
    for (name, spec) in fields {
        let mut kind = vec![spec["type"].as_str().unwrap_or("string").to_owned()];
        if spec["required"] == true {
            kind.push("required".into());
        }
        if let Some(default) = spec.get("default") {
            kind.push(format!("default {}", plain(default)));
        }
        let label = ["label", "help"]
            .iter()
            .filter_map(|key| spec[*key].as_str())
            .collect::<Vec<_>>()
            .join(" - ");
        rows.push(Row {
            name: format!("{}{name}", "  ".repeat(depth)),
            kind: kind.join(", "),
            label,
        });
        for key in ["of", "fields"] {
            if let Some(children) = spec[key].as_object() {
                collect(children, depth + 1, rows);
            }
        }
    }
}

fn plain(value: &Value) -> String {
    value
        .as_str()
        .map_or_else(|| value.to_string(), str::to_owned)
}

/// Problems in the layout's own declaration, on stderr.
fn print_problems(diagnostics: &Value) {
    for problem in diagnostics.as_array().into_iter().flatten() {
        eprintln!(
            "{} {}",
            dim("note:", true),
            problem["message"].as_str().unwrap_or_default()
        );
    }
}
