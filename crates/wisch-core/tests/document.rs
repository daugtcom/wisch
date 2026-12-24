//! Reading documents beyond the recorded TypeScript calls.
use serde_json::json;
use wisch_core::document;

#[test]
fn byte_order_mark() {
    let parsed = document::parse(
        "\u{feff}---\ntitle: Letter\nlayout: letter\n---\nHello",
        "a.md",
    );
    assert_eq!(
        parsed["data"],
        json!({"title": "Letter", "layout": "letter"})
    );
    assert_eq!(parsed["body"], "Hello");
    assert_eq!(parsed["bodyStartLine"], 5);
    assert_eq!(parsed["diagnostics"], json!([]));
    // Without frontmatter the mark is not part of the first heading.
    let plain = document::parse("\u{feff}# Title\n\nText", "a.md");
    assert_eq!(plain["label"], "Title");
}
