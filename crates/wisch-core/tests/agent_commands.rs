//! Counterparts of the retired TypeScript core, through
//! `call` with JSON like an MCP client.
mod common;

use common::{Spy, block_on, memory, tag, text};
use filekit::{Memory, Storage};
use serde_json::{Value, json};
use std::cell::Cell;
use wisch_core::agent_commands::*;
use wisch_core::history::{Kind, Timestamp, list_entries, read_entry};
use wisch_core::pipeline::Analysis;

const LAYOUT_FIELDS: &str = "// ---
// fields:
//   title: { type: string, required: true }
//   amount: { type: number }
// profile:
//   name: { type: string }
// ---
#set page(margin: 20mm)
";

const PROFILE: &str = r#"{"name":"Daugt GmbH","address":"Wien","theme":"classic"}"#;

const DOC_WITH_COMMENTS: &str = "---
# keep this comment
title: Offer # inline comment
counterparty:
  name: Alex
  city: Wien
# trailing comment
count: 2
---
Dear {{ counterparty.name }},

Keep every byte of this body.
";

/// 2026-12-21 10:00:00 UTC plus one second per call, like the TypeScript
/// test clock.
pub struct TestClock(Cell<i64>);

impl Clock for TestClock {
    fn now(&self) -> Timestamp {
        let tick = self.0.get();
        self.0.set(tick + 1);
        Timestamp(1_797_847_200_000 + tick * 1000)
    }
    fn today(&self) -> String {
        "2026-12-21".into()
    }
}

#[derive(Default)]
pub struct FakeRenderer {
    calls: Cell<usize>,
    fail: bool,
    last_path: std::cell::RefCell<String>,
    last_typst_empty: Cell<bool>,
    last_can_export: Cell<bool>,
}

impl Renderer for FakeRenderer {
    fn render(&self, analysis: &Analysis, _today: &str) -> Result<RenderOutput, String> {
        self.calls.set(self.calls.get() + 1);
        *self.last_path.borrow_mut() = analysis.path.clone();
        self.last_typst_empty.set(analysis.typst.is_empty());
        self.last_can_export.set(analysis.can_export);
        if self.fail {
            return Err("typst exploded".into());
        }
        Ok(RenderOutput {
            pdf: b"%PDF-fake".to_vec(),
            page_count: 2,
            pages: vec![vec![1, 2], vec![3, 4]],
            warnings: vec!["layout warning".into()],
        })
    }
}

struct Setup {
    storage: Memory,
    clock: TestClock,
    renderer: FakeRenderer,
}

impl Setup {
    fn new(files: &[(&str, &str)]) -> Self {
        Self {
            storage: memory(files),
            clock: TestClock(Cell::new(0)),
            renderer: FakeRenderer::default(),
        }
    }

    fn commands(&self) -> AgentCommands<'_, Memory> {
        AgentCommands {
            storage: self.storage.clone(),
            clock: &self.clock,
            renderer: Some(&self.renderer),
            browser_locale: "en-GB".into(),
        }
    }

    fn call(&self, name: &str, input: Value) -> Value {
        block_on(self.commands().call(name, &input))
    }

    fn text(&self, path: &str) -> String {
        block_on(text(&self.storage, path))
    }

    fn tag(&self, path: &str) -> String {
        block_on(tag(&self.storage, path))
    }

    fn kinds(&self, path: &str) -> Vec<Kind> {
        block_on(list_entries(&self.storage, path))
            .expect("list")
            .iter()
            .map(|e| e.kind)
            .collect()
    }

    /// The newest history entry's kind and source.
    fn newest(&self, path: &str) -> (Kind, String) {
        let entries = block_on(list_entries(&self.storage, path)).expect("list");
        let entry = entries.first().expect("an entry");
        (
            entry.kind,
            block_on(read_entry(&self.storage, path, &entry.id)).expect("read"),
        )
    }
}

fn ok(result: &Value) -> &Value {
    assert_eq!(result["ok"], true, "{result}");
    &result["value"]
}

fn error_code(result: &Value) -> &str {
    assert_eq!(result["ok"], false, "{result}");
    result["error"]["code"].as_str().unwrap_or_default()
}

fn stale(current: Option<&str>) -> Value {
    json!({"ok": false, "error": {"code": "stale", "currentVersionTag": current}})
}

#[test]
fn field_depth_includes_the_inserted_value() {
    for (n, value) in [(65, json!(1)), (63, json!({"a":[1]}))] {
        let field = vec!["part"; n].join(".");
        let error = set_frontmatter_field("hello", "doc.md", &field, &value).unwrap_err();
        assert_eq!(error.code, Code::InvalidInput);
    }
}

#[test]
fn export_checks_the_source_again_after_rendering() {
    struct Editor(Memory);
    impl Renderer for Editor {
        fn render(&self, analysis: &Analysis, today: &str) -> Result<RenderOutput, String> {
            block_on(self.0.write("a.md", b"changed", filekit::Expected::Any)).unwrap();
            FakeRenderer::default().render(analysis, today)
        }
    }
    let setup = Setup::new(&[("a.md", "old")]);
    let editor = Editor(setup.storage.clone());
    let mut commands = setup.commands();
    commands.renderer = Some(&editor);
    let result = block_on(commands.call("prepare_export", &json!({"path":"a.md"})));
    assert_eq!(result, stale(Some(&setup.tag("a.md"))));
    assert!(setup.kinds("a.md").is_empty());
}

mod schemas {
    use super::*;

