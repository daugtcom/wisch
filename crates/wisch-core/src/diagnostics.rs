use super::*;
pub fn adapt(source: &str, items: &Value, start: usize, file: &str) -> Value {
    Value::Array(array(items).iter().map(|d|{
        let mut result=json!({"severity":d["severity"],"code":d["code"],"message":d["message"],"source":source});
        if let Some(line)=d["line"].as_u64(){result["location"]=json!({"line":line.saturating_add(start.saturating_sub(1) as u64)})}
        else if let Some(path)=d["path"].as_str(){
            result["location"]=if source=="frontmatter"{json!({"file":path})}else if path.is_empty(){json!({"file":file})}else{json!({"field":path})}
        }
        if d["suggestion"].is_string(){result["suggestion"]=d["suggestion"].clone()}
        result
    }).collect())
}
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
