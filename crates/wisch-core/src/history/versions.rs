//! Saved versions: the numbered milestones of one document, and the
//! changelog generated from their differences.
//!
//! A version is a `named` history entry; legacy `sent` entries are treated as
//! versions too so old workspaces keep working. Automatic entries (created,
//! agent edits, exports, idle saves) are not versions.
use super::compare::{CompareResult, FieldChange, FieldChangeKind, compare_sources};
use super::{Entry, Kind, Result, list_entries, read_entry};
use crate::storage::Storage;
use serde_json::{Map, Value, json};

/// Whether this entry is a saved version (named, or a legacy sent entry).
pub fn is_version(entry: &Entry) -> bool {
    matches!(entry.kind, Kind::Named | Kind::Sent)
}

/// The next simple version name: `v1`, `v2`, ... Highest existing `vN` and
/// the number of saved versions both count, so adding or renaming custom
/// names never reuses a number.
pub fn next_version_name(entries: &[Entry]) -> String {
    let versions: Vec<&Entry> = entries.iter().filter(|entry| is_version(entry)).collect();
    let highest = versions
        .iter()
        .filter_map(|entry| entry.name.as_deref())
        .filter_map(numeric_version)
        .max()
        .unwrap_or(0);
    let next = highest.max(versions.len() as u32) + 1;
    format!("v{next}")
}

fn numeric_version(name: &str) -> Option<u32> {
    let trimmed = name.trim();
    let rest = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))?;
    if rest.is_empty() || !rest.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    rest.parse().ok()
}

/// Find a saved version by entry id or by its name. Exact id wins, then an
/// exact name, then a case-insensitive name.
pub fn find_version<'a>(entries: &'a [Entry], selector: &str) -> Option<&'a Entry> {
    let selector = selector.trim();
    let versions = || entries.iter().filter(|entry| is_version(entry));
    versions()
        .clone()
        .find(|entry| entry.id == selector)
        .or_else(|| {
            versions()
                .clone()
                .find(|entry| entry.name.as_deref() == Some(selector))
        })
        .or_else(|| {
            versions().find(|entry| {
                entry
                    .name
                    .as_deref()
                    .is_some_and(|name| name.eq_ignore_ascii_case(selector))
            })
        })
}

/// One saved version in the generated changelog. `fields` and the word
/// counts describe the change from the previous saved version; the first
/// version has `initial: true` and no changes.
#[derive(Clone, Debug, PartialEq)]
pub struct ChangelogEntry {
    pub id: String,
    pub name: String,
    pub note: Option<String>,
    pub created_at: String,
    pub kind: Kind,
    pub initial: bool,
    pub fields: Vec<FieldChange>,
    pub fields_unavailable: bool,
    pub text_added: usize,
    pub text_removed: usize,
}

impl ChangelogEntry {
    pub fn to_json(&self) -> Value {
        let fields: Vec<Value> = self
            .fields
            .iter()
            .map(|field| {
                let kind = match field.kind {
                    FieldChangeKind::Added => "added",
                    FieldChangeKind::Removed => "removed",
                    FieldChangeKind::Changed => "changed",
                };
                let mut object = Map::new();
                object.insert("path".into(), json!(field.path));
                object.insert("kind".into(), json!(kind));
                if let Some(before) = &field.before {
                    object.insert("before".into(), before.clone());
                }
                if let Some(after) = &field.after {
                    object.insert("after".into(), after.clone());
                }
                Value::Object(object)
            })
            .collect();
        let mut object = Map::new();
        object.insert("id".into(), json!(self.id));
        object.insert("name".into(), json!(self.name));
        if let Some(note) = &self.note {
            object.insert("note".into(), json!(note));
        }
        object.insert("createdAt".into(), json!(self.created_at));
        object.insert("kind".into(), json!(self.kind.name()));
        object.insert("initial".into(), json!(self.initial));
        object.insert("fields".into(), Value::Array(fields));
        object.insert("fieldsUnavailable".into(), json!(self.fields_unavailable));
        object.insert("textAdded".into(), json!(self.text_added));
        object.insert("textRemoved".into(), json!(self.text_removed));
        Value::Object(object)
    }
}

