//! Recovery drafts: unsaved edits kept outside the workspace, such as in
//! browser storage, so they survive a restart and are saved under the same
//! conflict rule when access returns. Mirrors the retired TypeScript core
use crate::history::Timestamp;
use crate::storage::{self, Storage, Tag};
use serde_json::{Value, json};
use std::cell::RefCell;
use std::collections::BTreeMap;

#[derive(Clone, Debug, PartialEq)]
pub struct RecoveryDraft {
    pub path: String,
    pub source: String,
    /// ISO 8601 time of the save.
    pub saved_at: String,
}

/// Where drafts are kept.
#[allow(async_fn_in_trait)]
pub trait RecoveryStore {
    async fn save(&self, draft: RecoveryDraft);
    async fn list(&self) -> Vec<RecoveryDraft>;
    async fn remove(&self, path: &str);
}

/// Drafts in memory, by path.
#[derive(Default)]
pub struct MemoryRecoveryStore {
    drafts: RefCell<BTreeMap<String, RecoveryDraft>>,
}

impl RecoveryStore for MemoryRecoveryStore {
    async fn save(&self, draft: RecoveryDraft) {
        self.drafts.borrow_mut().insert(draft.path.clone(), draft);
    }
    async fn list(&self) -> Vec<RecoveryDraft> {
        self.drafts.borrow().values().cloned().collect()
    }
    async fn remove(&self, path: &str) {
        self.drafts.borrow_mut().remove(path);
    }
}

/// A string key-value store such as the browser's `localStorage`.
pub trait KeyValue {
    fn get(&self, key: &str) -> Option<String>;
    fn set(&self, key: &str, value: &str);
    fn remove(&self, key: &str);
    fn keys(&self) -> Vec<String>;
}

/// The key prefix and JSON value the web app uses in `localStorage`, so
/// drafts saved by the TypeScript app can be recovered and the other way
/// round.
pub const RECOVERY_KEY_PREFIX: &str = "wisch:recovery:";

/// Drafts in a key-value store, one `wisch:recovery:<path>` key each,
/// holding `{"path", "source", "savedAt"}`.
pub struct KeyValueRecoveryStore<K: KeyValue>(pub K);

impl<K: KeyValue> RecoveryStore for KeyValueRecoveryStore<K> {
    async fn save(&self, draft: RecoveryDraft) {
        let value = json!({"path": draft.path, "source": draft.source, "savedAt": draft.saved_at});
        self.0.set(
            &format!("{RECOVERY_KEY_PREFIX}{}", draft.path),
            &value.to_string(),
        );
    }

    /// Corrupt values are skipped. Unlike the TypeScript store, keys
    /// without the prefix are not read.
    async fn list(&self) -> Vec<RecoveryDraft> {
        let keys = self.0.keys();
        let values = keys
            .iter()
            .filter(|key| key.starts_with(RECOVERY_KEY_PREFIX))
            .filter_map(|key| self.0.get(key));
        values.filter_map(|raw| parse_draft(&raw)).collect()
    }

    async fn remove(&self, path: &str) {
        self.0.remove(&format!("{RECOVERY_KEY_PREFIX}{path}"));
    }
}

fn parse_draft(raw: &str) -> Option<RecoveryDraft> {
    let value: Value = serde_json::from_str(raw).ok()?;
    let text = |key: &str| value[key].as_str().unwrap_or_default().to_owned();
    Some(RecoveryDraft {
        path: value["path"].as_str()?.to_owned(),
        source: text("source"),
        saved_at: text("savedAt"),
    })
}

pub async fn save_recovery_draft(
    store: &impl RecoveryStore,
    path: &str,
    source: &str,
    now: Timestamp,
) {
    let draft = RecoveryDraft {
        path: path.to_owned(),
        source: source.to_owned(),
        saved_at: now.to_iso(),
    };
    store.save(draft).await;
}

/// A draft that still needs the user after reconnecting.
#[derive(Clone, Debug, PartialEq)]
pub enum RecoveryEntry {
    /// The file differs from the draft: show both, like any conflict.
    Conflict {
        path: String,
        draft_source: String,
        current_source: String,
        current_tag: Tag,
    },
    /// The file is gone: offer the draft as a download.
    Missing { path: String, draft_source: String },
}

/// Compare every draft with the workspace. Drafts equal to the file are
/// removed; the others are returned. Nothing is written to the workspace.
pub async fn recover_after_reconnect(
    storage: &impl Storage,
    store: &impl RecoveryStore,
) -> Vec<RecoveryEntry> {
    let mut entries = Vec::new();
    for draft in store.list().await {
        let Ok(current) = storage::read_text(storage, &draft.path).await else {
            entries.push(RecoveryEntry::Missing {
                path: draft.path,
                draft_source: draft.source,
            });
            continue;
        };
        if current.text == draft.source {
            store.remove(&draft.path).await;
            continue;
        }
        entries.push(RecoveryEntry::Conflict {
            path: draft.path,
            draft_source: draft.source,
            current_source: current.text,
            current_tag: current.tag,
        });
    }
    entries
}
