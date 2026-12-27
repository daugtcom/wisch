//! Which profile, theme, layout and locale a document uses. Mirrors
//! src/core/settings/resolve.ts.
//!
//! Each setting comes from the first of: the document's frontmatter, the
//! selected profile's suggested theme (theme only), `wisch.json`, and the
//! built-in default.
use crate::error;
use serde_json::{Map, Value, json};

pub const THEMES: [&str; 3] = ["classic", "modern", "compact"];
pub const LAYOUTS: [&str; 5] = ["plain", "letter", "proposal", "agreement", "invoice"];

/// Copy the settings resolution uses, preserving an explicit null profile.
pub fn from_document(data: &Value) -> Value {
    let mut settings = Map::new();
    if data["profile"].is_string() || data.get("profile").is_some_and(Value::is_null) {
        settings.insert("profile".into(), data["profile"].clone());
    }
    for key in ["theme", "layout", "locale"] {
        if data[key].is_string() {
            settings.insert(key.into(), data[key].clone());
        }
    }
    Value::Object(settings)
}

/// `input` holds `document` and `workspace` settings, `browserLocale`, the
/// selected profile's `suggested` theme, and `index`: the workspace lookups
/// as `"kind:id"` → an entry, or a problem with an optional suggestion.
/// Returns `{settings, sources, diagnostics}`.
pub fn resolve(input: &Value) -> Value {
    let mut settings = json!({});
    let mut sources = json!({});
    let mut diagnostics = Vec::new();
    let defaults = [
        ("profile", Value::Null),
        ("theme", json!("classic")),
        ("layout", json!("plain")),
        ("locale", input["browserLocale"].clone()),
    ];
    for (key, default) in &defaults {
        let (source, value) = pick(input, &settings, key, default);
        settings[*key] = value.clone();
        sources[*key] = json!(source);
        if let Some(problem) = value.as_str().and_then(|id| check(input, key, id)) {
            diagnostics.push(problem);
        }
    }
    json!({"settings": settings, "sources": sources, "diagnostics": diagnostics})
}

/// Where a setting comes from, and its value.
fn pick<'a>(
    input: &'a Value,
    chosen: &Value,
    key: &str,
    default: &'a Value,
) -> (&'static str, &'a Value) {
    if let Some(value) = input["document"].get(key) {
        return ("document", value);
    }
    // A profile can suggest its theme; the profile is resolved first.
    let profile_suggests =
        key == "theme" && chosen["profile"].is_string() && input["suggested"].is_string();
    if profile_suggests {
        return ("profile", &input["suggested"]);
    }
    if let Some(value) = input["workspace"].get(key) {
        return ("workspace", value);
    }
    ("builtin", default)
}

/// A problem when the locale is invalid or the named profile, theme or
/// layout does not exist.
fn check(input: &Value, key: &str, id: &str) -> Option<Value> {
    if key == "locale" {
        return (!numbers::valid_locale(id))
            .then(|| error("invalid-locale", &format!("Invalid locale '{id}'.")));
    }
    let built_in =
        (key == "theme" && THEMES.contains(&id)) || (key == "layout" && LAYOUTS.contains(&id));
    if built_in {
        return None;
    }
    let entry = &input["index"][format!("{key}:{id}")];
    let found = !entry.is_null() && !entry["severity"].is_string();
    if found {
        return None;
    }
    let mut problem = error(
        &format!("missing-{key}"),
        &format!("No {key} named '{id}' in this workspace."),
    );
    // The index's own problem may carry a better message and a suggestion.
    for field in ["message", "suggestion"] {
        if let Some(value) = entry.get(field) {
            problem[field] = value.clone();
        }
    }
    Some(problem)
}
