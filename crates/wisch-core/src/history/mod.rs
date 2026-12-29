//! Document history in `.wisch/history/` (docs/spec/history.md and
//! history-format.md). Used by the web app through src/core-wasm/history.ts.
//!
//! This file, `retention.rs` and `time.rs` only use filekit, `serde_json`
//! and the shared sort order, so they can move into filekit if a second
//! tool needs history. `compare.rs` and `restore.rs` know about Wisch
//! documents and stay here.
//!
//! Every change writes in an order that keeps the history readable if it
//! stops halfway: an entry's file before the manifest that lists it, the
//! manifest before the index that points to it, and when pruning the
//! manifest before the files it no longer lists. A crash leaves at most an
//! unlisted file behind, never a listed entry without its file.
mod compare;
mod restore;
mod retention;
mod supplied;
mod time;
mod versions;
mod word_diff;

pub use compare::{
    CompareResult, FieldChange, FieldChangeKind, Target, TextChange, TextChangeKind,
    compare_entries, compare_sources, latest_sent_entry,
};
pub use restore::{RestoreError, Restored, restore_entry, restore_field, restore_text_changes};
pub use retention::{
    KEEP_ALL_MS, KEEP_DAILY_UNTIL_MS, iso_week_key, select_entries_to_keep, utc_day_key,
};
pub use supplied::{Step, with_files};
pub use time::Timestamp;
pub use versions::{
    ChangelogEntry, changelog, changelog_markdown, find_version, is_version, next_version_name,
};

use crate::storage::{self, Error as StorageError, Storage, Tag};
use filekit::Change;
use serde_json::{Map, Value, json};

/// Every history folder and metadata file lives below this path.
pub const HISTORY_ROOT: &str = ".wisch/history";
/// Maps current document paths to their history folder ids.
pub const HISTORY_INDEX_PATH: &str = ".wisch/history/index.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Created,
    AgentEdit,
    Export,
    Idle,
    Named,
    Sent,
}

impl Kind {
    pub const ALL: [Kind; 6] = [
        Kind::Created,
        Kind::AgentEdit,
        Kind::Export,
        Kind::Idle,
        Kind::Named,
        Kind::Sent,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Kind::Created => "created",
            Kind::AgentEdit => "agent-edit",
            Kind::Export => "export",
            Kind::Idle => "idle",
            Kind::Named => "named",
            Kind::Sent => "sent",
        }
    }

    pub fn from_name(name: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|kind| kind.name() == name)
    }

    /// Automatic entries are skipped when nothing changed and are thinned
    /// out by retention; `named` and `sent` entries are kept forever.
    pub fn is_automatic(self) -> bool {
        !matches!(self, Kind::Named | Kind::Sent)
    }
}

/// One snapshot of a document's exact source.
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub id: String,
    /// ISO 8601 timestamp in UTC.
    pub created_at: String,
    pub kind: Kind,
    /// The name of a `named` version (or a legacy `sent` entry).
    pub name: Option<String>,
    /// An optional note on a saved version, for example "Sent to Stadt Wien".
    pub note: Option<String>,
    /// File name inside the document's history folder.
    pub file: String,
}

impl Entry {
    /// The entry as stored in `entries.json` and returned to agents.
    pub fn to_json(&self) -> Value {
        let mut object = Map::new();
        object.insert("id".into(), json!(self.id));
        object.insert("createdAt".into(), json!(self.created_at));
        object.insert("kind".into(), json!(self.kind.name()));
        if let Some(name) = &self.name {
            object.insert("name".into(), json!(name));
        }
        if let Some(note) = &self.note {
            object.insert("note".into(), json!(note));
        }
        object.insert("file".into(), json!(self.file));
        Value::Object(object)
    }
}

/// What to record.
#[derive(Clone, Debug)]
pub struct Record<'a> {
    pub kind: Kind,
    pub name: Option<&'a str>,
    pub note: Option<&'a str>,
    pub now: Timestamp,
}

