//! Counterparts of the retired TypeScript core, compare.test.ts and
//! restore.test.ts. Test names follow the TypeScript `it` descriptions.
mod common;

use common::{at, block_on, file_paths, memory, plus_seconds, text};
use filekit::{Expected, Memory, Storage};
use serde_json::{Value, json};
use wisch_core::history::*;

const DOC: &str = "bids/2026-12-stadt-wien/response.md";

fn record(storage: &Memory, source: &str, kind: Kind, now: Timestamp) -> Option<Entry> {
    record_with(storage, source, kind, now, None, None, DOC)
}

fn record_with(
    storage: &Memory,
    source: &str,
    kind: Kind,
    now: Timestamp,
    name: Option<&str>,
    note: Option<&str>,
    path: &str,
) -> Option<Entry> {
    let options = Record {
        kind,
        name,
        note,
        now,
    };
    block_on(record_entry(storage, path, source, &options)).expect("record an entry")
}

fn ids(entries: &[Entry]) -> Vec<String> {
    entries.iter().map(|e| e.id.clone()).collect()
}

fn listed(storage: &Memory, path: &str) -> Vec<Entry> {
    block_on(list_entries(storage, path)).expect("list entries")
}

fn read_json(storage: &Memory, path: &str) -> Value {
    serde_json::from_str(&block_on(text(storage, path))).expect("JSON")
}

mod storage {
    use super::*;

    #[test]
    fn records_every_kind_with_its_metadata_and_exact_source() {
        let storage = memory(&[]);
        let source = "---\ntitle: \"Angebot\"\nterm_months: 12\n---\n# Angebot\n\nGrüße\n\n";
        let base = at("2026-12-01T09:00:00.000Z");
        let cases = [
            (Kind::Created, None, None),
            (Kind::AgentEdit, None, None),
            (Kind::Export, None, None),
            (Kind::Idle, None, None),
            (Kind::Named, Some("Draft for review"), None),
            (Kind::Sent, None, Some("Sent to Stadt Wien")),
        ];
        for (offset, (kind, name, note)) in cases.into_iter().enumerate() {
            let content = format!("{source}{}", kind.name());
            let now = plus_seconds(base, offset as i64);
            let entry =
                record_with(&storage, &content, kind, now, name, note, DOC).expect("recorded");
            assert_eq!(entry.kind, kind);
            assert!(entry.id.ends_with(&format!("-{}", kind.name())));
            assert_eq!(entry.file, format!("{}.md", entry.id));
            assert!(entry.created_at.starts_with("2026-12-01T"));
            assert_eq!(entry.name.as_deref(), name);
            assert_eq!(entry.note.as_deref(), note);
            assert_eq!(
                block_on(read_entry(&storage, DOC, &entry.id)).ok(),
                Some(content)
            );
        }
        let paths = block_on(file_paths(&storage));
        assert!(!paths.is_empty());
        assert!(
            paths
                .iter()
                .all(|p| p.starts_with(&format!("{HISTORY_ROOT}/")))
        );
        assert!(paths.contains(&HISTORY_INDEX_PATH.to_owned()));
    }

    #[test]
    fn writes_a_human_readable_index_and_manifest() {
        let storage = memory(&[]);
        let entry = record(
            &storage,
            "# Hello\n",
            Kind::Created,
            at("2026-12-19T09:30:00.000Z"),
        )
        .expect("recorded");
        let index_text = block_on(text(&storage, HISTORY_INDEX_PATH));
        let index: Value = serde_json::from_str(&index_text).expect("JSON");
        let keys: Vec<&String> = index.as_object().expect("object").keys().collect();
        assert_eq!(keys, [DOC]);
        let folder = index[DOC].as_str().expect("folder");
        assert!(folder.starts_with("response-") && folder.len() == "response-".len() + 8);
        assert!(index_text.ends_with('\n'));
        assert!(index_text.contains("\n  \""));

        let manifest_text = block_on(text(
            &storage,
            &format!("{HISTORY_ROOT}/{folder}/entries.json"),
        ));
        assert!(manifest_text.contains("\n  {"));
        let manifest: Value = serde_json::from_str(&manifest_text).expect("JSON");
        assert_eq!(
            manifest,
            json!([{"id": entry.id, "createdAt": "2026-12-19T09:30:00.000Z", "kind": "created", "file": entry.file}])
        );
        assert_eq!(entry.file, "2026-12-19T09-30-00.000Z-created.md");
        let source = block_on(text(
            &storage,
            &format!("{HISTORY_ROOT}/{folder}/{}", entry.file),
        ));
        assert_eq!(source, "# Hello\n");
    }

    #[test]
    fn derives_a_stable_folder_id_and_keeps_it_across_entries() {
        let storage = memory(&[]);
        assert!(
            record(
                &storage,
                "one",
                Kind::Created,
                at("2026-12-19T09:00:00.000Z")
            )
            .is_some()
        );
        let second = record(
            &storage,
            "two",
            Kind::Export,
            at("2026-12-19T09:01:00.000Z"),
        )
        .expect("recorded");
        assert_eq!(second.kind, Kind::Export);
        let paths = block_on(file_paths(&storage));
        let mut folders: Vec<&str> = paths
            .iter()
            .filter(|p| *p != HISTORY_INDEX_PATH)
            .filter_map(|p| p.strip_prefix(".wisch/history/")?.split('/').next())
            .collect();
        folders.dedup();
        assert_eq!(folders.len(), 1);
    }

    #[test]
    fn skips_identical_automatic_sources_but_always_records_named_and_sent() {
        let storage = memory(&[]);
        let t0 = at("2026-12-19T09:00:00.000Z");
        let source = "# Same\n";
        let after = |s| plus_seconds(t0, s);
        assert!(record(&storage, source, Kind::Created, t0).is_some());
        assert!(record(&storage, source, Kind::AgentEdit, after(1)).is_none());
        assert!(record(&storage, source, Kind::Export, after(2)).is_none());
        assert!(record(&storage, source, Kind::Idle, after(3)).is_none());
        assert!(record(&storage, source, Kind::Created, after(4)).is_none());
        assert!(
            record_with(
                &storage,
                source,
                Kind::Named,
                after(5),
                Some("v1"),
                None,
                DOC
            )
            .is_some()
        );
        assert!(
            record_with(
                &storage,
                source,
                Kind::Sent,
                after(6),
                None,
                Some("Sent"),
                DOC
            )
            .is_some()
        );
        assert!(
            record_with(
                &storage,
                source,
                Kind::Sent,
                after(7),
                None,
                Some("Sent again"),
                DOC
            )
            .is_some()
        );
        assert!(
            record_with(
                &storage,
                source,
                Kind::Named,
                after(8),
                Some("v2"),
                None,
                DOC
            )
            .is_some()
        );
        // An automatic entry after a named entry compares against that latest entry.
        assert!(record(&storage, source, Kind::Export, after(9)).is_none());
        assert!(
            record(
                &storage,
                &format!("{source}\nchanged"),
                Kind::Export,
                after(10)
            )
            .is_some()
        );
        let kinds: Vec<Kind> = listed(&storage, DOC).iter().map(|e| e.kind).collect();
        assert_eq!(
            kinds,
            [
                Kind::Export,
                Kind::Named,
                Kind::Sent,
                Kind::Sent,
                Kind::Named,
                Kind::Created
            ]
        );
    }

