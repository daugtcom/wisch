//! Counterparts of src/core/move/index.test.ts and paths.test.ts.
mod common;

use common::{Spy, at, block_on, file_paths, memory, tag, text};
use filekit::{Expected, Memory, Storage};
use serde_json::json;
use wisch_core::history::{Kind, Record, list_entries, read_entry, record_entry};
use wisch_core::move_files::*;

fn files(storage: &Memory) -> Vec<String> {
    block_on(file_paths(storage))
}

fn read(storage: &Memory, path: &str) -> String {
    block_on(text(storage, path))
}

fn rename(
    storage: &impl Storage,
    entity: Entity,
    old: &str,
    new: &str,
) -> Result<Renamed, MoveError> {
    block_on(rename_entity(storage, entity, old, new, true))
}

fn mv(storage: &Memory, from: &str, to: &str) -> Result<Moved, MoveError> {
    block_on(move_document(storage, from, to, &MoveOptions::default()))
}

mod rename_entity_tests {
    use super::*;

    #[test]
    fn renames_a_profile_and_updates_matching_documents_and_wisch_json_byte_preservingly() {
        let doc_a =
            "---\ntitle: A # keep this comment\nprofile: daugt\n---\nBody mentions daugt.\n";
        let doc_b = "---\r\ntitle: B\r\nprofile: daugt\r\n---\r\nCRLF body\r\n";
        let doc_c = "No frontmatter here\nprofile: daugt\n";
        let other = "---\nprofile: other\n---\nUntouched\n";
        let null = "---\nprofile: null\n---\nUntouched too\n";
        let wisch =
            "{\n  \"profile\": \"daugt\",\n  \"theme\": \"classic\",\n  \"locale\": \"de\"\n}\n";
        let storage = memory(&[
            ("profiles/daugt.json", "{\"name\":\"Daugt\"}\n"),
            ("profiles/other.json", "{\"name\":\"Other\"}\n"),
            ("wisch.json", wisch),
            ("docs/a.md", doc_a),
            ("docs/b.md", doc_b),
            ("docs/c.md", doc_c),
            ("docs/other.md", other),
            ("docs/null.md", null),
        ]);
        let renamed = rename(&storage, Entity::Profile, "daugt", "neu").expect("rename");
        for path in ["profiles/neu.json", "docs/a.md", "docs/b.md", "wisch.json"] {
            assert!(renamed.changed.contains(&path.to_owned()), "{path}");
        }
        for path in ["docs/c.md", "docs/other.md", "docs/null.md"] {
            assert!(!renamed.changed.contains(&path.to_owned()), "{path}");
        }
        assert!(!files(&storage).contains(&"profiles/daugt.json".to_owned()));
        assert_eq!(
            read(&storage, "profiles/neu.json"),
            "{\"name\":\"Daugt\"}\n"
        );
        assert_eq!(
            read(&storage, "docs/a.md"),
            doc_a.replace("profile: daugt", "profile: neu")
        );
        assert_eq!(
            read(&storage, "docs/b.md"),
            doc_b.replace("profile: daugt", "profile: neu")
        );
        assert_eq!(read(&storage, "docs/c.md"), doc_c);
        assert_eq!(read(&storage, "docs/other.md"), other);
        assert_eq!(read(&storage, "docs/null.md"), null);
        assert_eq!(
            read(&storage, "wisch.json"),
            wisch.replace("\"daugt\"", "\"neu\"")
        );
    }

    #[test]
    fn leaves_profile_null_untouched() {
        let source = "---\nprofile: null\ntitle: No profile\n---\nBody\n";
        let storage = memory(&[
            ("profiles/daugt.json", "{}\n"),
            ("docs/a.md", source),
            ("wisch.json", "{\"profile\": null}\n"),
        ]);
        rename(&storage, Entity::Profile, "daugt", "neu").expect("rename");
        assert_eq!(read(&storage, "docs/a.md"), source);
        assert_eq!(read(&storage, "wisch.json"), "{\"profile\": null}\n");
    }