impl Record<'_> {
    /// An entry without a name or note.
    pub fn new(kind: Kind, now: Timestamp) -> Record<'static> {
        Record {
            kind,
            name: None,
            note: None,
            now,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Storage(#[from] StorageError),
    /// An index or manifest that is not what Wisch writes. The TypeScript
    /// core throws for these.
    #[error("{0}")]
    Corrupt(String),
}

pub type Result<T> = std::result::Result<T, Error>;

fn corrupt<T>(message: String) -> Result<T> {
    Err(Error::Corrupt(message))
}

fn not_found<T>(path: &str) -> Result<T> {
    Err(Error::Storage(StorageError::NotFound(path.into())))
}

/// Record one snapshot of a document's source. Returns `None` when an
/// automatic entry is skipped because the source equals the latest entry.
pub async fn record_entry(
    storage: &impl Storage,
    document_path: &str,
    source: &str,
    record: &Record<'_>,
) -> Result<Option<Entry>> {
    let (entry, changes) = plan_entry(storage, document_path, source, record).await?;
    for change in changes {
        change.write(storage).await?;
    }
    Ok(entry)
}

/// The caller checks the document tag and commits these together, with
/// the document (if replacing it) last.
pub(crate) async fn plan_entry(
    storage: &impl Storage,
    document_path: &str,
    source: &str,
    record: &Record<'_>,
) -> Result<(Option<Entry>, Vec<Change>)> {
    let mut changes = Vec::new();
    let path = storage::normalize(document_path)?;
    let index = load_index(storage).await?;
    let existing_folder = index.folder(&path).map(str::to_owned);
    let folder = existing_folder
        .clone()
        .unwrap_or_else(|| next_folder_id(&path, &index.map));

    let manifest = load_manifest(storage, &folder).await?;
    if record.kind.is_automatic()
        && latest_has_source(storage, &folder, &manifest.entries, source).await?
    {
        // An earlier record may have stopped before writing the index;
        // link the folder now so its entries are listed again.
        if existing_folder.is_none() {
            let mut map = index.map;
            map.push((path, folder));
            changes.push(index_change(map, index.tag));
        }
        return Ok((None, changes));
    }

    let created_at = record.now.to_iso();
    let id = next_entry_id(&created_at, record.kind, &manifest.entries);
    let entry = Entry {
        file: format!("{id}.md"),
        id,
        created_at,
        kind: record.kind,
        name: record.name.map(str::to_owned),
        note: record.note.map(str::to_owned),
    };

    // The entry file first: until the manifest lists it, it is invisible.
    let file = entry_path(&folder, &entry.file);
    changes.push(Change {
        path: file,
        bytes: source.as_bytes().to_vec(),
        base: None,
    });
    let mut entries = manifest.entries;
    entries.push(entry.clone());
    changes.push(manifest_change(&folder, &entries, manifest.tag));
    if existing_folder.is_none() {
        let mut map = index.map;
        map.push((path, folder));
        changes.push(index_change(map, index.tag));
    }
    Ok((Some(entry), changes))
}

/// Whether the newest entry holds exactly `source`. A missing file counts
/// as different, so a new entry is recorded.
async fn latest_has_source(
    storage: &impl Storage,
    folder: &str,
    entries: &[Entry],
    source: &str,
) -> Result<bool> {
    let Some(latest) = newest_first(entries).into_iter().next() else {
        return Ok(false);
    };
    match storage.read(&entry_path(folder, &latest.file)).await {
        Ok(file) => Ok(file.bytes == source.as_bytes()),
        Err(StorageError::NotFound(_)) => Ok(false),
        Err(error) => Err(error.into()),
    }
}

/// A document's entries, newest first.
pub async fn list_entries(storage: &impl Storage, document_path: &str) -> Result<Vec<Entry>> {
    let path = storage::normalize(document_path)?;
    let index = load_index(storage).await?;
    let Some(folder) = index.folder(&path) else {
        return Ok(Vec::new());
    };
    let manifest = load_manifest(storage, folder).await?;
    Ok(newest_first(&manifest.entries))
}

/// The exact source stored in one entry.
pub async fn read_entry(
    storage: &impl Storage,
    document_path: &str,
    entry_id: &str,
) -> Result<String> {
    let file = entry_location(storage, document_path, entry_id).await?;
    Ok(storage::read_text_keeping_bom(storage, &file).await?.text)
}

/// The path of the file that holds one entry.
pub async fn entry_location(
    storage: &impl Storage,
    document_path: &str,
    entry_id: &str,
) -> Result<String> {
    let path = storage::normalize(document_path)?;
    let index = load_index(storage).await?;
    let Some(folder) = index.folder(&path) else {
        return not_found(&path);
    };
    let manifest = load_manifest(storage, folder).await?;
    let Some(entry) = manifest.entries.iter().find(|e| e.id == entry_id) else {
        return not_found(&path);
    };
    Ok(entry_path(folder, &entry.file))
}

/// Point a document's history at its new path. Entries stay where they
/// are; only `index.json` changes. Returns whether `from` had history.
pub async fn rename_document_history(storage: &impl Storage, from: &str, to: &str) -> Result<bool> {
    let from = storage::normalize(from)?;
    let to = storage::normalize(to)?;
    let index = load_index(storage).await?;
    let Some(folder) = index.folder(&from).map(str::to_owned) else {
        return Ok(false);
    };
    if from == to {
        return Ok(true);
    }
    let mut map: Vec<(String, String)> = index
        .map
        .into_iter()
        .filter(|(path, _)| *path != from && *path != to)
        .collect();
    map.push((to, folder));
    write_index(storage, map, index.tag.as_deref()).await?;
    Ok(true)
}

/// What pruning kept and removed, in manifest order.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Pruned {
    pub kept: Vec<Entry>,
    pub removed: Vec<Entry>,
}

