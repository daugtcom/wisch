//! Checks of the JSON a tool receives, with the TypeScript messages, so a
//! wrong call gets the same answer from every Wisch core.
use super::error::{AgentError, Code};
use crate::pipeline;
use serde_json::{Map, Value};

pub type Input = Map<String, Value>;

pub fn object(input: &Value) -> Result<&Input, AgentError> {
    input
        .as_object()
        .ok_or_else(|| AgentError::invalid_input("Input must be an object."))
}

/// A string field, or `invalid-input` with `"<name> must be a string."`.
pub fn string<'a>(input: &'a Input, name: &str) -> Result<&'a str, AgentError> {
    input
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| AgentError::invalid_input(format!("{name} must be a string.")))
}

/// An optional string: absent is `None`; present but not a string, or
/// blank when `non_empty`, is an error with `message`.
pub fn optional_string<'a>(
    input: &'a Input,
    name: &str,
    non_empty: bool,
    message: &str,
) -> Result<Option<&'a str>, AgentError> {
    match input.get(name) {
        None => Ok(None),
        Some(Value::String(text)) if !non_empty || !text.trim().is_empty() => Ok(Some(text)),
        Some(_) => Err(AgentError::invalid_input(message)),
    }
}

/// `baseVersionTag`: a tag, or `null` to create a file that must not exist.
pub fn base_version_tag(input: &Input) -> Result<Option<&str>, AgentError> {
    match input.get("baseVersionTag") {
        Some(Value::Null) => Ok(None),
        Some(Value::String(tag)) => Ok(Some(tag)),
        _ => Err(AgentError::invalid_input(
            "baseVersionTag must be a version tag string or null.",
        )),
    }
}

/// A document path: normalized, ending in `.md`, outside ignored and
/// reserved folders.
pub fn document_path(input: &Input) -> Result<String, AgentError> {
    document_path_value(input.get("path").unwrap_or(&Value::Null))
}

/// A document path given as a JSON value, for callers that normalize a bare
/// path rather than a tool input object.
pub fn document_path_value(value: &Value) -> Result<String, AgentError> {
    let raw = value
        .as_str()
        .ok_or_else(|| AgentError::invalid_input("path must be a string."))?;
    pipeline::document_path(raw).map_err(|error| match error {
        pipeline::Error::InvalidPath(_) => invalid_path(raw),
        pipeline::Error::NotMarkdown => not_allowed(
            &error.to_string(),
            crate::paths::normalize(raw).unwrap_or_default(),
        ),
        pipeline::Error::Ignored(ref path) | pipeline::Error::Reserved(ref path) => {
            not_allowed(&error.to_string(), path.clone())
        }
    })
}

/// A path `write_file` may write: `wisch.json` or a file below
/// `profiles/`, `themes/`, `layouts/` or `templates/`.
pub fn writable_path(input: &Input) -> Result<String, AgentError> {
    let raw = string(input, "path")?;
    let path = crate::paths::normalize(raw).ok_or_else(|| invalid_path(raw))?;
    if crate::workspace::is_ignored(&path) {
        return Err(not_allowed(
            &format!("Path '{path}' is not a writable workspace file."),
            path,
        ));
    }
    let segments: Vec<&str> = path.split('/').collect();
    let reserved = ["profiles", "themes", "layouts", "templates"];
    if path == "wisch.json" || (segments.len() >= 2 && reserved.contains(&segments[0])) {
        return Ok(path);
    }
    Err(not_allowed(
        "Only profiles/, themes/, layouts/, templates/ and wisch.json can be written with write_file.",
        path,
    ))
}

/// Any workspace path, normalized.
pub fn any_path(input: &Input) -> Result<String, AgentError> {
    let raw = string(input, "path")?;
    crate::paths::normalize(raw).ok_or_else(|| invalid_path(raw))
}

fn invalid_path(raw: &str) -> AgentError {
    AgentError::new(Code::InvalidPath, format!("Invalid path '{raw}'.")).with_path(raw)
}

pub fn not_allowed(message: &str, path: String) -> AgentError {
    AgentError::new(Code::PathNotAllowed, message).with_path(path)
}

/// `occurrence`: absent, or a whole number of at least 1.
pub fn occurrence(input: &Input) -> Result<Option<u64>, AgentError> {
    let invalid = || AgentError::invalid_input("occurrence must be a positive integer.");
    let Some(value) = input.get("occurrence") else {
        return Ok(None);
    };
    let number = value.as_f64().ok_or_else(invalid)?;
    if number < 1.0 || number.fract() != 0.0 || number > u64::MAX as f64 {
        return Err(invalid());
    }
    Ok(Some(number as u64))
}