    #[test]
    fn moves_a_whole_theme_folder_and_updates_theme_references() {
        let theme = "{\n  \"id\": \"daugt\",\n  \"name\": \"Daugt\"\n}\n";
        let doc = "---\ntheme: daugt\nlayout: plain\n---\nBody theme: daugt stays.\n";
        let untouched = "---\ntheme: other\n---\nOther\n";
        let wisch = "{\n  \"theme\": \"daugt\",\n  \"locale\": \"de\"\n}\n";
        let storage = memory(&[
            ("themes/daugt/theme.json", theme),
            ("themes/other/theme.json", "{}\n"),
            ("docs/a.md", doc),
            ("docs/other.md", untouched),
            ("wisch.json", wisch),
        ]);
        let logo = [1u8, 2, 3, 255];
        let font = [0u8, 10, 20];
        block_on(storage.write("themes/daugt/logo.svg", &logo, Expected::Any)).expect("logo");
        block_on(storage.write("themes/daugt/fonts/inter.ttf", &font, Expected::Any))
            .expect("font");
        let renamed = rename(&storage, Entity::Theme, "daugt", "modern").expect("rename");
        for path in [
            "themes/modern/theme.json",
            "themes/modern/logo.svg",
            "themes/modern/fonts/inter.ttf",
            "docs/a.md",
            "wisch.json",
        ] {
            assert!(renamed.changed.contains(&path.to_owned()), "{path}");
        }
        let paths = files(&storage);
        assert!(!paths.iter().any(|p| p.starts_with("themes/daugt/")));
        assert_eq!(read(&storage, "themes/modern/theme.json"), theme);
        assert_eq!(
            block_on(storage.read("themes/modern/logo.svg"))
                .expect("logo")
                .bytes,
            logo
        );
        assert_eq!(
            block_on(storage.read("themes/modern/fonts/inter.ttf"))
                .expect("font")
                .bytes,
            font
        );
        assert_eq!(
            read(&storage, "docs/a.md"),
            doc.replace("theme: daugt\n", "theme: modern\n")
        );
        assert_eq!(read(&storage, "docs/other.md"), untouched);
        assert_eq!(
            read(&storage, "wisch.json"),
            wisch.replace("\"daugt\"", "\"modern\"")
        );
    }

    #[test]
    fn renames_layouts_and_templates_including_nested_template_ids() {
        let layout = "// layout bytes\n";
        let template = "---\nlayout: old\n---\nTemplate body\n";
        let doc1 = "---\nlayout: old\ntemplate: nda\n---\nOne\n";
        let doc2 = "---\ntemplate: contracts/nda\n---\nTwo\n";
        let doc3 = "---\ntemplate: other\n---\nThree\n";
        let storage = memory(&[
            ("layouts/old.typ", layout),
            ("layouts/other.typ", "// other\n"),
            ("templates/nda.md", template),
            ("templates/contracts/nda.md", "---\n---\nNested\n"),
            ("templates/other.md", "Other\n"),
            ("docs/one.md", doc1),
            ("docs/two.md", doc2),
            ("docs/three.md", doc3),
        ]);
        rename(&storage, Entity::Layout, "old", "new").expect("layout");
        assert!(!files(&storage).contains(&"layouts/old.typ".to_owned()));
        assert_eq!(read(&storage, "layouts/new.typ"), layout);
        assert_eq!(
            read(&storage, "docs/one.md"),
            doc1.replace("layout: old", "layout: new")
        );
        assert_eq!(
            read(&storage, "templates/nda.md"),
            template.replace("layout: old", "layout: new")
        );

        rename(&storage, Entity::Template, "nda", "agreement").expect("template");
        assert!(!files(&storage).contains(&"templates/nda.md".to_owned()));
        assert_eq!(
            read(&storage, "templates/agreement.md"),
            template.replace("layout: old", "layout: new")
        );
        assert_eq!(
            read(&storage, "docs/one.md"),
            doc1.replace("layout: old", "layout: new")
                .replace("template: nda", "template: agreement")
        );

        rename(
            &storage,
            Entity::Template,
            "contracts/nda",
            "contracts/nda-v2",
        )
        .expect("nested");
        assert!(!files(&storage).contains(&"templates/contracts/nda.md".to_owned()));
        assert_eq!(
            read(&storage, "templates/contracts/nda-v2.md"),
            "---\n---\nNested\n"
        );
        assert_eq!(
            read(&storage, "docs/two.md"),
            doc2.replace("contracts/nda", "contracts/nda-v2")
        );
        assert_eq!(read(&storage, "docs/three.md"), doc3);
    }

