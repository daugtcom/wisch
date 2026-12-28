//! Counterparts of the retired TypeScript core, recovery.test.ts and
//! recovery.storage.test.ts. The TypeScript tracker gets watch events
//! pushed; here each outside change is followed by the poll the app does.
mod common;

use common::{at, block_on, memory, text};
use filekit::{Expected, Memory, Storage};
use std::cell::RefCell;
use std::collections::BTreeMap;
use wisch_core::sync::*;

mod track {
    use super::*;

    fn setup() -> (Memory, DocumentTracker) {
        let storage = memory(&[("x.md", "mine")]);
        let tracker = block_on(DocumentTracker::open(&storage, "x.md")).expect("open");
        (storage, tracker)
    }

    /// An outside change, then the poll and `apply` the app does after it.
    fn outside(
        storage: &Memory,
        tracker: &mut DocumentTracker,
        change: impl FnOnce(&Memory),
    ) -> Vec<TrackEvent> {
        block_on(async {
            let mut watch = storage.watch().await.expect("watch");
            change(storage);
            let events = watch.poll().await.expect("poll");
            tracker.apply(storage, &events).await
        })
    }

    fn write(path: &str, text: &str) -> impl FnOnce(&Memory) {
        let (path, text) = (path.to_owned(), text.to_owned());
        move |storage: &Memory| {
            block_on(storage.write(&path, text.as_bytes(), Expected::Any)).expect("write");
        }
    }

    fn conflict_with_theirs(storage: &Memory, tracker: &mut DocumentTracker) {
        tracker.edit("mine edited");
        let events = outside(storage, tracker, write("x.md", "theirs"));
        assert!(matches!(events.as_slice(), [TrackEvent::Conflict { .. }]));
    }

    #[test]
    fn emits_reloaded_when_an_outside_change_happens_with_no_unsaved_edits() {
        let (storage, mut tracker) = setup();
        let events = outside(&storage, &mut tracker, write("x.md", "theirs"));
        let [TrackEvent::Reloaded { source, tag }] = events.as_slice() else {
            panic!("expected one reload, got {events:?}");
        };
        assert_eq!(source, "theirs");
        assert!(tag.is_some());
        assert_eq!(tracker.saved_source(), Some("theirs"));
    }

    #[test]
    fn ignores_an_outside_rewrite_that_keeps_the_saved_content() {
        let (storage, mut tracker) = setup();
        let events = outside(&storage, &mut tracker, write("x.md", "mine"));
        assert!(events.is_empty());
        assert_eq!(tracker.saved_source(), Some("mine"));
        tracker.edit("mine edited");
        assert!(block_on(tracker.save(&storage, "mine edited")).is_ok());
    }

    #[test]
    fn emits_conflict_when_an_outside_change_happens_with_unsaved_edits_and_never_overwrites() {
        let (storage, mut tracker) = setup();
        tracker.edit("mine edited");
        let events = outside(&storage, &mut tracker, write("x.md", "theirs"));
        let [
            TrackEvent::Conflict {
                external_source,
                external_tag,
            },
        ] = events.as_slice()
        else {
            panic!("expected one conflict, got {events:?}");
        };
        assert_eq!(external_source.as_deref(), Some("theirs"));
        assert!(external_tag.is_some());
        assert_eq!(block_on(text(&storage, "x.md")), "theirs");
    }

    #[test]
    fn save_with_a_stale_tag_reports_a_conflict_and_leaves_the_file_unchanged() {
        let (storage, mut tracker) = setup();
        conflict_with_theirs(&storage, &mut tracker);
        let saved = block_on(tracker.save(&storage, "mine edited"));
        let Err(SaveError::Conflict {
            external_source, ..
        }) = saved
        else {
            panic!("expected a conflict");
        };
        assert_eq!(external_source.as_deref(), Some("theirs"));
        assert_eq!(block_on(text(&storage, "x.md")), "theirs");
    }

