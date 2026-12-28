//! Shared problem shape, sorting and the export gate. Mirrors
//! the retired TypeScript core
use super::*;

/// Turn module problems into shared problems from `source`. Lines are
/// counted from `start`; a path names the file for frontmatter problems,
/// the theme `file` when empty, and a field otherwise.
pub fn adapt(source: &str, items: &Value, start: usize, file: &str) -> Value {
    let adapted = array(items)
        .iter()
        .map(|item| adapt_one(source, item, start, file))
        .collect();
    Value::Array(adapted)
}

fn adapt_one(source: &str, item: &Value, start: usize, file: &str) -> Value {
    let mut result = json!({
        "severity": item["severity"],
        "code": item["code"],
        "message": item["message"],
        "source": source
    });
    if let Some(line) = item["line"].as_u64() {
        let offset = start.saturating_sub(1) as u64;
        result["location"] = json!({"line": line.saturating_add(offset)});
    } else if let Some(path) = item["path"].as_str() {
        result["location"] = if source == "frontmatter" {
            json!({"file": path})
        } else if path.is_empty() {
            json!({"file": file})
        } else {
            json!({"field": path})
        };
    }
    if item["suggestion"].is_string() {
        result["suggestion"] = item["suggestion"].clone();
    }
    result
}

/// Sort key: line problems first, then field, then file problems.
fn location(d: &Value) -> (u8, u64, u64, &str) {
    let l = &d["location"];
    if let Some(line) = l["line"].as_u64() {
        (0, line, l["column"].as_u64().unwrap_or_default(), "")
    } else if let Some(field) = l["field"].as_str() {
        (1, 0, 0, field)
    } else if let Some(file) = l["file"].as_str() {
        (2, 0, 0, file)
    } else {
        (3, 0, 0, "")
    }
}
pub fn collect(lists: &[Value]) -> Value {
    let mut items: Vec<_> = lists.iter().flat_map(array).cloned().collect();
    items.sort_by(|a, b| {
        text(&a["severity"])
            .cmp(text(&b["severity"]))
            .then_with(|| location(a).cmp(&location(b)))
            .then_with(|| {
                for key in ["source", "code", "message", "suggestion"] {
                    let cmp = text(&a[key])
                        .encode_utf16()
                        .cmp(text(&b[key]).encode_utf16());
                    if !cmp.is_eq() {
                        return cmp;
                    }
                }
                std::cmp::Ordering::Equal
            })
    });
    items.dedup();
    Value::Array(items)
}
pub fn blocking(d: &Value) -> bool {
    d["severity"] == "error"
        && !matches!(
            text(&d["code"]),
            "empty-frontmatter" | "raw-html" | "unknown-directive" | "invalid-code-language"
        )
}
pub fn can_export(items: &Value) -> Value {
    let errors: Vec<_> = array(items).iter().filter(|d| blocking(d)).collect();
    if errors.is_empty() {
        json!({"ok":true})
    } else {
        json!({"ok":false,"blocking":errors})
    }
}
