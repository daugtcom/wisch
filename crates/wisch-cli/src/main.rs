//! The `wisch` command: set up a folder, check documents and create their
//! PDFs, through the same core as the web app.
//!
//! Results go to stdout and messages to stderr. Exit code 0 means success,
//! 1 a problem in a document or a failed operation, 2 wrong usage.
mod cli;
mod commands;
mod failure;
mod fonts;
mod logo;
mod pdf_file;
mod problems;
mod terminal;
mod theme;
mod workspace;

use clap::Parser;
use std::process::ExitCode;

fn main() -> ExitCode {
    // Read the local date before any thread starts; see SystemClock.
    let clock = workspace::SystemClock::new();
    let cli = match cli::Cli::try_parse() {
        Ok(cli) => cli,
        Err(error) => {
            // Help and version go to stdout with 0, usage errors to stderr with 2.
            let _ = error.print();
            return ExitCode::from(error.exit_code() as u8);
        }
    };
    let terminal = terminal::Terminal::detect();
    terminal.apply();
    let context = commands::Context {
        terminal,
        clock,
        json: cli.json,
        workspace: cli.workspace.clone(),
    };
    match commands::run(cli, &context) {
        Ok(code) => code,
        Err(failure) => {
            failure.print();
            failure.exit_code()
        }
    }
}