    #[test]
    fn always_records_the_first_entry_even_for_an_empty_source() {
        let storage = memory(&[]);
        let entry =
            record(&storage, "", Kind::Created, at("2026-12-19T09:00:00.000Z")).expect("recorded");
        assert_eq!(
            block_on(read_entry(&storage, DOC, &entry.id))
                .ok()
                .as_deref(),
            Some("")
        );
    }

    #[test]
    fn lists_entries_newest_first_including_same_timestamp_entries_in_insertion_order() {
        let storage = memory(&[]);
        let same = at("2026-12-19T09:03:00.000Z");
        let a = record(
            &storage,
            "a",
            Kind::AgentEdit,
            at("2026-12-19T09:00:00.000Z"),
        )
        .expect("a");
        let b = record(
            &storage,
            "b",
            Kind::AgentEdit,
            at("2026-12-19T09:01:00.000Z"),
        )
        .expect("b");
        let c1 = record_with(&storage, "c", Kind::Named, same, Some("c1"), None, DOC).expect("c1");
        let c2 = record_with(&storage, "d", Kind::Named, same, Some("c2"), None, DOC).expect("c2");
        assert_ne!(c1.id, c2.id);
        assert_eq!(ids(&listed(&storage, DOC)), [c2.id, c1.id, b.id, a.id]);
    }

    #[test]
    fn reads_entries_and_reports_missing_ones_as_not_found() {
        let storage = memory(&[]);
        let entry = record(
            &storage,
            "exact\r\nsource",
            Kind::Created,
            at("2026-12-19T09:00:00.000Z"),
        )
        .expect("e");
        assert_eq!(
            block_on(read_entry(&storage, DOC, &entry.id))
                .ok()
                .as_deref(),
            Some("exact\r\nsource")
        );
        let missing_entry = block_on(read_entry(&storage, DOC, "nope"));
        assert!(matches!(
            missing_entry,
            Err(Error::Storage(filekit::Error::NotFound(_)))
        ));
        let missing_doc = block_on(read_entry(&storage, "other.md", &entry.id));
        assert!(matches!(
            missing_doc,
            Err(Error::Storage(filekit::Error::NotFound(_)))
        ));
        assert!(listed(&storage, "other.md").is_empty());
    }

    #[test]
    fn compares_sources_byte_for_byte() {
        let storage = memory(&[]);
        let t = at("2026-12-19T09:00:00.000Z");
        record(&storage, "line\n", Kind::Created, t);
        assert!(record(&storage, "line\r\n", Kind::Export, plus_seconds(t, 1)).is_some());
    }

    #[test]
    fn rename_keeps_history_and_only_changes_the_mapping() {
        let storage = memory(&[]);
        let entry = record(
            &storage,
            "source one",
            Kind::Created,
            at("2026-12-19T09:00:00.000Z"),
        )
        .expect("1");
        let second = record_with(
            &storage,
            "source two",
            Kind::Named,
            at("2026-12-19T10:00:00.000Z"),
            Some("v1"),
            None,
            DOC,
        )
        .expect("2");
        let before = block_on(file_paths(&storage));
        let renamed = "bids/2027/renamed.md";
        assert!(block_on(rename_document_history(&storage, DOC, renamed)).expect("rename"));
        let after = block_on(file_paths(&storage));
        for path in before.iter().filter(|p| *p != HISTORY_INDEX_PATH) {
            assert!(after.contains(path), "{path}");
        }
        assert!(listed(&storage, DOC).is_empty());
        assert_eq!(
            ids(&listed(&storage, renamed)),
            [second.id.clone(), entry.id.clone()]
        );
        assert_eq!(
            block_on(read_entry(&storage, renamed, &entry.id))
                .ok()
                .as_deref(),
            Some("source one")
        );
        let third = record_with(
            &storage,
            "source three",
            Kind::Export,
            at("2026-12-20T09:00:00.000Z"),
            None,
            None,
            renamed,
        )
        .expect("3");
        assert_eq!(
            ids(&listed(&storage, renamed)),
            [third.id, second.id, entry.id]
        );
        let index = read_json(&storage, HISTORY_INDEX_PATH);
        let keys: Vec<&String> = index.as_object().expect("object").keys().collect();
        assert_eq!(keys, [renamed]);
    }

    #[test]
    fn renaming_a_document_without_history_is_a_no_op() {
        let storage = memory(&[]);
        assert!(!block_on(rename_document_history(&storage, "a.md", "b.md")).expect("rename"));
        assert!(block_on(file_paths(&storage)).is_empty());
    }
}

mod retention {
    use super::*;

    const NOW: &str = "2026-12-21T12:00:00.000Z";

    fn entry(id: &str, created_at: &str, kind: Kind) -> Entry {
        Entry {
            id: id.into(),
            created_at: created_at.into(),
            kind,
            name: None,
            note: None,
            file: format!("{id}.md"),
        }
    }

    fn automatic(id: &str, created_at: &str) -> Entry {
        entry(id, created_at, Kind::AgentEdit)
    }

    fn kept(entries: &[Entry], now: &str) -> Vec<String> {
        ids(&select_entries_to_keep(entries, at(now)))
    }

    #[test]
    fn keeps_every_automatic_entry_up_to_exactly_7_days_old() {
        let entries = [
            automatic("now", "2026-12-21T12:00:00.000Z"),
            automatic("six-days", "2026-12-15T08:00:00.000Z"),
            automatic("seven-days-minus-1ms", "2026-12-14T12:00:00.001Z"),
            automatic("seven-days", "2026-12-14T12:00:00.000Z"),
        ];
        assert_eq!(
            kept(&entries, NOW),
            ["now", "six-days", "seven-days-minus-1ms", "seven-days"]
        );
    }