/// Remove the automatic entries that retention drops at `now`.
pub async fn prune_entries(
    storage: &impl Storage,
    document_path: &str,
    now: Timestamp,
) -> Result<Pruned> {
    let path = storage::normalize(document_path)?;
    let index = load_index(storage).await?;
    let Some(folder) = index.folder(&path) else {
        return Ok(Pruned::default());
    };
    let manifest = load_manifest(storage, folder).await?;
    let kept = select_entries_to_keep(&manifest.entries, now);
    let removed: Vec<Entry> = manifest
        .entries
        .iter()
        .filter(|entry| !kept.iter().any(|k| k.id == entry.id))
        .cloned()
        .collect();
    if removed.is_empty() {
        return Ok(Pruned { kept, removed });
    }
    // The manifest first, so no listed entry ever loses its file.
    write_manifest(storage, folder, &kept, manifest.tag.as_deref()).await?;
    for entry in &removed {
        match storage.delete(&entry_path(folder, &entry.file), None).await {
            Ok(()) | Err(StorageError::NotFound(_)) => {}
            Err(error) => return Err(error.into()),
        }
    }
    Ok(Pruned { kept, removed })
}

/// `index.json`: document paths and their folders, in file order.
struct Index {
    map: Vec<(String, String)>,
    tag: Option<Tag>,
}

impl Index {
    fn folder(&self, path: &str) -> Option<&str> {
        self.map
            .iter()
            .find(|(document, _)| document == path)
            .map(|(_, folder)| folder.as_str())
    }
}

struct Manifest {
    entries: Vec<Entry>,
    tag: Option<Tag>,
}

async fn load_index(storage: &impl Storage) -> Result<Index> {
    let Some(file) = storage::read_optional(storage, HISTORY_INDEX_PATH).await? else {
        return Ok(Index {
            map: Vec::new(),
            tag: None,
        });
    };
    let Ok(Value::Object(object)) = serde_json::from_str::<Value>(&file.text) else {
        return corrupt(format!(
            "{HISTORY_INDEX_PATH} must contain a JSON object mapping document paths to history folders."
        ));
    };
    let mut map = Vec::new();
    for (path, folder) in object {
        let folder = match folder.as_str() {
            Some(folder) if !folder.is_empty() => folder,
            _ => {
                return corrupt(format!(
                    "{HISTORY_INDEX_PATH} has an invalid folder for {path}."
                ));
            }
        };
        if !is_safe_segment(folder) {
            return corrupt(format!(
                "{HISTORY_INDEX_PATH} has an invalid folder {folder} for {path}."
            ));
        }
        map.push((path, folder.to_owned()));
    }
    Ok(Index {
        map,
        tag: Some(file.tag),
    })
}

