//! Counterparts of src/core/workspace/index.test.ts.
mod common;

use common::{block_on, memory};
use filekit::{Expected, Memory, Storage};
use wisch_core::workspace::{Kind, WorkspaceIndex, WorkspaceSettings, classify_file};

fn classified(path: &str) -> (Kind, String) {
    let entry = classify_file(path);
    (entry.kind, entry.id().unwrap_or_default().to_owned())
}

fn index(storage: &Memory) -> WorkspaceIndex {
    block_on(WorkspaceIndex::load(storage))
}

fn paths_of(index: &WorkspaceIndex, kind: Kind) -> Vec<String> {
    index
        .files()
        .iter()
        .filter(|f| f.kind == kind)
        .map(|f| f.path.clone())
        .collect()
}

/// An outside change, then the poll and apply the app does after it.
fn change(storage: &Memory, index: &mut WorkspaceIndex, edit: impl FnOnce(&Memory)) {
    block_on(async {
        let mut watch = storage.watch().await.expect("watch");
        edit(storage);
        let events = watch.poll().await.expect("poll");
        index.apply(storage, &events).await;
    });
}

fn put(storage: &Memory, path: &str, text: &str) {
    block_on(storage.write(path, text.as_bytes(), Expected::Any)).expect("write");
}

mod classify {
    use super::*;

    #[test]
    fn classifies_every_kind() {
        assert_eq!(
            classified("wisch.json"),
            (Kind::WorkspaceSettings, "".into())
        );
        assert_eq!(
            classified("profiles/daugt.json"),
            (Kind::Profile, "daugt".into())
        );
        assert_eq!(
            classified("themes/daugt/theme.json"),
            (Kind::Theme, "daugt".into())
        );
        assert_eq!(
            classified("layouts/tender-response.typ"),
            (Kind::Layout, "tender-response".into())
        );
        assert_eq!(
            classified("templates/nda.md"),
            (Kind::Template, "nda".into())
        );
        assert_eq!(
            classified("bids/2026/response.md"),
            (Kind::Document, "".into())
        );
        assert_eq!(classified("logo.png"), (Kind::Asset, "".into()));
        assert_eq!(classified(".wisch/history.json").0, Kind::Ignored);
        assert_eq!(classified("node_modules/pkg/index.js").0, Kind::Ignored);
    }

    #[test]
    fn classifies_nested_documents_and_templates() {
        assert_eq!(
            classified("bids/2026-12-stadt-wien/response.md").0,
            Kind::Document
        );
        assert_eq!(
            classified("templates/contracts/nda.md"),
            (Kind::Template, "contracts/nda".into())
        );
        assert_eq!(
            classified("templates/sub/deep/memo.md"),
            (Kind::Template, "sub/deep/memo".into())
        );
    }

    #[test]
    fn treats_a_dot_file_at_top_level_as_ignored() {
        assert_eq!(classified(".env").0, Kind::Ignored);
        assert_eq!(classified(".gitignore").0, Kind::Ignored);
    }

    #[test]
    fn treats_a_file_directly_under_node_modules_as_ignored() {
        assert_eq!(classified("node_modules/react/index.js").0, Kind::Ignored);
    }

    #[test]
    fn treats_a_dot_segment_anywhere_as_ignored() {
        assert_eq!(classified("bids/.tmp/response.md").0, Kind::Ignored);
    }
}

mod create {
    use super::*;

    #[test]
    fn classifies_every_kind_and_ignores_dot_folders_and_node_modules() {
        let storage = memory(&[
            ("wisch.json", "{}"),
            ("profiles/daugt-gmbh.json", "{}"),
            ("profiles/alice.json", "{}"),
            ("themes/daugt/theme.json", "{}"),
            ("themes/daugt/logo.png", "image"),
            ("layouts/tender-response.typ", ""),
            ("templates/nda.md", "---\nNDA\n"),
            ("templates/invoice.md", "---\nInvoice\n"),
            ("bids/2026/response.md", "# Response\n"),
            ("bids/2026/site-plan.png", "png"),
            ("notes/readme.md", "# Notes\n"),
            (".wisch/history.json", "{}"),
            ("node_modules/pkg/index.js", "console.log(1)"),
        ]);
        let index = index(&storage);
        assert_eq!(paths_of(&index, Kind::WorkspaceSettings), ["wisch.json"]);
        assert_eq!(
            paths_of(&index, Kind::Profile),
            ["profiles/alice.json", "profiles/daugt-gmbh.json"]
        );
        assert_eq!(paths_of(&index, Kind::Theme), ["themes/daugt/theme.json"]);
        assert_eq!(
            paths_of(&index, Kind::Layout),
            ["layouts/tender-response.typ"]
        );
        assert_eq!(
            paths_of(&index, Kind::Template),
            ["templates/invoice.md", "templates/nda.md"]
        );
        assert_eq!(
            paths_of(&index, Kind::Document),
            ["bids/2026/response.md", "notes/readme.md"]
        );
        assert_eq!(
            paths_of(&index, Kind::Asset),
            ["bids/2026/site-plan.png", "themes/daugt/logo.png"]
        );
        assert_eq!(
            paths_of(&index, Kind::Ignored),
            [".wisch/history.json", "node_modules/pkg/index.js"]
        );
        assert!(index.diagnostics().is_empty());
        assert_eq!(
            index.directories(),
            [
                "bids",
                "bids/2026",
                "layouts",
                "notes",
                "profiles",
                "templates",
                "themes",
                "themes/daugt"
            ]
        );
    }

