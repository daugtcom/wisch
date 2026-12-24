use frontmatter::{get, region, replace, scalar, set};
use serde_json::{Value, json};

#[test]
fn edits() -> Result<(), serde_json::Error> {
    let mut failures = 0;
    for line in include_str!("../../../fixtures/core/calls.jsonl").lines() {
        let case: Value = serde_json::from_str(line)?;
        let args = &case["inputs"];
        let source = args[0].as_str().unwrap_or_default();
        let path = args[1].as_array().map(Vec::as_slice).unwrap_or_default();
        let result = match case["name"].as_str().unwrap_or_default() {
            "getFieldValue" => json!(get(&args[0], path)),
            "frontmatterRegion" => match region(source) {
                Ok(Some(r)) => {
                    json!({"status":"open","start":source[..r.start].encode_utf16().count(),"end":source[..r.end].encode_utf16().count(),"text":&source[r.start..r.end]})
                }
                other => {
                    json!({"status":if other.is_err(){"unclosed"}else{"none"},"start":0,"end":0,"text":""})
                }
            },
            "formatScalar" => json!(scalar(&args[0])),
            "setFieldValue" | "replaceFrontmatterText" => {
                let next = if case["name"] == "setFieldValue" {
                    set(source, path, args.get(2))
                } else {
                    replace(source, args[1].as_str().unwrap_or_default())
                }
                .unwrap_or_else(|_| source.to_owned());
                json!({"changed":source!=next,"source":next})
            }
            _ => continue,
        };
        if result != case["expected"] {
            eprintln!("{case}\nactual: {result}");
            failures += 1;
        }
    }
    assert_eq!(failures, 0);
    Ok(())
}

#[test]
fn exact_decimals() -> Result<(), frontmatter::Error> {
    let yaml = "price: 19.99\nitems:\n  - { name: A, price: 0.10 }\n  - .5\nbase: &b 1.25\ncopy: *b\nbig: 1e3\n";
    let data = frontmatter::mapping(yaml)?;
    assert_eq!(data["price"].to_string(), "19.99");
    assert_eq!(data["items"][0]["price"].to_string(), "0.10");
    assert_eq!(data["items"][1].to_string(), "0.5");
    assert_eq!(data["base"].to_string(), "1.25");
    assert_eq!(data["copy"].as_f64(), Some(1.25));
    assert_eq!(data["big"].as_f64(), Some(1000.0));
    Ok(())
}

#[test]
fn lines_of_paths() {
    let yaml = "fields:\n  title: string\n  items:\n    type: list\n    of: { a: 1 }\nlist:\n  - x\n  - y\n";
    assert_eq!(
        frontmatter::line_of(yaml, &[json!("fields"), json!("items"), json!("type")]),
        4
    );
    assert_eq!(
        frontmatter::line_of(yaml, &[json!("fields"), json!("title")]),
        2
    );
    assert_eq!(
        frontmatter::line_of(yaml, &[json!("fields"), json!("missing"), json!("x")]),
        1
    );
    assert_eq!(frontmatter::line_of(yaml, &[json!("list"), json!(1)]), 8);
    assert_eq!(frontmatter::line_of(yaml, &[]), 1);
}

#[test]
fn writes_block_yaml() {
    let data = json!({"title": "Offer: draft", "items": [{"a": 1, "b": [true]}], "empty": {}});
    assert_eq!(
        frontmatter::to_yaml(&data, "\n"),
        "title: \"Offer: draft\"\nitems:\n  - a: 1\n    b:\n      - true\nempty: {}\n"
    );
    assert_eq!(frontmatter::to_yaml(&json!({}), "\r\n"), "");
}

#[test]
fn byte_order_mark() -> Result<(), frontmatter::Error> {
    let source = "\u{feff}---\ntitle: A\n---\nBody";
    assert_eq!(frontmatter::read(source)?, json!({"title": "A"}));
    let edited = set(source, &[json!("title")], Some(&json!("B")))?;
    assert_eq!(edited, "\u{feff}---\ntitle: B\n---\nBody");
    // A new frontmatter block goes after the mark, not before it.
    let plain = set("\u{feff}Body", &[json!("title")], Some(&json!("B")))?;
    assert_eq!(plain, "\u{feff}---\ntitle: B\n---\nBody");
    Ok(())
}

#[test]
fn whole_numbers_in_exponent_form() -> Result<(), frontmatter::Error> {
    let data = frontmatter::mapping("a: 1e3\nb: 1.5e3\nd: 0.10\n")?;
    assert_eq!(data["a"].to_string(), "1000");
    assert_eq!(data["b"].to_string(), "1500");
    assert_eq!(data["d"].to_string(), "0.10");
    Ok(())
}

#[test]
fn spans_of_top_level_fields() {
    let span =
        |source: &str| frontmatter::field_span(source, "template").map(|r| source[r].to_owned());
    assert_eq!(
        span("---\ntemplate: nda\ntitle: X\n---\n").as_deref(),
        Some("template: nda\n")
    );
    assert_eq!(span("---\nemail:\n  template: reminder\n---\n"), None);
    assert_eq!(
        span("---\ntemplate: >-\n  nda\n\n  long\ntitle: X\n---\n").as_deref(),
        Some("template: >-\n  nda\n\n  long\n")
    );
    assert_eq!(
        span("---\ntemplate:\n- a\n- b\ntitle: X\n---\n").as_deref(),
        Some("template:\n- a\n- b\n")
    );
    assert_eq!(
        span("---\r\ntemplate: nda # note\r\ntitle: X\r\n---\r\n").as_deref(),
        Some("template: nda # note\r\n")
    );
    assert_eq!(span("no frontmatter\ntemplate: x\n"), None);
}

#[test]
fn aliases_keep_the_written_digits() -> Result<(), frontmatter::Error> {
    let data = frontmatter::mapping("a: &v 1.10\nb: *v\nc: [&w 2.50, *w]\nnote: R&D 1.5\n")?;
    assert_eq!(data["a"].to_string(), "1.10");
    assert_eq!(data["b"].to_string(), "1.10");
    assert_eq!(data["c"].to_string(), "[2.50,2.50]");
    assert_eq!(data["note"], "R&D 1.5");
    Ok(())
}
