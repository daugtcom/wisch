//! Counterparts of the retired TypeScript core, for the Rust format guide.
mod common;

use common::{block_on, memory, tag, text};
use serde_json::json;
use std::collections::BTreeMap;
use wisch_core::agents::*;
use wisch_core::workspace::WorkspaceIndex;

const SOURCE: &str = "---\nprofile: daugt\nlayout: tender-response\ntitle: Offer\n---\n# Offer\n\nDear {{ recipient.name }},\n";

mod copy_for_ai {
    use super::*;

    #[test]
    fn puts_the_guide_document_declaration_and_profile_on_one_plain_text_payload() {
        let declaration = json!({
            "fields": {"recipient": {"type": "object", "required": true, "fields": {"name": {"type": "string", "required": true}}}},
            "profile": {"name": {"type": "string", "required": true}}
        });
        let profile = json!({"name": "Daugt GmbH", "city": "Wien"});
        let text = build_copy_for_ai_text(&CopyForAi {
            document_path: "bids/offer.md",
            source: SOURCE,
            layout: Some(("tender-response", &declaration)),
            profile: Some(("daugt", &profile)),
        });
        assert!(text.contains(FORMAT_GUIDE.trim_end()));
        for expected in [
            "`bids/offer.md`",
            SOURCE.trim_end(),
            "## Layout field declaration: `tender-response`",
            "recipient:",
            "required: true",
            "## Selected profile: `daugt`",
            "\"name\": \"Daugt GmbH\"",
            "## Reply format",
            "```markdown",
        ] {
            assert!(text.contains(expected), "{expected}");
        }
    }

    #[test]
    fn omits_empty_layout_declarations_and_missing_profiles() {
        let empty = json!({"fields": {}, "profile": {}});
        let text = build_copy_for_ai_text(&CopyForAi {
            document_path: "notes.md",
            source: "# Notes\n",
            layout: Some(("plain", &empty)),
            profile: None,
        });
        assert!(text.contains("# Notes"));
        assert!(!text.contains("## Layout field declaration"));
        assert!(!text.contains("## Selected profile"));
    }

    #[test]
    fn uses_a_longer_fence_when_the_document_contains_a_code_fence() {
        let source = "# Doc\n\n```js\nconst x = 1\n```\n";
        let text = build_copy_for_ai_text(&CopyForAi {
            document_path: "doc.md",
            source,
            layout: None,
            profile: None,
        });
        assert!(text.contains(&format!("````markdown\n{source}````")));
    }

    #[test]
    fn reads_the_selected_layout_declaration_and_profile_from_the_workspace() {
        let storage = memory(&[
            (
                "wisch.json",
                r#"{"profile":"daugt","layout":"tender-response"}"#,
            ),
            (
                "profiles/daugt.json",
                r#"{"name":"Daugt GmbH","address":"Wien"}"#,
            ),
            (
                "layouts/tender-response.typ",
                "// ---\n// fields:\n//   recipient.name: { type: string, required: true }\n// profile:\n//   name: { type: string, required: true }\n// ---\n#set page(margin: 20mm)\n",
            ),
        ]);
        let index = block_on(WorkspaceIndex::load(&storage));
        let text = block_on(collect_copy_for_ai_text(
            &storage,
            index.files(),
            "offer.md",
            "# Offer\n",
        ));
        assert!(text.contains("## Layout field declaration: `tender-response`"));
        assert!(text.contains("recipient.name"));
        assert!(text.contains("## Selected profile: `daugt`"));
        assert!(text.contains("Daugt GmbH"));
    }