    #[test]
    fn exports_a_json_schema_like_input_and_output_description_for_all_12_tools() {
        let schemas = tool_schemas();
        let list = schemas.as_array().expect("a list");
        let names: Vec<&str> = list
            .iter()
            .map(|s| s["name"].as_str().unwrap_or_default())
            .collect();
        assert_eq!(names, TOOL_NAMES);
        for schema in list {
            assert!(
                !schema["description"]
                    .as_str()
                    .unwrap_or_default()
                    .is_empty()
            );
            assert_eq!(schema["inputSchema"]["type"], "object");
            assert_eq!(
                schema["outputSchema"]["anyOf"].as_array().map(Vec::len),
                Some(2)
            );
        }
        assert_eq!(list.len(), 12);
    }

    // The schemas must match the fixture recorded from the TypeScript core.
    #[test]
    fn match_the_recorded_typescript_schemas() {
        let recorded: Value =
            serde_json::from_str(include_str!("../../../fixtures/core/agent-schemas.json"))
                .expect("fixture");
        assert_eq!(tool_schemas(), recorded);
    }

    #[test]
    fn mark_as_sent_is_not_available_to_agents() {
        let setup = Setup::new(&[("doc.md", "Hello\n")]);
        assert!(!TOOL_NAMES.iter().any(|name| name.contains("sent")));
        let text = tool_schemas().to_string();
        assert!(!text.contains("mark_as_sent") && !text.contains("markAsSent"));
        for name in ["mark_as_sent", "markAsSent", "record_entry"] {
            let result = setup.call(
                name,
                json!({"path": "doc.md", "baseVersionTag": setup.tag("doc.md")}),
            );
            assert_eq!(error_code(&result), "invalid-input");
        }
        // No tool can record a sent entry, whatever its input.
        let tag = setup.tag("doc.md");
        let saved = setup.call(
            "save_version",
            json!({"path": "doc.md", "baseVersionTag": tag, "name": "x", "kind": "sent"}),
        );
        assert_eq!(ok(&saved)["entry"]["kind"], "named");
        assert!(!setup.kinds("doc.md").contains(&Kind::Sent));
    }
}

mod reading {
    use super::*;

    #[test]
    fn lists_workspace_files_with_their_kinds_and_version_tags() {
        let setup = Setup::new(&[
            ("wisch.json", "{}"),
            ("profiles/daugt.json", PROFILE),
            ("themes/ocean/theme.json", r#"{"name":"Ocean"}"#),
            ("layouts/custom.typ", LAYOUT_FIELDS),
            ("templates/nda.md", "---\ntitle: NDA\n---\nBody\n"),
            ("bids/response.md", "# Offer\n"),
            ("bids/logo.png", "png"),
            (".wisch/hidden.md", "ignored"),
        ]);
        let result = setup.call("list_workspace", json!({}));
        let files = ok(&result)["files"].as_array().expect("files").clone();
        let find = |path: &str| files.iter().find(|f| f["path"] == path).cloned();
        assert_eq!(find(".wisch/hidden.md"), None);
        assert_eq!(
            find("bids/response.md").map(|f| f["kind"].clone()),
            Some(json!("document"))
        );
        assert_eq!(
            find("bids/logo.png").map(|f| f["kind"].clone()),
            Some(json!("asset"))
        );
        let with_id = |path: &str| find(path).map(|f| (f["kind"].clone(), f["id"].clone()));
        assert_eq!(
            with_id("templates/nda.md"),
            Some((json!("template"), json!("nda")))
        );
        assert_eq!(
            with_id("profiles/daugt.json"),
            Some((json!("profile"), json!("daugt")))
        );
        assert_eq!(
            with_id("themes/ocean/theme.json"),
            Some((json!("theme"), json!("ocean")))
        );
        assert_eq!(
            with_id("layouts/custom.typ"),
            Some((json!("layout"), json!("custom")))
        );
        assert_eq!(
            find("wisch.json").map(|f| f["kind"].clone()),
            Some(json!("workspace-settings"))
        );
        assert!(files.iter().all(|f| f["versionTag"].is_string()));
    }

    #[test]
    fn reads_a_file_with_content_kind_and_version_tag() {
        let setup = Setup::new(&[("bids/response.md", "# Offer\n")]);
        let result = setup.call("read_file", json!({"path": "bids/response.md"}));
        assert_eq!(
            result,
            json!({"ok": true, "value": {"path": "bids/response.md", "content": "# Offer\n", "versionTag": setup.tag("bids/response.md"), "kind": "document"}})
        );
        assert_eq!(
            error_code(&setup.call("read_file", json!({"path": "missing.md"}))),
            "not-found"
        );
    }

    #[test]
    fn reads_a_layout_field_declaration() {
        let setup = Setup::new(&[("layouts/custom.typ", LAYOUT_FIELDS)]);
        let result = setup.call("get_layout_fields", json!({"layout": "custom"}));
        let value = ok(&result);
        assert_eq!(value["layout"], "custom");
        assert_eq!(
            (
                &value["fields"]["title"]["type"],
                &value["fields"]["title"]["required"]
            ),
            (&json!("string"), &json!(true))
        );
        assert_eq!(
            (
                &value["fields"]["amount"]["type"],
                &value["fields"]["amount"]["required"]
            ),
            (&json!("number"), &json!(false))
        );
        assert_eq!(value["profile"]["name"]["type"], "string");
        assert_eq!(value["diagnostics"], json!([]));
        assert_eq!(
            error_code(&setup.call("get_layout_fields", json!({"layout": "nope"}))),
            "not-found"
        );
    }
}

mod create_document {
    use super::*;

    #[test]
    fn creates_a_blank_document_with_workspace_defaults_and_a_created_history_entry() {
        let setup = Setup::new(&[
            (
                "wisch.json",
                r#"{"profile":"daugt","theme":"classic","layout":"plain","locale":"de-DE"}"#,
            ),
            ("profiles/daugt.json", PROFILE),
        ]);
        let result = setup.call(
            "create_document",
            json!({"path": "bids/offer.md", "baseVersionTag": null, "title": "Offer for Alex"}),
        );
        ok(&result);
        let text = setup.text("bids/offer.md");
        for expected in [
            "title: Offer for Alex",
            "profile: daugt",
            "theme: classic",
            "layout: plain",
            "locale: de-DE",
        ] {
            assert!(text.contains(expected), "{expected} in {text}");
        }
        assert!(setup.kinds("bids/offer.md").contains(&Kind::Created));
    }