    #[test]
    fn thins_automatic_entries_just_older_than_7_days_to_the_newest_per_utc_day() {
        let entries = [
            automatic("exactly-7", "2026-12-14T12:00:00.000Z"),
            automatic("day-older", "2026-12-14T09:00:00.000Z"),
            automatic("day-newest", "2026-12-14T11:00:00.000Z"),
            automatic("other-day", "2026-12-10T23:00:00.000Z"),
        ];
        assert_eq!(
            kept(&entries, NOW),
            ["exactly-7", "day-newest", "other-day"]
        );
    }

    #[test]
    fn keeps_the_newest_per_day_at_exactly_37_days_and_the_newest_per_iso_week_older_than_that() {
        assert_eq!(iso_week_key(at("2026-11-14T12:00:00.000Z")), "2026-W46");
        let entries = [
            automatic("w46-older", "2026-11-10T10:00:00.000Z"),
            automatic("w46-oldest-kept", "2026-11-13T23:00:00.000Z"),
            automatic("exactly-37", "2026-11-14T12:00:00.000Z"),
            automatic("same-day-later", "2026-11-14T13:00:00.000Z"),
            automatic("next-day", "2026-11-15T08:00:00.000Z"),
            automatic("w45-older", "2026-11-04T10:00:00.000Z"),
            automatic("w45-newer", "2026-11-05T10:00:00.000Z"),
        ];
        assert_eq!(
            kept(&entries, NOW),
            ["w46-oldest-kept", "same-day-later", "next-day", "w45-newer"]
        );
    }

    #[test]
    fn places_only_entries_up_to_exactly_37_days_old_in_the_daily_bucket() {
        let entries = [
            automatic("same-day-earlier", "2026-11-14T12:00:00.001Z"),
            automatic("exactly-37", "2026-11-14T12:00:00.000Z"),
            automatic("exactly-37-minus-1ms", "2026-11-14T11:59:59.999Z"),
        ];
        assert_eq!(
            kept(&entries, NOW),
            ["same-day-earlier", "exactly-37-minus-1ms"]
        );
    }

    #[test]
    fn groups_older_entries_by_iso_week_across_year_boundaries() {
        assert_eq!(iso_week_key(at("2025-12-29T12:00:00.000Z")), "2026-W01");
        assert_eq!(iso_week_key(at("2026-01-01T12:00:00.000Z")), "2026-W01");
        assert_eq!(iso_week_key(at("2026-01-05T12:00:00.000Z")), "2026-W02");
        let entries = [
            automatic("w01-a", "2025-12-29T12:00:00.000Z"),
            automatic("w01-b", "2026-01-01T12:00:00.000Z"),
            automatic("w02-a", "2026-01-05T12:00:00.000Z"),
            automatic("w02-b", "2026-01-06T12:00:00.000Z"),
        ];
        assert_eq!(
            kept(&entries, "2026-03-01T00:00:00.000Z"),
            ["w01-b", "w02-b"]
        );
    }

    #[test]
    fn never_removes_named_or_sent_entries_however_old() {
        let entries = [
            automatic("old-agent", "2024-01-01T10:00:00.000Z"),
            automatic("old-agent-newer", "2024-01-01T11:00:00.000Z"),
            entry("old-named", "2024-02-01T10:00:00.000Z", Kind::Named),
            entry("old-sent", "2024-03-01T10:00:00.000Z", Kind::Sent),
            entry("old-sent-2", "2024-03-01T11:00:00.000Z", Kind::Sent),
        ];
        assert_eq!(
            kept(&entries, NOW),
            ["old-agent-newer", "old-named", "old-sent", "old-sent-2"]
        );
    }

    #[test]
    fn prunes_storage_deletes_files_and_keeps_the_manifest_in_sync() {
        let storage = memory(&[]);
        let removed = record(
            &storage,
            "agent old",
            Kind::AgentEdit,
            at("2024-01-01T10:00:00.000Z"),
        )
        .expect("r");
        let agent = record(
            &storage,
            "agent newer",
            Kind::AgentEdit,
            at("2024-01-01T11:00:00.000Z"),
        )
        .expect("a");
        let named = record_with(
            &storage,
            "named old",
            Kind::Named,
            at("2024-02-01T10:00:00.000Z"),
            Some("Signed"),
            None,
            DOC,
        )
        .expect("n");
        let sent = record_with(
            &storage,
            "sent old",
            Kind::Sent,
            at("2024-03-01T10:00:00.000Z"),
            None,
            Some("Sent to Stadt Wien"),
            DOC,
        )
        .expect("s");
        let recent = record(
            &storage,
            "recent",
            Kind::Created,
            at("2026-12-20T10:00:00.000Z"),
        )
        .expect("c");

        let result = block_on(prune_entries(&storage, DOC, at(NOW))).expect("prune");
        let kept_ids = [
            agent.id.clone(),
            named.id.clone(),
            sent.id.clone(),
            recent.id.clone(),
        ];
        assert_eq!(ids(&result.kept), kept_ids);
        assert_eq!(ids(&result.removed), std::slice::from_ref(&removed.id));
        assert_eq!(
            ids(&listed(&storage, DOC)),
            [
                recent.id.clone(),
                sent.id.clone(),
                named.id.clone(),
                agent.id.clone()
            ]
        );
        let paths = block_on(file_paths(&storage));
        for entry in [&agent, &named, &sent, &recent] {
            assert!(
                paths
                    .iter()
                    .any(|p| p.ends_with(&format!("/{}", entry.file)))
            );
            assert!(block_on(read_entry(&storage, DOC, &entry.id)).is_ok());
        }
        assert!(
            !paths
                .iter()
                .any(|p| p.ends_with(&format!("/{}", removed.file)))
        );
        assert!(
            paths
                .iter()
                .all(|p| p.starts_with(&format!("{HISTORY_ROOT}/")))
        );
    }

    #[test]
    fn pruning_a_document_without_history_is_a_no_op() {
        let storage = memory(&[]);
        assert_eq!(
            block_on(prune_entries(&storage, "none.md", at(NOW))).ok(),
            Some(Pruned::default())
        );
    }

    #[test]
    fn pruning_when_nothing_is_old_enough_keeps_everything() {
        let storage = memory(&[]);
        let first = record(
            &storage,
            "one",
            Kind::Created,
            at("2026-12-20T10:00:00.000Z"),
        )
        .expect("1");
        let second = record(
            &storage,
            "two",
            Kind::Export,
            at("2026-12-20T11:00:00.000Z"),
        )
        .expect("2");
        let result = block_on(prune_entries(&storage, DOC, at(NOW))).expect("prune");
        assert_eq!(
            result,
            Pruned {
                kept: vec![first, second],
                removed: vec![]
            }
        );
    }
}

