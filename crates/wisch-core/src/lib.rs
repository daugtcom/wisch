//! In-memory document checking and rendering.
use serde_json::{Value, json};
pub mod diagnostics;
pub mod document;
pub mod formulas;
pub mod render;
pub mod settings;

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn array(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn blank(v: &Value) -> bool {
    v.is_null() || v.as_str().is_some_and(|s| s.trim().is_empty())
}
fn string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        Value::Array(a) => a.iter().map(string).collect(),
        Value::Object(_) => "[object Object]".into(),
        Value::Number(n) if n.is_f64() => n.as_f64().unwrap_or_default().to_string(),
        _ => v.to_string(),
    }
}
fn error(code: &str, message: &str) -> Value {
    json!({"severity":"error","code":code,"message":message})
}