    #[test]
    fn an_external_delete_while_dirty_is_a_conflict_and_keep_mine_recreates_the_file() {
        let (storage, mut tracker) = setup();
        tracker.edit("mine edited");
        let events = outside(&storage, &mut tracker, |s| {
            block_on(s.delete("x.md", None)).expect("delete")
        });
        assert_eq!(
            events,
            [TrackEvent::Conflict {
                external_source: None,
                external_tag: None
            }]
        );
        block_on(tracker.resolve_conflict(&storage, ConflictChoice::KeepMine, Some("mine edited")))
            .expect("resolve");
        assert_eq!(block_on(text(&storage, "x.md")), "mine edited");
    }

    #[test]
    fn resolve_conflict_keep_mine_overwrites_with_the_external_tag() {
        let (storage, mut tracker) = setup();
        conflict_with_theirs(&storage, &mut tracker);
        let resolved = block_on(tracker.resolve_conflict(
            &storage,
            ConflictChoice::KeepMine,
            Some("mine edited"),
        ))
        .expect("resolve");
        assert_eq!(resolved.source, "mine edited");
        assert_eq!(block_on(text(&storage, "x.md")), "mine edited");
    }

    #[test]
    fn resolve_conflict_keep_theirs_adopts_the_external_source_as_the_new_base() {
        let (storage, mut tracker) = setup();
        conflict_with_theirs(&storage, &mut tracker);
        let resolved =
            block_on(tracker.resolve_conflict(&storage, ConflictChoice::KeepTheirs, None))
                .expect("resolve");
        assert_eq!(resolved.source, "theirs");
        assert_eq!(block_on(text(&storage, "x.md")), "theirs");
        assert_eq!(tracker.saved_source(), Some("theirs"));
    }

    #[test]
    fn resolve_conflict_keep_copy_writes_mine_as_x_wisch_md_and_adopts_the_external_source() {
        let (storage, mut tracker) = setup();
        conflict_with_theirs(&storage, &mut tracker);
        let resolved = block_on(tracker.resolve_conflict(
            &storage,
            ConflictChoice::KeepCopy,
            Some("mine edited"),
        ))
        .expect("resolve");
        assert_eq!(resolved.source, "theirs");
        assert_eq!(block_on(text(&storage, "x (Wisch).md")), "mine edited");
        assert_eq!(block_on(text(&storage, "x.md")), "theirs");
    }

    #[test]
    fn keep_copy_second_copy_gets_wisch_2() {
        let (storage, mut tracker) = setup();
        conflict_with_theirs(&storage, &mut tracker);
        write("x (Wisch).md", "existing")(&storage);
        block_on(tracker.resolve_conflict(&storage, ConflictChoice::KeepCopy, Some("mine edited")))
            .expect("resolve");
        assert_eq!(block_on(text(&storage, "x (Wisch 2).md")), "mine edited");
        assert_eq!(block_on(text(&storage, "x (Wisch).md")), "existing");
    }

    #[test]
    fn keeps_a_markdown_byte_order_mark() {
        let storage = Memory::default();
        let bom = b"\xEF\xBB\xBF# Title\n";
        block_on(storage.write("x.md", bom, Expected::Any)).expect("write");
        let mut tracker = block_on(DocumentTracker::open(&storage, "x.md")).expect("open");
        assert_eq!(tracker.saved_source(), Some("\u{feff}# Title\n"));
        tracker.edit("\u{feff}# Title\nMine\n");
        block_on(tracker.save(&storage, "\u{feff}# Title\nMine\n")).expect("save");
        assert!(
            block_on(storage.read("x.md"))
                .expect("read")
                .bytes
                .starts_with(b"\xEF\xBB\xBF")
        );
    }

    // Rust-only: a new document never overwrites a file created meanwhile.
    #[test]
    fn saving_a_new_document_does_not_overwrite_a_file_created_outside() {
        let storage = memory(&[]);
        let mut tracker = block_on(DocumentTracker::open(&storage, "new.md")).expect("open");
        write("new.md", "theirs")(&storage);
        assert!(matches!(
            block_on(tracker.save(&storage, "mine")),
            Err(SaveError::Conflict { .. })
        ));
        assert_eq!(block_on(text(&storage, "new.md")), "theirs");
    }
}

mod recovery {
    use super::*;

    const NOW: &str = "2026-12-21T12:00:00.000Z";