    #[test]
    fn copies_a_template_and_adds_the_template_field() {
        let setup = Setup::new(&[(
            "templates/nda.md",
            "---\ntitle: Mutual NDA\nterm_months: 24\n---\nConfidentiality lasts {{ term_months }} months.\n",
        )]);
        ok(&setup.call(
            "create_document",
            json!({"path": "contracts/nda-acme.md", "baseVersionTag": null, "template": "nda"}),
        ));
        let text = setup.text("contracts/nda-acme.md");
        for expected in [
            "title: Mutual NDA",
            "template: nda",
            "Confidentiality lasts {{ term_months }} months.",
            "layout: plain",
        ] {
            assert!(text.contains(expected), "{expected} in {text}");
        }
    }

    #[test]
    fn rejects_creating_over_an_existing_file_stale_and_missing_templates() {
        let setup = Setup::new(&[("doc.md", "Original\n")]);
        let tag = setup.tag("doc.md");
        assert_eq!(
            setup.call(
                "create_document",
                json!({"path": "doc.md", "baseVersionTag": null})
            ),
            stale(Some(&tag))
        );
        assert_eq!(setup.text("doc.md"), "Original\n");
        let missing = setup.call(
            "create_document",
            json!({"path": "new.md", "baseVersionTag": null, "template": "nope"}),
        );
        assert_eq!(error_code(&missing), "not-found");
    }
}

mod set_field {
    use super::*;

    #[test]
    fn changes_only_the_targeted_frontmatter_bytes_and_preserves_comments_other_fields_and_body() {
        let setup = Setup::new(&[("doc.md", DOC_WITH_COMMENTS)]);
        let tag = setup.tag("doc.md");
        let first = setup.call("set_field", json!({"path": "doc.md", "baseVersionTag": tag, "field": "counterparty.name", "value": "Sam"}));
        let expected = DOC_WITH_COMMENTS.replace("name: Alex", "name: Sam");
        assert_eq!(setup.text("doc.md"), expected);
        assert_ne!(ok(&first)["versionTag"], json!(tag));
        let next = setup.tag("doc.md");
        ok(&setup.call("set_field", json!({"path": "doc.md", "baseVersionTag": next, "field": "title", "value": "New Offer"})));
        assert_eq!(
            setup.text("doc.md"),
            expected.replace("Offer # inline", "New Offer # inline")
        );
    }

    #[test]
    fn adds_fields_and_creates_frontmatter_when_the_document_has_none() {
        let setup = Setup::new(&[("plain.md", "Hello world\n")]);
        let tag = setup.tag("plain.md");
        ok(&setup.call("set_field", json!({"path": "plain.md", "baseVersionTag": tag, "field": "recipient.name", "value": "Alex"})));
        let text = setup.text("plain.md");
        assert!(text.starts_with("---\n"));
        assert!(text.contains("recipient:\n  name: Alex"));
        assert!(text.ends_with("---\nHello world\n"));
    }

    #[test]
    fn rejects_invalid_source_without_writing_and_records_the_old_source_as_an_agent_edit_history_entry()
     {
        let broken = Setup::new(&[("broken.md", "---\ntitle: [unclosed\n---\nBody\n")]);
        let tag = broken.tag("broken.md");
        let rejected = broken.call(
            "set_field",
            json!({"path": "broken.md", "baseVersionTag": tag, "field": "title", "value": "Fixed"}),
        );
        assert_eq!(error_code(&rejected), "invalid-source");
        assert_eq!(broken.tag("broken.md"), tag);

        let setup = Setup::new(&[("doc.md", DOC_WITH_COMMENTS)]);
        let tag = setup.tag("doc.md");
        ok(&setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": tag, "field": "count", "value": 3}),
        ));
        assert_eq!(
            setup.newest("doc.md"),
            (Kind::AgentEdit, DOC_WITH_COMMENTS.to_owned())
        );
    }

    #[test]
    fn rejects_a_stale_version_tag() {
        let setup = Setup::new(&[("doc.md", DOC_WITH_COMMENTS)]);
        let old = setup.tag("doc.md");
        ok(&setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": old, "field": "count", "value": 5}),
        ));
        let after_first = setup.text("doc.md");
        let new = setup.tag("doc.md");
        let result = setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": old, "field": "count", "value": 99}),
        );
        assert_eq!(result, stale(Some(&new)));
        assert_eq!(setup.text("doc.md"), after_first);
    }

    #[test]
    fn rejects_setting_a_value_that_makes_the_document_invalid() {
        let setup = Setup::new(&[("doc.md", "---\ntitle: Offer\n---\nBody\n")]);
        let tag = setup.tag("doc.md");
        let result = setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": tag, "field": "profile", "value": 42}),
        );
        assert_eq!(error_code(&result), "invalid-source");
        assert_eq!(setup.text("doc.md"), "---\ntitle: Offer\n---\nBody\n");
    }

    #[test]
    fn set_field_depth_combined_path_value() {
        // A path may use at most 64 segments; the inserted value may nest within the remaining budget.
        let setup = Setup::new(&[("doc.md", "Hello\n")]);
        let field_of = |n: usize| vec!["part"; n].join(".");
        // 64 path segments + a scalar value: fits exactly.
        let tag = setup.tag("doc.md");
        let result = setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": tag, "field": field_of(64), "value": 1}),
        );
        assert!(result["ok"] == true, "{result}");
        // 64 path segments + a nested value would exceed 64 levels.
        let tag = setup.tag("doc.md");
        let result = setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": tag, "field": field_of(64), "value": json!({"x": 1})}),
        );
        assert_eq!(error_code(&result), "invalid-input");
        // 65 path segments + a scalar: rejected before any fallback builds objects.
        let tag = setup.tag("doc.md");
        let result = setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": tag, "field": field_of(65), "value": 1}),
        );
        assert_eq!(error_code(&result), "invalid-input");
        // 63 path segments + one nested level in the value: fits.
        let tag = setup.tag("doc.md");
        let result = setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": tag, "field": field_of(63), "value": json!({"x": 1})}),
        );
        assert!(result["ok"] == true, "{result}");
    }
}

