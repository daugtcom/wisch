//! Storage over files the caller supplies, planning writes for the caller to
//! run. The main-thread module cannot await the browser's storage provider
//! during a synchronous export, and a promise owned by an async export could
//! be left pending forever by a trap. Instead, an operation runs here against
//! the files read so far: a read of a file not supplied yet ends the pass
//! with `missing`, and writes and deletes are recorded as `Action`s while
//! their effect is simulated so that later reads in the same operation see
//! them. The caller then runs the actions in order and calls again with the
//! failed read supplied.
use filekit::{Entry, Error, Expected, File, Result, Storage, Tag};
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::io;
use std::pin::pin;
use std::task::{Context, Poll, Waker};

/// What the storage provider must check before a write or delete.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Expect {
    /// Unconditional (`undefined` in `StorageProvider`).
    Any,
    /// The file must not exist yet (`null`).
    Absent,
    /// The file must have this version tag.
    Tag(String),
    /// The file must have the tag that action `index` returned.
    Action(usize),
}

/// One write or delete to run, in the order planned.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Write {
        path: String,
        bytes: Vec<u8>,
        expect: Expect,
    },
    Delete {
        path: String,
        expect: Expect,
        /// History pruning treats a missing entry file as already deleted.
        ignore_not_found: bool,
    },
}

/// References from synthetic tags to the actions whose results they are.
#[derive(Clone, Debug, Default)]
pub struct Tags {
    synthetic: BTreeMap<String, usize>,
}

impl Tags {
    /// How the caller refers to a version tag in an operation's result.
    pub fn expr(&self, tag: &str) -> Expect {
        match self.synthetic.get(tag) {
            Some(&index) => Expect::Action(index),
            None => Expect::Tag(tag.to_owned()),
        }
    }
}

/// The outcome of one pass over an operation.
pub struct PlanRun<T> {
    /// A file the operation read that was not supplied; supply it and run again.
    pub missing: Option<String>,
    pub value: T,
    pub actions: Vec<Action>,
    pub tags: Tags,
}

struct State {
    files: BTreeMap<String, Option<File>>,
    /// What `list` returns; moves and renames list once before writing.
    entries: Vec<Entry>,
    actions: Vec<Action>,
    synthetic: BTreeMap<String, usize>,
    missing: Option<String>,
    next_tag: usize,
}

impl State {
    fn expect(&self, expected: Expected<'_>) -> Expect {
        match expected {
            Expected::Any => Expect::Any,
            Expected::Absent => Expect::Absent,
            Expected::Tag(tag) => self.tag_expr(tag),
        }
    }

    fn tag_expr(&self, tag: &str) -> Expect {
        match self.synthetic.get(tag) {
            Some(&index) => Expect::Action(index),
            None => Expect::Tag(tag.to_owned()),
        }
    }

    fn synthetic_tag(&mut self) -> String {
        let tag = format!("\u{1}planned-{}", self.next_tag);
        self.next_tag += 1;
        tag
    }
}

/// A [`Storage`] that answers reads from supplied files and records writes.
pub struct Planned {
    state: RefCell<State>,
}

impl Planned {
    pub fn new(files: &BTreeMap<String, Option<File>>, entries: Vec<Entry>) -> Self {
        Self {
            state: RefCell::new(State {
                files: files.clone(),
                entries,
                actions: Vec::new(),
                synthetic: BTreeMap::new(),
                missing: None,
                next_tag: 0,
            }),
        }
    }

    /// Runs an operation whose futures complete immediately. All storage
    /// methods here are synchronous inside their async signature, so one poll
    /// finishes the operation.
    pub fn run<T>(&self, operation: impl AsyncFnOnce(&Planned) -> T) -> PlanRun<T> {
        let value = {
            let mut future = pin!(operation(self));
            match future
                .as_mut()
                .poll(&mut Context::from_waker(Waker::noop()))
            {
                Poll::Ready(value) => value,
                Poll::Pending => panic!("planned storage operation did not finish"),
            }
        };
        let state = self.state.borrow();
        PlanRun {
            missing: state.missing.clone(),
            value,
            actions: state.actions.clone(),
            tags: Tags {
                synthetic: state.synthetic.clone(),
            },
        }
    }
}

fn unsupported<T>() -> Result<T> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "planned storage is read/write only",
    )
    .into())
}

impl Storage for Planned {
    /// The listing the caller supplied, unchanged. Move and rename read it
    /// once before writing; writes during a pass do not update it.
    async fn list(&self) -> Result<Vec<Entry>> {
        Ok(self
            .state
            .borrow()
            .entries
            .iter()
            .map(|entry| match entry {
                Entry::File { path, size, tag } => Entry::File {
                    path: path.clone(),
                    size: *size,
                    tag: tag.clone(),
                },
                Entry::Directory { path } => Entry::Directory { path: path.clone() },
                Entry::Skipped { path, reason } => Entry::Skipped {
                    path: path.clone(),
                    reason: *reason,
                },
            })
            .collect())
    }

    async fn read(&self, path: &str) -> Result<File> {
        let mut state = self.state.borrow_mut();
        match state.files.get(path).cloned() {
            Some(Some(file)) => Ok(file),
            Some(None) => Err(Error::NotFound(path.into())),
            None => {
                if state.missing.is_none() {
                    state.missing = Some(path.into());
                }
                Err(Error::NotFound(path.into()))
            }
        }
    }

