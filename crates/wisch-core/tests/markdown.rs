//! Markdown behaviour beyond the recorded TypeScript calls.
use serde_json::Value;
use wisch_core::markdown::{to_html, to_typst};

fn typst(body: &str) -> String {
    to_typst(body)["typst"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
}

fn codes(body: &str) -> Vec<String> {
    let result = to_typst(body);
    let problems = result["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    problems
        .iter()
        .map(|p| p["code"].as_str().unwrap_or_default().to_owned())
        .collect::<Vec<_>>()
}

#[test]
fn text_directives_need_a_label() {
    // Both cores keep times and ratios. Intended difference: TypeScript
    // drops a label-less ":name{x=1}" with a warning.
    assert_eq!(typst("Meet at 10:30, see a:b"), "Meet at 10:30, see a:b");
    assert!(codes("Meet at 10:30").is_empty());
    assert_eq!(typst("a :name{x=1} b"), "a :name{x=1} b");
    assert_eq!(
        typst("See :note[the *point*]{.x} here"),
        "See the _point_ here"
    );
    assert_eq!(codes("See :note[x]"), ["unknown-directive"]);
    // An escaped colon or an unclosed label is plain text.
    assert_eq!(typst("\\:name[x]"), ":name\\[x\\]");
    assert_eq!(typst(":name[x"), ":name\\[x");
}

#[test]
fn block_directives() {
    assert_eq!(
        typst("text\n::pagebreak\nmore"),
        "text\n\n#pagebreak()\n\nmore"
    );
    assert_eq!(
        typst("> ::pagebreak"),
        "#quote(block: true)[\n#pagebreak()\n]"
    );
    assert_eq!(typst("```\n::pagebreak\n```"), "```\n::pagebreak\n```");
    assert_eq!(typst("a\n:::\nb"), "a\n:::\nb");
    // The outer container closes first, like micromark.
    assert_eq!(typst(":::a\n::::b\nx\n::::\n:::"), "x\n\n:::");
    let signatures = ":::signatures\n::signature{party=A role='B' .c #d}\n:::";
    assert_eq!(
        typst(signatures),
        "#wisch-signatures(((party: \"A\", name: none, role: \"B\"),))"
    );
}

#[test]
fn line_map() {
    let result: Value = to_typst("# Title\n\nOne\ntwo\n\n::pagebreak\n\n- a\n- b");
    assert_eq!(
        result["typst"],
        "= Title\n\nOne\ntwo\n\n#pagebreak()\n\n- a\n- b"
    );
    let expected = serde_json::json!({"1": 1, "3": 3, "4": 4, "6": 6, "8": 8, "9": 9});
    assert_eq!(result["lineMap"], expected);
}

#[test]
fn html() {
    assert_eq!(
        to_html("::pagebreak\n\nSee :x[label]"),
        "<hr>\n<p>See label</p>"
    );
    assert_eq!(to_html("[x](JavaScript:alert(1))"), "<p>x</p>");
}
