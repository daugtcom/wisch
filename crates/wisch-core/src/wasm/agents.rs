use crate::json_api::agents as api;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = agentsMdPath)]
pub fn agents_md_path() -> String {
    api::agents_md_path()
}

#[wasm_bindgen(js_name = agentsMdMarker)]
pub fn agents_md_marker() -> String {
    api::agents_md_marker()
}

#[wasm_bindgen(js_name = agentsFormatGuide)]
pub fn format_guide() -> String {
    api::format_guide()
}

#[wasm_bindgen(js_name = agentsMdContent)]
pub fn agents_md_content(guide: Option<String>) -> String {
    api::agents_md_content(guide)
}

#[wasm_bindgen(js_name = writeAgentsMd)]
pub fn write_agents_md(content: &str, files: &str) -> String {
    api::write_agents_md(content, files)
}

#[wasm_bindgen(js_name = agentFenceFor)]
pub fn fence_for(content: &str, language: &str) -> String {
    api::fence_for(content, language)
}

#[wasm_bindgen(js_name = buildCopyForAiText)]
pub fn build_copy_for_ai_text(input: &str) -> String {
    api::build_copy_for_ai_text(input)
}

#[wasm_bindgen(js_name = collectCopyForAiText)]
pub fn collect_copy_for_ai_text(
    files: &str,
    document_path: &str,
    source: &str,
    supplied: &str,
) -> String {
    api::collect_copy_for_ai_text(files, document_path, source, supplied)
}

#[wasm_bindgen(js_name = extractMarkdownFromAiAnswer)]
pub fn extract_markdown_from_ai_answer(answer: &str) -> String {
    api::extract_markdown_from_ai_answer(answer)
}