mod edge_cases {
    use super::*;

    fn is_invalid_path<T>(result: Result<T>, input: &str) -> bool {
        matches!(result, Err(Error::Storage(filekit::Error::InvalidPath(path))) if path == input)
    }

    #[test]
    fn returns_invalid_path_for_invalid_document_paths() {
        let storage = memory(&[]);
        let bad = "/absolute.md";
        let options = Record::new(Kind::Created, at(NOW_ISO));
        assert!(is_invalid_path(
            block_on(record_entry(&storage, bad, "x", &options)),
            bad
        ));
        assert!(is_invalid_path(block_on(list_entries(&storage, bad)), bad));
        assert!(is_invalid_path(
            block_on(read_entry(&storage, bad, "x")),
            bad
        ));
        assert!(is_invalid_path(
            block_on(rename_document_history(&storage, bad, "b.md")),
            bad
        ));
        assert!(is_invalid_path(
            block_on(prune_entries(&storage, bad, at(NOW_ISO))),
            bad
        ));
    }

    const NOW_ISO: &str = "2026-12-21T12:00:00.000Z";

    #[test]
    fn normalizes_document_paths_so_equivalent_spellings_share_history() {
        let storage = memory(&[]);
        let entry = record_with(
            &storage,
            "source",
            Kind::Created,
            at("2026-12-19T09:00:00.000Z"),
            None,
            None,
            "./bids//response.md",
        )
        .expect("recorded");
        assert_eq!(ids(&listed(&storage, "bids/response.md")), [entry.id]);
    }

    #[test]
    fn gives_same_timestamp_entries_unique_ids_and_files() {
        let storage = memory(&[]);
        let t = at("2026-12-19T09:00:00.000Z");
        let first = record_with(&storage, "one", Kind::Named, t, Some("a"), None, DOC).expect("1");
        let second = record_with(&storage, "two", Kind::Named, t, Some("b"), None, DOC).expect("2");
        assert_ne!(first.file, second.file);
        assert_eq!(second.id, format!("{}-2", first.id));
        assert_eq!(
            block_on(read_entry(&storage, DOC, &first.id))
                .ok()
                .as_deref(),
            Some("one")
        );
        assert_eq!(
            block_on(read_entry(&storage, DOC, &second.id))
                .ok()
                .as_deref(),
            Some("two")
        );
    }

    #[test]
    fn propagates_permission_lost_errors() {
        let storage = memory(&[]);
        record(
            &storage,
            "source",
            Kind::Created,
            at("2026-12-19T09:00:00.000Z"),
        );
        storage.revoke_access();
        let listed = block_on(list_entries(&storage, DOC));
        assert!(matches!(
            listed,
            Err(Error::Storage(filekit::Error::PermissionLost))
        ));
    }

    // "pruneEntries works with a numeric now": the Rust clock is always a
    // number of milliseconds, so this is the same as the pruning tests.
    #[test]
    fn prune_entries_works_with_a_numeric_now() {
        let storage = memory(&[]);
        let old = record(
            &storage,
            "old",
            Kind::AgentEdit,
            at("2024-01-01T10:00:00.000Z"),
        )
        .expect("o");
        let newer = record(
            &storage,
            "old newer",
            Kind::AgentEdit,
            at("2024-01-01T11:00:00.000Z"),
        )
        .expect("n");
        let named = record_with(
            &storage,
            "named",
            Kind::Named,
            at("2024-01-02T10:00:00.000Z"),
            Some("x"),
            None,
            DOC,
        )
        .expect("x");
        let now = Timestamp::from_millis(at("2026-12-21T12:00:00.000Z").millis());
        let result = block_on(prune_entries(&storage, DOC, now)).expect("prune");
        assert_eq!(ids(&result.removed), [old.id]);
        assert_eq!(ids(&listed(&storage, DOC)), [named.id, newer.id]);
    }

    // Rust-only: a record that stopped before writing the index is linked
    // again by the next record of the same source.
    #[test]
    fn relinks_entries_when_the_index_write_failed() {
        let storage = memory(&[]);
        let spy = common::Spy::new(storage.clone());
        // Writes: 0 entry file, 1 manifest, 2 index.
        spy.fail_write.set(Some(2));
        let options = Record::new(Kind::Created, at("2026-12-19T09:00:00.000Z"));
        assert!(block_on(record_entry(&spy, DOC, "source", &options)).is_err());
        assert!(listed(&storage, DOC).is_empty());
        let again = Record::new(Kind::Idle, at("2026-12-19T09:10:00.000Z"));
        assert_eq!(
            block_on(record_entry(&storage, DOC, "source", &again)).expect("record"),
            None
        );
        let entries = listed(&storage, DOC);
        assert_eq!(entries.len(), 1);
        assert_eq!(
            block_on(read_entry(&storage, DOC, &entries[0].id))
                .ok()
                .as_deref(),
            Some("source")
        );
    }

    #[test]
    fn refuses_a_manifest_that_points_outside_its_folder() {
        let storage = memory(&[]);
        record(
            &storage,
            "source",
            Kind::Created,
            at("2026-12-19T09:00:00.000Z"),
        );
        let index = read_json(&storage, HISTORY_INDEX_PATH);
        let folder = index[DOC].as_str().expect("folder");
        let manifest = format!("{HISTORY_ROOT}/{folder}/entries.json");
        let evil = r#"[{"id":"x","createdAt":"2026-12-19T09:00:00.000Z","kind":"created","file":"../../../secret"}]"#;
        block_on(storage.write(&manifest, evil.as_bytes(), Expected::Any)).expect("write");
        assert!(matches!(
            block_on(read_entry(&storage, DOC, "x")),
            Err(Error::Corrupt(_))
        ));
    }
}

mod compare {
    use super::*;

    fn front(fields: &[(&str, Value)]) -> String {
        let lines: Vec<String> = fields.iter().map(|(k, v)| format!("{k}: {v}")).collect();
        format!("---\n{}\n---\n# Title\n", lines.join("\n"))
    }

    fn by_path(result: &CompareResult, path: &str) -> Option<Value> {
        result.to_json()["fields"]
            .as_array()
            .and_then(|fields| fields.iter().find(|f| f["path"] == path).cloned())
    }

    #[test]
    fn detects_added_removed_and_changed_fields() {
        let before = "---\ntitle: \"Angebot\"\nterm_months: 12\n---\n# Angebot\n\nHello world\n";
        let after = "---\ntitle: \"Angebot\"\nterm_months: 24\nrecipient: \"Stadt Wien\"\n---\n# Angebot\n\nHello there world\n";
        let result = compare_sources(before, after, DOC);
        assert!(!result.fields_unavailable);
        assert_eq!(
            by_path(&result, "term_months"),
            Some(json!({"path": "term_months", "kind": "changed", "before": 12, "after": 24}))
        );
        assert_eq!(
            by_path(&result, "recipient"),
            Some(json!({"path": "recipient", "kind": "added", "after": "Stadt Wien"}))
        );
    }

