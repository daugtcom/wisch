use super::*;
pub const THEMES: [&str; 3] = ["classic", "modern", "compact"];
pub const LAYOUTS: [&str; 5] = ["plain", "letter", "proposal", "agreement", "invoice"];

/// Reference lookups and profile suggestion are supplied by the caller.
pub fn resolve(input: &Value) -> Value {
    let mut settings = json!({});
    let mut sources = json!({});
    let mut diagnostics = Vec::new();
    for (key, default) in [
        ("profile", Value::Null),
        ("theme", json!("classic")),
        ("layout", json!("plain")),
        ("locale", input["browserLocale"].clone()),
    ] {
        let (source, value) = if let Some(v) = input["document"].get(key) {
            ("document", v)
        } else if key == "theme"
            && settings["profile"].is_string()
            && input["suggested"].is_string()
        {
            ("profile", &input["suggested"])
        } else if let Some(v) = input["workspace"].get(key) {
            ("workspace", v)
        } else {
            ("builtin", &default)
        };
        settings[key] = value.clone();
        sources[key] = json!(source);
        let Some(id) = value.as_str() else { continue };
        if key == "locale" {
            if !numbers::valid_locale(id) {
                diagnostics.push(error("invalid-locale", &format!("Invalid locale '{id}'.")))
            }
        } else if !(key == "theme" && THEMES.contains(&id)
            || key == "layout" && LAYOUTS.contains(&id))
        {
            let entry = &input["index"][format!("{key}:{id}")];
            if entry.is_null() || entry["severity"].is_string() {
                let mut d = error(
                    &format!("missing-{key}"),
                    &format!("No {key} named '{id}' in this workspace."),
                );
                for k in ["message", "suggestion"] {
                    if let Some(v) = entry.get(k) {
                        d[k] = v.clone()
                    }
                }
                diagnostics.push(d)
            }
        }
    }
    json!({"settings":settings,"sources":sources,"diagnostics":diagnostics})
}
