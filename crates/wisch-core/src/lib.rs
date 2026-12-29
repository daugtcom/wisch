//! Document checking and rendering, workspaces, history and agent commands.
use serde_json::{Value, json};
pub mod agent_commands;
pub mod agents;
pub mod assets;
mod collation;
pub mod diagnostics;
pub mod document;
pub mod formulas;
pub mod history;
pub mod invoice;
mod js;
#[cfg(target_arch = "wasm32")]
pub mod js_storage;
pub mod json_api;
pub mod layouts;
pub mod markdown;
pub mod move_files;
pub mod paper;
mod paths;
pub mod payment_qr;
pub mod pipeline;
pub mod placeholders;
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
mod planned;
pub mod profile;
pub mod qr;
pub mod render;
pub mod requested;
pub mod settings;
pub mod storage;
pub mod sync;
pub mod templates;
pub mod theme;
#[cfg(target_arch = "wasm32")]
mod wasm;
pub mod workspace;
pub mod workspace_identity;
pub mod workspace_zip;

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
        _ => v.to_string(),
    }
}
fn error(code: &str, message: &str) -> Value {
    json!({"severity":"error","code":code,"message":message})
}
