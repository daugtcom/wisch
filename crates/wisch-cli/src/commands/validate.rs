//! `wisch validate <file>`: every problem with its line and a fix. Exit
//! code 1 when the PDF cannot be created, 0 otherwise (warnings are fine).
use super::{Context, json_exit};
use crate::failure::{Failure, Result};
use crate::problems;
use crate::workspace;
use futures_lite::future::block_on;
use serde_json::json;
use std::path::Path;
use std::process::ExitCode;

pub fn run(context: &Context, file: &Path) -> Result<ExitCode> {
    let workspace = context.open()?;
    let document = workspace::document_path(&workspace, file)?;
    let commands = context.commands(&workspace);
    let result = block_on(commands.validate(&json!({"path": document})));
    if context.json {
        context.print_json(&result);
        let blocked = result.as_ref().is_ok_and(|v| v["canExport"] != true);
        return Ok(if blocked {
            ExitCode::from(1)
        } else {
            json_exit(&result)
        });
    }
    let value = result.map_err(Failure::from)?;
    let source = block_on(wisch_core::storage::read_text(&workspace.folder, &document))
        .map(|t| t.text)
        .unwrap_or_default();
    let found = problems::from_diagnostics(&value["diagnostics"], &document, &source);
    if found.is_empty() {
        println!("{document}: No problems.");
        return Ok(ExitCode::SUCCESS);
    }
    print!("{}", problems::render(&found, false));
    println!("\n{}", problems::summary(&found));
    Ok(if value["canExport"] == true {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(1)
    })
}