/// Build the changelog of a document's saved versions, oldest first.
pub async fn changelog(storage: &impl Storage, document_path: &str) -> Result<Vec<ChangelogEntry>> {
    let entries = list_entries(storage, document_path).await?;
    let mut versions: Vec<Entry> = entries.into_iter().filter(is_version).collect();
    // `list_entries` is newest first; oldest first makes the diff read as a
    // changelog. Equal timestamps keep their manifest order.
    versions.reverse();
    let mut result = Vec::with_capacity(versions.len());
    let mut previous: Option<String> = None;
    for (index, entry) in versions.into_iter().enumerate() {
        let source = read_entry(storage, document_path, &entry.id).await?;
        let (fields, fields_unavailable, text_added, text_removed) = match &previous {
            Some(before) => {
                let compared = compare_sources(before, &source, document_path);
                word_counts(&compared)
            }
            None => (Vec::new(), false, 0, 0),
        };
        let name = entry
            .name
            .clone()
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| format!("Version {}", index + 1));
        result.push(ChangelogEntry {
            id: entry.id,
            name,
            note: entry.note,
            created_at: entry.created_at,
            kind: entry.kind,
            initial: index == 0,
            fields,
            fields_unavailable,
            text_added,
            text_removed,
        });
        previous = Some(source);
    }
    Ok(result)
}

fn word_counts(compared: &CompareResult) -> (Vec<FieldChange>, bool, usize, usize) {
    use super::word_diff::Change;
    let mut added = 0;
    let mut removed = 0;
    for change in &compared.text {
        let words = change.value.split_whitespace().count();
        match change.kind {
            Change::Added => added += words,
            Change::Removed => removed += words,
            Change::Equal => {}
        }
    }
    (
        compared.fields.clone(),
        compared.fields_unavailable,
        added,
        removed,
    )
}

/// A plain Markdown changelog of saved versions, generated deterministically
/// from the diffs. Notes written by the user appear under their version.
pub fn changelog_markdown(document_path: &str, versions: &[ChangelogEntry]) -> String {
    let mut out = format!("# Changelog: {document_path}\n");
    if versions.is_empty() {
        out.push_str("\nNo versions saved yet.\n");
        return out;
    }
    for version in versions {
        let date: String = version.created_at.chars().take(10).collect();
        out.push_str(&format!("\n## {} ({date})\n\n", version.name));
        if let Some(note) = &version.note {
            out.push_str(&format!("Note: {note}\n\n"));
        }
        if version.initial {
            out.push_str("Initial version.\n");
            continue;
        }
        let mut wrote = false;
        if version.fields_unavailable {
            out.push_str("Frontmatter could not be compared.\n");
            wrote = true;
        }
        for field in &version.fields {
            let value = |value: &Option<Value>| {
                value.as_ref().map(compact).unwrap_or_else(|| "null".into())
            };
            let line = match field.kind {
                FieldChangeKind::Added => {
                    format!("- `{}` added: {}", field.path, value(&field.after))
                }
                FieldChangeKind::Removed => {
                    format!("- `{}` removed: {}", field.path, value(&field.before))
                }
                FieldChangeKind::Changed => format!(
                    "- `{}`: {} -> {}",
                    field.path,
                    value(&field.before),
                    value(&field.after)
                ),
            };
            out.push_str(&line);
            out.push('\n');
            wrote = true;
        }
        if version.text_added > 0 || version.text_removed > 0 {
            out.push_str(&format!(
                "- Text: +{} / -{} words\n",
                version.text_added, version.text_removed
            ));
            wrote = true;
        }
        if !wrote {
            out.push_str("No changes.\n");
        }
    }
    out
}

fn compact(value: &Value) -> String {
    serde_json::to_string(value).unwrap_or_default()
}
