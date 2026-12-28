//! Read history from files the caller supplies. The web app reads its own
//! files, and its main-thread module has to answer synchronously: a read
//! that was not supplied ends the call with the path, and the caller calls
//! again with that file added.
use super::{Error, Result};
use filekit::{Entry, Error as StorageError, Expected, File, Storage, Tag};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::pin::pin;
use std::task::{Context, Poll, Waker};

#[derive(Debug, PartialEq)]
pub enum Step<T> {
    Done(T),
    /// Supply this file, or that it does not exist, and call again.
    Need(String),
}

pub struct Supplied<'a> {
    files: &'a BTreeMap<String, Option<String>>,
    needed: RefCell<Option<String>>,
}

/// Run a history read against `files`, where `None` is a missing file.
pub fn with_files<T>(
    files: &BTreeMap<String, Option<String>>,
    run: impl AsyncFnOnce(&Supplied<'_>) -> Result<T>,
) -> Result<Step<T>> {
    let storage = Supplied {
        files,
        needed: RefCell::new(None),
    };
    let result = {
        let mut future = pin!(run(&storage));
        // Every read here is ready at once, so one poll finishes the call.
        match future
            .as_mut()
            .poll(&mut Context::from_waker(Waker::noop()))
        {
            Poll::Ready(result) => result,
            Poll::Pending => Err(Error::Corrupt("history read did not finish".into())),
        }
    };
    match storage.needed.into_inner() {
        Some(path) => Ok(Step::Need(path)),
        None => result.map(Step::Done),
    }
}

fn read_only<T>() -> filekit::Result<T> {
    Err(std::io::Error::from(std::io::ErrorKind::Unsupported).into())
}

impl Storage for Supplied<'_> {
    async fn read(&self, path: &str) -> filekit::Result<File> {
        match self.files.get(path) {
            Some(Some(text)) => Ok(File {
                bytes: text.clone().into_bytes(),
                tag: Tag::new(),
            }),
            Some(None) => Err(StorageError::NotFound(path.into())),
            None => {
                self.needed.borrow_mut().get_or_insert_with(|| path.into());
                Err(StorageError::NotFound(path.into()))
            }
        }
    }
    async fn list(&self) -> filekit::Result<Vec<Entry>> {
        read_only()
    }
    async fn write(&self, _: &str, _: &[u8], _: Expected<'_>) -> filekit::Result<Tag> {
        read_only()
    }
    async fn delete(&self, _: &str, _: Option<&str>) -> filekit::Result<()> {
        read_only()
    }
    async fn mkdir(&self, _: &str) -> filekit::Result<()> {
        read_only()
    }
    async fn delete_directory(&self, _: &str) -> filekit::Result<()> {
        read_only()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::{entry_location, list_entries};

    #[test]
    fn asks_for_one_file_at_a_time() {
        let mut files = BTreeMap::new();
        let list = |files: &_| with_files(files, async |s| list_entries(s, "a.md").await);
        let need = |path: &str| Step::Need(path.to_owned());

        assert_eq!(list(&files).unwrap(), need(".wisch/history/index.json"));
        files.insert(
            ".wisch/history/index.json".into(),
            Some(r#"{"a.md":"a-1"}"#.into()),
        );
        assert_eq!(
            list(&files).unwrap(),
            need(".wisch/history/a-1/entries.json")
        );
        files.insert(
            ".wisch/history/a-1/entries.json".into(),
            Some(r#"[{"id":"x","createdAt":"2026-01-01T00:00:00.000Z","kind":"idle","file":"x.md"}]"#.into()),
        );
        let Step::Done(entries) = list(&files).unwrap() else {
            panic!("expected entries");
        };
        assert_eq!(entries.len(), 1);
        let file = with_files(&files, async |s| entry_location(s, "./a.md", "x").await);
        assert_eq!(
            file.unwrap(),
            Step::Done(".wisch/history/a-1/x.md".to_owned())
        );
    }

    #[test]
    fn keeps_missing_and_corrupt_files_apart() {
        let index = ".wisch/history/index.json".to_owned();
        let list = |text: Option<&str>| {
            let files = BTreeMap::from([(index.clone(), text.map(str::to_owned))]);
            with_files(&files, async |s| list_entries(s, "a.md").await)
        };
        assert_eq!(list(None).unwrap(), Step::Done(Vec::new()));
        assert!(matches!(list(Some("[]")), Err(Error::Corrupt(_))));
    }
}
