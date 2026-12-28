//! Text helpers over the filekit `Storage` trait. Mirrors `readText` and
//! `writeText` in the retired TypeScript core
//!
//! Workspaces, history and agent commands use any `Storage`: a folder, the
//! in-memory store, or later browser storage. Every write passes the
//! version tag it expects, so a change made by someone else in the meantime
//! is reported as a conflict instead of being overwritten.
pub use filekit::{Entry, Error, Expected, Memory, Storage, Tag, normalize};

/// A file decoded as text, with its version tag.
#[derive(Clone, Debug, PartialEq)]
pub struct Text {
    pub text: String,
    pub tag: Tag,
}

/// Read a file as UTF-8 like `TextDecoder`: invalid bytes become U+FFFD and
/// a leading byte order mark is dropped.
pub async fn read_text(storage: &impl Storage, path: &str) -> Result<Text, Error> {
    let file = storage.read(path).await?;
    Ok(Text {
        text: decode(&file.bytes),
        tag: file.tag,
    })
}

/// Read a file as the web app's `readText` does: a leading byte order mark is
/// kept for Markdown files, so an edit can write it back, and dropped for
/// other files such as JSON.
pub async fn read_text_keeping_bom(storage: &impl Storage, path: &str) -> Result<Text, Error> {
    let file = storage.read(path).await?;
    let text = if path.to_ascii_lowercase().ends_with(".md") {
        decode_keeping_bom(&file.bytes)
    } else {
        decode(&file.bytes)
    };
    Ok(Text {
        text,
        tag: file.tag,
    })
}

/// Decode UTF-8 like `TextDecoder`: invalid bytes become U+FFFD and a
/// leading byte order mark is kept.
pub fn decode_keeping_bom(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

pub async fn write_text(
    storage: &impl Storage,
    path: &str,
    text: &str,
    expected: Expected<'_>,
) -> Result<Tag, Error> {
    storage.write(path, text.as_bytes(), expected).await
}

/// Read a file that may not exist yet.
pub async fn read_optional(storage: &impl Storage, path: &str) -> Result<Option<Text>, Error> {
    match read_text(storage, path).await {
        Ok(text) => Ok(Some(text)),
        Err(Error::NotFound(_)) => Ok(None),
        Err(error) => Err(error),
    }
}

pub fn decode(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    String::from_utf8_lossy(bytes).into_owned()
}

/// Expect `tag`, or that the file does not exist yet when `None`.
pub fn expect(tag: Option<&str>) -> Expected<'_> {
    match tag {
        Some(tag) => Expected::Tag(tag),
        None => Expected::Absent,
    }
}

/// The paths of all files, without directories or skipped entries.
pub fn file_paths(entries: &[Entry]) -> Vec<String> {
    entries
        .iter()
        .filter_map(|entry| match entry {
            Entry::File { path, .. } => Some(path.clone()),
            _ => None,
        })
        .collect()
}
