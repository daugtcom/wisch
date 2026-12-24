//! Why a command stopped, and its exit code: 1 for a problem in a document
//! or a failed operation, 2 for wrong usage.
use crate::terminal::{dim, red};
use std::process::ExitCode;
use wisch_core::agent_commands::{AgentError, Code};

#[derive(Debug)]
pub struct Failure {
    pub message: String,
    pub hint: Option<String>,
    pub usage: bool,
    /// Stopped by the person, not by a problem: no "error:" label.
    pub cancelled: bool,
}

pub type Result<T> = std::result::Result<T, Failure>;

impl Failure {
    /// A failed operation (exit code 1).
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            hint: None,
            usage: false,
            cancelled: false,
        }
    }

    /// The person cancelled a question (exit code 1).
    pub fn cancelled() -> Self {
        Self {
            cancelled: true,
            ..Self::new("Nothing was written.")
        }
    }

    /// Wrong usage (exit code 2).
    pub fn usage(message: impl Into<String>) -> Self {
        Self {
            usage: true,
            ..Self::new(message)
        }
    }

    pub fn hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }

    pub fn exit_code(&self) -> ExitCode {
        ExitCode::from(if self.usage { 2 } else { 1 })
    }

    /// On stderr: the message, and the hint below it.
    pub fn print(&self) {
        if self.cancelled {
            eprintln!("{}", dim(&self.message, true));
            return;
        }
        eprintln!("{} {}", red("error:", true), self.message);
        if let Some(hint) = &self.hint {
            eprintln!("       {}", dim(hint, true));
        }
    }
}

/// An agent tool error as a command failure. Wrong paths are usage errors.
impl From<AgentError> for Failure {
    fn from(error: AgentError) -> Self {
        let message = error
            .message
            .clone()
            .unwrap_or_else(|| error.code.name().to_owned());
        match error.code {
            Code::InvalidInput | Code::InvalidPath | Code::PathNotAllowed => {
                Failure::usage(message)
            }
            Code::NotFound => {
                // Storage says "File 'x' was not found."; tools say more, such
                // as which layout they looked for and the closest name.
                let generic = message.starts_with("File '");
                let what = match (&error.path, generic) {
                    (Some(path), true) => format!("Could not find {path}."),
                    _ => message,
                };
                let hint = if error
                    .path
                    .as_deref()
                    .is_some_and(|p| p.starts_with("layouts/"))
                {
                    "Built-in layouts are plain, letter, proposal, agreement and invoice."
                } else {
                    "Check the path, or pick the folder with --workspace."
                };
                Failure::new(what).hint(hint)
            }
            Code::PermissionLost => Failure::new("The folder can no longer be read.")
                .hint("Check that it still exists."),
            Code::Stale => Failure::new("The file changed while Wisch was working on it.")
                .hint("Run the command again."),
            _ => Failure::new(message),
        }
    }
}

impl From<filekit::Error> for Failure {
    fn from(error: filekit::Error) -> Self {
        AgentError::from(error).into()
    }
}