    #[test]
    fn refuses_to_rename_onto_an_existing_target() {
        let old = "{\"name\":\"Old\"}\n";
        let new = "{\"name\":\"Existing\"}\n";
        let doc = "---\nprofile: old\n---\nBody\n";
        let storage = memory(&[
            ("profiles/old.json", old),
            ("profiles/new.json", new),
            ("docs/a.md", doc),
        ]);
        let result = rename(&storage, Entity::Profile, "old", "new");
        assert_eq!(
            result,
            Err(MoveError::TargetExists("profiles/new.json".into()))
        );
        assert_eq!(read(&storage, "profiles/old.json"), old);
        assert_eq!(read(&storage, "profiles/new.json"), new);
        assert_eq!(read(&storage, "docs/a.md"), doc);

        let themes = memory(&[
            ("themes/old/theme.json", "{}"),
            ("themes/new/logo.svg", "logo"),
        ]);
        assert_eq!(
            rename(&themes, Entity::Theme, "old", "new"),
            Err(MoveError::TargetExists("themes/new".into()))
        );
    }

    #[test]
    fn refuses_invalid_names_and_reports_a_missing_source() {
        let storage = memory(&[("profiles/daugt.json", "{}\n"), ("templates/nda.md", "N\n")]);
        for invalid in ["", "a/b", ".hidden", "..", "a//b"] {
            assert!(
                rename(&storage, Entity::Profile, "daugt", invalid).is_err(),
                "{invalid}"
            );
        }
        assert!(rename(&storage, Entity::Profile, "a/b", "x").is_err());
        assert_eq!(
            rename(&storage, Entity::Profile, "missing", "x"),
            Err(MoveError::NotFound("profiles/missing.json".into()))
        );
        rename(&storage, Entity::Template, "nda", "contracts/nda").expect("nested");
        assert!(files(&storage).contains(&"templates/contracts/nda.md".to_owned()));
    }

    #[test]
    fn leaves_references_untouched_when_update_references_is_false() {
        let doc = "---\nprofile: daugt\n---\nBody\n";
        let wisch = "{\n  \"profile\": \"daugt\"\n}\n";
        let storage = memory(&[
            ("profiles/daugt.json", "{}\n"),
            ("docs/a.md", doc),
            ("wisch.json", wisch),
        ]);
        let renamed = block_on(rename_entity(
            &storage,
            Entity::Profile,
            "daugt",
            "neu",
            false,
        ))
        .expect("rename");
        assert!(renamed.changed.contains(&"profiles/daugt.json".to_owned()));
        assert!(renamed.changed.contains(&"profiles/neu.json".to_owned()));
        assert!(!renamed.changed.contains(&"docs/a.md".to_owned()));
        assert_eq!(read(&storage, "docs/a.md"), doc);
        assert_eq!(read(&storage, "wisch.json"), wisch);
    }

    #[test]
    fn writes_document_updates_with_the_tag_read_from_the_provider() {
        let storage = memory(&[
            ("profiles/daugt.json", "{}\n"),
            ("docs/a.md", "---\nprofile: daugt\n---\nBody\n"),
        ]);
        let before = block_on(tag(&storage, "docs/a.md"));
        let spy = Spy::new(storage);
        rename(&spy, Entity::Profile, "daugt", "neu").expect("rename");
        let doc_writes: Vec<String> = spy
            .writes
            .borrow()
            .iter()
            .filter(|(path, _)| path == "docs/a.md")
            .map(|(_, expected)| expected.clone())
            .collect();
        assert_eq!(doc_writes, [before]);
    }
}

mod move_document_tests {
    use super::*;