    #[test]
    fn reports_the_deepest_nested_path_not_whole_parents() {
        let before = front(&[
            ("term_months", json!(12)),
            ("recipient", json!({"name": "X"})),
        ]) + "# Title\n\nbody\n";
        let after = front(&[
            ("term_months", json!(24)),
            ("recipient", json!({"name": "Y"})),
        ]) + "# Title\n\nbody\n";
        let result = compare_sources(&before, &after, DOC);
        assert_eq!(
            by_path(&result, "recipient.name"),
            Some(json!({"path": "recipient.name", "kind": "changed", "before": "X", "after": "Y"}))
        );
        assert_eq!(by_path(&result, "recipient"), None);
        assert_eq!(result.fields.len(), 2);
    }

    #[test]
    fn compares_arrays_by_index() {
        let before = front(&[("items", json!([{"unit_price": 10}]))]) + "# Title\n\nbody\n";
        let after = front(&[("items", json!([{"unit_price": 15}]))]) + "# Title\n\nbody\n";
        let result = compare_sources(&before, &after, DOC);
        assert_eq!(
            by_path(&result, "items.0.unit_price"),
            Some(
                json!({"path": "items.0.unit_price", "kind": "changed", "before": 10, "after": 15})
            )
        );
        assert_eq!(by_path(&result, "items.0"), None);
    }

    #[test]
    fn adds_an_array_element_at_its_index_path() {
        let before = front(&[("items", json!([]))]) + "# Title\n\nbody\n";
        let after = front(&[("items", json!([{"unit_price": 99}]))]) + "# Title\n\nbody\n";
        let result = compare_sources(&before, &after, DOC);
        assert_eq!(
            by_path(&result, "items.0.unit_price"),
            Some(json!({"path": "items.0.unit_price", "kind": "added", "after": 99}))
        );
    }

    #[test]
    fn performs_a_word_level_diff_of_the_bodies() {
        let before = "---\ntitle: A\n---\n# Title\n\nHello world\n";
        let after = "---\ntitle: A\n---\n# Title\n\nHello there world\n";
        let result = compare_sources(before, after, DOC);
        let changed: Vec<&TextChange> = result
            .text
            .iter()
            .filter(|c| c.kind != TextChangeKind::Equal)
            .collect();
        assert_eq!(changed.len(), 1);
        assert_eq!(
            (changed[0].kind, changed[0].value.as_str()),
            (TextChangeKind::Added, "there ")
        );
        assert!(
            result
                .text
                .iter()
                .any(|c| c.kind == TextChangeKind::Equal && c.value.contains("Hello "))
        );
    }

    #[test]
    fn unchanged_documents_give_no_changes() {
        let source = "---\ntitle: A\n---\n# Title\n\nbody\n";
        let result = compare_sources(source, source, DOC);
        assert!(result.fields.is_empty());
        assert!(result.text.iter().all(|c| c.kind == TextChangeKind::Equal));
        assert_eq!(result.text.len(), 1);
    }

    #[test]
    fn malformed_frontmatter_still_diffs_bodies_with_fields_unavailable() {
        let before = "---\ntitle: \"bad [yaml\n---\n# Title\n\nHello world\n";
        let after = "---\ntitle: \"good yaml\n---\n# Title\n\nHello there world\n";
        let result = compare_sources(before, after, DOC);
        assert!(result.fields_unavailable);
        assert!(result.fields.is_empty());
        assert!(
            result
                .text
                .iter()
                .any(|c| c.kind == TextChangeKind::Added && c.value.contains("there "))
        );
    }

    #[test]
    fn sorts_fields_by_path() {
        let before = front(&[
            ("zebra", json!(1)),
            ("alpha", json!(2)),
            ("term_months", json!(3)),
        ]) + "# Title\n\nbody\n";
        let after = front(&[
            ("zebra", json!(9)),
            ("alpha", json!(8)),
            ("term_months", json!(7)),
        ]) + "# Title\n\nbody\n";
        let result = compare_sources(&before, &after, DOC);
        let paths: Vec<&str> = result.fields.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["alpha", "term_months", "zebra"]);
    }

    #[test]
    fn compares_two_recorded_entries() {
        let storage = memory(&[]);
        let before = front(&[("term_months", json!(12))]) + "# Title\n\nbody v1\n";
        let after = front(&[("term_months", json!(24))]) + "# Title\n\nbody v2\n";
        let first = record(
            &storage,
            &before,
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        )
        .expect("1");
        let second = record(
            &storage,
            &after,
            Kind::AgentEdit,
            at("2026-12-21T10:00:00.000Z"),
        )
        .expect("2");
        let result = block_on(compare_entries(
            &storage,
            DOC,
            &first.id,
            Target::Entry(&second.id),
        ))
        .expect("compare");
        assert_eq!(
            by_path(&result, "term_months"),
            Some(json!({"path": "term_months", "kind": "changed", "before": 12, "after": 24}))
        );
    }

    #[test]
    fn compares_an_entry_with_the_current_source() {
        let storage = memory(&[]);
        let before = front(&[("term_months", json!(12))]) + "# Title\n\nbody v1\n";
        let current = front(&[("term_months", json!(24))]) + "# Title\n\nbody v2\n";
        let entry = record(
            &storage,
            &before,
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        )
        .expect("1");
        let result = block_on(compare_entries(
            &storage,
            DOC,
            &entry.id,
            Target::Current(&current),
        ))
        .expect("compare");
        assert_eq!(
            by_path(&result, "term_months"),
            Some(json!({"path": "term_months", "kind": "changed", "before": 12, "after": 24}))
        );
    }

    #[test]
    fn returns_null_when_there_are_no_sent_entries() {
        let storage = memory(&[]);
        record(
            &storage,
            "# Title\n",
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        );
        record(
            &storage,
            "# Title v2\n",
            Kind::AgentEdit,
            at("2026-12-21T10:00:00.000Z"),
        );
        record_with(
            &storage,
            "# Title v3\n",
            Kind::Named,
            at("2026-12-21T11:00:00.000Z"),
            Some("v3"),
            None,
            DOC,
        );
        assert_eq!(block_on(latest_sent_entry(&storage, DOC)), None);
    }

    #[test]
    fn returns_the_newest_sent_entry() {
        let storage = memory(&[]);
        record_with(
            &storage,
            "# Title v1\n",
            Kind::Sent,
            at("2026-12-21T09:00:00.000Z"),
            None,
            Some("Sent first"),
            DOC,
        );
        record(
            &storage,
            "# Title v2\n",
            Kind::AgentEdit,
            at("2026-12-21T10:00:00.000Z"),
        );
        let newest = record_with(
            &storage,
            "# Title v3\n",
            Kind::Sent,
            at("2026-12-21T11:00:00.000Z"),
            None,
            Some("Sent again"),
            DOC,
        )
        .expect("sent");
        let latest = block_on(latest_sent_entry(&storage, DOC)).expect("latest");
        assert_eq!(latest.id, newest.id);
        assert_eq!(latest.note.as_deref(), Some("Sent again"));
    }

    #[test]
    fn ignores_older_automatic_entries_when_selecting_the_newest_sent() {
        let storage = memory(&[]);
        record(
            &storage,
            "# Title old\n",
            Kind::AgentEdit,
            at("2026-12-21T11:30:00.000Z"),
        );
        let sent = record_with(
            &storage,
            "# Title sent\n",
            Kind::Sent,
            at("2026-12-21T09:00:00.000Z"),
            None,
            Some("Sent"),
            DOC,
        )
        .expect("sent");
        let latest = block_on(latest_sent_entry(&storage, DOC)).expect("latest");
        assert_eq!((latest.id, latest.kind), (sent.id, Kind::Sent));
    }
}

