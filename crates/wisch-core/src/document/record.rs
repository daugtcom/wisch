//! Write the active settings into a new document's frontmatter. Mirrors
//! src/core/frontmatter/record.ts.
use super::{has_problems, parse};
use crate::{string, text};
use serde_json::Value;

const RECORDED: [&str; 4] = ["profile", "theme", "layout", "locale"];

/// Add each of `profile`, `theme`, `layout` and `locale` that the document
/// does not set, with its value from `active`, so the document keeps
/// rendering the same when workspace defaults change later. Returns the
/// source unchanged when it has problems or nothing is missing.
pub fn record(source: &str, file: &str, active: &Value) -> String {
    let parsed = parse(source, file);
    if has_problems(&parsed) {
        return source.into();
    }
    let newline = if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut yaml = frontmatter::region(source)
        .ok()
        .flatten()
        .map_or("", |r| &source[r.start..r.end])
        .to_owned();
    let mut changed = false;
    for key in RECORDED {
        if parsed["data"].get(key).is_some() {
            continue;
        }
        let value = yaml_value(&active[key]);
        yaml.push_str(&format!("{key}: {value}{newline}"));
        changed = true;
    }
    if !changed {
        return source.into();
    }
    match frontmatter::replace(source, &yaml) {
        Ok(next) if frontmatter::read(&next).is_ok() => next,
        _ => source.into(),
    }
}

// The reference writes YAML 1.2, where `yes`, `no`, `on` and `off` are
// plain strings, so they stay unquoted like it does.
fn yaml_value(value: &Value) -> String {
    match text(value).to_lowercase().as_str() {
        "yes" | "no" | "y" | "n" | "on" | "off" => string(value),
        _ => frontmatter::scalar(value),
    }
}