    #[test]
    fn moves_a_document_and_keeps_its_history_under_the_new_path() {
        let source = "---\ntitle: Doc\n---\n# Doc\n";
        let storage = memory(&[("docs/a.md", source)]);
        let record = Record {
            name: Some("Saved"),
            ..Record::new(Kind::Named, at("2026-12-01T09:00:00.000Z"))
        };
        let entry = block_on(record_entry(&storage, "docs/a.md", source, &record))
            .expect("record")
            .expect("entry");
        let moved = mv(&storage, "docs/a.md", "archive/a.md").expect("move");
        assert!(moved.diagnostics.is_empty());
        assert!(
            moved.changed.contains(&"docs/a.md".to_owned())
                && moved.changed.contains(&"archive/a.md".to_owned())
        );
        assert!(!files(&storage).contains(&"docs/a.md".to_owned()));
        assert_eq!(read(&storage, "archive/a.md"), source);
        let entries = block_on(list_entries(&storage, "archive/a.md")).expect("list");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].id, entry.id);
        assert!(
            block_on(list_entries(&storage, "docs/a.md"))
                .expect("list")
                .is_empty()
        );
        assert_eq!(
            block_on(read_entry(&storage, "archive/a.md", &entry.id))
                .ok()
                .as_deref(),
            Some(source)
        );
    }

    #[test]
    fn rewrites_relative_media_links_in_the_moved_document_while_shared_media_stay_in_place() {
        let other = "![Img](bids/img.png)\n";
        let storage = memory(&[
            ("bids/a/doc.md", "# Doc\n\n![Img](../img.png)\n"),
            ("bids/img.png", "img-bytes"),
            ("other.md", other),
        ]);
        let moved = mv(&storage, "bids/a/doc.md", "archive/2026/doc.md").expect("move");
        assert!(moved.diagnostics.is_empty());
        assert_eq!(moved.movable_media, None);
        assert_eq!(
            read(&storage, "archive/2026/doc.md"),
            "# Doc\n\n![Img](../../bids/img.png)\n"
        );
        let paths = files(&storage);
        assert!(!paths.contains(&"bids/a/doc.md".to_owned()));
        assert!(paths.contains(&"bids/img.png".to_owned()));
        assert!(!paths.contains(&"archive/2026/img.png".to_owned()));
        assert_eq!(read(&storage, "bids/img.png"), "img-bytes");
        assert_eq!(read(&storage, "other.md"), other);
        let before = resolve_target("bids/a/doc.md", "../img.png").map(|t| t.workspace_path);
        let after =
            resolve_target("archive/2026/doc.md", "../../bids/img.png").map(|t| t.workspace_path);
        assert_eq!(before.as_deref(), Some("bids/img.png"));
        assert_eq!(after, before);
    }

    #[test]
    fn rewrites_reference_style_image_definitions_in_the_moved_document() {
        let storage = memory(&[
            ("bids/a/doc.md", "![Plan][plan]\n\n[plan]: ../img.png\n"),
            ("bids/img.png", "img"),
            ("other.md", "![Plan](bids/img.png)\n"),
        ]);
        mv(&storage, "bids/a/doc.md", "archive/2026/doc.md").expect("move");
        assert_eq!(
            read(&storage, "archive/2026/doc.md"),
            "![Plan][plan]\n\n[plan]: ../../bids/img.png\n"
        );
        assert_eq!(read(&storage, "bids/img.png"), "img");
    }

    #[test]
    fn moves_single_use_media_with_the_document_when_move_own_media_is_true() {
        let doc = "# Doc\n\n![Pic](media/pic.png)\n\nAgain ![Pic](media/pic.png)\n";
        let storage = memory(&[
            ("bids/a/doc.md", doc),
            ("bids/a/media/pic.png", "pic-bytes"),
        ]);
        let moved = mv(&storage, "bids/a/doc.md", "archive/2026/doc.md").expect("move");
        assert_eq!(moved.movable_media, None);
        assert!(moved.diagnostics.is_empty());
        let paths = files(&storage);
        assert!(!paths.contains(&"bids/a/doc.md".to_owned()));
        assert!(!paths.contains(&"bids/a/media/pic.png".to_owned()));
        assert!(paths.contains(&"archive/2026/doc.md".to_owned()));
        assert_eq!(read(&storage, "archive/2026/media/pic.png"), "pic-bytes");
        assert_eq!(read(&storage, "archive/2026/doc.md"), doc);
        assert!(
            moved
                .changed
                .contains(&"archive/2026/media/pic.png".to_owned())
        );
        assert!(moved.changed.contains(&"bids/a/media/pic.png".to_owned()));
    }

    #[test]
    fn keeps_single_use_media_in_place_and_lists_it_in_movable_media_when_move_own_media_is_false()
    {
        let storage = memory(&[
            ("bids/a/doc.md", "# Doc\n\n![Pic](media/pic.png)\n"),
            ("bids/a/media/pic.png", "pic-bytes"),
        ]);
        let options = MoveOptions {
            move_own_media: false,
            ..MoveOptions::default()
        };
        let moved = block_on(move_document(
            &storage,
            "bids/a/doc.md",
            "archive/2026/doc.md",
            &options,
        ))
        .expect("move");
        assert_eq!(
            moved.movable_media,
            Some(vec!["bids/a/media/pic.png".to_owned()])
        );
        assert!(moved.diagnostics.is_empty());
        let paths = files(&storage);
        assert!(paths.contains(&"bids/a/media/pic.png".to_owned()));
        assert!(!paths.contains(&"archive/2026/media/pic.png".to_owned()));
        assert_eq!(
            read(&storage, "archive/2026/doc.md"),
            "# Doc\n\n![Pic](../../bids/a/media/pic.png)\n"
        );
    }

    #[test]
    fn updates_markdown_links_to_the_document_in_other_documents() {
        let other = "See [x](../bids/a/doc.md), [y](../bids/a/doc.md#top) and [z][ref].\n\n[ref]: ../bids/a/doc.md \"title\"\n";
        let skipped = "`[x](../bids/a/doc.md)` and [ext](https://example.com/bids/a/doc.md) and ![img](../bids/a/doc.md).\n";
        let storage = memory(&[
            ("bids/a/doc.md", "# Doc\n"),
            ("notes/other.md", other),
            ("notes/skip.md", skipped),
        ]);
        let moved = mv(&storage, "bids/a/doc.md", "archive/2026/doc.md").expect("move");
        assert!(moved.changed.contains(&"notes/other.md".to_owned()));
        assert_eq!(
            read(&storage, "notes/other.md"),
            "See [x](../archive/2026/doc.md), [y](../archive/2026/doc.md#top) and [z][ref].\n\n[ref]: ../archive/2026/doc.md \"title\"\n"
        );
        assert_eq!(read(&storage, "notes/skip.md"), skipped);
    }

    #[test]
    fn leaves_links_in_other_documents_alone_when_update_references_is_false() {
        let other = "See [x](../bids/a/doc.md).\n";
        let storage = memory(&[("bids/a/doc.md", "# Doc\n"), ("notes/other.md", other)]);
        let options = MoveOptions {
            update_references: false,
            ..MoveOptions::default()
        };
        block_on(move_document(
            &storage,
            "bids/a/doc.md",
            "archive/2026/doc.md",
            &options,
        ))
        .expect("move");
        assert_eq!(read(&storage, "notes/other.md"), other);
        assert!(files(&storage).contains(&"archive/2026/doc.md".to_owned()));
    }

    #[test]
    fn reports_broken_media_as_a_diagnostic_without_failing() {
        let source = "---\ntitle: Doc\n---\n# Doc\n\n![Missing](missing.png)\n";
        let storage = memory(&[("bids/a/doc.md", source)]);
        let moved = mv(&storage, "bids/a/doc.md", "x/doc.md").expect("move");
        assert_eq!(
            moved.diagnostics,
            [json!({
                "severity": "error",
                "code": "missing-media",
                "message": "Media \"missing.png\" is missing (looked for \"bids/a/missing.png\").",
                "source": "media",
                "location": {"line": 6}
            })]
        );
        assert_eq!(read(&storage, "x/doc.md"), source);
    }

    #[test]
    fn preserves_crlf_bytes_in_moved_and_referencing_documents() {
        let storage = memory(&[
            (
                "bids/a/doc.md",
                "---\r\ntitle: Doc\r\n---\r\nLine\r\n![Pic](../img.png)\r\n",
            ),
            ("bids/img.png", "img"),
            ("root.md", "![Also](bids/img.png)\n"),
            ("notes/other.md", "See [doc](../bids/a/doc.md)\r\nNext\r\n"),
        ]);
        mv(&storage, "bids/a/doc.md", "archive/2026/doc.md").expect("move");
        assert_eq!(
            read(&storage, "archive/2026/doc.md"),
            "---\r\ntitle: Doc\r\n---\r\nLine\r\n![Pic](../../bids/img.png)\r\n"
        );
        assert_eq!(
            read(&storage, "notes/other.md"),
            "See [doc](../archive/2026/doc.md)\r\nNext\r\n"
        );
    }

    #[test]
    fn skips_remote_urls_fragments_absolute_and_escaping_media_paths() {
        let source =
            "![Remote](https://example.com/a.png)\n![Abs](/a.png)\n![Frag](#x)\n![Up](../x.png)\n";
        let storage = memory(&[("doc.md", source)]);
        let moved = mv(&storage, "doc.md", "sub/doc.md").expect("move");
        assert!(moved.diagnostics.is_empty());
        assert_eq!(read(&storage, "sub/doc.md"), source);
    }

    #[test]
    fn refuses_existing_targets_and_invalid_paths() {
        let storage = memory(&[("a.md", "# A\n"), ("b.md", "# B\n")]);
        assert_eq!(
            mv(&storage, "a.md", "b.md"),
            Err(MoveError::TargetExists("b.md".into()))
        );
        assert_eq!(read(&storage, "a.md"), "# A\n");
        assert_eq!(read(&storage, "b.md"), "# B\n");
        assert_eq!(
            mv(&storage, "missing.md", "c.md"),
            Err(MoveError::NotFound("missing.md".into()))
        );
        assert_eq!(
            mv(&storage, "a.md", "../escape.md"),
            Err(MoveError::InvalidPath("../escape.md".into()))
        );
    }

    // Rust-only: a document changed after the user confirmed is not moved.
    #[test]
    fn refuses_a_document_that_changed_since_it_was_confirmed() {
        let storage = memory(&[("a.md", "# A\n")]);
        let options = MoveOptions {
            expected_version_tag: Some("old".into()),
            ..MoveOptions::default()
        };
        let result = block_on(move_document(&storage, "a.md", "b.md", &options));
        assert_eq!(result, Err(MoveError::Conflict("a.md".into())));
        assert_eq!(files(&storage), ["a.md"]);
    }
}

