//! Documents from templates, duplicates and "Save as template"
//! (docs/spec/templates.md). Used by the web app through
//! src/core-wasm/templates.ts.
//!
//! Every copy is created only if its target does not exist yet, so nothing
//! is ever overwritten.
use crate::storage::{self, Error as StorageError, Expected, Storage, Tag};
use serde_json::json;

#[derive(Debug, thiserror::Error)]
pub enum TemplateError {
    #[error(transparent)]
    Storage(#[from] StorageError),
    #[error("A file already exists at '{0}'.")]
    TargetExists(String),
    #[error("Template '{0}' was not found.")]
    MissingTemplate(String),
    #[error("File '{0}' was not found.")]
    NotFound(String),
    #[error("Could not set the template field: {0}")]
    Frontmatter(#[from] frontmatter::Error),
}

/// Copy `templates/<id>.md` to `target` and add `template: <id>`.
pub async fn create_from_template(
    storage: &impl Storage,
    template_id: &str,
    target: &str,
) -> Result<Tag, TemplateError> {
    let template_path = format!("templates/{template_id}.md");
    let Ok(template) = storage::read_text_keeping_bom(storage, &template_path).await else {
        return Err(TemplateError::MissingTemplate(template_path));
    };
    let source = try_set_template_field(&template.text, template_id)?;
    create(storage, target, &source).await
}

/// Copy a document as it is, keeping its `template:` field.
pub async fn duplicate_document(
    storage: &impl Storage,
    source_path: &str,
    target: &str,
) -> Result<Tag, TemplateError> {
    let Ok(source) = storage::read_text_keeping_bom(storage, source_path).await else {
        return Err(TemplateError::NotFound(source_path.into()));
    };
    create(storage, target, &source.text).await
}

/// Copy a document to `templates/<id>.md` without its `template:` field.
pub async fn save_as_template(
    storage: &impl Storage,
    document_path: &str,
    template_id: &str,
) -> Result<Tag, TemplateError> {
    let Ok(document) = storage::read_text_keeping_bom(storage, document_path).await else {
        return Err(TemplateError::NotFound(document_path.into()));
    };
    let source = remove_template_field(&document.text);
    create(storage, &format!("templates/{template_id}.md"), &source).await
}

async fn create(storage: &impl Storage, target: &str, text: &str) -> Result<Tag, TemplateError> {
    match storage::write_text(storage, target, text, Expected::Absent).await {
        Err(StorageError::Conflict { .. }) => Err(TemplateError::TargetExists(target.into())),
        other => Ok(other?),
    }
}

/// Set `template: <id>` in the frontmatter: replace the top-level
/// `template` field with all lines of its value, or add one at the end of
/// the frontmatter, or create a frontmatter with only this field. A
/// `template:` key nested in another field is left alone.
pub fn set_template_field(source: &str, template_id: &str) -> String {
    try_set_template_field(source, template_id).unwrap_or_else(|_| source.into())
}

/// Set template provenance without reformatting the rest of the document.
pub fn try_set_template_field(
    source: &str,
    template_id: &str,
) -> Result<String, frontmatter::Error> {
    frontmatter::set(source, &[json!("template")], Some(&json!(template_id)))
}

/// Remove the top-level `template` field, with every line of its value.
/// Nested `template:` keys and the body stay as they are.
pub fn remove_template_field(source: &str) -> String {
    let mut text = source.to_owned();
    // A repeated key would make the YAML invalid, but remove each one anyway.
    while let Some(span) = frontmatter::field_span(&text, "template") {
        text.replace_range(span, "");
    }
    text
}
