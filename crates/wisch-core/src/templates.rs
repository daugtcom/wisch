//! Documents from templates, duplicates and "Save as template"
//! (docs/spec/templates.md). Mirrors src/core/templates.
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
}

/// Copy `templates/<id>.md` to `target` and add `template: <id>`.
pub async fn create_from_template(
    storage: &impl Storage,
    template_id: &str,
    target: &str,
) -> Result<Tag, TemplateError> {
    let template_path = format!("templates/{template_id}.md");
    let Ok(template) = storage::read_text(storage, &template_path).await else {
        return Err(TemplateError::MissingTemplate(template_path));
    };
    let source = set_template_field(&template.text, template_id);
    create(storage, target, &source).await
}

/// Copy a document as it is, keeping its `template:` field.
pub async fn duplicate_document(
    storage: &impl Storage,
    source_path: &str,
    target: &str,
) -> Result<Tag, TemplateError> {
    let Ok(source) = storage::read_text(storage, source_path).await else {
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
    let Ok(document) = storage::read_text(storage, document_path).await else {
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
    let newline = newline_of(source);
    let field = format!("template: {}", frontmatter::scalar(&json!(template_id)));
    if let Some(span) = frontmatter::field_span(source, "template") {
        return format!(
            "{}{field}{newline}{}",
            &source[..span.start],
            &source[span.end..]
        );
    }
    let lines = split_lines(source);
    let Some(closing) = closing_line(&lines) else {
        let mut all = vec!["---".to_owned(), field, "---".to_owned()];
        all.extend(lines);
        return all.join(newline) + trailing_newline(source);
    };
    let mut all: Vec<String> = lines[..closing].to_vec();
    all.push(field);
    all.extend_from_slice(&lines[closing..]);
    all.join(newline) + trailing_newline(source)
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

/// The index of the line closing the frontmatter, when the first line is
/// `---`.
fn closing_line(lines: &[String]) -> Option<usize> {
    if lines.first()?.trim() != "---" {
        return None;
    }
    (1..lines.len()).find(|&i| lines[i].trim() == "---")
}

fn newline_of(source: &str) -> &'static str {
    if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

fn trailing_newline(source: &str) -> &'static str {
    if source.ends_with("\r\n") {
        "\r\n"
    } else if source.ends_with('\n') {
        "\n"
    } else {
        ""
    }
}

/// Lines without their line breaks; a final line break adds no empty line.
fn split_lines(source: &str) -> Vec<String> {
    let mut lines: Vec<String> = source
        .split_inclusive('\n')
        .map(|line| match line.strip_suffix('\n') {
            Some(line) => line.strip_suffix('\r').unwrap_or(line).to_owned(),
            None => line.to_owned(),
        })
        .collect();
    if lines.is_empty() && !source.is_empty() {
        lines.push(String::new());
    }
    lines
}