    #[test]
    fn saves_a_recovery_draft() {
        let store = MemoryRecoveryStore::default();
        block_on(save_recovery_draft(&store, "x.md", "my draft", at(NOW)));
        let drafts = block_on(store.list());
        assert_eq!(drafts.len(), 1);
        assert_eq!(
            (drafts[0].path.as_str(), drafts[0].source.as_str()),
            ("x.md", "my draft")
        );
        assert_eq!(drafts[0].saved_at, NOW);
    }

    #[test]
    fn lists_drafts_and_clears_them() {
        let store = MemoryRecoveryStore::default();
        block_on(save_recovery_draft(&store, "x.md", "my draft", at(NOW)));
        assert_eq!(block_on(store.list()).len(), 1);
        block_on(store.remove("x.md"));
        assert!(block_on(store.list()).is_empty());
    }

    #[test]
    fn recovers_entries_needing_conflict_resolution() {
        let storage = memory(&[("x.md", "mine")]);
        let store = MemoryRecoveryStore::default();
        block_on(save_recovery_draft(&store, "x.md", "old content", at(NOW)));
        block_on(storage.write("x.md", b"new content", Expected::Any)).expect("write");
        let entries = block_on(recover_after_reconnect(&storage, &store));
        let [
            RecoveryEntry::Conflict {
                path,
                draft_source,
                current_source,
                ..
            },
        ] = entries.as_slice()
        else {
            panic!("expected one conflict, got {entries:?}");
        };
        assert_eq!(
            (
                path.as_str(),
                draft_source.as_str(),
                current_source.as_str()
            ),
            ("x.md", "old content", "new content")
        );
    }

    #[test]
    fn recovers_a_missing_file_as_downloadable() {
        let storage = memory(&[("x.md", "mine")]);
        let store = MemoryRecoveryStore::default();
        block_on(save_recovery_draft(
            &store,
            "missing.md",
            "missing content",
            at(NOW),
        ));
        let entries = block_on(recover_after_reconnect(&storage, &store));
        assert_eq!(
            entries,
            [RecoveryEntry::Missing {
                path: "missing.md".into(),
                draft_source: "missing content".into()
            }]
        );
    }

    #[test]
    fn removes_equal_drafts_after_reconnect() {
        let storage = memory(&[("x.md", "mine")]);
        let store = MemoryRecoveryStore::default();
        block_on(save_recovery_draft(&store, "x.md", "mine", at(NOW)));
        assert!(block_on(recover_after_reconnect(&storage, &store)).is_empty());
        assert!(block_on(store.list()).is_empty());
    }

    #[derive(Default)]
    struct FakeStorage(RefCell<BTreeMap<String, String>>);

    impl KeyValue for &FakeStorage {
        fn get(&self, key: &str) -> Option<String> {
            self.0.borrow().get(key).cloned()
        }
        fn set(&self, key: &str, value: &str) {
            self.0.borrow_mut().insert(key.into(), value.into());
        }
        fn remove(&self, key: &str) {
            self.0.borrow_mut().remove(key);
        }
        fn keys(&self) -> Vec<String> {
            self.0.borrow().keys().cloned().collect()
        }
    }

    #[test]
    fn saves_and_lists_drafts_using_an_injected_fake_storage() {
        let fake = FakeStorage::default();
        let store = KeyValueRecoveryStore(&fake);
        block_on(save_recovery_draft(
            &store,
            "x.md",
            "my draft",
            at("2026-01-01T00:00:00.000Z"),
        ));
        let drafts = block_on(store.list());
        assert_eq!(
            drafts,
            [RecoveryDraft {
                path: "x.md".into(),
                source: "my draft".into(),
                saved_at: "2026-01-01T00:00:00.000Z".into()
            }]
        );
        // The same key and JSON as the TypeScript store in localStorage.
        let stored = fake.0.borrow().get("wisch:recovery:x.md").cloned();
        assert_eq!(
            stored.as_deref(),
            Some(r#"{"path":"x.md","source":"my draft","savedAt":"2026-01-01T00:00:00.000Z"}"#)
        );
        block_on(store.remove("x.md"));
        assert!(block_on(store.list()).is_empty());
    }

    // "uses globalThis.localStorage when no storage is injected": the Rust
    // store always gets its key-value store from the caller.
}
