use crate::{document, settings, templates};
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

fn decode(input: &str) -> Result<Value, String> {
    serde_json::from_str(input).map_err(|error| error.to_string())
}

#[wasm_bindgen]
pub fn parse_document(source: &str, file: &str) -> String {
    document::parse(source, file).to_string()
}

#[wasm_bindgen]
pub fn frontmatter_region(source: &str) -> String {
    match frontmatter::region(source) {
        Ok(Some(region)) => json!({
            "status": "open",
            "text": &source[region.start..region.end],
            // CodeMirror and JavaScript index strings by UTF-16 code units.
            "bodyOffset": source[..region.body].encode_utf16().count()
        }),
        Ok(None) => json!({"status": "none", "text": "", "bodyOffset": 0}),
        Err(_) => json!({"status": "unclosed", "text": "", "bodyOffset": 0}),
    }
    .to_string()
}

#[wasm_bindgen]
pub fn frontmatter_field_line(source: &str, field: &str) -> Option<usize> {
    let region = frontmatter::region(source).ok()??;
    frontmatter::dotted_line(&source[region.start..region.end], field).map(|line| line + 1)
}

fn edit_result(source: &str, next: Result<String, frontmatter::Error>) -> String {
    match next {
        Ok(next) => json!({"changed": source != next, "source": next}),
        Err(error) => json!({"changed": false, "source": source, "error": error.to_string()}),
    }
    .to_string()
}

/// Lenient about reserved-field diagnostics. The YAML edit still has to be
/// source-preserving and produce precisely the requested change in data.
#[wasm_bindgen]
pub fn set_frontmatter_field(
    source: &str,
    path: &str,
    value: Option<String>,
) -> Result<String, String> {
    let path: Vec<Value> = serde_json::from_str(path).map_err(|error| error.to_string())?;
    let value = value.as_deref().map(decode).transpose()?;
    Ok(edit_result(
        source,
        frontmatter::set(source, &path, value.as_ref()),
    ))
}

#[wasm_bindgen]
pub fn replace_frontmatter(source: &str, yaml: &str) -> String {
    edit_result(source, frontmatter::replace(source, yaml))
}

#[wasm_bindgen]
pub fn get_frontmatter_field(data: &str, path: &str) -> Result<String, String> {
    let data = decode(data)?;
    let path: Vec<Value> = serde_json::from_str(path).map_err(|error| error.to_string())?;
    Ok(frontmatter::get(&data, &path)
        .map_or_else(|| json!({}), |value| json!({"value": value}))
        .to_string())
}

#[wasm_bindgen]
pub fn format_frontmatter_scalar(value: &str) -> Result<String, String> {
    Ok(frontmatter::scalar(&decode(value)?))
}

#[wasm_bindgen]
pub fn document_settings(data: &str) -> Result<String, String> {
    Ok(settings::from_document(&decode(data)?).to_string())
}

#[wasm_bindgen]
pub fn resolve_settings(input: &str) -> Result<String, String> {
    Ok(settings::resolve(&decode(input)?).to_string())
}

#[wasm_bindgen]
pub fn record_settings(source: &str, file: &str, active: &str) -> Result<String, String> {
    let result = document::try_record(source, file, &decode(active)?);
    Ok(json!({
        "source": result.as_deref().unwrap_or(source),
        "recorded": result.is_some()
    })
    .to_string())
}

#[wasm_bindgen]
pub fn set_template_field(source: &str, id: &str) -> Result<String, String> {
    templates::try_set_template_field(source, id).map_err(|error| error.to_string())
}

#[wasm_bindgen]
pub fn remove_template_field(source: &str) -> String {
    templates::remove_template_field(source)
}
