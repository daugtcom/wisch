use crate::json_api::templates as api;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = createFromTemplate)]
pub fn create_from_template(template_id: &str, target: &str, files: &str) -> String {
    api::create_from_template(template_id, target, files)
}

#[wasm_bindgen(js_name = duplicateDocument)]
pub fn duplicate_document(source: &str, target: &str, files: &str) -> String {
    api::duplicate_document(source, target, files)
}

#[wasm_bindgen(js_name = saveAsTemplate)]
pub fn save_as_template(document: &str, template_id: &str, files: &str) -> String {
    api::save_as_template(document, template_id, files)
}