/// Keys sorted like the TypeScript core, two-space indent, final newline.
async fn write_index(
    storage: &impl Storage,
    map: Vec<(String, String)>,
    tag: Option<&str>,
) -> Result<()> {
    index_change(map, tag.map(str::to_owned))
        .write(storage)
        .await?;
    Ok(())
}

fn index_change(mut map: Vec<(String, String)>, base: Option<Tag>) -> Change {
    map.sort_by(|a, b| crate::collation::compare(&a.0, &b.0));
    let object: Map<String, Value> = map
        .into_iter()
        .map(|(path, folder)| (path, json!(folder)))
        .collect();
    let text = pretty_json(&Value::Object(object));
    Change {
        path: HISTORY_INDEX_PATH.into(),
        bytes: text.into_bytes(),
        base,
    }
}

async fn load_manifest(storage: &impl Storage, folder: &str) -> Result<Manifest> {
    let path = manifest_path(folder);
    let Some(file) = storage::read_optional(storage, &path).await? else {
        return Ok(Manifest {
            entries: Vec::new(),
            tag: None,
        });
    };
    let Ok(Value::Array(items)) = serde_json::from_str::<Value>(&file.text) else {
        return corrupt(format!(
            "{path} must contain a JSON array of history entries."
        ));
    };
    let mut entries = Vec::new();
    for (index, item) in items.iter().enumerate() {
        entries.push(parse_entry(item, &path, index)?);
    }
    Ok(Manifest {
        entries,
        tag: Some(file.tag),
    })
}

async fn write_manifest(
    storage: &impl Storage,
    folder: &str,
    entries: &[Entry],
    tag: Option<&str>,
) -> Result<()> {
    manifest_change(folder, entries, tag.map(str::to_owned))
        .write(storage)
        .await?;
    Ok(())
}

fn manifest_change(folder: &str, entries: &[Entry], base: Option<Tag>) -> Change {
    let list = Value::Array(entries.iter().map(Entry::to_json).collect());
    let text = pretty_json(&list);
    Change {
        path: manifest_path(folder),
        bytes: text.into_bytes(),
        base,
    }
}

/// Like `JSON.stringify(value, null, 2)` plus a newline.
fn pretty_json(value: &Value) -> String {
    let text = serde_json::to_string_pretty(value).unwrap_or_default();
    format!("{text}\n")
}

fn parse_entry(value: &Value, path: &str, index: usize) -> Result<Entry> {
    if !value.is_object() {
        return corrupt(format!("{path} entry {index} is not an object."));
    }
    let field = |name: &str| value[name].as_str().map(str::to_owned);
    let kind = value["kind"].as_str().and_then(Kind::from_name);
    let (Some(id), Some(created_at), Some(kind), Some(file)) =
        (field("id"), field("createdAt"), kind, field("file"))
    else {
        return corrupt(format!("{path} entry {index} is missing required fields."));
    };
    // The file name is joined to a path: it must stay inside the folder.
    if !is_safe_segment(&file) {
        return corrupt(format!("{path} entry {index} has an unsafe file name."));
    }
    Ok(Entry {
        id,
        created_at,
        kind,
        name: field("name"),
        note: field("note"),
        file,
    })
}

/// One path segment of `A-Z a-z 0-9 . _ -`, and not `.` or `..`.
fn is_safe_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment != "."
        && segment != ".."
        && segment
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

fn manifest_path(folder: &str) -> String {
    format!("{HISTORY_ROOT}/{folder}/entries.json")
}

fn entry_path(folder: &str, file: &str) -> String {
    format!("{HISTORY_ROOT}/{folder}/{file}")
}

