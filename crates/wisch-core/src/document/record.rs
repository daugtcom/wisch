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
    try_record(source, file, active).unwrap_or_else(|| source.into())
}

/// `None` when recording failed, as distinct from an already recorded source.
pub(crate) fn try_record(source: &str, file: &str, active: &Value) -> Option<String> {
    let parsed = parse(source, file);
    if has_problems(&parsed) {
        return None;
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
    let mut expected = parsed["data"].clone();
    for key in RECORDED {
        if expected.get(key).is_some() {
            continue;
        }
        let value = yaml_value(&active[key]);
        yaml.push_str(&format!("{key}: {value}{newline}"));
        expected[key] = active[key].clone();
    }
    if expected == parsed["data"] {
        return Some(source.into());
    }
    let next = frontmatter::replace(source, &yaml).ok()?;
    if frontmatter::read(&next).is_ok_and(|data| data == expected) {
        return Some(next);
    }
    // A block append cannot work for a flow root. Patch each missing setting
    // transactionally, keeping the original if any insertion is unsafe.
    let mut next = source.to_owned();
    for key in RECORDED {
        if parsed["data"].get(key).is_none() {
            next = frontmatter::set(&next, &[key.into()], Some(&active[key])).ok()?;
        }
    }
    Some(next)
}

// The reference writes YAML 1.2, where `yes`, `no`, `on` and `off` are
// plain strings, so they stay unquoted like it does.
fn yaml_value(value: &Value) -> String {
    match text(value).to_lowercase().as_str() {
        "yes" | "no" | "y" | "n" | "on" | "off" => string(value),
        _ => frontmatter::scalar(value),
    }
}
