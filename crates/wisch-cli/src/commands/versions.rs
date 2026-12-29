//! Saved versions: list, save, changelog, compare and restore. All five use
//! the same `wisch_core::agent_commands` operations as the MCP server.
use super::{Context, json_exit};
use crate::cli::{DiffArgs, RestoreArgs, SaveVersionArgs};
use crate::failure::{Failure, Result};
use crate::workspace::{self, Workspace};
use futures_lite::future::block_on;
use serde_json::{Map, Value, json};
use std::path::Path;
use std::process::ExitCode;

fn current_tag(workspace: &Workspace, document: &str) -> Result<String> {
    block_on(wisch_core::storage::read_text(&workspace.folder, document))
        .map(|file| file.tag)
        .map_err(Failure::from)
}

fn date_of(value: &Value) -> String {
    value["createdAt"]
        .as_str()
        .map(|created| created.chars().take(10).collect())
        .unwrap_or_default()
}

pub fn list(context: &Context, file: &Path) -> Result<ExitCode> {
    let workspace = context.open()?;
    let document = workspace::document_path(&workspace, file)?;
    let commands = context.commands(&workspace);
    let result = block_on(commands.list_versions(&json!({"path": document})));
    if context.json {
        context.print_json(&result);
        return Ok(json_exit(&result));
    }
    let value = result.map_err(Failure::from)?;
    let versions = value["versions"].as_array().cloned().unwrap_or_default();
    println!("Versions of {document}");
    if versions.is_empty() {
        println!("  No versions saved yet.");
    } else {
        let names: Vec<&str> = versions
            .iter()
            .map(|version| version["name"].as_str().unwrap_or("(unnamed)"))
            .collect();
        let width = names
            .iter()
            .map(|name| name.chars().count())
            .max()
            .unwrap_or(0);
        for (index, version) in versions.iter().enumerate() {
            let name = names[index];
            let date = date_of(version);
            let note = version["note"].as_str().unwrap_or_default();
            if note.is_empty() {
                println!("  {name:<width$}  {date}");
            } else {
                println!("  {name:<width$}  {date}  {note}");
            }
        }
    }
    println!(
        "\nNext version: {}",
        value["suggestedName"].as_str().unwrap_or("v1")
    );
    Ok(ExitCode::SUCCESS)
}

pub fn save(context: &Context, args: &SaveVersionArgs) -> Result<ExitCode> {
    let workspace = context.open()?;
    let document = workspace::document_path(&workspace, &args.file)?;
    let tag = current_tag(&workspace, &document)?;
    let mut input = Map::new();
    input.insert("path".into(), json!(document));
    input.insert("baseVersionTag".into(), json!(tag));
    if let Some(name) = &args.name {
        input.insert("name".into(), json!(name));
    }
    if let Some(note) = &args.note {
        input.insert("note".into(), json!(note));
    }
    let commands = context.commands(&workspace);
    let result = block_on(commands.save_version(&Value::Object(input)));
    if context.json {
        context.print_json(&result);
        return Ok(json_exit(&result));
    }
    let value = result.map_err(Failure::from)?;
    let entry = &value["entry"];
    let name = entry["name"].as_str().unwrap_or("version");
    println!("Saved version {} ({document}, {}).", name, date_of(entry));
    if let Some(note) = entry["note"].as_str() {
        println!("Note: {note}");
    }
    Ok(ExitCode::SUCCESS)
}

pub fn changelog(context: &Context, file: &Path) -> Result<ExitCode> {
    let workspace = context.open()?;
    let document = workspace::document_path(&workspace, file)?;
    let commands = context.commands(&workspace);
    let result = block_on(commands.changelog(&json!({"path": document})));
    if context.json {
        context.print_json(&result);
        return Ok(json_exit(&result));
    }
    let value = result.map_err(Failure::from)?;
    print!("{}", value["markdown"].as_str().unwrap_or_default());
    Ok(ExitCode::SUCCESS)
}

pub fn diff(context: &Context, args: &DiffArgs) -> Result<ExitCode> {
    let workspace = context.open()?;
    let document = workspace::document_path(&workspace, &args.file)?;
    let mut input = Map::new();
    input.insert("path".into(), json!(document));
    input.insert("from".into(), json!(args.from));
    if let Some(to) = &args.to {
        input.insert("to".into(), json!(to));
    }
    let commands = context.commands(&workspace);
    let result = block_on(commands.compare_versions(&Value::Object(input)));
    if context.json {
        context.print_json(&result);
        return Ok(json_exit(&result));
    }
    let value = result.map_err(Failure::from)?;
    let from = value["from"]["name"]
        .as_str()
        .or_else(|| value["from"]["id"].as_str())
        .unwrap_or(&args.from);
    let to = value["to"]
        .as_str()
        .or_else(|| value["to"]["name"].as_str())
        .unwrap_or("current");
    println!("{document}: {from} -> {to}");
    let fields = value["fields"].as_array().cloned().unwrap_or_default();
    if fields.is_empty() {
        println!("No frontmatter changes.");
    } else {
        println!("Fields:");
        for field in &fields {
            let path = field["path"].as_str().unwrap_or_default();
            match field["kind"].as_str().unwrap_or_default() {
                "added" => println!("  + {path} = {}", compact(&field["after"])),
                "removed" => println!("  - {path} (was {})", compact(&field["before"])),
                _ => println!(
                    "  ~ {path}: {} -> {}",
                    compact(&field["before"]),
                    compact(&field["after"])
                ),
            }
        }
    }
    if value["fieldsUnavailable"].as_bool() == Some(true) {
        println!("Frontmatter could not be compared.");
    }
    let mut added = 0;
    let mut removed = 0;
    for change in value["text"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
    {
        let words = change["value"]
            .as_str()
            .map(|value| value.split_whitespace().count())
            .unwrap_or(0);
        match change["kind"].as_str().unwrap_or_default() {
            "added" => added += words,
            "removed" => removed += words,
            _ => {}
        }
    }
    if added == 0 && removed == 0 {
        println!("Text: unchanged");
    } else {
        println!("Text: +{added} / -{removed} words");
    }
    Ok(ExitCode::SUCCESS)
}

pub fn restore(context: &Context, args: &RestoreArgs) -> Result<ExitCode> {
    let workspace = context.open()?;
    let document = workspace::document_path(&workspace, &args.file)?;
    let tag = current_tag(&workspace, &document)?;
    let input = json!({
        "path": document,
        "baseVersionTag": tag,
        "version": args.version,
    });
    let commands = context.commands(&workspace);
    let result = block_on(commands.restore_version(&input));
    if context.json {
        context.print_json(&result);
        return Ok(json_exit(&result));
    }
    let value = result.map_err(Failure::from)?;
    let entry = &value["entry"];
    let name = entry["name"].as_str().unwrap_or("Restored");
    println!("Restored from {}. Recorded as {name}.", args.version);
    Ok(ExitCode::SUCCESS)
}

fn compact(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_default()
}