mod replace_text {
    use super::*;

    #[test]
    fn replaces_exact_text_and_preserves_every_other_byte() {
        let setup = Setup::new(&[("doc.md", "# Offer\n\nHello Alex.\n")]);
        let tag = setup.tag("doc.md");
        let result = setup.call(
            "replace_text",
            json!({"path": "doc.md", "baseVersionTag": tag, "find": "Alex", "replace": "Sam"}),
        );
        assert_eq!(ok(&result)["replaced"], 1);
        assert_eq!(setup.text("doc.md"), "# Offer\n\nHello Sam.\n");
        assert_eq!(
            setup.newest("doc.md"),
            (Kind::AgentEdit, "# Offer\n\nHello Alex.\n".to_owned())
        );
    }

    #[test]
    fn fails_with_not_found_for_missing_text() {
        let setup = Setup::new(&[("doc.md", "Hello Alex.\n")]);
        let tag = setup.tag("doc.md");
        let result = setup.call(
            "replace_text",
            json!({"path": "doc.md", "baseVersionTag": tag, "find": "Nobody", "replace": "X"}),
        );
        assert_eq!(error_code(&result), "not-found");
        assert_eq!(setup.text("doc.md"), "Hello Alex.\n");
    }

    #[test]
    fn fails_with_ambiguous_when_the_text_occurs_more_than_once_unless_occurrence_selects_one() {
        let source = "One Alex, two Alex, three Alex.\n";
        let setup = Setup::new(&[("doc.md", source)]);
        let tag = setup.tag("doc.md");
        let ambiguous = setup.call(
            "replace_text",
            json!({"path": "doc.md", "baseVersionTag": tag, "find": "Alex", "replace": "Sam"}),
        );
        assert_eq!(error_code(&ambiguous), "ambiguous");
        assert_eq!(ambiguous["error"]["count"], 3);
        assert_eq!(setup.text("doc.md"), source);
        ok(&setup.call("replace_text", json!({"path": "doc.md", "baseVersionTag": tag, "find": "Alex", "replace": "Sam", "occurrence": 2})));
        assert_eq!(setup.text("doc.md"), "One Alex, two Sam, three Alex.\n");
        let new = setup.tag("doc.md");
        let out_of_range = setup.call("replace_text", json!({"path": "doc.md", "baseVersionTag": new, "find": "Alex", "replace": "Sam", "occurrence": 5}));
        assert_eq!(error_code(&out_of_range), "not-found");
    }

    #[test]
    fn rejects_a_stale_version_tag() {
        let setup = Setup::new(&[("doc.md", "Hello\n")]);
        let tag = setup.tag("doc.md");
        setup.call(
            "replace_text",
            json!({"path": "doc.md", "baseVersionTag": tag, "find": "Hello", "replace": "Hi"}),
        );
        let new = setup.tag("doc.md");
        let result = setup.call(
            "replace_text",
            json!({"path": "doc.md", "baseVersionTag": tag, "find": "Hi", "replace": "Bye"}),
        );
        assert_eq!(result, stale(Some(&new)));
        assert_eq!(setup.text("doc.md"), "Hi\n");
    }
}

mod write_document {
    use super::*;

    #[test]
    fn replaces_a_whole_document_creates_history_and_rejects_stale_tags() {
        let setup = Setup::new(&[("doc.md", "Old source\n")]);
        let tag = setup.tag("doc.md");
        ok(&setup.call(
            "write_document",
            json!({"path": "doc.md", "baseVersionTag": tag, "content": "New source\n"}),
        ));
        assert_eq!(setup.text("doc.md"), "New source\n");
        assert_eq!(
            setup.newest("doc.md"),
            (Kind::AgentEdit, "Old source\n".to_owned())
        );
        let new = setup.tag("doc.md");
        let result = setup.call(
            "write_document",
            json!({"path": "doc.md", "baseVersionTag": tag, "content": "Should not overwrite\n"}),
        );
        assert_eq!(result, stale(Some(&new)));
        assert_eq!(setup.text("doc.md"), "New source\n");
        ok(&setup.call(
            "write_document",
            json!({"path": "nested/new.md", "baseVersionTag": null, "content": "# New\n"}),
        ));
        assert_eq!(setup.text("nested/new.md"), "# New\n");
    }
}

mod write_file {
    use super::*;

