//! Storage for a single tree of plain files. See the README for watch scheduling
//! and the guarantees of the native folder provider.

use std::collections::BTreeMap;
use std::io;

mod memory;
pub use memory::Memory;
#[cfg(feature = "folder")]
mod folder;
#[cfg(feature = "folder")]
pub use folder::Folder;

pub type Result<T> = std::result::Result<T, Error>;
/// Opaque. Only compare tags for equality at the same path.
pub type Tag = String;

#[derive(Debug)]
pub enum Error {
    InvalidPath(String),
    NotFound(String),
    Conflict { path: String, actual: Option<Tag> },
    PermissionLost,
    Io(io::Error),
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        if error.kind() == io::ErrorKind::PermissionDenied {
            Self::PermissionLost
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
            Self::Io(error) => error.fmt(f),
        }
    }
}
impl std::error::Error for Error {}

#[derive(Debug, PartialEq, Eq)]
pub enum Entry {
    Directory { path: String },
    File { path: String, size: u64, tag: Tag },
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
    Ok(path)
}

/// Futures deliberately need not be Send: browser handles live on one thread.
/// Native providers may perform blocking work on the calling thread.
#[allow(async_fn_in_trait)]
pub trait Storage {
    async fn list(&self) -> Result<Vec<Entry>>;
    async fn read(&self, path: &str) -> Result<File>;
    async fn write(&self, path: &str, bytes: &[u8], expected: Expected<'_>) -> Result<Tag>;
    async fn delete(&self, path: &str, expected: Option<&str>) -> Result<()>;
    async fn mkdir(&self, path: &str) -> Result<()>;
    async fn delete_directory(&self, path: &str) -> Result<()>;

    async fn watch(&self) -> Result<Watch<'_, Self>>
    where
        Self: Sized,
    {
        Ok(Watch {
            storage: self,
            previous: Some(snapshot(self.list().await?)),
        })
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Event {
    Created { path: String, tag: Tag },
    Changed { path: String, tag: Tag },
    Deleted { path: String },
}

fn snapshot(entries: Vec<Entry>) -> BTreeMap<String, Tag> {
    entries
        .into_iter()
        .filter_map(|entry| match entry {
            Entry::File { path, tag, .. } => Some((path, tag)),
            Entry::Directory { .. } => None,
        })
        .collect()
}

/// Independent subscription. Drop to unsubscribe.
pub struct Watch<'a, S> {
    storage: &'a S,
    previous: Option<BTreeMap<String, Tag>>,
}

impl<S: Storage> Watch<'_, S> {
    /// Call on each hint or timer tick. An error ends the subscription.
    pub async fn poll(&mut self) -> Result<Vec<Event>> {
        let Some(previous) = &mut self.previous else {
            return Ok(Vec::new());
        };
        let current = match self.storage.list().await {
            Ok(entries) => snapshot(entries),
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