    async fn write(&self, path: &str, bytes: &[u8], expected: Expected<'_>) -> Result<Tag> {
        let bytes = bytes.to_vec();
        let mut state = self.state.borrow_mut();
        let actual = state
            .files
            .get(path)
            .and_then(|file| file.as_ref())
            .map(|file| file.tag.clone());
        let matches = match expected {
            Expected::Any => true,
            Expected::Absent => actual.is_none(),
            Expected::Tag(tag) => actual.as_deref() == Some(tag),
        };
        if !matches {
            return Err(Error::Conflict {
                path: path.into(),
                actual,
            });
        }
        let expect = state.expect(expected);
        let tag = state.synthetic_tag();
        let index = state.actions.len();
        state.actions.push(Action::Write {
            path: path.into(),
            bytes: bytes.clone(),
            expect,
        });
        state.synthetic.insert(tag.clone(), index);
        state.files.insert(
            path.into(),
            Some(File {
                bytes,
                tag: tag.clone(),
            }),
        );
        Ok(tag)
    }

    async fn delete(&self, path: &str, expected: Option<&str>) -> Result<()> {
        let mut state = self.state.borrow_mut();
        let actual = state
            .files
            .get(path)
            .and_then(|file| file.as_ref())
            .map(|file| file.tag.clone());
        if let Some(tag) = expected
            && actual.as_deref() != Some(tag)
        {
            return Err(Error::Conflict {
                path: path.into(),
                actual,
            });
        }
        let expect = match expected {
            None => Expect::Any,
            Some(tag) => state.tag_expr(tag),
        };
        state.actions.push(Action::Delete {
            path: path.into(),
            expect,
            ignore_not_found: true,
        });
        state.files.insert(path.into(), None);
        Ok(())
    }

    async fn mkdir(&self, _: &str) -> Result<()> {
        unsupported()
    }

    async fn delete_directory(&self, _: &str) -> Result<()> {
        unsupported()
    }
}

/// Lets an operation borrow the planned storage, for structs such as
/// `AgentCommands` that own their storage value.
impl Storage for &Planned {
    async fn list(&self) -> Result<Vec<Entry>> {
        Storage::list(*self).await
    }

    async fn read(&self, path: &str) -> Result<File> {
        Storage::read(*self, path).await
    }

    async fn write(&self, path: &str, bytes: &[u8], expected: Expected<'_>) -> Result<Tag> {
        Storage::write(*self, path, bytes, expected).await
    }

    async fn delete(&self, path: &str, expected: Option<&str>) -> Result<()> {
        Storage::delete(*self, path, expected).await
    }

    async fn mkdir(&self, path: &str) -> Result<()> {
        Storage::mkdir(*self, path).await
    }

    async fn delete_directory(&self, path: &str) -> Result<()> {
        Storage::delete_directory(*self, path).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::{self, Kind, Record, Timestamp};

    const NOW: Timestamp = Timestamp(1_797_000_000_000);

    fn file(text: &str, tag: &str) -> Option<File> {
        Some(File {
            bytes: text.as_bytes().to_vec(),
            tag: tag.into(),
        })
    }

    #[test]
    fn asks_for_reads_one_at_a_time_before_planning_writes() {
        let planned = Planned::new(&BTreeMap::new(), Vec::new());
        let run = planned.run(async |storage| {
            history::record_entry(
                storage,
                "a.md",
                "# Draft\n",
                &Record::new(Kind::Created, NOW),
            )
            .await
        });
        assert_eq!(run.missing.as_deref(), Some(".wisch/history/index.json"));
        // Optional files read as missing let the pass finish; the caller only
        // looks at `value` and `actions` when `missing` is None.
    }

    #[test]
    fn replays_writes_so_later_expected_tags_refer_to_their_action() {
        let folder = "a-1";
        let manifest = ".wisch/history/a-1/entries.json";
        let index = ".wisch/history/index.json";
        let entry_file = ".wisch/history/a-1/old.md";
        let supplied = BTreeMap::from([
            (index.into(), file(r#"{"a.md":"a-1"}"#, "m-index")),
            (
                manifest.into(),
                file(
                    r#"[{"id":"old","createdAt":"2026-01-01T00:00:00.000Z","kind":"created","file":"old.md"}]"#,
                    "m-manifest",
                ),
            ),
            (entry_file.into(), file("# Original\n", "m-entry")),
            ("a.md".into(), file("# Changed\n", "m-doc")),
        ]);
        let planned = Planned::new(&supplied, Vec::new());
        let run = planned.run(async |storage| {
            history::restore_entry(storage, "a.md", "old", Some("m-doc"), NOW).await
        });
        assert_eq!(run.missing, None);
        let restored = run.value.expect("restore");
        assert_eq!(restored.source, "# Original\n");
        assert_eq!(run.actions.len(), 5);
        assert!(matches!(
            &run.actions[0],
            Action::Write { path, expect: Expect::Absent, .. }
                if path.ends_with("-idle.md")
        ));
        assert!(matches!(
            &run.actions[1],
            Action::Write { path, expect: Expect::Tag(tag), .. }
                if path == manifest && tag == "m-manifest"
        ));
        assert!(matches!(
            &run.actions[2],
            Action::Write { path, expect: Expect::Tag(tag), .. }
                if path == "a.md" && tag == "m-doc"
        ));
        assert!(matches!(
            &run.actions[4],
            Action::Write { path, expect: Expect::Action(1), .. }
                if path == manifest
        ));
        assert_eq!(folder, "a-1");
    }
}
