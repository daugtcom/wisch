//! Storage for a single tree of plain files. See the README for watch scheduling
//! and the guarantees of the native folder provider.

use std::collections::BTreeMap;
use std::io;

mod batch;
mod memory;
pub use batch::Change;
pub use memory::Memory;
#[cfg(feature = "folder")]
mod folder;
#[cfg(feature = "folder")]
pub use folder::{Folder, RootId};

pub type Result<T> = std::result::Result<T, Error>;
/// Opaque. Only compare tags for equality at the same path.
pub type Tag = String;

#[derive(Debug)]
pub enum Error {
    InvalidPath(String),
    NotFound(String),
    DirectoryNotEmpty(String),
    PermissionDenied,
    LockTimeout,
    Conflict { path: String, actual: Option<Tag> },
    PermissionLost,
    Io(io::Error),
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        if error.kind() == io::ErrorKind::PermissionDenied {
            Self::PermissionDenied
        } else {
            Self::Io(error)
        }
    }
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidPath(path) => write!(f, "invalid path: {path:?}"),
            Self::NotFound(path) => write!(f, "file not found: {path}"),
            Self::Conflict { path, .. } => write!(f, "conflict at {path}"),
            Self::PermissionLost => f.write_str("storage permission lost"),
            Self::PermissionDenied => f.write_str("permission denied for this entry"),
            Self::DirectoryNotEmpty(path) => write!(f, "directory not empty: {path}"),
            Self::LockTimeout => f.write_str("timed out waiting for another folder writer"),
            Self::Io(error) => error.fmt(f),
        }
    }
}
impl std::error::Error for Error {}

#[derive(Debug, PartialEq, Eq)]
pub enum Entry {
    Directory {
        path: String,
    },
    File {
        path: String,
        size: u64,
        tag: Tag,
    },
    /// The original OS path can contain bytes that are not UTF-8.
    Skipped {
        path: std::path::PathBuf,
        reason: io::ErrorKind,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct File {
    pub bytes: Vec<u8>,
    pub tag: Tag,
}

#[derive(Clone, Copy, Debug)]
pub enum Expected<'a> {
    Any,
    Absent,
    Tag(&'a str),
}

impl Expected<'_> {
    fn check(self, path: &str, actual: Option<&str>) -> Result<()> {
        let matches = match self {
            Self::Any => true,
            Self::Absent => actual.is_none(),
            Self::Tag(tag) => actual == Some(tag),
        };
        if matches {
            Ok(())
        } else {
            Err(Error::Conflict {
                path: path.into(),
                actual: actual.map(String::from),
            })
        }
    }
}

pub fn normalize(input: &str) -> Result<String> {
    let invalid = || Error::InvalidPath(input.into());
    if input.starts_with('/') || input.contains(['\\', '\0']) {
        return Err(invalid());
    }
    let mut parts = Vec::new();
    for part in input.split('/') {
        match part {
            "" | "." => (),
            ".." => {
                parts.pop().ok_or_else(invalid)?;
            }
            _ => parts.push(part),
        }
    }
    let path = parts.join("/");
    if path.is_empty() || matches!(path.as_bytes(), [b'a'..=b'z' | b'A'..=b'Z', b':', ..]) {
        return Err(invalid());
    }
    if path.split('/').any(is_temporary) {
        return Err(invalid());
    }
    #[cfg(windows)]
    check_creation(input, &path)?;
    Ok(path)
}

const TEMP: &str = ".filekit-tmp-";

fn is_temporary(name: &str) -> bool {
    name.to_ascii_lowercase()
        .strip_prefix(TEMP)
        .is_some_and(|id| id.len() == 32 && id.bytes().all(|c| c.is_ascii_hexdigit()))
}

fn check_creation(input: &str, path: &str) -> Result<()> {
    for part in path.split('/') {
        let stem = part
            .split('.')
            .next()
            .unwrap_or_default()
            .trim_end_matches(' ')
            .to_ascii_uppercase();
        let device = matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        ) || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|n| {
                matches!(
                    n,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        });
        if device
            || part.ends_with(['.', ' '])
            || part.encode_utf16().count() > 255
            || part.chars().any(|c| c < ' ' || "<>:\"|?*".contains(c))
        {
            return Err(Error::InvalidPath(input.into()));
        }
    }
    Ok(())
}