mod restore {
    use super::*;

    const NOW: &str = "2026-12-21T12:00:00.000Z";

    fn setup(source: &str) -> (Memory, Entry) {
        let storage = memory(&[(DOC, source)]);
        let entry = record(
            &storage,
            source,
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        )
        .expect("recorded");
        (storage, entry)
    }

    fn overwrite(storage: &Memory, source: &str) {
        block_on(storage.write(DOC, source.as_bytes(), Expected::Any)).expect("write");
    }

    #[test]
    fn restores_whole_document_and_creates_a_new_named_entry() {
        let source = "# Title\nHello world\nHello again";
        let (storage, entry) = setup(source);
        overwrite(&storage, "# Title\nChanged");
        let restored =
            block_on(restore_entry(&storage, DOC, &entry.id, None, at(NOW))).expect("restore");
        assert_eq!(restored.source, source);
        assert_eq!(block_on(text(&storage, DOC)), source);
        let named = listed(&storage, DOC)
            .into_iter()
            .find(|e| {
                e.name
                    .as_deref()
                    .is_some_and(|n| n.starts_with("Restored from"))
            })
            .expect("restored entry");
        assert_ne!(named.id, entry.id);
        assert_eq!(
            named.name.as_deref(),
            Some("Restored from 2026-12-21 09:00")
        );
    }

    #[test]
    fn restores_whole_document_and_rejects_a_stale_version_tag() {
        let (storage, entry) = setup("# Title\nHello world\nHello again");
        let result = block_on(restore_entry(
            &storage,
            DOC,
            &entry.id,
            Some("old-version"),
            at(NOW),
        ));
        assert!(matches!(result, Err(RestoreError::Stale { .. })));
    }

    #[test]
    fn returns_not_found_for_unknown_entry() {
        let storage = memory(&[]);
        assert!(
            block_on(restore_entry(
                &storage,
                "non-existent-document.md",
                "nope",
                None,
                at(NOW)
            ))
            .is_err()
        );
    }

    #[test]
    fn restores_scalar_field_value_and_keeps_comments_and_body_bytes() {
        let source = "---\n# a comment\ntitle: T\nterm_months: 12\n---\n# Title\n";
        let (storage, entry) = setup(source);
        overwrite(
            &storage,
            "---\n# a comment\ntitle: T\nterm_months: 24\n---\n# Title\n",
        );
        let restored = block_on(restore_field(
            &storage,
            DOC,
            &entry.id,
            "term_months",
            None,
            at(NOW),
        ))
        .expect("restore");
        assert_eq!(restored.source, source);
        assert_eq!(block_on(text(&storage, DOC)), source);
        let newest = &listed(&storage, DOC)[0];
        assert_eq!(newest.kind, Kind::Named);
        assert!(
            newest
                .name
                .as_deref()
                .is_some_and(|n| n.starts_with("Restored from "))
        );
    }

    #[test]
    fn restores_nested_field_value() {
        let (storage, entry) = setup("---\nrecipient:\n  name: Stadt Wien\n---\nBody\n");
        overwrite(
            &storage,
            "---\nrecipient:\n  name: Someone Else\n---\nBody\n",
        );
        let restored = block_on(restore_field(
            &storage,
            DOC,
            &entry.id,
            "recipient.name",
            None,
            at(NOW),
        ))
        .expect("restore");
        assert!(restored.source.contains("name: Stadt Wien"));
        assert!(restored.source.contains("Body"));
    }

    #[test]
    fn restores_an_array_item_field() {
        let source = "---\nitems:\n  - description: Design\n    quantity: 1\n  - description: Build\n    quantity: 2\n---\nBody\n";
        let (storage, entry) = setup(source);
        overwrite(
            &storage,
            "---\nitems:\n  - description: Design\n    quantity: 5\n  - description: Build\n    quantity: 2\n---\nBody\n",
        );
        let restored = block_on(restore_field(
            &storage,
            DOC,
            &entry.id,
            "items.0.quantity",
            None,
            at(NOW),
        ))
        .expect("restore");
        assert!(restored.source.contains("quantity: 1"));
        assert!(restored.source.contains("quantity: 2"));
        assert!(restored.source.contains("Body"));
        // Rust edits the item in place instead of rewriting the frontmatter.
        assert_eq!(restored.source, source);
    }

    #[test]
    fn removes_field_when_absent_in_entry() {
        let (storage, entry) = setup("---\ntitle: T\n---\n# Title\n");
        overwrite(&storage, "---\ntitle: T\nfoo: 12\n---\n# Title\n");
        let restored = block_on(restore_field(
            &storage,
            DOC,
            &entry.id,
            "foo",
            None,
            at(NOW),
        ))
        .expect("restore");
        assert!(!restored.source.contains("foo: 12"));
        assert!(restored.source.contains("title: T"));
    }

    const SOURCE: &str = "---\ntitle: T\n---\n# Title\n\nHello world\n";

    fn diff_index(storage: &Memory, entry: &Entry, current: &str, kind: TextChangeKind) -> usize {
        let diff = block_on(compare_entries(
            storage,
            DOC,
            &entry.id,
            Target::Current(current),
        ))
        .expect("compare");
        diff.text
            .iter()
            .position(|c| c.kind == kind)
            .expect("a change")
    }

