//! Outside changes and conflicts for one open document. Mirrors
//! the retired TypeScript core
//!
//! The tracker remembers the version tag Wisch last saved against (the
//! base) and the source that tag belongs to. An outside change never
//! overwrites anything: without unsaved edits the tracker reports
//! `Reloaded` and adopts the outside version; with unsaved edits it reports
//! a `Conflict` and keeps both until the user chooses.
//!
//! filekit watches by polling, so the caller passes the events of each
//! `Watch::poll` to `apply` and gets the tracker's events back.
//!
//! Unlike the TypeScript tracker, a save or "keep mine" for a document
//! that did not exist when it was opened only creates the file if it is
//! still missing; TypeScript writes unconditionally in that case.
use crate::storage::{self, Error as StorageError, Expected, Storage, Tag};
use filekit::Event;

#[derive(Clone, Debug, PartialEq)]
pub enum TrackEvent {
    /// Reload the editor with this source; `None` tag when the file is gone.
    Reloaded { source: String, tag: Option<Tag> },
    /// Both sides changed. `None` when the outside change was a deletion.
    Conflict {
        external_source: Option<String>,
        external_tag: Option<Tag>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConflictChoice {
    KeepMine,
    KeepTheirs,
    /// Save mine as `<name> (Wisch).md` and keep theirs.
    KeepCopy,
}

#[derive(Debug, thiserror::Error)]
pub enum SaveError {
    /// The file changed outside Wisch; nothing was written.
    #[error("The document changed outside Wisch.")]
    Conflict {
        external_source: Option<String>,
        external_tag: Option<Tag>,
    },
    #[error(transparent)]
    Storage(#[from] StorageError),
}

#[derive(Debug, thiserror::Error)]
pub enum ResolveError {
    #[error("The file changed again while resolving.")]
    ChangedAgain,
    #[error("Could not save a copy of the document.")]
    CopyFailed,
}

/// The source the editor should show after resolving, and its tag.
#[derive(Clone, Debug, PartialEq)]
pub struct Resolved {
    pub source: String,
    pub tag: Option<Tag>,
}

#[derive(Clone, Debug)]
struct Outside {
    source: Option<String>,
    tag: Option<Tag>,
}

#[derive(Clone, Debug)]
pub struct DocumentTracker {
    path: String,
    base: Option<Tag>,
    saved: Option<String>,
    local: Option<String>,
    pending: Option<Outside>,
}

impl DocumentTracker {
    /// Read the document once to learn its base tag and saved source.
    pub async fn open(storage: &impl Storage, path: &str) -> Result<Self, StorageError> {
        let path = storage::normalize(path)?;
        let mut tracker = Self {
            path,
            base: None,
            saved: None,
            local: None,
            pending: None,
        };
        if let Ok(file) = storage::read_text_keeping_bom(storage, &tracker.path).await {
            tracker.adopt(Some(file.text), Some(file.tag));
        }
        Ok(tracker)
    }

    pub fn path(&self) -> &str {
        &self.path
    }

    /// The version tag Wisch last saved against.
    pub fn base_version_tag(&self) -> Option<&str> {
        self.base.as_deref()
    }

    /// The source that belongs to the base tag.
    pub fn saved_source(&self) -> Option<&str> {
        self.saved.as_deref()
    }

    /// Replace the base version tag after the caller ran a planned write.
    ///
    /// Planned storage returns placeholder tags for writes; the caller
    /// passes the tag the real storage returned so later saves check the
    /// right version.
    pub fn confirm_version_tag(&mut self, tag: Tag) {
        self.base = Some(tag);
    }

    /// Whether the editor has unsaved edits.
    pub fn is_dirty(&self) -> bool {
        self.local.is_some() && self.local != self.saved
    }

    /// Record the editor's current text.
    pub fn edit(&mut self, source: &str) {
        self.local = Some(source.to_owned());
    }

    fn adopt(&mut self, source: Option<String>, tag: Option<Tag>) {
        self.base = tag;
        self.saved.clone_from(&source);
        self.local = source;
        self.pending = None;
    }

    /// Handle the events of one watch poll; returns what the editor must do.
    pub async fn apply(&mut self, storage: &impl Storage, events: &[Event]) -> Vec<TrackEvent> {
        let mut reports = Vec::new();
        for event in events {
            let report = match event {
                Event::Deleted { path } if *path == self.path => Some(self.deleted()),
                Event::Created { path, tag } | Event::Changed { path, tag }
                    if *path == self.path =>
                {
                    if self.base.as_deref() == Some(tag.as_str()) {
                        None
                    } else {
                        self.changed(storage).await
                    }
                }
                _ => None,
            };
            reports.extend(report);
        }
        reports
    }

    async fn changed(&mut self, storage: &impl Storage) -> Option<TrackEvent> {
        let Ok(file) = storage::read_text_keeping_bom(storage, &self.path).await else {
            return Some(self.deleted());
        };
        if Some(&file.text) == self.saved.as_ref() {
            // The same content as Wisch saved, such as an identical rewrite:
            // only the tag is new.
            self.base = Some(file.tag);
            return None;
        }
        if self.is_dirty() {
            return Some(self.conflict(Some(file.text), Some(file.tag)));
        }
        let event = TrackEvent::Reloaded {
            source: file.text.clone(),
            tag: Some(file.tag.clone()),
        };
        self.adopt(Some(file.text), Some(file.tag));
        Some(event)
    }

    fn deleted(&mut self) -> TrackEvent {
        if self.is_dirty() {
            return self.conflict(None, None);
        }
        self.adopt(None, None);
        TrackEvent::Reloaded {
            source: String::new(),
            tag: None,
        }
    }

    fn conflict(&mut self, source: Option<String>, tag: Option<Tag>) -> TrackEvent {
        self.pending = Some(Outside {
            source: source.clone(),
            tag: tag.clone(),
        });
        TrackEvent::Conflict {
            external_source: source,
            external_tag: tag,
        }
    }

    /// Save the editor text, only if the file is still at the base tag.
    pub async fn save(&mut self, storage: &impl Storage, source: &str) -> Result<Tag, SaveError> {
        let written = storage::write_text(
            storage,
            &self.path,
            source,
            storage::expect(self.base.as_deref()),
        )
        .await;
        match written {
            Ok(tag) => {
                self.adopt(Some(source.to_owned()), Some(tag.clone()));
                Ok(tag)
            }
            Err(StorageError::Conflict { .. }) => {
                let outside = storage::read_text_keeping_bom(storage, &self.path)
                    .await
                    .ok();
                let (external_source, external_tag) = match outside {
                    Some(file) => (Some(file.text), Some(file.tag)),
                    None => (None, None),
                };
                self.conflict(external_source.clone(), external_tag.clone());
                Err(SaveError::Conflict {
                    external_source,
                    external_tag,
                })
            }
            Err(error) => Err(error.into()),
        }
    }

    /// Resolve a conflict. `mine` defaults to the editor text.
    pub async fn resolve_conflict(
        &mut self,
        storage: &impl Storage,
        choice: ConflictChoice,
        mine: Option<&str>,
    ) -> Result<Resolved, ResolveError> {
        let mine = mine
            .map(str::to_owned)
            .or_else(|| self.local.clone())
            .or_else(|| self.saved.clone())
            .unwrap_or_default();
        match choice {
            ConflictChoice::KeepMine => self.keep_mine(storage, mine).await,
            ConflictChoice::KeepTheirs => Ok(self.keep_theirs()),
            ConflictChoice::KeepCopy => {
                self.write_copy(storage, &mine).await?;
                Ok(self.keep_theirs())
            }
        }
    }

    /// Overwrite the outside version, if it is still the one the user saw.
    async fn keep_mine(
        &mut self,
        storage: &impl Storage,
        mine: String,
    ) -> Result<Resolved, ResolveError> {
        let expected = match &self.pending {
            Some(outside) => outside.tag.clone(),
            None => self.base.clone(),
        };
        let tag = storage::write_text(
            storage,
            &self.path,
            &mine,
            storage::expect(expected.as_deref()),
        )
        .await
        .map_err(|_| ResolveError::ChangedAgain)?;
        self.adopt(Some(mine.clone()), Some(tag.clone()));
        Ok(Resolved {
            source: mine,
            tag: Some(tag),
        })
    }

    fn keep_theirs(&mut self) -> Resolved {
        if let Some(outside) = self.pending.take() {
            self.adopt(outside.source, outside.tag);
        }
        Resolved {
            source: self.saved.clone().unwrap_or_default(),
            tag: self.base.clone(),
        }
    }

    /// Write `mine` to the first free `x (Wisch).md`, `x (Wisch 2).md`, …
    async fn write_copy(&self, storage: &impl Storage, mine: &str) -> Result<String, ResolveError> {
        let stem = strip_md(&self.path);
        for n in 1..=1001 {
            let suffix = if n == 1 {
                String::new()
            } else {
                format!(" {n}")
            };
            let path = format!("{stem} (Wisch{suffix}).md");
            match storage::write_text(storage, &path, mine, Expected::Absent).await {
                Ok(_) => return Ok(path),
                Err(StorageError::Conflict { .. }) => continue,
                Err(_) => return Err(ResolveError::CopyFailed),
            }
        }
        Err(ResolveError::CopyFailed)
    }
}

fn strip_md(path: &str) -> &str {
    let len = path.len();
    if len >= 3 && path.is_char_boundary(len - 3) && path[len - 3..].eq_ignore_ascii_case(".md") {
        &path[..len - 3]
    } else {
        path
    }
}
