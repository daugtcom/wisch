//! Counterparts of the retired TypeScript core (`tests/templates.rs`
//! covers MiniJinja placeholders.)
mod common;

use common::{block_on, memory, text};
use filekit::{Expected, Storage};
use wisch_core::templates::*;

const NDA_TEMPLATE: &str = "---
title: Mutual NDA
counterparty:
  name:
  address:
term_months: 24
---
This agreement is made between {{ profile.name }} and {{ counterparty.name }}, {{ counterparty.address }}.
Confidentiality lasts {{ term_months }} months.
";

mod create_from_template {
    use super::*;

    #[test]
    fn returns_missing_template_when_the_template_does_not_exist() {
        let storage = memory(&[]);
        let result = block_on(create_from_template(
            &storage,
            "nonexistent",
            "docs/test.md",
        ));
        assert!(
            matches!(result, Err(TemplateError::MissingTemplate(p)) if p == "templates/nonexistent.md")
        );
    }

    #[test]
    fn copies_the_template_byte_for_byte_and_adds_template_id_at_the_end_of_the_frontmatter() {
        let storage = memory(&[("templates/nda.md", NDA_TEMPLATE)]);
        block_on(create_from_template(&storage, "nda", "docs/test.md")).expect("create");
        let expected =
            NDA_TEMPLATE.replace("term_months: 24\n", "term_months: 24\ntemplate: nda\n");
        assert_eq!(block_on(text(&storage, "docs/test.md")), expected);
    }

    #[test]
    fn replaces_an_existing_template_value() {
        let storage = memory(&[(
            "templates/nda.md",
            "---\ntemplate: old\ntitle: X\n---\nBody",
        )]);
        block_on(create_from_template(&storage, "nda", "docs/test.md")).expect("create");
        assert_eq!(
            block_on(text(&storage, "docs/test.md")),
            "---\ntemplate: nda\ntitle: X\n---\nBody"
        );
    }

    #[test]
    fn creates_a_frontmatter_block_when_the_template_has_none() {
        let storage = memory(&[("templates/plain.md", "# Hello\n\nBody")]);
        block_on(create_from_template(&storage, "plain", "docs/plain.md")).expect("create");
        assert_eq!(
            block_on(text(&storage, "docs/plain.md")),
            "---\ntemplate: plain\n---\n# Hello\n\nBody"
        );
    }

    #[test]
    fn preserves_crlf_line_endings() {
        let storage = memory(&[("templates/crlf.md", "---\r\ntitle: X\r\n---\r\nBody")]);
        block_on(create_from_template(&storage, "crlf", "docs/crlf.md")).expect("create");
        assert_eq!(
            block_on(text(&storage, "docs/crlf.md")),
            "---\r\ntitle: X\r\ntemplate: crlf\r\n---\r\nBody"
        );
    }

    #[test]
    fn returns_target_exists_when_the_target_already_exists() {
        let storage = memory(&[
            ("templates/nda.md", NDA_TEMPLATE),
            ("docs/test.md", "existing"),
        ]);
        let result = block_on(create_from_template(&storage, "nda", "docs/test.md"));
        assert!(matches!(result, Err(TemplateError::TargetExists(p)) if p == "docs/test.md"));
        assert_eq!(block_on(text(&storage, "docs/test.md")), "existing");
    }

    #[test]
    fn editing_template_after_creation_leaves_the_created_document_unchanged() {
        let storage = memory(&[("templates/nda.md", "---\ntitle: X\n---\nBody")]);
        block_on(create_from_template(&storage, "nda", "docs/test.md")).expect("create");
        let original = block_on(text(&storage, "docs/test.md"));
        let template = block_on(text(&storage, "templates/nda.md")).replace("nda", "updated");
        block_on(storage.write("templates/nda.md", template.as_bytes(), Expected::Any))
            .expect("write");
        assert_eq!(block_on(text(&storage, "docs/test.md")), original);
    }
}

mod duplicate {
    use super::*;

    #[test]
    fn copies_the_source_byte_for_byte() {
        let storage = memory(&[("docs/a.md", "Hello")]);
        block_on(duplicate_document(&storage, "docs/a.md", "docs/b.md")).expect("duplicate");
        assert_eq!(block_on(text(&storage, "docs/b.md")), "Hello");
    }