    #[test]
    fn honours_document_frontmatter_over_workspace_defaults() {
        let storage = memory(&[
            ("wisch.json", r#"{"profile":"daugt","layout":"custom"}"#),
            ("profiles/daugt.json", r#"{"name":"Workspace profile"}"#),
            ("profiles/other.json", r#"{"name":"Document profile"}"#),
            (
                "layouts/custom.typ",
                "// ---\n// fields:\n//   title: { type: string }\n// ---\n",
            ),
        ]);
        let index = block_on(WorkspaceIndex::load(&storage));
        let text = block_on(collect_copy_for_ai_text(
            &storage,
            index.files(),
            "offer.md",
            "---\nprofile: other\n---\n# Offer\n",
        ));
        assert!(text.contains("Document profile"));
        assert!(!text.contains("Workspace profile"));
        assert!(text.contains("Layout field declaration: `custom`"));
    }
}

mod paste_from_ai {
    use super::*;

    #[test]
    fn extracts_the_document_from_a_markdown_fence_with_surrounding_prose() {
        let answer = "Here is the updated document:\n\n```markdown\n---\ntitle: Offer\n---\n# Offer\n\nDear Ms Berger,\n```\n\nLet me know if you want changes.";
        assert_eq!(
            extract_markdown_from_ai_answer(answer),
            "---\ntitle: Offer\n---\n# Offer\n\nDear Ms Berger,\n"
        );
    }

    #[test]
    fn accepts_an_md_fence_and_fence_info_trailing_spaces() {
        assert_eq!(
            extract_markdown_from_ai_answer("```md  \r\n# Hi\r\n\r\nBody\r\n```"),
            "# Hi\n\nBody\n"
        );
    }

    #[test]
    fn returns_plain_answers_unchanged_apart_from_outer_whitespace_and_trailing_newline() {
        assert_eq!(
            extract_markdown_from_ai_answer("\n# Hi\n\nBody\n\n"),
            "# Hi\n\nBody\n"
        );
    }

    #[test]
    fn returns_an_empty_string_for_blank_input() {
        assert_eq!(extract_markdown_from_ai_answer("   \n"), "");
        assert_eq!(extract_markdown_from_ai_answer("```markdown\n\n```"), "");
    }
}

mod agents_md {
    use super::*;

    #[test]
    fn starts_with_the_wisch_marker_and_contains_the_static_format_guide() {
        let content = agents_md_content(None);
        assert!(content.starts_with(AGENTS_MD_MARKER));
        assert!(content.contains(FORMAT_GUIDE.trim_end()));
    }

    #[test]
    fn does_not_embed_a_workspace_file_inventory_that_would_go_stale() {
        let content = agents_md_content(None);
        for stale in [
            "## This workspace",
            "- Profiles:",
            "- Templates:",
            "- Layouts:",
            "- Themes:",
        ] {
            assert!(!content.contains(stale), "{stale}");
        }
    }

    #[test]
    fn tells_agents_to_inspect_the_workspace_folders_directly() {
        assert!(FORMAT_GUIDE.contains("## Read the current workspace first"));
        for location in [
            "wisch.json",
            "profiles/*.json",
            "templates/**/*.md",
            "themes/*/theme.json",
            "layouts/*.typ",
        ] {
            assert!(FORMAT_GUIDE.contains(location), "{location}");
        }
    }

    fn content() -> String {
        agents_md_content(Some("Format guide\n"))
    }

    #[test]
    fn writes_agents_md_at_the_workspace_root_when_absent() {
        let storage = memory(&[]);
        assert_eq!(
            block_on(write_agents_md(&storage, &content())),
            WriteAgentsMd::Written
        );
        assert_eq!(block_on(text(&storage, "AGENTS.md")), content());
    }

    #[test]
    fn is_a_no_op_when_agents_md_already_has_the_same_content() {
        let storage = memory(&[("AGENTS.md", &content())]);
        let before = block_on(tag(&storage, "AGENTS.md"));
        assert_eq!(
            block_on(write_agents_md(&storage, &content())),
            WriteAgentsMd::Unchanged
        );
        assert_eq!(block_on(tag(&storage, "AGENTS.md")), before);
    }

    #[test]
    fn refreshes_a_wisch_managed_agents_md_when_the_format_guide_changes() {
        let storage = memory(&[("AGENTS.md", &agents_md_content(Some("Old guide\n")))]);
        assert_eq!(
            block_on(write_agents_md(&storage, &content())),
            WriteAgentsMd::Updated
        );
        assert_eq!(block_on(text(&storage, "AGENTS.md")), content());
    }

    #[test]
    fn migrates_a_legacy_unmarked_wisch_generated_agents_md() {
        let legacy = "# Wisch format guide\n\nOld guide\n\n## This workspace\n\nNames of the workspace files currently present:\n\n- Profiles: daugt\n- Templates: none\n- Layouts: none\n- Themes: none\n";
        let storage = memory(&[("AGENTS.md", legacy)]);
        assert_eq!(
            block_on(write_agents_md(&storage, &content())),
            WriteAgentsMd::Updated
        );
        assert_eq!(block_on(text(&storage, "AGENTS.md")), content());
    }

    #[test]
    fn never_overwrites_a_user_authored_agents_md_with_different_content() {
        let storage = memory(&[("AGENTS.md", "My own agent instructions.\n")]);
        assert_eq!(
            block_on(write_agents_md(&storage, &content())),
            WriteAgentsMd::ExistsDifferent
        );
        assert_eq!(
            block_on(text(&storage, "AGENTS.md")),
            "My own agent instructions.\n"
        );
    }
}

mod format_guide {
    use super::*;

    #[test]
    fn covers_every_reserved_frontmatter_field() {
        for field in [
            "profile", "theme", "layout", "locale", "title", "date", "template",
        ] {
            assert!(FORMAT_GUIDE.contains(field), "{field}");
        }
    }

    #[test]
    fn covers_directives_filters_formulas_references_and_layouts() {
        for text in [
            "::pagebreak",
            ":::signatures",
            "::signature{",
            "::qr{",
            "::payment-qr{",
            "payment_qr",
            "money",
            "{{ currentDate | date }}",
            "date",
            "number",
            "\\=",
            "{#",
            "plain",
            "letter",
            "proposal",
            "agreement",
            "invoice",
        ] {
            assert!(FORMAT_GUIDE.contains(text), "{text}");
        }
    }

    #[test]
    fn shows_a_valid_layout_declaration_for_document_list_item_and_profile_fields() {
        let example = FORMAT_GUIDE
            .split("```typst\n")
            .nth(1)
            .and_then(|rest| rest.split("\n```").next())
            .unwrap_or_default();
        assert!(
            example.contains("// fields:")
                && example.contains("of:")
                && example.contains("// profile:")
        );
        let parsed = wisch_core::layouts::parse(example);
        assert_eq!(parsed["diagnostics"], json!([]));
        let declaration = &parsed["declaration"];
        assert_eq!(declaration["fields"]["items"]["type"], "list");
        assert_eq!(
            declaration["fields"]["items"]["of"]["quantity"]["type"],
            "number"
        );
        assert_eq!(declaration["profile"]["name"]["required"], true);
    }

    #[test]
    fn is_under_2_500_words() {
        assert!(FORMAT_GUIDE.split_whitespace().count() < 2500);
    }

    // Rust-only: the guide describes MiniJinja, and its example documents
    // fill without placeholder problems in the Rust engine.
    #[test]
    fn describes_minijinja_and_its_examples_fill_cleanly() {
        assert!(FORMAT_GUIDE.contains("MiniJinja"));
        assert!(!FORMAT_GUIDE.contains("use Liquid"));
        let mut workspace = BTreeMap::new();
        workspace.insert(
            "profiles/daugt.json".to_owned(),
            br#"{"name":"Daugt GmbH"}"#.to_vec(),
        );
        let files: Vec<String> = workspace.keys().cloned().collect();
        let examples: Vec<&str> = FORMAT_GUIDE
            .split("```md\n")
            .skip(1)
            .filter_map(|rest| rest.split("\n```").next())
            .filter(|example| example.starts_with("---\n"))
            .collect();
        assert_eq!(examples.len(), 4);
        for example in examples {
            let input = wisch_core::pipeline::Input {
                workspace: &workspace,
                files: &files,
                path: "example.md",
                source: example,
                browser_locale: "en-GB",
                today: "2026-12-21",
            };
            let analysis = wisch_core::pipeline::analyze(&input).expect("analyze");
            let problems: Vec<&serde_json::Value> = analysis
                .diagnostics
                .as_array()
                .into_iter()
                .flatten()
                .filter(|d| {
                    d["source"] == "placeholder"
                        || d["source"] == "formula"
                        || d["source"] == "markdown"
                })
                .collect();
            assert!(problems.is_empty(), "{example}\n{problems:?}");
        }
    }
}

// Rust-only: the template rules the guide states hold in the engine.
#[test]
fn guide_template_rules_hold() {
    let fill = |source: &str, data: serde_json::Value| {
        wisch_core::placeholders::fill(
            source,
            &json!({"data": data, "profile": null, "locale": "en-GB"}),
        )
    };
    for rule in [
        "default(\"none\")",
        "join(\", \")",
        "{% filter %}",
        "{% set x %}",
        "are false",
    ] {
        assert!(FORMAT_GUIDE.contains(rule), "{rule}");
    }
    let filled = fill(
        "{{ note | default(\"none\") }}; {{ tags | join(\", \") }}",
        json!({"note": "", "tags": ["a", "b"]}),
    );
    assert_eq!(filled["markdown"], "none; a, b");
    assert_eq!(filled["diagnostics"], json!([]));
    let falsy = fill(
        "{% if discount %}Discount.{% endif %}End",
        json!({"discount": 0}),
    );
    assert_eq!(falsy["markdown"], "End");
    let whole = fill("{{ tags }}", json!({"tags": ["a"]}));
    assert!(!whole["diagnostics"].as_array().expect("list").is_empty());
    let captured = fill("{% set x %}y{% endset %}{{ x }}", json!({}));
    assert!(!captured["diagnostics"].as_array().expect("list").is_empty());
}