    #[test]
    fn restores_only_the_selected_change_and_keeps_unselected_ones() {
        let (storage, entry) = setup(SOURCE);
        let changed = "---\ntitle: T\n---\n# Title\n\nHello there world\n";
        overwrite(&storage, changed);
        let added = diff_index(&storage, &entry, changed, TextChangeKind::Added);
        let restored = block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &[added],
            None,
            at(NOW),
        ))
        .expect("restore");
        assert_eq!(restored.source, SOURCE);
        assert_eq!(block_on(text(&storage, DOC)), SOURCE);
    }

    #[test]
    fn keeps_changes_that_were_not_selected() {
        let (storage, entry) = setup(SOURCE);
        let changed = "---\ntitle: T\n---\n# Title\n\nHello there world\n";
        overwrite(&storage, changed);
        let restored = block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &[],
            None,
            at(NOW),
        ))
        .expect("restore");
        assert_eq!(restored.source, changed);
    }

    #[test]
    fn brings_back_a_removed_word_when_selected() {
        let (storage, entry) = setup("---\ntitle: T\n---\n\nHello big world\n");
        let current = "---\ntitle: T\n---\n\nHello world\n";
        overwrite(&storage, current);
        let removed = diff_index(&storage, &entry, current, TextChangeKind::Removed);
        let restored = block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &[removed],
            None,
            at(NOW),
        ))
        .expect("restore");
        assert_eq!(restored.source, "---\ntitle: T\n---\n\nHello big world\n");
    }

    #[test]
    fn rejects_a_stale_version_tag() {
        let (storage, entry) = setup(SOURCE);
        let result = block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &[],
            Some("old-version"),
            at(NOW),
        ));
        assert!(matches!(result, Err(RestoreError::Stale { .. })));
    }

    // Rust-only: the TypeScript core appends the restored body to the whole
    // old text when the document has no frontmatter.
    #[test]
    fn restores_text_in_a_document_without_frontmatter() {
        let (storage, entry) = setup("Hello big world\n");
        overwrite(&storage, "Hello world\n");
        let restored = block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &[],
            None,
            at(NOW),
        ))
        .expect("restore");
        assert_eq!(restored.source, "Hello world\n");
    }

    // Rust-only: text that was never in history survives a restore.
    #[test]
    fn records_the_current_text_before_restoring() {
        let (storage, entry) = setup("# First\n");
        overwrite(&storage, "# Typed outside Wisch\n");
        block_on(restore_entry(&storage, DOC, &entry.id, None, at(NOW))).expect("restore");
        let sources: Vec<String> = listed(&storage, DOC)
            .iter()
            .map(|e| block_on(read_entry(&storage, DOC, &e.id)).expect("read"))
            .collect();
        assert!(sources.contains(&"# Typed outside Wisch\n".to_owned()));
    }

    #[test]
    fn refuses_an_entry_with_invalid_frontmatter_without_touching_the_document() {
        let broken = "---\ntitle: [\n---\nBody\n";
        let (storage, entry) = setup(broken);
        let valid = "---\ntitle: T\n---\nBody\n";
        overwrite(&storage, valid);
        let result = block_on(restore_field(
            &storage,
            DOC,
            &entry.id,
            "title",
            None,
            at(NOW),
        ));
        assert!(matches!(
            result,
            Err(RestoreError::InvalidSource(message))
                if message == "The history entry has invalid frontmatter."
        ));
        assert_eq!(block_on(text(&storage, DOC)), valid);
    }
}

/// Counterparts of the tests added with the history fixes in the history and
/// restore tests.
mod after_the_history_fixes {
    use super::*;

    const NOW: &str = "2026-12-21T12:00:00.000Z";

    /// A storage whose first write of the history index fails.
    fn fail_index_once(storage: &Memory) -> common::Spy<Memory> {
        let spy = common::Spy::new(storage.clone());
        // Writes: 0 entry file, 1 manifest, 2 index.
        spy.fail_write.set(Some(2));
        spy
    }

