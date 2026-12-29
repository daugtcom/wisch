use crate::json_api::agent_commands as api;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = agentToolSchemas)]
pub fn tool_schemas() -> String {
    api::tool_schemas()
}

#[wasm_bindgen(js_name = agentCommand)]
pub fn agent_command(name: &str, input: &str, options: &str, entries: &str, files: &str) -> String {
    api::agent_command(name, input, options, entries, files)
}

#[wasm_bindgen(js_name = agentDocumentPath)]
pub fn document_path(input: &str) -> String {
    api::document_path(input)
}

#[wasm_bindgen(js_name = agentAnalyze)]
pub fn agent_analyze(options: &str, entries: &str, files: &str) -> String {
    api::agent_analyze(options, entries, files)
}