/// Futures deliberately need not be Send: browser handles live on one thread.
/// Native providers may perform blocking work on the calling thread.
#[allow(async_fn_in_trait)]
pub trait Storage {
    async fn list(&self) -> Result<Vec<Entry>>;
    async fn read(&self, path: &str) -> Result<File>;
    async fn read_limited(&self, path: &str, limit: usize) -> Result<File> {
        let file = self.read(path).await?;
        check_size(file.bytes.len() as u64, limit)?;
        Ok(file)
    }

    /// Check a source version, then apply related changes in order.
    /// Folder holds its writer lock through the checks, writes and undo.
    async fn commit(
        &self,
        path: &str,
        expected: Expected<'_>,
        changes: &[Change],
    ) -> Result<Option<Tag>> {
        batch::apply(self, path, expected, changes).await
    }
    async fn write(&self, path: &str, bytes: &[u8], expected: Expected<'_>) -> Result<Tag>;
    async fn delete(&self, path: &str, expected: Option<&str>) -> Result<()>;
    async fn mkdir(&self, path: &str) -> Result<()>;
    async fn delete_directory(&self, path: &str) -> Result<()>;

    async fn watch(&self) -> Result<Watch<Self>>
    where
        Self: Clone,
    {
        Ok(Watch {
            storage: self.clone(),
            previous: Some(snapshot(self.list().await?, &BTreeMap::new())),
        })
    }
}

fn check_size(size: u64, limit: usize) -> Result<()> {
    if size > limit as u64 {
        return Err(io::Error::new(
            io::ErrorKind::FileTooLarge,
            format!("file exceeds {limit} bytes"),
        )
        .into());
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
pub enum Event {
    Created { path: String, tag: Tag },
    Changed { path: String, tag: Tag },
    Deleted { path: String },
}

fn snapshot(entries: Vec<Entry>, previous: &BTreeMap<String, Tag>) -> BTreeMap<String, Tag> {
    let mut files = BTreeMap::new();
    for entry in entries {
        match entry {
            Entry::File { path, tag, .. } => {
                files.insert(path, tag);
            }
            Entry::Directory { .. } => (),
            Entry::Skipped { path, .. } => {
                // A failed scan is not evidence that a subtree disappeared.
                for (key, tag) in previous {
                    if std::path::Path::new(key).starts_with(&path) {
                        files.entry(key.clone()).or_insert_with(|| tag.clone());
                    }
                }
            }
        }
    }
    files
}

/// Independent subscription. Drop to unsubscribe.
pub struct Watch<S> {
    storage: S,
    previous: Option<BTreeMap<String, Tag>>,
}

impl<S: Storage> Watch<S> {
    /// Call on each hint or timer tick. An error ends the subscription.
    pub async fn poll(&mut self) -> Result<Vec<Event>> {
        let Some(previous) = &mut self.previous else {
            return Ok(Vec::new());
        };
        let current = match self.storage.list().await {
            Ok(entries) => snapshot(entries, previous),
            Err(error) => {
                self.previous = None;
                return Err(error);
            }
        };
        let mut events = Vec::new();
        for (path, tag) in &current {
            match previous.remove(path) {
                None => events.push(Event::Created {
                    path: path.clone(),
                    tag: tag.clone(),
                }),
                Some(old) if old != *tag => events.push(Event::Changed {
                    path: path.clone(),
                    tag: tag.clone(),
                }),
                _ => (),
            }
        }
        let deleted = std::mem::replace(previous, current);
        events.extend(deleted.into_keys().map(|path| Event::Deleted { path }));
        Ok(events)
    }
}
