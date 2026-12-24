//! Edits that keep every other byte of a document. Mirrors
//! src/core/agent-commands/edits.ts.
use super::error::{AgentError, Code};
use crate::document;
use serde_json::{Value, json};

const MAX_DEPTH: usize = 64;

fn fits_depth(value: &Value, remaining: usize) -> bool {
    match value {
        Value::Array(values) => {
            remaining > 0 && values.iter().all(|v| fits_depth(v, remaining - 1))
        }
        Value::Object(fields) => {
            remaining > 0 && fields.values().all(|v| fits_depth(v, remaining - 1))
        }
        _ => true,
    }
}

/// Set one frontmatter value at a dotted path such as `recipient.name`.
/// Comments, other fields and the body stay as they are. Creates the
/// frontmatter when the document has none. Rejects a document that is
/// invalid before or after the edit.
pub fn set_frontmatter_field(
    source: &str,
    file: &str,
    field: &str,
    value: &Value,
) -> Result<String, AgentError> {
    let segments = parse_field_path(field)?;
    if !fits_depth(value, MAX_DEPTH - segments.len()) {
        return Err(AgentError::invalid_input(
            "Field and value exceed 64 levels.",
        ));
    }
    let parsed = document::parse(source, file);
    if let Some(message) = first_error(&parsed) {
        return Err(invalid_source(format!(
            "Source document is invalid: {message}"
        )));
    }
    let path = yaml_path(&parsed["data"], &segments);
    let next = match frontmatter::set(source, &path, Some(value)) {
        Ok(next) => next,
        // Flow style and some comment positions cannot be edited in place;
        // write the whole frontmatter anew, as the TypeScript core does.
        Err(_) => rewrite_frontmatter(source, &parsed["data"], &segments, value)?,
    };
    let check = document::parse(&next, file);
    if let Some(message) = first_error(&check) {
        return Err(invalid_source(format!(
            "Resulting document is invalid: {message}"
        )));
    }
    Ok(next)
}

fn invalid_source(message: String) -> AgentError {
    AgentError::new(Code::InvalidSource, message)
}

/// The message of the first error problem, if any.
pub(crate) fn first_error(parsed: &Value) -> Option<String> {
    let problems = parsed["diagnostics"].as_array()?;
    let first = problems.iter().find(|d| d["severity"] == "error")?;
    Some(first["message"].as_str().unwrap_or_default().to_owned())
}

/// The parts of a dotted path; `__proto__` and friends are refused like in
/// the TypeScript core, where they could change object prototypes.
pub(crate) fn parse_field_path(field: &str) -> Result<Vec<String>, AgentError> {
    if field.is_empty() {
        return Err(AgentError::invalid_input(
            "field must be a non-empty dotted path.",
        ));
    }
    if field.split('.').nth(MAX_DEPTH).is_some() {
        return Err(AgentError::invalid_input("Field path exceeds 64 levels."));
    }
    let segments: Vec<String> = field.split('.').map(str::to_owned).collect();
    let forbidden = ["__proto__", "constructor", "prototype"];
    if segments
        .iter()
        .any(|s| s.is_empty() || forbidden.contains(&s.as_str()))
    {
        return Err(AgentError::invalid_input(format!(
            "Invalid field path '{field}'."
        )));
    }
    Ok(segments)
}

/// A non-negative whole number without leading zeros, as a list index.
pub(crate) fn is_index(segment: &str) -> bool {
    segment == "0"
        || (!segment.starts_with('0')
            && !segment.is_empty()
            && segment.bytes().all(|b| b.is_ascii_digit()))
}

/// Path parts for the `frontmatter` crate: a number where the existing
/// value is a list, so `items.0.price` addresses the first item.
pub(crate) fn yaml_path(data: &Value, segments: &[String]) -> Vec<Value> {
    let mut current = Some(data);
    let mut path = Vec::new();
    for segment in segments {
        let index = current
            .and_then(Value::as_array)
            .filter(|_| is_index(segment))
            .and_then(|_| segment.parse::<u64>().ok());
        let part = match index {
            Some(i) => json!(i),
            None => json!(segment),
        };
        current = current.and_then(|value| frontmatter::get(value, std::slice::from_ref(&part)));
        path.push(part);
    }
    path
}

/// Set the value in the parsed data and write the whole frontmatter anew.
fn rewrite_frontmatter(
    source: &str,
    data: &Value,
    segments: &[String],
    value: &Value,
) -> Result<String, AgentError> {
    let mut data = data.clone();
    set_at_path(&mut data, segments, value.clone()).ok_or_else(|| {
        invalid_source(format!("Could not set the field '{}'.", segments.join(".")))
    })?;
    let newline = if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let yaml = frontmatter::to_yaml(&data, newline);
    frontmatter::replace(source, &yaml).map_err(|e| invalid_source(e.to_string()))
}

