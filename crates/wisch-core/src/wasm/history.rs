use crate::json_api::history as api;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn history_entries(document: &str, files: &str) -> String {
    api::history_entries(document, files)
}

#[wasm_bindgen]
pub fn history_entry_path(document: &str, id: &str, files: &str) -> String {
    api::history_entry_path(document, id, files)
}

#[wasm_bindgen]
pub fn compare_sources(before: &str, after: &str, file: &str) -> String {
    api::compare_sources(before, after, file)
}

#[wasm_bindgen(js_name = recordEntry)]
pub fn record_entry(document: &str, source: &str, options: &str, files: &str) -> String {
    api::record_entry(document, source, options, files)
}

#[wasm_bindgen(js_name = renameDocumentHistory)]
pub fn rename_document_history(from: &str, to: &str, files: &str) -> String {
    api::rename_document_history(from, to, files)
}

#[wasm_bindgen(js_name = pruneEntries)]
pub fn prune_entries(document: &str, options: &str, files: &str) -> String {
    api::prune_entries(document, options, files)
}

#[wasm_bindgen(js_name = restoreEntry)]
pub fn restore_entry(document: &str, entry_id: &str, options: &str, files: &str) -> String {
    api::restore_entry(document, entry_id, options, files)
}

#[wasm_bindgen(js_name = restoreField)]
pub fn restore_field(document: &str, entry_id: &str, options: &str, files: &str) -> String {
    api::restore_field(document, entry_id, options, files)
}

#[wasm_bindgen(js_name = restoreTextChanges)]
pub fn restore_text_changes(document: &str, entry_id: &str, options: &str, files: &str) -> String {
    api::restore_text_changes(document, entry_id, options, files)
}