    #[test]
    fn lists_the_entries_again_after_the_next_automatic_record_of_the_same_text() {
        let storage = memory(&[]);
        let failing = fail_index_once(&storage);
        let first = Record::new(Kind::Created, at("2026-12-01T09:00:00.000Z"));
        assert!(block_on(record_entry(&failing, DOC, "# Draft\n", &first)).is_err());
        assert!(listed(&storage, DOC).is_empty());
        assert!(
            record(
                &storage,
                "# Draft\n",
                Kind::Export,
                at("2026-12-01T09:05:00.000Z")
            )
            .is_none()
        );
        let kinds: Vec<Kind> = listed(&storage, DOC).iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [Kind::Created]);
    }

    #[test]
    fn lists_the_entries_again_after_the_next_record_of_different_text() {
        let storage = memory(&[]);
        let failing = fail_index_once(&storage);
        let first = Record::new(Kind::Created, at("2026-12-01T09:00:00.000Z"));
        let _ = block_on(record_entry(&failing, DOC, "# Draft\n", &first));
        record(
            &storage,
            "# Draft 2\n",
            Kind::Export,
            at("2026-12-01T09:05:00.000Z"),
        );
        let kinds: Vec<Kind> = listed(&storage, DOC).iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [Kind::Export, Kind::Created]);
    }

    fn setup(source: &str, current: &str) -> (Memory, Entry) {
        let storage = memory(&[(DOC, source)]);
        let entry = record(
            &storage,
            source,
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        )
        .expect("entry");
        block_on(storage.write(DOC, current.as_bytes(), Expected::Any)).expect("write");
        (storage, entry)
    }

    #[test]
    fn replaces_the_body_of_a_document_without_frontmatter() {
        let (storage, entry) = setup("Hello big world\n", "Hello world\n");
        let diff = block_on(compare_entries(
            &storage,
            DOC,
            &entry.id,
            Target::Current("Hello world\n"),
        ))
        .expect("diff");
        let removed = diff
            .text
            .iter()
            .position(|c| c.kind == TextChangeKind::Removed)
            .expect("removed");
        let restored = block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &[removed],
            None,
            at(NOW),
        ))
        .expect("restore");
        assert_eq!(restored.source, "Hello big world\n");
        assert_eq!(block_on(text(&storage, DOC)), "Hello big world\n");
    }

    #[test]
    fn replaces_the_body_when_the_frontmatter_is_never_closed() {
        let (storage, entry) = setup("---\nHello big world\n", "---\nHello world\n");
        let restored = block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &[],
            None,
            at(NOW),
        ))
        .expect("restore");
        assert_eq!(restored.source, "---\nHello world\n");
    }

    const ORIGINAL: &str = "---\ntitle: Old\n---\n\nFirst draft\n";
    const TYPED: &str = "---\ntitle: New\n---\n\nHours of unsaved typing\n";

    fn recorded_sources(storage: &Memory) -> Vec<String> {
        listed(storage, DOC)
            .iter()
            .map(|e| block_on(read_entry(storage, DOC, &e.id)).expect("read"))
            .collect()
    }

    #[test]
    fn records_the_current_text_before_restoring_the_whole_document() {
        let (storage, entry) = setup(ORIGINAL, TYPED);
        block_on(restore_entry(&storage, DOC, &entry.id, None, at(NOW))).expect("restore");
        assert!(recorded_sources(&storage).contains(&TYPED.to_owned()));
    }

    #[test]
    fn records_the_current_text_before_restoring_a_field() {
        let (storage, entry) = setup(ORIGINAL, TYPED);
        block_on(restore_field(
            &storage,
            DOC,
            &entry.id,
            "title",
            None,
            at(NOW),
        ))
        .expect("restore");
        assert!(recorded_sources(&storage).contains(&TYPED.to_owned()));
    }

    #[test]
    fn records_the_current_text_before_restoring_text_changes() {
        let (storage, entry) = setup(ORIGINAL, TYPED);
        let diff = block_on(compare_entries(
            &storage,
            DOC,
            &entry.id,
            Target::Current(TYPED),
        ))
        .expect("diff");
        let all: Vec<usize> = (0..diff.text.len()).collect();
        block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &all,
            None,
            at(NOW),
        ))
        .expect("restore");
        assert!(recorded_sources(&storage).contains(&TYPED.to_owned()));
    }

    #[test]
    fn adds_no_extra_entry_when_the_current_text_is_already_the_latest_entry() {
        let storage = memory(&[(DOC, ORIGINAL)]);
        let entry = record(
            &storage,
            ORIGINAL,
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        )
        .expect("entry");
        block_on(restore_entry(&storage, DOC, &entry.id, None, at(NOW))).expect("restore");
        let kinds: Vec<Kind> = listed(&storage, DOC).iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [Kind::Named, Kind::Created]);
    }

    #[test]
    fn records_nothing_and_writes_nothing_when_the_version_tag_is_stale() {
        let (storage, entry) = setup(ORIGINAL, TYPED);
        assert!(
            block_on(restore_entry(
                &storage,
                DOC,
                &entry.id,
                Some("old-version"),
                at(NOW)
            ))
            .is_err()
        );
        assert_eq!(block_on(text(&storage, DOC)), TYPED);
        assert_eq!(listed(&storage, DOC).len(), 1);
    }

    #[test]
    fn report_the_current_version_tag_of_the_file() {
        let source = "---\ntitle: T\n---\n\nHello world\n";
        let (storage, entry) = setup(source, source);
        let actual = block_on(common::tag(&storage, DOC));
        let results = [
            block_on(restore_entry(
                &storage,
                DOC,
                &entry.id,
                Some("old-version"),
                at(NOW),
            )),
            block_on(restore_field(
                &storage,
                DOC,
                &entry.id,
                "title",
                Some("old-version"),
                at(NOW),
            )),
            block_on(restore_text_changes(
                &storage,
                DOC,
                &entry.id,
                &[],
                Some("old-version"),
                at(NOW),
            )),
        ];
        for result in results {
            match result {
                Err(RestoreError::Stale { path, current }) => {
                    assert_eq!(
                        (path.as_str(), current.as_deref()),
                        (DOC, Some(actual.as_str()))
                    );
                }
                other => panic!("expected stale, got {other:?}"),
            }
        }
    }
}

/// A leading byte order mark must survive recording, reading and restoring,
/// so an editor that wrote one never loses it through Wisch.
mod byte_order_mark {
    use super::*;

    const NOW: &str = "2026-12-21T12:00:00.000Z";

    fn has_bom(storage: &Memory, path: &str) -> bool {
        let file = block_on(storage.read(path)).expect("read");
        file.bytes.starts_with(b"\xEF\xBB\xBF")
    }

    #[test]
    fn records_reads_and_restores_the_whole_document_with_a_bom() {
        let original = "\u{feff}---\ntitle: T\n---\n\nHello\n";
        let changed = "---\ntitle: U\n---\n\nChanged\n";
        let storage = memory(&[(DOC, changed)]);
        let entry = record(
            &storage,
            original,
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        )
        .unwrap();
        assert_eq!(
            block_on(read_entry(&storage, DOC, &entry.id)).unwrap(),
            original
        );

        let restored = block_on(restore_entry(&storage, DOC, &entry.id, None, at(NOW))).unwrap();
        assert_eq!(restored.source, original);
        assert_eq!(block_on(text(&storage, DOC)), original);
        assert!(has_bom(&storage, DOC));
    }

    #[test]
    fn restores_a_field_with_a_bom() {
        let original = "\u{feff}---\ntitle: T\nterm_months: 12\n---\n\nHello\n";
        let changed = "\u{feff}---\ntitle: T\nterm_months: 24\n---\n\nHello\n";
        let storage = memory(&[(DOC, changed)]);
        let entry = record(
            &storage,
            original,
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        )
        .unwrap();
        let restored = block_on(restore_field(
            &storage,
            DOC,
            &entry.id,
            "term_months",
            None,
            at(NOW),
        ))
        .unwrap();
        assert_eq!(restored.source, original);
        assert_eq!(block_on(text(&storage, DOC)), original);
        assert!(has_bom(&storage, DOC));
    }

    #[test]
    fn restores_text_changes_with_a_bom_and_no_frontmatter() {
        let original = "\u{feff}Hello big world\n";
        let changed = "\u{feff}Hello world\n";
        let storage = memory(&[(DOC, changed)]);
        let entry = record(
            &storage,
            original,
            Kind::Created,
            at("2026-12-21T09:00:00.000Z"),
        )
        .unwrap();
        let diff = block_on(compare_entries(
            &storage,
            DOC,
            &entry.id,
            Target::Current(changed),
        ))
        .unwrap();
        let removed = diff
            .text
            .iter()
            .position(|change| change.kind == TextChangeKind::Removed)
            .expect("removed text");
        let restored = block_on(restore_text_changes(
            &storage,
            DOC,
            &entry.id,
            &[removed],
            None,
            at(NOW),
        ))
        .unwrap();
        assert_eq!(restored.source, original);
        assert_eq!(block_on(text(&storage, DOC)), original);
        assert!(has_bom(&storage, DOC));
    }
}
