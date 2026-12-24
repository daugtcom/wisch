//! Command errors. Mirrors `AgentError` in src/core/agent-commands/types.ts
//! and `storageError` in analyze.ts.
use crate::storage::{Error as StorageError, Tag};
use serde_json::{Map, Value, json};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Code {
    InvalidInput,
    InvalidPath,
    PathNotAllowed,
    NotFound,
    Stale,
    Ambiguous,
    InvalidSource,
    Blocked,
    RenderFailed,
    NotSupported,
    TargetExists,
    PermissionLost,
    Internal,
}

impl Code {
    pub fn name(self) -> &'static str {
        match self {
            Code::InvalidInput => "invalid-input",
            Code::InvalidPath => "invalid-path",
            Code::PathNotAllowed => "path-not-allowed",
            Code::NotFound => "not-found",
            Code::Stale => "stale",
            Code::Ambiguous => "ambiguous",
            Code::InvalidSource => "invalid-source",
            Code::Blocked => "blocked",
            Code::RenderFailed => "render-failed",
            Code::NotSupported => "not-supported",
            Code::TargetExists => "target-exists",
            Code::PermissionLost => "permission-lost",
            Code::Internal => "internal",
        }
    }
}

/// A command failure. Optional fields appear only for some codes.
#[derive(Clone, Debug, PartialEq)]
pub struct AgentError {
    pub code: Code,
    pub message: Option<String>,
    pub path: Option<String>,
    /// On `stale` only: the file's current tag, or `None` when it is missing.
    pub current_version_tag: Option<Option<Tag>>,
    /// On `ambiguous`: how many times the text occurs.
    pub count: Option<usize>,
    /// On `blocked`: the problems that prevent export. Boxed to keep the
    /// error small for the common cases.
    pub blocking: Option<Box<Value>>,
    pub diagnostics: Option<Box<Value>>,
}

impl AgentError {
    pub fn new(code: Code, message: impl Into<String>) -> Self {
        Self {
            code,
            message: Some(message.into()),
            path: None,
            current_version_tag: None,
            count: None,
            blocking: None,
            diagnostics: None,
        }
    }

    pub fn with_path(mut self, path: impl Into<String>) -> Self {
        self.path = Some(path.into());
        self
    }

    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self::new(Code::InvalidInput, message)
    }

    /// The edit was based on an old version; nothing was written.
    pub fn stale(current: Option<Tag>) -> Self {
        Self {
            message: None,
            current_version_tag: Some(current),
            ..Self::new(Code::Stale, "")
        }
    }

    /// The JSON the TypeScript core returns as `error`.
    pub fn to_json(&self) -> Value {
        let mut object = Map::new();
        object.insert("code".into(), json!(self.code.name()));
        if let Some(message) = &self.message {
            object.insert("message".into(), json!(message));
        }
        if let Some(path) = &self.path {
            object.insert("path".into(), json!(path));
        }
        if let Some(tag) = &self.current_version_tag {
            object.insert("currentVersionTag".into(), json!(tag));
        }
        if let Some(count) = self.count {
            object.insert("count".into(), json!(count));
        }
        if let Some(blocking) = &self.blocking {
            object.insert("blocking".into(), Value::clone(blocking));
        }
        if let Some(diagnostics) = &self.diagnostics {
            object.insert("diagnostics".into(), Value::clone(diagnostics));
        }
        Value::Object(object)
    }
}

impl std::fmt::Display for AgentError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.code.name())?;
        if let Some(message) = &self.message {
            write!(f, ": {message}")?;
        }
        Ok(())
    }
}

impl std::error::Error for AgentError {}

/// Storage failures as command errors; a conflict means the edit is stale.
impl From<StorageError> for AgentError {
    fn from(error: StorageError) -> Self {
        match error {
            StorageError::Conflict { actual, .. } => AgentError::stale(actual),
            StorageError::InvalidPath(path) => {
                AgentError::new(Code::InvalidPath, format!("Invalid path '{path}'."))
                    .with_path(path)
            }
            StorageError::NotFound(path) => {
                AgentError::new(Code::NotFound, format!("File '{path}' was not found."))
                    .with_path(path)
            }
            StorageError::PermissionLost => {
                AgentError::new(Code::PermissionLost, "Workspace access was lost.")
            }
            // Folder-only failures the TypeScript contract has no code for.
            other => AgentError::new(Code::Internal, other.to_string()),
        }
    }
}

impl From<crate::history::Error> for AgentError {
    fn from(error: crate::history::Error) -> Self {
        match error {
            crate::history::Error::Storage(error) => error.into(),
            crate::history::Error::Corrupt(message) => AgentError::new(Code::Internal, message),
        }
    }
}