/// Newest first; entries with the same time keep their insertion order
/// reversed, so the later one comes first.
fn newest_first(entries: &[Entry]) -> Vec<Entry> {
    let mut indexed: Vec<(usize, &Entry)> = entries.iter().enumerate().collect();
    indexed.sort_by(|(ia, a), (ib, b)| {
        let ta = Timestamp::parse_iso(&a.created_at);
        let tb = Timestamp::parse_iso(&b.created_at);
        match (ta, tb) {
            (Some(ta), Some(tb)) if ta != tb => tb.cmp(&ta),
            _ => ib.cmp(ia),
        }
    });
    indexed
        .into_iter()
        .map(|(_, entry)| entry.clone())
        .collect()
}

/// `<slug>-<8 hex>` from the path where history starts, with `-2`, `-3`, …
/// when that folder is already used.
fn next_folder_id(path: &str, map: &[(String, String)]) -> String {
    let base = folder_id_for_path(path);
    let used = |id: &str| map.iter().any(|(_, folder)| folder == id);
    unique(&base, used)
}

fn unique(base: &str, used: impl Fn(&str) -> bool) -> String {
    if !used(base) {
        return base.to_owned();
    }
    (2..)
        .map(|suffix| format!("{base}-{suffix}"))
        .find(|candidate| !used(candidate))
        .unwrap_or_default()
}

fn folder_id_for_path(path: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let file = path.rsplit('/').next().unwrap_or("document");
    let stem = strip_md_suffix(file);
    let decomposed: String = stem.nfkd().collect();
    let slug = slug(&decomposed);
    // `slice(0, 40)` counts UTF-16 units; the slug is ASCII here.
    let slug: String = slug.chars().take(40).collect();
    let slug = if slug.is_empty() {
        "document".to_owned()
    } else {
        slug
    };
    format!("{slug}-{}", fnv1a(path))
}

fn strip_md_suffix(file: &str) -> &str {
    let len = file.len();
    if len >= 3 && file.is_char_boundary(len - 3) && file[len - 3..].eq_ignore_ascii_case(".md") {
        &file[..len - 3]
    } else {
        file
    }
}

/// Runs of characters outside `A-Z a-z 0-9 . _ -` become `-`, leading and
/// trailing `-` go, and the result is lowercase.
fn slug(text: &str) -> String {
    let mut slug = String::new();
    let mut in_run = false;
    for c in text.chars() {
        if c.is_ascii_alphanumeric() || "._-".contains(c) {
            slug.push(c);
            in_run = false;
        } else if !in_run {
            slug.push('-');
            in_run = true;
        }
    }
    slug.trim_matches('-').to_ascii_lowercase()
}

/// 32-bit FNV-1a over UTF-16 code units, as 8 hex digits.
fn fnv1a(text: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for unit in text.encode_utf16() {
        hash ^= unit as u32;
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{hash:08x}")
}

fn next_entry_id(created_at: &str, kind: Kind, entries: &[Entry]) -> String {
    // Colons are not allowed in Windows file names or safe in ZIP files.
    let base = format!("{}-{}", created_at.replace(':', "-"), kind.name());
    unique(&base, |id| entries.iter().any(|entry| entry.id == id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_ids_match_the_typescript_core() {
        // Values from the retired TypeScript core in Node 24.
        let cases = [
            ("bids/2026-12-stadt-wien/response.md", "response-eebf41f8"),
            ("Angebot Müller.MD", "angebot-mu-ller-25c0ccc2"),
            ("a/.md", "document-5b1e0004"),
            ("x/Ünïcödé — Straße 2.md", "u-ni-co-de-stra-e-2-e55b7dc6"),
            ("日本.md", "document-b67693b7"),
        ];
        for (path, id) in cases {
            assert_eq!(folder_id_for_path(path), id, "{path}");
        }
        let long = format!("ab/{}.md", "x".repeat(60));
        assert_eq!(
            folder_id_for_path(&long),
            format!("{}-8ea45b9a", "x".repeat(40))
        );
    }
}
