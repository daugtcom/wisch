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

#[test]
fn yaml_mistakes_point_at_the_right_place() {
    let message = |source: &str| {
        let parsed = wisch_core::document::parse(source, "d.md");
        parsed["diagnostics"][0]["message"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    };
    // The repeated key, not the same name in an earlier mapping.
    let nested = "---\none:\n  name: x\ntwo:\n  name: y\n  name: z\n---\n";
    assert_eq!(
        message(nested),
        "Map keys must be unique at line 5, column 3:"
    );
    // A lone inch mark is not a missing closing quote.
    let inch = "---\nnote: 5\" screen\nb: x: y\n---\n";
    assert!(!message(inch).contains("quote"), "{}", message(inch));
}
