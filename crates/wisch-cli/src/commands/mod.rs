//! The commands. Each goes through the agent commands of wisch-core, so the
//! command line, the MCP server and the browser give the same answers.
mod fields;
mod guide;
mod init;
mod mcp;
mod render;
mod ui;
mod validate;
mod versions;

use crate::cli::{Cli, Command};
use crate::failure::Result;
use crate::terminal::Terminal;
use crate::workspace::{self, SystemClock, Workspace};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::process::ExitCode;
use wisch_core::agent_commands::{AgentCommands, AgentError};

/// What every command needs.
pub struct Context {
    pub terminal: Terminal,
    pub clock: SystemClock,
    pub json: bool,
    pub workspace: Option<PathBuf>,
}

impl Context {
    pub fn open(&self) -> Result<Workspace> {
        workspace::open(self.workspace.as_deref())
    }

    /// The agent commands on this workspace, without a renderer.
    pub fn commands<'a>(&'a self, workspace: &Workspace) -> AgentCommands<'a, filekit::Folder> {
        AgentCommands {
            storage: workspace.folder.clone(),
            clock: &self.clock,
            renderer: None,
            browser_locale: workspace::system_locale(),
        }
    }

    /// Print an agent tool result as the tools return it.
    pub fn print_json(&self, result: &std::result::Result<Value, AgentError>) {
        let value = match result {
            Ok(value) => json!({"ok": true, "value": value}),
            Err(error) => json!({"ok": false, "error": error.to_json()}),
        };
        println!(
            "{}",
            serde_json::to_string_pretty(&value).unwrap_or_default()
        );
    }
}

pub fn run(cli: Cli, context: &Context) -> Result<ExitCode> {
    match cli.command {
        None => {
            print!("{}", crate::logo::home(context.terminal.stdout_decorated));
            Ok(ExitCode::SUCCESS)
        }
        Some(Command::Init(args)) => init::run(context, args),
        Some(Command::Validate { file }) => validate::run(context, &file),
        Some(Command::Render(args)) => render::run(context, &args),
        Some(Command::Fields { layout }) => fields::run(context, &layout),
        Some(Command::Guide) => guide::run(context),
        Some(Command::Ui(args)) => ui::run(context, &args),
        Some(Command::Versions { file }) => versions::list(context, &file),
        Some(Command::SaveVersion(args)) => versions::save(context, &args),
        Some(Command::Changelog { file }) => versions::changelog(context, &file),
        Some(Command::Diff(args)) => versions::diff(context, &args),
        Some(Command::Restore(args)) => versions::restore(context, &args),
        Some(Command::Mcp { read_only }) => mcp::run(context, read_only),
        Some(Command::McpRenderWorker) => mcp::worker::run(),
    }
}

/// Exit code 1 for a failed tool call: the error was printed as JSON.
fn json_exit(result: &std::result::Result<Value, AgentError>) -> ExitCode {
    match result {
        Ok(_) => ExitCode::SUCCESS,
        Err(error) => crate::failure::Failure::from(error.clone()).exit_code(),
    }
}
