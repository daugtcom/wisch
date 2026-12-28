//! A document's frontmatter and body. Mirrors the retired TypeScript core:
//! `parse.ts` (here `parse`), `validate.ts` and `record.ts`.
mod record;
mod validate;
mod yaml_errors;

pub use record::record;
#[cfg(target_arch = "wasm32")]
pub(crate) use record::try_record;
pub(crate) use yaml_errors::syntax;

use crate::{array, error, text};
use frontmatter::{Error, mapping, region};
use serde_json::{Value, json};

/// Split and check a document. Returns
/// `{data, settings, diagnostics, body, bodyStartLine, label}`:
/// frontmatter fields, the reserved fields as settings, problems, the body
/// after the frontmatter, the body's first line, and a name for the
/// document (title, first heading or file name).
pub fn parse(source: &str, file: &str) -> Value {
    let mut problems = Vec::new();
    let split = split(source, &mut problems);
    let settings = validate::reserved_fields(&split.data, &mut problems);
    for problem in &mut problems {
        problem["path"] = json!(file);
    }
    let label = label(&settings, split.body, file);
    json!({
        "data": split.data,
        "settings": settings,
        "diagnostics": problems,
        "body": split.body,
        "bodyStartLine": split.body_line,
        "label": label
    })
}

struct Split<'a> {
    data: Value,
    body: &'a str,
    body_line: usize,
}

/// Separate the frontmatter from the body and read its fields.
fn split<'a>(source: &'a str, problems: &mut Vec<Value>) -> Split<'a> {
    // A byte order mark is never part of the body.
    let mut split = Split {
        data: json!({}),
        body: source.strip_prefix('\u{feff}').unwrap_or(source),
        body_line: 1,
    };
    match region(source) {
        Ok(Some(found)) => {
            split.body = &source[found.body..];
            split.body_line = found.body_line;
            match mapping(&source[found.start..found.end]) {
                Ok(data) => split.data = data,
                Err(err) => problems.push(yaml_problem(&source[found.start..found.end], err)),
            }
        }
        Ok(None) => {}
        Err(_) => {
            let mut problem = error(
                "missing-closing-frontmatter",
                "Frontmatter opened with \"---\" but no closing \"---\" found.",
            );
            problem["line"] = json!(1);
            problems.push(problem);
        }
    }
    split
}

/// A frontmatter that is not a mapping, or not valid YAML. Lines count from
/// the opening `---`.
fn yaml_problem(yaml: &str, err: Error) -> Value {
    let (mut problem, line) = if matches!(err, Error::NotMapping) {
        let message = "Frontmatter must be a mapping of fields, such as `title: Offer`.";
        (error("frontmatter-not-mapping", message), 2)
    } else {
        let (message, line) = syntax(yaml, err);
        (error("malformed-yaml", &message), line + 1)
    };
    problem["line"] = json!(line);
    problem
}

/// The title, else the first heading, else the file name without `.md`.
fn label<'a>(settings: &'a Value, body: &'a str, file: &'a str) -> &'a str {
    let title = text(&settings["title"]).trim();
    if !title.is_empty() {
        return title;
    }
    first_heading(body).unwrap_or_else(|| {
        if file.to_ascii_lowercase().ends_with(".md") {
            &file[..file.len() - 3]
        } else {
            file
        }
    })
}

/// The text of the first ATX heading (`# Title`) outside code fences.
fn first_heading(body: &str) -> Option<&str> {
    let mut in_code = false;
    for line in body.lines().map(str::trim) {
        if line.starts_with("```") {
            in_code = !in_code;
        }
        let rest = line.trim_start_matches('#');
        let level = line.len() - rest.len();
        if !in_code && (1..=6).contains(&level) && rest.starts_with(char::is_whitespace) {
            return Some(rest.trim());
        }
    }
    None
}

/// Whether a parsed document has problems.
fn has_problems(parsed: &Value) -> bool {
    !array(&parsed["diagnostics"]).is_empty()
}