    #[test]
    fn missing_wisch_json_is_valid_and_produces_no_settings() {
        let index = index(&memory(&[("profiles/daugt.json", "{}")]));
        assert!(paths_of(&index, Kind::WorkspaceSettings).is_empty());
        assert!(index.diagnostics().is_empty());
        assert_eq!(index.settings(), None);
    }

    #[test]
    fn invalid_wisch_json_produces_a_diagnostic_not_a_throw() {
        let index = index(&memory(&[("wisch.json", "{not valid json")]));
        assert_eq!(index.diagnostics().len(), 1);
        assert_eq!(index.diagnostics()[0].code, "invalid-workspace-settings");
        assert!(index.diagnostics()[0].message.contains("not valid JSON"));
        assert_eq!(paths_of(&index, Kind::WorkspaceSettings), ["wisch.json"]);
    }
}

mod resolve {
    use super::*;

    fn setup() -> WorkspaceIndex {
        index(&memory(&[
            ("wisch.json", "{}"),
            ("profiles/daugt-gmbh.json", "{}"),
            ("profiles/alice.json", "{}"),
            ("themes/daugt/theme.json", "{}"),
            ("themes/plain/theme.json", "{}"),
            ("layouts/plain.typ", ""),
            ("layouts/tender-response.typ", ""),
            ("templates/nda.md", "NDA\n"),
            ("templates/invoice.md", "Invoice\n"),
        ]))
    }

    #[test]
    fn hits_for_profile_theme_layout_and_template() {
        let index = setup();
        let hits = [
            (Kind::Profile, "daugt-gmbh"),
            (Kind::Profile, "alice"),
            (Kind::Theme, "daugt"),
            (Kind::Theme, "plain"),
            (Kind::Layout, "plain"),
            (Kind::Layout, "tender-response"),
            (Kind::Template, "nda"),
            (Kind::Template, "invoice"),
        ];
        for (kind, name) in hits {
            assert_eq!(
                index.resolve(kind, name).map(|e| e.kind),
                Ok(kind),
                "{name}"
            );
        }
    }

    #[test]
    fn misses_without_a_suggestion_when_nothing_is_similar() {
        let missing = setup()
            .resolve(Kind::Profile, "nonexistent")
            .expect_err("missing");
        assert_eq!(missing.code, "missing-profile");
        assert!(missing.message.contains("nonexistent"));
        assert_eq!(missing.suggestion, None);
    }

    #[test]
    fn suggests_the_closest_existing_name() {
        let missing = setup()
            .resolve(Kind::Profile, "daugt")
            .expect_err("missing");
        assert_eq!(missing.code, "missing-profile");
        assert_eq!(missing.suggestion.as_deref(), Some("daugt-gmbh"));
    }

    #[test]
    fn suggests_a_prefix_match() {
        let missing = setup().resolve(Kind::Template, "nd").expect_err("missing");
        assert_eq!(missing.code, "missing-template");
        assert_eq!(missing.suggestion.as_deref(), Some("nda"));
    }
}

mod incremental {
    use super::*;

    #[test]
    fn adds_a_file_after_an_outside_write() {
        let storage = memory(&[("profiles/daugt-gmbh.json", "{}")]);
        let mut index = index(&storage);
        change(&storage, &mut index, |s| put(s, "profiles/new.json", "{}"));
        assert!(paths_of(&index, Kind::Profile).contains(&"profiles/new.json".to_owned()));
    }

