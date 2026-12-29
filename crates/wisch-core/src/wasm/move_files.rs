use crate::json_api::move_files as api;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = renameEntity)]
pub fn rename_entity(
    kind: &str,
    old_name: &str,
    new_name: &str,
    update_references: bool,
    entries: &str,
    files: &str,
) -> String {
    api::rename_entity(kind, old_name, new_name, update_references, entries, files)
}

#[wasm_bindgen(js_name = moveDocument)]
pub fn move_document(from: &str, to: &str, options: &str, entries: &str, files: &str) -> String {
    api::move_document(from, to, options, entries, files)
}