/// Set a value by path, creating missing objects. Lists take an index.
pub(crate) fn set_at_path(data: &mut Value, segments: &[String], value: Value) -> Option<()> {
    let (last, parents) = segments.split_last()?;
    let mut current = data;
    for segment in parents {
        current = match current {
            Value::Array(items) => items.get_mut(
                segment
                    .parse::<usize>()
                    .ok()
                    .filter(|_| is_index(segment))?,
            )?,
            Value::Object(fields) => {
                let child = fields.entry(segment.clone()).or_insert(Value::Null);
                if !child.is_object() && !child.is_array() {
                    *child = json!({});
                }
                child
            }
            _ => return None,
        };
    }
    match current {
        Value::Array(items) => {
            let index = last.parse::<usize>().ok().filter(|_| is_index(last))?;
            match index.cmp(&items.len()) {
                std::cmp::Ordering::Less => items[index] = value,
                std::cmp::Ordering::Equal => items.push(value),
                std::cmp::Ordering::Greater => return None,
            }
        }
        Value::Object(fields) => {
            fields.insert(last.clone(), value);
        }
        _ => return None,
    }
    Some(())
}

/// Replace one exact occurrence of `find`, the only one or the 1-based
/// `occurrence`. Returns the new source.
pub fn replace_exact_text(
    source: &str,
    find: &str,
    replace: &str,
    occurrence: Option<u64>,
) -> Result<String, AgentError> {
    if find.is_empty() {
        return Err(AgentError::invalid_input(
            "find must be a non-empty string.",
        ));
    }
    if occurrence == Some(0) {
        return Err(AgentError::invalid_input(
            "occurrence must be a positive integer.",
        ));
    }
    let positions: Vec<usize> = source.match_indices(find).map(|(at, _)| at).collect();
    if positions.is_empty() {
        return Err(AgentError::new(
            Code::NotFound,
            format!("Text '{find}' was not found."),
        ));
    }
    let target = match occurrence {
        None if positions.len() > 1 => {
            let mut error = AgentError::new(
                Code::Ambiguous,
                format!(
                    "Text '{find}' occurs {} times; pass occurrence to choose one.",
                    positions.len()
                ),
            );
            error.count = Some(positions.len());
            return Err(error);
        }
        None => positions[0],
        Some(n) => match usize::try_from(n - 1).ok().and_then(|i| positions.get(i)) {
            Some(at) => *at,
            None => {
                return Err(AgentError::new(
                    Code::NotFound,
                    format!(
                        "Occurrence {n} was not found; the text occurs {} time(s).",
                        positions.len()
                    ),
                ));
            }
        },
    };
    Ok(format!(
        "{}{replace}{}",
        &source[..target],
        &source[target + find.len()..]
    ))
}

/// Add `template: <name>` to a copied template, before the closing `---`.
/// Leaves the source as it is when it already names this template.
pub fn add_template_field(source: &str, template: &str) -> String {
    let newline = if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let value = frontmatter::scalar(&json!(template));
    if let Some(closing) = closing_fence_offset(source) {
        let parsed = document::parse(source, "template.md");
        if parsed["data"]["template"] == template {
            return source.to_owned();
        }
        return format!(
            "{}template: {value}{newline}{}",
            &source[..closing],
            &source[closing..]
        );
    }
    format!("---{newline}template: {value}{newline}---{newline}{source}")
}

/// The byte offset of the line that closes the frontmatter, when the first
/// line is `---` and another `---` line follows.
pub(crate) fn closing_fence_offset(source: &str) -> Option<usize> {
    let mut lines = lines_with_offsets(source);
    let (_, first) = lines.next()?;
    if first.trim() != "---" {
        return None;
    }
    lines
        .find(|(_, line)| line.trim() == "---")
        .map(|(at, _)| at)
}

/// Each line without its line break, with the byte offset where it starts.
pub(crate) fn lines_with_offsets(source: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut start = 0;
    std::iter::from_fn(move || {
        if start >= source.len() {
            return None;
        }
        let line_start = start;
        let end = source[start..]
            .find('\n')
            .map_or(source.len(), |i| start + i);
        start = end + 1;
        let line = source[line_start..end]
            .strip_suffix('\r')
            .unwrap_or(&source[line_start..end]);
        Some((line_start, line))
    })
}
