//! AGENTS.md, Copy for AI and Paste from AI for the main thread. The caller
//! supplies the workspace files read and runs the planned write. See
//! `src/core-wasm/agents.ts`.
use crate::agents::{self, CopyForAi, WriteAgentsMd};
use crate::wasm::plan;
use crate::workspace::{Entry, Kind};
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

fn parse(input: &str) -> Value {
    serde_json::from_str(input).expect("input is JSON")
}

#[wasm_bindgen(js_name = agentsMdPath)]
pub fn agents_md_path() -> String {
    agents::AGENTS_MD_PATH.to_owned()
}

#[wasm_bindgen(js_name = agentsMdMarker)]
pub fn agents_md_marker() -> String {
    agents::AGENTS_MD_MARKER.to_owned()
}

#[wasm_bindgen(js_name = agentsFormatGuide)]
pub fn format_guide() -> String {
    agents::FORMAT_GUIDE.to_owned()
}

/// The `AGENTS.md` contents for `guide`, or for the Rust core's guide.
#[wasm_bindgen(js_name = agentsMdContent)]
pub fn agents_md_content(guide: Option<String>) -> String {
    agents::agents_md_content(guide.as_deref())
}

fn status(result: WriteAgentsMd) -> Value {
    match result {
        WriteAgentsMd::Written => json!({"status": "written"}),
        WriteAgentsMd::Updated => json!({"status": "updated"}),
        WriteAgentsMd::Unchanged => json!({"status": "unchanged"}),
        WriteAgentsMd::ExistsDifferent => json!({"status": "exists-different"}),
        WriteAgentsMd::Failed(message) => json!({"status": "failed", "message": message}),
    }
}

/// Write or update `AGENTS.md`. Returns `{need}` or `{actions, result}` where
/// `result` is a `WriteAgentsMdResult`.
#[wasm_bindgen(js_name = writeAgentsMd)]
pub fn write_agents_md(content: &str, files: &str) -> String {
    plan::run(
        files,
        async |storage| agents::write_agents_md(storage, content).await,
        |result, _| status(result),
    )
}

/// A code fence long enough that `content` cannot close it early.
#[wasm_bindgen(js_name = agentFenceFor)]
pub fn fence_for(content: &str, language: &str) -> String {
    agents::fence_for(content, language)
}

/// The markup text for "Copy for AI". `input` is JSON with
/// `{documentPath, source, layout?: {id, declaration}, profile?: {id, data}}`.
#[wasm_bindgen(js_name = buildCopyForAiText)]
pub fn build_copy_for_ai_text(input: &str) -> String {
    let input = parse(input);
    let layout = input.get("layout").and_then(Value::as_object);
    let profile = input.get("profile").and_then(Value::as_object);
    let layout = layout.map(|layout| {
        (
            layout.get("id").and_then(Value::as_str).unwrap_or_default(),
            &layout["declaration"],
        )
    });
    let profile = profile.map(|profile| {
        (
            profile
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default(),
            &profile["data"],
        )
    });
    agents::build_copy_for_ai_text(&CopyForAi {
        document_path: input["documentPath"].as_str().unwrap_or_default(),
        source: input["source"].as_str().unwrap_or_default(),
        layout,
        profile,
    })
}

/// Read the selected layout and profile and build the clipboard text. `files`
/// are the workspace files from the index; `supplied` maps workspace paths to
/// their text and tag, or null when they do not exist. Returns `{need}` or
/// `{actions, result}` where `result` is the plain text.
#[wasm_bindgen(js_name = collectCopyForAiText)]
pub fn collect_copy_for_ai_text(
    files: &str,
    document_path: &str,
    source: &str,
    supplied: &str,
) -> String {
    let entries: Vec<Entry> = parse(files)
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|file| {
            let path = file["path"].as_str()?.to_owned();
            let kind = match file["kind"].as_str()? {
                "workspace-settings" => Kind::WorkspaceSettings,
                "profile" => Kind::Profile,
                "theme" => Kind::Theme,
                "layout" => Kind::Layout,
                "template" => Kind::Template,
                "document" => Kind::Document,
                "asset" => Kind::Asset,
                "ignored" => Kind::Ignored,
                _ => return None,
            };
            let id = file["id"].as_str().unwrap_or_default().to_owned();
            Some(Entry { kind, id, path })
        })
        .collect();
    let document_path = document_path.to_owned();
    let source = source.to_owned();
    plan::run(
        supplied,
        async move |storage| {
            agents::collect_copy_for_ai_text(storage, &entries, &document_path, &source).await
        },
        |text, _| json!(text),
    )
}

/// The document source inside an assistant's answer.
#[wasm_bindgen(js_name = extractMarkdownFromAiAnswer)]
pub fn extract_markdown_from_ai_answer(answer: &str) -> String {
    agents::extract_markdown_from_ai_answer(answer)
}