    #[test]
    fn writes_profiles_themes_layouts_templates_and_wisch_json() {
        let setup = Setup::new(&[]);
        let files = [
            ("profiles/daugt.json", PROFILE),
            ("themes/ocean/theme.json", r#"{"name":"Ocean"}"#),
            ("layouts/custom.typ", LAYOUT_FIELDS),
            ("templates/nda.md", "---\ntitle: NDA\n---\nBody\n"),
            ("wisch.json", r#"{"layout":"plain"}"#),
        ];
        for (path, content) in files {
            ok(&setup.call(
                "write_file",
                json!({"path": path, "baseVersionTag": null, "content": content}),
            ));
            assert_eq!(setup.text(path), content);
        }
        let tag = setup.tag("profiles/daugt.json");
        ok(&setup.call("write_file", json!({"path": "profiles/daugt.json", "baseVersionTag": tag, "content": r#"{"name":"Daugt AG"}"#})));
        assert_eq!(setup.text("profiles/daugt.json"), r#"{"name":"Daugt AG"}"#);
    }

    #[test]
    fn refuses_path_escapes_and_non_writable_files() {
        let setup = Setup::new(&[]);
        for path in [
            "../outside.md",
            "profiles/../../escape.json",
            "/etc/passwd",
            "a\\b.json",
        ] {
            let result = setup.call(
                "write_file",
                json!({"path": path, "baseVersionTag": null, "content": "x"}),
            );
            assert_eq!(error_code(&result), "invalid-path", "{path}");
        }
        for path in [
            "bids/doc.md",
            ".wisch/history/x.json",
            "secret.txt",
            "node_modules/x.json",
        ] {
            let result = setup.call(
                "write_file",
                json!({"path": path, "baseVersionTag": null, "content": "x"}),
            );
            assert_eq!(error_code(&result), "path-not-allowed", "{path}");
        }
        assert!(block_on(common::file_paths(&setup.storage)).is_empty());
    }

    #[test]
    fn rejects_stale_tags_and_invalid_wisch_json() {
        let setup = Setup::new(&[("profiles/daugt.json", PROFILE)]);
        let tag = setup.tag("profiles/daugt.json");
        let create = setup.call(
            "write_file",
            json!({"path": "profiles/daugt.json", "baseVersionTag": null, "content": "{}"}),
        );
        assert_eq!(create, stale(Some(&tag)));
        setup.call("write_file", json!({"path": "profiles/daugt.json", "baseVersionTag": tag, "content": r#"{"name":"B"}"#}));
        let new = setup.tag("profiles/daugt.json");
        let result = setup.call("write_file", json!({"path": "profiles/daugt.json", "baseVersionTag": tag, "content": r#"{"name":"C"}"#}));
        assert_eq!(result, stale(Some(&new)));
        assert_eq!(setup.text("profiles/daugt.json"), r#"{"name":"B"}"#);
        let bad = setup.call(
            "write_file",
            json!({"path": "wisch.json", "baseVersionTag": null, "content": "not json"}),
        );
        assert_eq!(error_code(&bad), "invalid-source");
    }
}

mod validate {
    use super::*;

    const GOOD: &str = "---
title: Offer
layout: plain
profile: null
locale: en-GB
items:
  - { description: Work, quantity: 2, unit_price: 10 }
subtotal: =sum(items, quantity * unit_price)
total: =subtotal * 2
---
# Offer
Dear Alex, total {{ total | number }}.
";

    fn codes(value: &Value, key: &str) -> Vec<String> {
        value[key]
            .as_array()
            .into_iter()
            .flatten()
            .map(|d| d["code"].as_str().unwrap_or_default().to_owned())
            .collect()
    }

    #[test]
    fn passes_a_good_document() {
        let setup = Setup::new(&[("doc.md", GOOD)]);
        let result = setup.call("validate", json!({"path": "doc.md"}));
        let value = ok(&result);
        assert_eq!(value["canExport"], true);
        assert_eq!(value["blocking"], json!([]));
        assert!(
            value["diagnostics"]
                .as_array()
                .into_iter()
                .flatten()
                .all(|d| d["severity"] != "error")
        );
    }

    #[test]
    fn blocks_a_document_with_a_missing_required_layout_field() {
        let setup = Setup::new(&[
            ("layouts/custom.typ", LAYOUT_FIELDS),
            (
                "broken.md",
                "---\nlayout: custom\nprofile: null\n---\nHello {{ amount }}\n",
            ),
        ]);
        let result = setup.call("validate", json!({"path": "broken.md"}));
        let value = ok(&result);
        assert_eq!(value["canExport"], false);
        assert!(codes(value, "blocking").contains(&"missing-required-field".to_owned()));
        let problem = value["diagnostics"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|d| d["code"] == "missing-required-field")
            .expect("problem");
        assert_eq!(
            (&problem["source"], &problem["location"]),
            (&json!("layout"), &json!({"field": "title"}))
        );
    }

    #[test]
    fn passes_a_custom_layout_when_required_fields_are_present_even_when_the_layout_was_just_written()
     {
        let setup = Setup::new(&[]);
        setup.call(
            "write_file",
            json!({"path": "layouts/custom.typ", "baseVersionTag": null, "content": LAYOUT_FIELDS}),
        );
        setup.call(
            "write_document",
            json!({"path": "invoice.md", "baseVersionTag": null, "content": "---\nlayout: custom\nprofile: null\ntitle: Invoice\namount: 42\n---\nTotal {{ amount }}.\n"}),
        );
        let result = setup.call("validate", json!({"path": "invoice.md"}));
        let value = ok(&result);
        assert_eq!(value["canExport"], true);
        assert!(
            value["diagnostics"]
                .as_array()
                .into_iter()
                .flatten()
                .all(|d| d["severity"] != "error")
        );
    }

    #[test]
    fn reports_resolution_formula_placeholder_media_and_markdown_problems() {
        let setup = Setup::new(&[
            (
                "doc.md",
                "---\nprofile: missing\nlayout: custom\ntotal: =nope + 1\n---\nUnknown {{ nowhere }}.\n![Site](missing.png)\n[broken](#nope)\n",
            ),
            ("layouts/custom.typ", LAYOUT_FIELDS),
        ]);
        let result = setup.call("validate", json!({"path": "doc.md"}));
        let value = ok(&result);
        assert_eq!(value["canExport"], false);
        let codes = codes(value, "diagnostics");
        for code in [
            "missing-profile",
            "formula-unknown-field",
            "unknown-placeholder",
            "missing-media",
            "broken-reference",
            "missing-required-field",
        ] {
            assert!(codes.contains(&code.to_owned()), "{code} in {codes:?}");
        }
    }

    #[test]
    fn returns_not_found_for_a_missing_document() {
        let setup = Setup::new(&[]);
        assert_eq!(
            error_code(&setup.call("validate", json!({"path": "missing.md"}))),
            "not-found"
        );
    }
}

mod rendering {
    use super::*;

    #[test]
    fn delegates_to_the_injected_renderer_and_returns_pages_and_warnings() {
        let setup = Setup::new(&[("doc.md", "---\ntitle: Hi\n---\nHello world.\n")]);
        let result = setup.call("render_preview", json!({"path": "doc.md"}));
        let value = ok(&result);
        assert_eq!(value["pageCount"], 2);
        assert_eq!(value["pages"], json!(["AQI=", "AwQ="]));
        assert_eq!(value["warnings"], json!(["layout warning"]));
        assert_eq!(setup.renderer.calls.get(), 1);
        assert_eq!(*setup.renderer.last_path.borrow(), "doc.md");
        assert!(!setup.renderer.last_typst_empty.get());
        assert!(setup.renderer.last_can_export.get());
    }

    #[test]
    fn turns_renderer_failures_into_render_failed_and_reports_a_missing_renderer() {
        let mut failing = Setup::new(&[("doc.md", "Hello\n")]);
        failing.renderer.fail = true;
        let failed = failing.call("render_preview", json!({"path": "doc.md"}));
        assert_eq!(error_code(&failed), "render-failed");
        assert_eq!(failed["error"]["message"], "typst exploded");

        let setup = Setup::new(&[("doc.md", "Hello\n")]);
        let commands = AgentCommands {
            storage: setup.storage.clone(),
            clock: &setup.clock,
            renderer: None,
            browser_locale: "en".into(),
        };
        let unsupported = block_on(commands.call("render_preview", &json!({"path": "doc.md"})));
        assert_eq!(error_code(&unsupported), "not-supported");
    }

    #[test]
    fn refuses_a_blocked_document_without_rendering() {
        let setup = Setup::new(&[
            ("layouts/custom.typ", LAYOUT_FIELDS),
            (
                "broken.md",
                "---\nlayout: custom\nprofile: null\n---\nNo title field.\n",
            ),
        ]);
        let result = setup.call("prepare_export", json!({"path": "broken.md"}));
        assert_eq!(error_code(&result), "blocked");
        let blocking: Vec<&Value> = result["error"]["blocking"]
            .as_array()
            .into_iter()
            .flatten()
            .collect();
        assert!(
            blocking
                .iter()
                .any(|d| d["code"] == "missing-required-field")
        );
        assert_eq!(setup.renderer.calls.get(), 0);
    }

    #[test]
    fn returns_the_pdf_when_the_document_is_exportable() {
        let setup = Setup::new(&[(
            "doc.md",
            "---\ntitle: Offer\nprofile: null\nlayout: plain\nlocale: en-GB\n---\nHello.\n",
        )]);
        let result = setup.call("prepare_export", json!({"path": "doc.md"}));
        let value = ok(&result);
        assert_eq!(value["pdf"], "JVBERi1mYWtl"); // "%PDF-fake"
        assert_eq!(value["pageCount"], 2);
        assert_eq!(value["warnings"], json!(["layout warning"]));
        assert_eq!(setup.renderer.calls.get(), 1);
        assert!(setup.kinds("doc.md").contains(&Kind::Export));
    }
}

// The tools render through the Rust engine, not only through a fake.
#[test]
fn prepare_export_renders_a_real_pdf_with_the_rust_engine() {
    use wisch_core::render::{BUNDLED, Compiler};
    let fonts_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src/render/fonts");
    let fonts = BUNDLED
        .iter()
        .map(|name| {
            (
                name.to_string(),
                std::fs::read(fonts_dir.join(name)).expect("font"),
            )
        })
        .collect();
    let compiler = Compiler::new(&fonts).expect("compiler");
    let setup = Setup::new(&[(
        "doc.md",
        "---\ntitle: Offer\nprofile: null\n---\n# Offer\n\nHello {{ title }}.\n",
    )]);
    let commands = AgentCommands {
        storage: setup.storage.clone(),
        clock: &setup.clock,
        renderer: Some(&compiler),
        browser_locale: "en-GB".into(),
    };
    let export = block_on(commands.prepare_export(&json!({"path": "doc.md"}))).expect("export");
    assert!(export.pdf.starts_with(b"%PDF-"));
    assert_eq!(export.page_count, 1);
    let preview = block_on(commands.call("render_preview", &json!({"path": "doc.md"})));
    assert_eq!(ok(&preview)["pageCount"], 1);
    assert!(setup.kinds("doc.md").contains(&Kind::Export));
}

mod save_version {
    use super::*;

    #[test]
    fn creates_a_named_history_entry_and_rejects_stale_tags() {
        let setup = Setup::new(&[("doc.md", "Version one\n")]);
        let tag = setup.tag("doc.md");
        let saved = setup.call(
            "save_version",
            json!({"path": "doc.md", "baseVersionTag": tag, "name": "Sent to Alex"}),
        );
        let entry = &ok(&saved)["entry"];
        assert_eq!(
            (&entry["kind"], &entry["name"]),
            (&json!("named"), &json!("Sent to Alex"))
        );
        assert_eq!(entry["createdAt"], "2026-12-21T10:00:00.000Z");
        assert_eq!(
            setup.newest("doc.md"),
            (Kind::Named, "Version one\n".to_owned())
        );
        assert_eq!(
            setup.call(
                "save_version",
                json!({"path": "doc.md", "baseVersionTag": "old-tag", "name": "Old"})
            ),
            stale(Some(&tag))
        );
        let nameless = setup.call(
            "save_version",
            json!({"path": "doc.md", "baseVersionTag": tag, "name": "   "}),
        );
        assert_eq!(error_code(&nameless), "invalid-input");
    }

    #[test]
    fn numbers_versions_and_generates_a_changelog_from_diffs_and_notes() {
        let setup = Setup::new(&[(
            "doc.md",
            "---\ntitle: Offer\nterm_months: 12\n---\nHello world.\n",
        )]);
        let tag = setup.tag("doc.md");
        let first = setup.call(
            "save_version",
            json!({"path": "doc.md", "baseVersionTag": tag, "note": "First offer"}),
        );
        let first_entry = &ok(&first)["entry"];
        assert_eq!(first_entry["name"], "v1");
        assert_eq!(first_entry["note"], "First offer");

        let changed = setup.call(
            "write_document",
            json!({
                "path": "doc.md",
                "baseVersionTag": tag,
                "content": "---\ntitle: Offer\nterm_months: 24\n---\nHello again.\n",
            }),
        );
        let tag2 = ok(&changed)["versionTag"].as_str().unwrap().to_owned();
        let second = setup.call(
            "save_version",
            json!({"path": "doc.md", "baseVersionTag": tag2, "note": "Longer term"}),
        );
        assert_eq!(ok(&second)["entry"]["name"], "v2");

        let commands = setup.commands();
        let listed = block_on(commands.list_versions(&json!({"path": "doc.md"}))).unwrap();
        assert_eq!(listed["suggestedName"], "v3");
        assert_eq!(listed["versions"].as_array().unwrap().len(), 2);

        let changelog = block_on(commands.changelog(&json!({"path": "doc.md"}))).unwrap();
        let markdown = changelog["markdown"].as_str().unwrap();
        assert!(markdown.contains("## v1 ("), "{markdown}");
        assert!(markdown.contains("Note: First offer"), "{markdown}");
        assert!(markdown.contains("Initial version."), "{markdown}");
        assert!(markdown.contains("## v2 ("), "{markdown}");
        assert!(markdown.contains("`term_months`: 12 -> 24"), "{markdown}");
        assert!(markdown.contains("Note: Longer term"), "{markdown}");

        let compared = block_on(
            commands.compare_versions(&json!({"path": "doc.md", "from": "v1", "to": "v2"})),
        )
        .unwrap();
        assert!(
            compared["fields"]
                .as_array()
                .unwrap()
                .iter()
                .any(|field| field["path"] == "term_months")
        );
        let missing = block_on(commands.compare_versions(&json!({"path": "doc.md", "from": "v9"})))
            .unwrap_err();
        assert_eq!(missing.code, Code::NotFound);

        let restored =
            block_on(commands.restore_version(
                &json!({"path": "doc.md", "baseVersionTag": tag2, "version": "v1"}),
            ))
            .unwrap();
        assert!(
            restored["entry"]["name"]
                .as_str()
                .unwrap()
                .starts_with("Restored from")
        );
        assert_eq!(
            setup.text("doc.md"),
            "---\ntitle: Offer\nterm_months: 12\n---\nHello world.\n"
        );
        let stale =
            block_on(commands.restore_version(
                &json!({"path": "doc.md", "baseVersionTag": tag2, "version": "v1"}),
            ))
            .unwrap_err();
        assert_eq!(stale.code, Code::Stale);
    }
}

mod robustness {
    use super::*;

    #[test]
    fn works_without_a_supplied_workspace_index_and_never_throws_on_invalid_input() {
        let setup = Setup::new(&[
            ("doc.md", "---\ntitle: Offer\n---\nHello.\n"),
            ("profiles/daugt.json", PROFILE),
            ("layouts/custom.typ", LAYOUT_FIELDS),
        ]);
        ok(&setup.call("list_workspace", json!({})));
        let validated = setup.call("validate", json!({"path": "doc.md"}));
        assert_eq!(ok(&validated)["canExport"], true);
        let bad = setup.call(
            "set_field",
            json!({"path": "doc.md", "baseVersionTag": 123, "field": "title", "value": "X"}),
        );
        assert_eq!(error_code(&bad), "invalid-input");
        let escape = setup.call(
            "write_document",
            json!({"path": "../escape.md", "baseVersionTag": null, "content": "x"}),
        );
        assert_eq!(error_code(&escape), "invalid-path");
        assert_eq!(
            error_code(&setup.call("replace_text", Value::Null)),
            "invalid-input"
        );
        for name in TOOL_NAMES {
            for input in [
                Value::Null,
                json!([]),
                json!("x"),
                json!({}),
                json!({"path": 5}),
                json!({"path": "doc.md"}),
            ] {
                let result = setup.call(name, input);
                assert!(result["ok"].is_boolean(), "{name}: {result}");
            }
        }
    }

    // Data safety: a stale edit never overwrites the newer file, through
    // any writing tool.
    #[test]
    fn a_stale_edit_is_rejected_by_every_writing_tool_and_never_overwrites() {
        let setup = Setup::new(&[
            ("doc.md", "---\ntitle: A\n---\nNewest text\n"),
            ("profiles/p.json", "{}"),
        ]);
        let doc_tag = setup.tag("doc.md");
        let profile_tag = setup.tag("profiles/p.json");
        // Someone else changes both files after the agent read them.
        setup.call("write_document", json!({"path": "doc.md", "baseVersionTag": doc_tag, "content": "---\ntitle: B\n---\nNewer text\n"}));
        setup.call("write_file", json!({"path": "profiles/p.json", "baseVersionTag": profile_tag, "content": "{\"v\":2}"}));
        let doc_now = setup.text("doc.md");
        let calls = [
            (
                "create_document",
                json!({"path": "doc.md", "baseVersionTag": doc_tag}),
            ),
            (
                "set_field",
                json!({"path": "doc.md", "baseVersionTag": doc_tag, "field": "title", "value": "C"}),
            ),
            (
                "replace_text",
                json!({"path": "doc.md", "baseVersionTag": doc_tag, "find": "Newer", "replace": "Old"}),
            ),
            (
                "write_document",
                json!({"path": "doc.md", "baseVersionTag": doc_tag, "content": "stale"}),
            ),
            (
                "save_version",
                json!({"path": "doc.md", "baseVersionTag": doc_tag, "name": "v"}),
            ),
            (
                "write_file",
                json!({"path": "profiles/p.json", "baseVersionTag": profile_tag, "content": "{}"}),
            ),
        ];
        for (name, input) in calls {
            let result = setup.call(name, input);
            assert_eq!(error_code(&result), "stale", "{name}");
            assert!(result["error"]["currentVersionTag"].is_string(), "{name}");
        }
        assert_eq!(setup.text("doc.md"), doc_now);
        assert_eq!(setup.text("profiles/p.json"), "{\"v\":2}");
    }

    // Data safety: if the document write fails after the "Before agent
    // edit" entry, or the history entry fails, both stay readable.
    #[test]
    fn a_failure_between_document_write_and_history_entry_leaves_both_readable() {
        let original = "---\ntitle: A\n---\nOriginal\n";
        for fail_at in 0..6 {
            let setup = Setup::new(&[("doc.md", original)]);
            let tag = setup.tag("doc.md");
            let spy = Spy::new(setup.storage.clone());
            spy.fail_write.set(Some(fail_at));
            let commands = AgentCommands {
                storage: &spy,
                clock: &setup.clock,
                renderer: None,
                browser_locale: "en".into(),
            };
            let result = block_on(commands.call(
                "write_document",
                &json!({"path": "doc.md", "baseVersionTag": tag, "content": "New\n"}),
            ));
            let doc = setup.text("doc.md");
            assert!(doc == original || doc == "New\n", "write {fail_at}: {doc}");
            if result["ok"] == true {
                assert_eq!(doc, "New\n");
            }
            // History is readable and every listed entry has its source.
            let entries =
                block_on(list_entries(&setup.storage, "doc.md")).expect("history readable");
            assert_eq!(
                entries.len(),
                usize::from(doc == "New\n"),
                "write {fail_at}"
            );
            assert_eq!(result["ok"], doc == "New\n");
            for entry in &entries {
                assert_eq!(
                    block_on(read_entry(&setup.storage, "doc.md", &entry.id))
                        .ok()
                        .as_deref(),
                    Some(original)
                );
            }
            // A later edit works, from whatever state is left.
            let current = setup.tag("doc.md");
            let retry = setup.call(
                "write_document",
                json!({"path": "doc.md", "baseVersionTag": current, "content": "Again\n"}),
            );
            assert_eq!(retry["ok"], true, "after write {fail_at}: {retry}");
            assert!(
                !block_on(list_entries(&setup.storage, "doc.md"))
                    .expect("history")
                    .is_empty()
            );
            let _ = spy.written_paths();
        }
    }

    #[test]
    fn failed_creation_leaves_neither_document_nor_snapshot() {
        for fail_at in 0..4 {
            let setup = Setup::new(&[]);
            let spy = Spy::new(setup.storage.clone());
            spy.fail_write.set(Some(fail_at));
            let commands = AgentCommands {
                storage: &spy,
                clock: &setup.clock,
                renderer: None,
                browser_locale: "en".into(),
            };
            let result = block_on(commands.call(
                "write_document",
                &json!({"path": "new.md", "baseVersionTag": null, "content": "Kept\n"}),
            ));
            assert_eq!(error_code(&result), "internal");
            assert!(block_on(common::file_paths(&setup.storage)).is_empty());
            let again = block_on(commands.call(
                "write_document",
                &json!({"path": "new.md", "baseVersionTag": null, "content": "Other\n"}),
            ));
            assert_eq!(again["ok"], true);
            assert_eq!(setup.text("new.md"), "Other\n");
            assert_eq!(setup.kinds("new.md"), [Kind::Created]);
        }
    }
}

impl<S: Storage> Storage for &Spy<S> {
    async fn list(&self) -> filekit::Result<Vec<filekit::Entry>> {
        (*self).list().await
    }
    async fn read(&self, path: &str) -> filekit::Result<filekit::File> {
        (*self).read(path).await
    }
    async fn write(
        &self,
        path: &str,
        bytes: &[u8],
        expected: filekit::Expected<'_>,
    ) -> filekit::Result<filekit::Tag> {
        (*self).write(path, bytes, expected).await
    }
    async fn delete(&self, path: &str, expected: Option<&str>) -> filekit::Result<()> {
        (*self).delete(path, expected).await
    }
    async fn mkdir(&self, path: &str) -> filekit::Result<()> {
        (*self).mkdir(path).await
    }
    async fn delete_directory(&self, path: &str) -> filekit::Result<()> {
        (*self).delete_directory(path).await
    }
}

mod currency {
    use super::*;

    fn analyzed(files: &[(&str, &str)]) -> Analysis {
        let storage = memory(files);
        block_on(analyze_document(&storage, "a.md", "en-GB", "2026-12-24"))
            .expect("analysed")
            .analysis
    }

    #[test]
    fn money_and_layouts_use_the_profiles_currency_by_default() {
        let profile = ("profiles/ann.json", r#"{"name": "Ann", "currency": "CHF"}"#);
        let plain = analyzed(&[
            profile,
            ("a.md", "---\nprofile: ann\nn: 12\n---\n{{ n | money }}\n"),
        ]);
        assert_eq!(plain.markdown.trim(), "CHF\u{a0}12.00");
        let main = wisch_core::pipeline::compose(&plain).main;
        assert!(main.contains("\"currency\": \"CHF\""), "{main}");
        // The document's own currency wins.
        let own = analyzed(&[
            profile,
            (
                "a.md",
                "---\nprofile: ann\ncurrency: EUR\nn: 12\n---\n{{ n | money }}\n",
            ),
        ]);
        assert_eq!(own.markdown.trim(), "€12.00");
    }
}
