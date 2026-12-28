//! Restore a whole entry, one field or selected text changes. Used by the
//! web app through src/core-wasm/history.ts.
//!
//! Restoring never deletes history: it writes the document and records a
//! named entry "Restored from …". Two deliberate differences protect text
//! the TypeScript core can lose:
//!
//! - Before overwriting, the current source is recorded as an automatic
//!   `idle` entry (skipped when it equals the latest entry), so text that
//!   was never in history survives a restore.
//! - Restoring text changes in a document without frontmatter replaces its
//!   body; the TypeScript core appends the restored body to the old text.
use super::compare::{Target, compare_entries};
use super::word_diff::Change;
use super::{Entry, Error, Kind, Record, Timestamp, list_entries, read_entry, record_entry};
use crate::agent_commands::AgentError;
use crate::agent_commands::edits::{self, first_error, is_index, parse_field_path, yaml_path};
use crate::document;
use crate::storage::{self, Error as StorageError, Expected, Storage, Tag};
use serde_json::Value;

#[derive(Debug, thiserror::Error)]
pub enum RestoreError {
    #[error(transparent)]
    History(#[from] Error),
    /// The document changed since `expected` was read; nothing was written.
    #[error("The document changed since it was read.")]
    Stale { path: String, current: Option<Tag> },
    #[error("{0}")]
    InvalidInput(String),
    #[error("{0}")]
    InvalidSource(String),
    #[error("{0}")]
    NotFound(String),
}

impl From<StorageError> for RestoreError {
    fn from(error: StorageError) -> Self {
        RestoreError::History(Error::Storage(error))
    }
}

impl From<AgentError> for RestoreError {
    fn from(error: AgentError) -> Self {
        let message = error.message.clone().unwrap_or_default();
        match error.code {
            crate::agent_commands::Code::InvalidInput => RestoreError::InvalidInput(message),
            crate::agent_commands::Code::NotFound => RestoreError::NotFound(message),
            _ => RestoreError::InvalidSource(message),
        }
    }
}

/// The restored source and the named entry that records it.
#[derive(Clone, Debug, PartialEq)]
pub struct Restored {
    pub source: String,
    pub entry: Entry,
}

/// The document as the user last saw it: `expected` is the version tag the
/// restore is based on, or `None` to use the current one.
struct Current {
    path: String,
    source: String,
    tag: Tag,
}

async fn read_current(
    storage: &impl Storage,
    document_path: &str,
) -> Result<Current, RestoreError> {
    let path = storage::normalize(document_path)?;
    let text = storage::read_text_keeping_bom(storage, &path).await?;
    Ok(Current {
        path,
        source: text.text,
        tag: text.tag,
    })
}

/// Restore the whole document from an entry.
pub async fn restore_entry(
    storage: &impl Storage,
    document_path: &str,
    entry_id: &str,
    expected: Option<&str>,
    now: Timestamp,
) -> Result<Restored, RestoreError> {
    let source = read_entry(storage, document_path, entry_id).await?;
    let current = read_current(storage, document_path).await?;
    commit(storage, &current, entry_id, source, expected, now).await
}

/// Restore one field (a dotted path) from an entry's frontmatter. A field
/// missing in the entry is removed. Comments and other fields stay.
pub async fn restore_field(
    storage: &impl Storage,
    document_path: &str,
    entry_id: &str,
    field: &str,
    expected: Option<&str>,
    now: Timestamp,
) -> Result<Restored, RestoreError> {
    let segments = parse_field_path(field)
        .map_err(|_| RestoreError::InvalidInput("Invalid field path.".into()))?;
    let entry_source = read_entry(storage, document_path, entry_id).await?;
    let current = read_current(storage, document_path).await?;
    let entry_parsed = document::parse(&entry_source, document_path);
    if first_error(&entry_parsed).is_some() {
        return Err(RestoreError::InvalidSource(
            "The history entry has invalid frontmatter.".into(),
        ));
    }
    let entry_data = entry_parsed["data"].clone();
    let old_value = find_at_path(&entry_data, &segments);
    let structural = old_value.is_none() || segments.iter().any(|s| is_index(s));
    let source = if structural {
        change_structure(
            &current.source,
            document_path,
            &segments,
            old_value.as_ref(),
        )?
    } else {
        let value = old_value.unwrap_or(Value::Null);
        edits::set_frontmatter_field(&current.source, document_path, field, &value)?
    };
    commit(storage, &current, entry_id, source, expected, now).await
}

/// Restore the selected chunks of the body diff between the entry and the
/// current source. Indexes refer to `compare_entries(.., Current(..))`.
pub async fn restore_text_changes(
    storage: &impl Storage,
    document_path: &str,
    entry_id: &str,
    selected: &[usize],
    expected: Option<&str>,
    now: Timestamp,
) -> Result<Restored, RestoreError> {
    let current = read_current(storage, document_path).await?;
    let diff = compare_entries(
        storage,
        document_path,
        entry_id,
        Target::Current(&current.source),
    )
    .await?;
    let mut body = String::new();
    for (index, change) in diff.text.iter().enumerate() {
        let chosen = selected.contains(&index);
        let keep = match change.kind {
            Change::Equal => true,
            // Text only the current version has: restoring removes it.
            Change::Added => !chosen,
            // Text only the entry has: restoring brings it back.
            Change::Removed => chosen,
        };
        if keep {
            body.push_str(&change.value);
        }
    }
    let parsed = document::parse(&current.source, document_path);
    let old_body = parsed["body"].as_str().unwrap_or_default();
    let frontmatter_end = current.source.len() - old_body.len();
    let source = format!("{}{body}", &current.source[..frontmatter_end]);
    commit(storage, &current, entry_id, source, expected, now).await
}

/// Record the current text, write the restored source if the document is
/// still at `expected`, then record the named "Restored from" entry.
async fn commit(
    storage: &impl Storage,
    current: &Current,
    entry_id: &str,
    source: String,
    expected: Option<&str>,
    now: Timestamp,
) -> Result<Restored, RestoreError> {
    let expected = expected.unwrap_or(&current.tag);
    if expected != current.tag {
        return Err(RestoreError::Stale {
            path: current.path.clone(),
            current: Some(current.tag.clone()),
        });
    }
    let entries = list_entries(storage, &current.path).await?;
    let Some(restored_from) = entries.iter().find(|e| e.id == entry_id) else {
        return Err(RestoreError::NotFound(format!(
            "No history entry {entry_id}."
        )));
    };
    let name = restored_name(&restored_from.created_at);
    record_entry(
        storage,
        &current.path,
        &current.source,
        &Record::new(Kind::Idle, now),
    )
    .await?;
    match storage::write_text(storage, &current.path, &source, Expected::Tag(expected)).await {
        Ok(_) => {}
        Err(StorageError::Conflict { actual, .. }) => {
            return Err(RestoreError::Stale {
                path: current.path.clone(),
                current: actual,
            });
        }
        Err(error) => return Err(error.into()),
    }
    let record = Record {
        name: Some(&name),
        ..Record::new(Kind::Named, now)
    };
    let entry = record_entry(storage, &current.path, &source, &record).await?;
    let entry = entry
        .ok_or_else(|| RestoreError::NotFound("The restored entry was not recorded.".into()))?;
    Ok(Restored { source, entry })
}

/// "Restored from 2026-12-19 09:30", in UTC.
fn restored_name(created_at: &str) -> String {
    let time = Timestamp::parse_iso(created_at).unwrap_or(Timestamp(0));
    let iso = time.to_iso();
    format!("Restored from {} {}", &iso[..10], &iso[11..16])
}

/// The value at a dotted path; list items by index.
fn find_at_path(data: &Value, segments: &[String]) -> Option<Value> {
    let mut current = data;
    for segment in segments {
        current = match current {
            Value::Array(items) if is_index(segment) => {
                items.get(segment.parse::<usize>().ok()?)?
            }
            Value::Object(fields) => fields.get(segment)?,
            _ => return None,
        };
    }
    Some(current.clone())
}

/// Set or remove a field in place with the `frontmatter` crate, keeping
/// comments and other fields. The TypeScript core rewrites the whole
/// frontmatter here.
fn change_structure(
    source: &str,
    file: &str,
    segments: &[String],
    value: Option<&Value>,
) -> Result<String, RestoreError> {
    let parsed = document::parse(source, file);
    if first_error(&parsed).is_some() {
        return Err(RestoreError::InvalidSource(
            "The current document has invalid frontmatter.".into(),
        ));
    }
    let path = yaml_path(&parsed["data"], segments);
    if value.is_none() && frontmatter::get(&parsed["data"], &path).is_none() {
        return Err(RestoreError::NotFound(
            "The field could not be restored.".into(),
        ));
    }
    let next = frontmatter::set(source, &path, value)
        .map_err(|_| RestoreError::NotFound("The field could not be restored.".into()))?;
    if first_error(&document::parse(&next, file)).is_some() {
        return Err(RestoreError::InvalidSource(
            "The restored field would make the document invalid.".into(),
        ));
    }
    Ok(next)
}