    #[test]
    fn keeps_the_template_field_unchanged() {
        let source = "---\ntemplate: nda\ntitle: X\n---\nBody";
        let storage = memory(&[("docs/a.md", source)]);
        block_on(duplicate_document(&storage, "docs/a.md", "docs/b.md")).expect("duplicate");
        assert_eq!(block_on(text(&storage, "docs/b.md")), source);
    }

    #[test]
    fn returns_target_exists_when_the_target_already_exists() {
        let storage = memory(&[("docs/a.md", "Hello"), ("docs/b.md", "x")]);
        let result = block_on(duplicate_document(&storage, "docs/a.md", "docs/b.md"));
        assert!(matches!(result, Err(TemplateError::TargetExists(p)) if p == "docs/b.md"));
    }
}

mod save_as_template {
    use super::*;

    #[test]
    fn copies_the_document_to_templates_id_md_and_removes_the_template_line() {
        let storage = memory(&[("docs/a.md", "---\ntemplate: nda\ntitle: X\n---\nBody")]);
        block_on(save_as_template(&storage, "docs/a.md", "nda")).expect("save");
        assert_eq!(
            block_on(text(&storage, "templates/nda.md")),
            "---\ntitle: X\n---\nBody"
        );
    }

    #[test]
    fn removes_only_the_template_line_keeping_everything_else() {
        let storage = memory(&[("docs/a.md", "---\n# Comment\ntitle: X\n---\nBody")]);
        block_on(save_as_template(&storage, "docs/a.md", "nda")).expect("save");
        assert_eq!(
            block_on(text(&storage, "templates/nda.md")),
            "---\n# Comment\ntitle: X\n---\nBody"
        );
    }

    #[test]
    fn returns_target_exists_when_the_template_file_already_exists() {
        let storage = memory(&[("docs/a.md", "Hello"), ("templates/nda.md", "x")]);
        let result = block_on(save_as_template(&storage, "docs/a.md", "nda"));
        assert!(matches!(result, Err(TemplateError::TargetExists(p)) if p == "templates/nda.md"));
    }

    #[test]
    fn keeps_body_lines_that_start_with_template() {
        let source = "---\ntemplate: nda\n---\ntemplate: keep this line\n";
        assert_eq!(
            remove_template_field(source),
            "---\n---\ntemplate: keep this line\n"
        );
    }
}

mod pure {
    use super::*;

    #[test]
    fn set_template_field_adds_template_at_the_end_of_existing_frontmatter() {
        assert_eq!(
            set_template_field("---\ntitle: X\n---\nBody", "nda"),
            "---\ntitle: X\ntemplate: nda\n---\nBody"
        );
    }

    #[test]
    fn set_template_field_replaces_existing_template_value() {
        assert_eq!(
            set_template_field("---\ntitle: X\ntemplate: old\n---\nBody", "nda"),
            "---\ntitle: X\ntemplate: nda\n---\nBody"
        );
    }

    #[test]
    fn set_template_field_creates_frontmatter_when_none_exists() {
        assert_eq!(
            set_template_field("# Hello\n", "nda"),
            "---\ntemplate: nda\n---\n# Hello\n"
        );
    }

    #[test]
    fn remove_template_field_removes_only_the_template_line() {
        assert_eq!(
            remove_template_field("---\ntitle: X\ntemplate: nda\n---\nBody"),
            "---\ntitle: X\n---\nBody"
        );
    }

    #[test]
    fn remove_template_field_does_nothing_when_no_template_line() {
        assert_eq!(
            remove_template_field("---\ntitle: X\n---\nBody"),
            "---\ntitle: X\n---\nBody"
        );
    }
}

// Counterparts of "template field only at the top of the frontmatter" in
// the retired TypeScript core
mod top_level_only {
    use super::*;

    #[test]
    fn save_as_template_keeps_body_lines_that_start_with_template() {
        let body = "Intro\ntemplate: keep this line\n  template: and this\n";
        let storage = memory(&[(
            "docs/a.md",
            &format!("---\ntemplate: nda\ntitle: X\n---\n{body}"),
        )]);
        block_on(save_as_template(&storage, "docs/a.md", "nda")).expect("save");
        assert_eq!(
            block_on(text(&storage, "templates/nda.md")),
            format!("---\ntitle: X\n---\n{body}")
        );
    }

