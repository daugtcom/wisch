//! Compare two versions of a document.
//!
//! Changed frontmatter fields come first, by their deepest dotted path,
//! then a word-level diff of the bodies.
use super::word_diff::{self, Change};
use super::{Entry, Kind, Result, list_entries, read_entry};
use crate::document;
use crate::storage::Storage;
use serde_json::{Map, Value, json};

pub type TextChangeKind = Change;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FieldChangeKind {
    Added,
    Removed,
    Changed,
}

#[derive(Clone, Debug, PartialEq)]
pub struct FieldChange {
    /// Dotted path of a leaf value; list items use their index, `items.0.price`.
    pub path: String,
    pub kind: FieldChangeKind,
    pub before: Option<Value>,
    pub after: Option<Value>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TextChange {
    pub kind: TextChangeKind,
    pub value: String,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct CompareResult {
    pub fields: Vec<FieldChange>,
    pub text: Vec<TextChange>,
    /// Either version has broken frontmatter, so no fields were compared.
    pub fields_unavailable: bool,
}

impl CompareResult {
    /// The shape the TypeScript core returns.
    pub fn to_json(&self) -> Value {
        let fields: Vec<Value> = self.fields.iter().map(field_json).collect();
        let text: Vec<Value> = self
            .text
            .iter()
            .map(|change| json!({"kind": change_name(change.kind), "value": change.value}))
            .collect();
        let mut result = json!({"fields": fields, "text": text});
        if self.fields_unavailable {
            result["fieldsUnavailable"] = json!(true);
        }
        result
    }
}

fn change_name(kind: Change) -> &'static str {
    match kind {
        Change::Equal => "equal",
        Change::Added => "added",
        Change::Removed => "removed",
    }
}

fn field_json(change: &FieldChange) -> Value {
    let kind = match change.kind {
        FieldChangeKind::Added => "added",
        FieldChangeKind::Removed => "removed",
        FieldChangeKind::Changed => "changed",
    };
    let mut object = Map::new();
    object.insert("path".into(), json!(change.path));
    object.insert("kind".into(), json!(kind));
    if let Some(before) = &change.before {
        object.insert("before".into(), before.clone());
    }
    if let Some(after) = &change.after {
        object.insert("after".into(), after.clone());
    }
    Value::Object(object)
}

/// Compare two full sources. `file` names the document in parse problems.
pub fn compare_sources(before: &str, after: &str, file: &str) -> CompareResult {
    let before = document::parse(before, file);
    let after = document::parse(after, file);
    let body = |doc: &Value| doc["body"].as_str().unwrap_or_default().to_owned();
    let text = word_diff::diff_words_with_space(&body(&before), &body(&after))
        .into_iter()
        .map(|(kind, value)| TextChange { kind, value })
        .collect();
    if has_broken_frontmatter(&before) || has_broken_frontmatter(&after) {
        return CompareResult {
            fields: Vec::new(),
            text,
            fields_unavailable: true,
        };
    }
    CompareResult {
        fields: compare_fields(&before["data"], &after["data"]),
        text,
        fields_unavailable: false,
    }
}

fn has_broken_frontmatter(parsed: &Value) -> bool {
    const BROKEN: [&str; 3] = [
        "malformed-yaml",
        "frontmatter-not-mapping",
        "missing-closing-frontmatter",
    ];
    let problems = parsed["diagnostics"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    problems.iter().any(|d| {
        d["severity"] == "error" && BROKEN.contains(&d["code"].as_str().unwrap_or_default())
    })
}

fn compare_fields(before: &Value, after: &Value) -> Vec<FieldChange> {
    let mut old = Vec::new();
    let mut new = Vec::new();
    flatten(before, "", &mut old);
    flatten(after, "", &mut new);
    let find = |list: &[(String, Value)], path: &str| {
        list.iter().find(|(p, _)| p == path).map(|(_, v)| v.clone())
    };
    // Paths in first-seen order, like a JavaScript `Set`; sorted below.
    let mut paths: Vec<String> = Vec::new();
    for (path, _) in old.iter().chain(&new) {
        if !paths.contains(path) {
            paths.push(path.clone());
        }
    }
    let mut changes = Vec::new();
    for path in paths {
        let (before, after) = (find(&old, &path), find(&new, &path));
        let kind = match (&before, &after) {
            (None, _) => FieldChangeKind::Added,
            (_, None) => FieldChangeKind::Removed,
            (Some(b), Some(a)) if !same_leaf(b, a) => FieldChangeKind::Changed,
            _ => continue,
        };
        changes.push(FieldChange {
            path,
            kind,
            before,
            after,
        });
    }
    changes.sort_by(|a, b| crate::collation::compare(&a.path, &b.path));
    changes
}

/// Leaf values with dotted paths. Objects and lists recurse; empty ones
/// have no leaves.
fn flatten(value: &Value, path: &str, out: &mut Vec<(String, Value)>) {
    let child = |key: &str| {
        if path.is_empty() {
            key.to_owned()
        } else {
            format!("{path}.{key}")
        }
    };
    match value {
        Value::Object(fields) => {
            for (key, value) in fields {
                flatten(value, &child(key), out);
            }
        }
        Value::Array(items) => {
            for (i, item) in items.iter().enumerate() {
                flatten(item, &child(&i.to_string()), out);
            }
        }
        _ if !path.is_empty() => out.push((path.to_owned(), value.clone())),
        _ => {}
    }
}

/// JavaScript `===`: numbers compare by value, so `1.0` equals `1`.
fn same_leaf(a: &Value, b: &Value) -> bool {
    match (a.as_f64(), b.as_f64()) {
        (Some(x), Some(y)) if a.is_number() && b.is_number() => x == y,
        _ => a == b,
    }
}

/// What to compare an entry with.
pub enum Target<'a> {
    Entry(&'a str),
    /// The current source, such as the editor text.
    Current(&'a str),
}

/// Compare entry `from` with another entry or the current source.
pub async fn compare_entries(
    storage: &impl Storage,
    document_path: &str,
    from: &str,
    to: Target<'_>,
) -> Result<CompareResult> {
    let before = read_entry(storage, document_path, from).await?;
    let after = match to {
        Target::Entry(id) => read_entry(storage, document_path, id).await?,
        Target::Current(source) => source.to_owned(),
    };
    Ok(compare_sources(&before, &after, document_path))
}

/// The newest legacy `sent` entry. Saved versions use `latest_version_entry` in `versions.rs`.
pub async fn latest_sent_entry(storage: &impl Storage, document_path: &str) -> Option<Entry> {
    let entries = list_entries(storage, document_path).await.ok()?;
    entries.into_iter().find(|entry| entry.kind == Kind::Sent)
}