    #[test]
    fn removes_a_file_after_an_outside_delete() {
        let storage = memory(&[
            ("profiles/daugt-gmbh.json", "{}"),
            ("profiles/old.json", "{}"),
        ]);
        let mut index = index(&storage);
        change(&storage, &mut index, |s| {
            block_on(s.delete("profiles/old.json", None)).expect("delete")
        });
        assert_eq!(
            paths_of(&index, Kind::Profile),
            ["profiles/daugt-gmbh.json"]
        );
    }

    #[test]
    fn updates_resolve_results_after_an_outside_write() {
        let storage = memory(&[("profiles/daugt-gmbh.json", "{}")]);
        let mut index = index(&storage);
        change(&storage, &mut index, |s| {
            put(s, "profiles/alice.json", "{}")
        });
        assert!(index.resolve(Kind::Profile, "alice").is_ok());
    }

    // "stops updating after dispose": the Rust index only changes when the
    // caller applies events, and dropping it is the dispose.
}

mod settings_and_ordering {
    use super::*;

    #[test]
    fn exposes_parsed_wisch_json_settings() {
        let index = index(&memory(&[(
            "wisch.json",
            r#"{"profile":"daugt","layout":"letter","paper":"letter"}"#,
        )]));
        let expected = WorkspaceSettings {
            profile: Some(Some("daugt".into())),
            layout: Some("letter".into()),
            paper: Some("letter".into()),
            ..Default::default()
        };
        assert_eq!(index.settings(), Some(&expected));
        assert_eq!(
            expected.to_json(),
            serde_json::json!({"profile": "daugt", "layout": "letter", "paper": "letter"})
        );
    }

    #[test]
    fn diagnoses_an_unsupported_paper_format_in_wisch_json() {
        let index = index(&memory(&[("wisch.json", r#"{"paper":"tabloid"}"#)]));
        assert_eq!(index.settings(), Some(&WorkspaceSettings::default()));
        assert_eq!(
            index.diagnostics()[0].message,
            "The paper setting must be 'a4' or 'letter'."
        );
    }

    #[test]
    fn rejects_a_wisch_json_that_is_not_an_object() {
        let index = index(&memory(&[("wisch.json", "[1]")]));
        assert_eq!(index.settings(), None);
        assert_eq!(index.diagnostics()[0].code, "invalid-workspace-settings");
    }

    #[test]
    fn re_reads_settings_when_wisch_json_changes_outside() {
        let storage = memory(&[("wisch.json", r#"{"theme":"a"}"#)]);
        let mut index = index(&storage);
        change(&storage, &mut index, |s| {
            put(s, "wisch.json", r#"{"theme":"b"}"#)
        });
        assert_eq!(index.settings().and_then(|s| s.theme.as_deref()), Some("b"));
    }

    #[test]
    fn applies_a_burst_of_outside_changes_in_order() {
        let storage = memory(&[]);
        let mut index = index(&storage);
        change(&storage, &mut index, |s| {
            for i in 0..20 {
                put(s, &format!("docs/{i}.md"), "x");
            }
            for i in 0..10 {
                block_on(s.delete(&format!("docs/{i}.md"), None)).expect("delete");
            }
        });
        let mut expected: Vec<String> = (10..20).map(|i| format!("docs/{i}.md")).collect();
        expected.sort();
        assert_eq!(paths_of(&index, Kind::Document), expected);
    }

    #[test]
    fn prefers_the_closest_prefix_match() {
        let index = index(&memory(&[
            ("profiles/daugt-gmbh-holding.json", "{}"),
            ("profiles/daugt-gmbh.json", "{}"),
        ]));
        let missing = index.resolve(Kind::Profile, "daugt").expect_err("missing");
        assert_eq!(missing.suggestion.as_deref(), Some("daugt-gmbh"));
    }

    // Rust-only: the sort order follows JavaScript's localeCompare.
    #[test]
    fn sorts_like_locale_compare() {
        let index = index(&memory(&[
            ("b/a.md", ""),
            ("b-c/a.md", ""),
            ("b.md", ""),
            ("bc.md", ""),
            ("B.md", ""),
            ("Ärger.md", ""),
            ("Zebra.md", ""),
        ]));
        let paths: Vec<&str> = index.files().iter().map(|f| f.path.as_str()).collect();
        // From `[...].sort((a, b) => a.localeCompare(b))` in Node 24.
        assert_eq!(
            paths,
            [
                "Ärger.md",
                "b-c/a.md",
                "b.md",
                "B.md",
                "b/a.md",
                "bc.md",
                "Zebra.md"
            ]
        );
    }
}
