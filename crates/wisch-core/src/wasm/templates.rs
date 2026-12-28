//! Templates for the main thread. The caller supplies the files read and
//! runs the planned write; see `src/core-wasm/templates.ts`.
use crate::planned::Tags;
use crate::templates::{self, TemplateError};
use crate::wasm::plan;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

fn template_result(result: Result<String, TemplateError>, tags: &Tags) -> Value {
    match result {
        Ok(tag) => json!({
            "ok": true,
            "value": {"tag": plan::expect_json(&tags.expr(&tag))},
        }),
        Err(TemplateError::TargetExists(path)) => {
            json!({"ok": false, "error": {"code": "target-exists", "path": path}})
        }
        Err(TemplateError::MissingTemplate(path)) => {
            json!({"ok": false, "error": {"code": "missing-template", "path": path}})
        }
        Err(TemplateError::NotFound(path)) => {
            json!({"ok": false, "error": {"code": "not-found", "path": path}})
        }
        Err(TemplateError::Storage(error)) => plan::storage_error_result(error),
        Err(TemplateError::Frontmatter(error)) => {
            json!({"corrupt": format!("Could not set the template field: {error}")})
        }
    }
}

#[wasm_bindgen(js_name = createFromTemplate)]
pub fn create_from_template(template_id: &str, target: &str, files: &str) -> String {
    plan::run(
        files,
        async |storage| templates::create_from_template(storage, template_id, target).await,
        template_result,
    )
}

#[wasm_bindgen(js_name = duplicateDocument)]
pub fn duplicate_document(source: &str, target: &str, files: &str) -> String {
    plan::run(
        files,
        async |storage| templates::duplicate_document(storage, source, target).await,
        template_result,
    )
}

#[wasm_bindgen(js_name = saveAsTemplate)]
pub fn save_as_template(document: &str, template_id: &str, files: &str) -> String {
    plan::run(
        files,
        async |storage| templates::save_as_template(storage, document, template_id).await,
        template_result,
    )
}