mod paths {
    use super::*;

    fn target(workspace_path: &str, suffix: &str, encoded: bool) -> Option<Target> {
        Some(Target {
            workspace_path: workspace_path.into(),
            suffix: suffix.into(),
            encoded,
        })
    }

    #[test]
    fn splits_directories_and_base_names() {
        assert_eq!(dirname("bids/a/doc.md"), "bids/a");
        assert_eq!(dirname("doc.md"), "");
        assert_eq!(basename("bids/a/doc.md"), "doc.md");
        assert_eq!(basename("doc.md"), "doc.md");
    }

    #[test]
    fn computes_relative_paths_between_folders_and_files() {
        assert_eq!(relative_path("bids/a", "bids/img.png"), "../img.png");
        assert_eq!(
            relative_path("archive/2026", "bids/img.png"),
            "../../bids/img.png"
        );
        assert_eq!(
            relative_path("archive/2026", "archive/2026/media/pic.png"),
            "media/pic.png"
        );
        assert_eq!(relative_path("", "img.png"), "img.png");
        assert_eq!(relative_path("bids/a", "bids/a/doc2.md"), "doc2.md");
    }

    #[test]
    fn joins_relative_paths_and_rejects_escapes() {
        assert_eq!(
            join_relative("archive/2026", "../img.png").as_deref(),
            Some("archive/img.png")
        );
        assert_eq!(join_relative("", "img.png").as_deref(), Some("img.png"));
        assert_eq!(join_relative("", "../img.png"), None);
        assert_eq!(join_relative("a", "../../x.png"), None);
    }

