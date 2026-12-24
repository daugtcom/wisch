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

/// Set `template: <id>` in the frontmatter: replace an existing
/// `template:` line, or add one at the end of the frontmatter, or create a
/// frontmatter with only this field.
pub fn set_template_field(source: &str, template_id: &str) -> String {
    let newline = newline_of(source);
    let field = format!("template: {}", frontmatter::scalar(&json!(template_id)));
    let lines = split_lines(source);
    let Some(closing) = closing_line(&lines) else {
        let mut all = vec!["---".to_owned(), field, "---".to_owned()];
        all.extend(lines);
        return all.join(newline) + trailing_newline(source);
    };
    let mut fields: Vec<String> = lines[1..closing].to_vec();
    if fields.iter().any(|line| is_template_line(line)) {
        for line in fields.iter_mut().filter(|line| is_template_line(line)) {
            line.clone_from(&field);
        }
    } else {
        fields.push(field);
    }
    let mut all = vec![lines[0].clone()];
    all.extend(fields);
    all.extend_from_slice(&lines[closing..]);
    all.join(newline) + trailing_newline(source)
}

/// Remove `template:` lines from the frontmatter. Other bytes stay; the
/// body is never touched (the TypeScript core also drops body lines that
/// start with `template:`).
pub fn remove_template_field(source: &str) -> String {
    let lines = split_lines(source);
    let Some(closing) = closing_line(&lines) else {
        return source.to_owned();
    };
    let kept: Vec<&String> = lines
        .iter()
        .enumerate()
        .filter(|(i, line)| !(*i > 0 && *i < closing && is_template_line(line)))
        .map(|(_, line)| line)
        .collect();
    let joined: Vec<&str> = kept.iter().map(|l| l.as_str()).collect();
    joined.join(newline_of(source)) + trailing_newline(source)
}

fn is_template_line(line: &str) -> bool {
    line.trim().starts_with("template:")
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