    #[test]
    fn remove_template_field_keeps_a_nested_template_key() {
        let source = "---\nemail:\n  template: reminder\ntemplate: nda\n---\nBody\n";
        assert_eq!(
            remove_template_field(source),
            "---\nemail:\n  template: reminder\n---\nBody\n"
        );
    }

    #[test]
    fn remove_template_field_removes_every_line_of_a_multi_line_value() {
        assert_eq!(
            remove_template_field("---\ntemplate: >-\n  nda\n\n  long\ntitle: X\n---\nBody"),
            "---\ntitle: X\n---\nBody"
        );
        assert_eq!(
            remove_template_field("---\ntemplate:\n- a\n- b\ntitle: X\n---\nBody"),
            "---\ntitle: X\n---\nBody"
        );
    }

    #[test]
    fn remove_template_field_keeps_crlf_line_breaks() {
        let source = "---\r\ntemplate: nda\r\ntitle: X\r\n---\r\ntemplate: body\r\n";
        assert_eq!(
            remove_template_field(source),
            "---\r\ntitle: X\r\n---\r\ntemplate: body\r\n"
        );
    }

    #[test]
    fn set_template_field_leaves_a_nested_template_key_alone_and_adds_the_top_level_field() {
        let source = "---\nemail:\n  template: reminder\n---\nBody\n";
        assert_eq!(
            set_template_field(source, "nda"),
            "---\nemail:\n  template: reminder\ntemplate: nda\n---\nBody\n"
        );
    }

    #[test]
    fn set_template_field_replaces_a_multi_line_value_completely() {
        let source = "---\ntemplate: >-\n  old\n  name\ntitle: X\n---\nBody";
        assert_eq!(
            set_template_field(source, "nda"),
            "---\ntemplate: nda\ntitle: X\n---\nBody"
        );
    }
}

/// A leading byte order mark survives templates and copies.
mod byte_order_mark {
    use super::*;

    fn bytes(storage: &impl Storage, path: &str) -> Vec<u8> {
        block_on(storage.read(path)).expect("read").bytes
    }

    #[test]
    fn create_from_template_keeps_the_bom() {
        let template = "\u{feff}---\ntitle: NDA\n---\nBody\n";
        let storage = memory(&[("templates/nda.md", template)]);
        block_on(create_from_template(&storage, "nda", "docs/test.md")).expect("create");
        assert_eq!(
            block_on(text(&storage, "docs/test.md")),
            "\u{feff}---\ntitle: NDA\ntemplate: nda\n---\nBody\n"
        );
        assert!(bytes(&storage, "docs/test.md").starts_with(b"\xEF\xBB\xBF"));
    }

    #[test]
    fn duplicate_and_save_as_template_keep_the_bom() {
        let source = "\u{feff}---\ntitle: X\ntemplate: old\n---\nBody\n";
        let storage = memory(&[("docs/a.md", source)]);
        block_on(duplicate_document(&storage, "docs/a.md", "docs/b.md")).expect("duplicate");
        assert_eq!(block_on(text(&storage, "docs/b.md")), source);
        assert!(bytes(&storage, "docs/b.md").starts_with(b"\xEF\xBB\xBF"));

        block_on(save_as_template(&storage, "docs/a.md", "nda")).expect("save");
        assert_eq!(
            block_on(text(&storage, "templates/nda.md")),
            "\u{feff}---\ntitle: X\n---\nBody\n"
        );
        assert!(bytes(&storage, "templates/nda.md").starts_with(b"\xEF\xBB\xBF"));
    }

    #[test]
    fn pure_helpers_keep_the_bom() {
        let source = "\u{feff}---\ntitle: X\n---\nBody";
        assert_eq!(
            set_template_field(source, "nda"),
            "\u{feff}---\ntitle: X\ntemplate: nda\n---\nBody"
        );
        assert_eq!(
            set_template_field("\u{feff}Body", "nda"),
            "\u{feff}---\ntemplate: nda\n---\nBody"
        );
        let with_field = "\u{feff}---\ntemplate: nda\ntitle: X\n---\nBody";
        assert_eq!(
            remove_template_field(with_field),
            "\u{feff}---\ntitle: X\n---\nBody"
        );
    }
}
