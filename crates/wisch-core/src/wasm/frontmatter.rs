use crate::json_api::frontmatter as api;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn parse_document(source: &str, file: &str) -> String {
    api::parse_document(source, file)
}

#[wasm_bindgen]
pub fn frontmatter_region(source: &str) -> String {
    api::frontmatter_region(source)
}

#[wasm_bindgen]
pub fn frontmatter_field_line(source: &str, field: &str) -> Option<usize> {
    api::frontmatter_field_line(source, field)
}

#[wasm_bindgen]
pub fn set_frontmatter_field(
    source: &str,
    path: &str,
    value: Option<String>,
) -> Result<String, String> {
    api::set_frontmatter_field(source, path, value.as_deref())
}

#[wasm_bindgen]
pub fn replace_frontmatter(source: &str, yaml: &str) -> String {
    api::replace_frontmatter(source, yaml)
}

#[wasm_bindgen]
pub fn get_frontmatter_field(data: &str, path: &str) -> Result<String, String> {
    api::get_frontmatter_field(data, path)
}

#[wasm_bindgen]
pub fn format_frontmatter_scalar(value: &str) -> Result<String, String> {
    api::format_frontmatter_scalar(value)
}

#[wasm_bindgen]
pub fn document_settings(data: &str) -> Result<String, String> {
    api::document_settings(data)
}

#[wasm_bindgen]
pub fn resolve_settings(input: &str) -> Result<String, String> {
    api::resolve_settings(input)
}

#[wasm_bindgen]
pub fn record_settings(source: &str, file: &str, active: &str) -> Result<String, String> {
    api::record_settings(source, file, active)
}

#[wasm_bindgen]
pub fn set_template_field(source: &str, id: &str) -> Result<String, String> {
    api::set_template_field(source, id)
}

#[wasm_bindgen]
pub fn remove_template_field(source: &str) -> String {
    api::remove_template_field(source)
}
