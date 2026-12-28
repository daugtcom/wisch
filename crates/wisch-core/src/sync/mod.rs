//! Outside changes, conflicts and recovery drafts. Mirrors the retired TypeScript core
mod recovery;
mod track;

pub use recovery::{
    KeyValue, KeyValueRecoveryStore, MemoryRecoveryStore, RECOVERY_KEY_PREFIX, RecoveryDraft,
    RecoveryEntry, RecoveryStore, recover_after_reconnect, save_recovery_draft,
};
pub use track::{ConflictChoice, DocumentTracker, ResolveError, Resolved, SaveError, TrackEvent};