    #[test]
    fn resolves_local_targets_relative_to_the_document_folder() {
        assert_eq!(
            resolve_target("bids/a/doc.md", "../img.png"),
            target("bids/img.png", "", false)
        );
        assert_eq!(
            resolve_target("notes/other.md", "../bids/a/doc.md#top"),
            target("bids/a/doc.md", "#top", false)
        );
        assert_eq!(
            resolve_target("bids/a/doc.md", "site%20plan.png"),
            target("bids/a/site plan.png", "", true)
        );
    }

    #[test]
    fn skips_remote_fragment_absolute_and_escaping_targets() {
        for url in [
            "https://example.com/a.png",
            "//example.com/a.png",
            "#heading",
            "/a.png",
            "../a.png",
            "C:/a.png",
            "a\\b.png",
        ] {
            assert_eq!(resolve_target("doc.md", url), None, "{url}");
        }
    }

    #[test]
    fn detects_remote_urls_and_splits_suffixes() {
        assert!(is_remote_url("https://example.com"));
        assert!(is_remote_url("//example.com"));
        assert!(!is_remote_url("img.png"));
        assert_eq!(split_url_suffix("../doc.md#a?b"), ("../doc.md", "#a?b"));
        assert_eq!(split_url_suffix("img.png"), ("img.png", ""));
    }

    #[test]
    fn encodes_relative_paths_only_when_needed() {
        assert_eq!(
            encode_relative_path("../../bids/img.png", false),
            "../../bids/img.png"
        );
        assert_eq!(
            encode_relative_path("../site plan.png", false),
            "../site%20plan.png"
        );
        assert_eq!(encode_relative_path("Bildä.png", true), "Bild%C3%A4.png");
    }
}
