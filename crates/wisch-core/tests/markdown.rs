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

/// Run `f` on a thread with a 1 MiB stack, the default WebAssembly stack.
fn on_small_stack<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    let thread = std::thread::Builder::new().stack_size(1 << 20).spawn(f);
    match thread.map(std::thread::JoinHandle::join) {
        Ok(Ok(value)) => value,
        _ => panic!("the thread failed"),
    }
}

#[test]
fn deep_nesting_is_a_problem() {
    let indented: String = (0..300)
        .map(|i| format!("{}- x\n", "  ".repeat(i)))
        .collect();
    let bodies = [
        format!("{}x", "> ".repeat(5000)),
        format!("{}x", "- ".repeat(5000)),
        format!("{0}x{0}", "*".repeat(5000)),
        format!("{0}x{0}", "_".repeat(3000)),
        format!(
            "{}x\n{}",
            ":::signatures\n".repeat(500),
            ":::\n".repeat(500)
        ),
        format!("{}x{}", "[".repeat(3000), "](u)".repeat(3000)),
        indented,
    ];
    for body in bodies {
        let (codes, typst, html) = on_small_stack(move || {
            let result = to_typst(&body);
            let html = to_html(&body);
            let codes: Vec<String> = result["diagnostics"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|p| p["code"].as_str().unwrap_or_default().to_owned())
                .collect();
            (
                codes,
                result["typst"].as_str().unwrap_or_default().to_owned(),
                html,
            )
        });
        assert_eq!(codes, ["nesting-too-deep"]);
        // The text is still shown, as plain text.
        assert!(typst.contains('x') && html.contains('x'));
    }
    // Right at the limits it still converts, also on the small stack.
    let at_limit = [
        format!("{}x", "> ".repeat(100)),
        format!("{}x", "- ".repeat(100)),
        format!("{0}x{0}", "*".repeat(400)),
        format!("{}x{}", "[".repeat(400), "](u)".repeat(400)),
        format!("{}x\n{}", ":::note\n".repeat(100), ":::\n".repeat(100)),
        "~5 kg ".repeat(1000),
        "| ~a [b |\n".repeat(1000),
    ];
    for body in at_limit {
        let problems = on_small_stack(move || {
            let result = to_typst(&body);
            to_html(&body);
            result["diagnostics"].clone()
        });
        let deep = problems.as_array().into_iter().flatten();
        assert!(deep.into_iter().all(|p| p["code"] != "nesting-too-deep"));
    }
    // Markers at the end of a line.
    for body in ["1.", "- ", ">", "2)\n3.", "*", "\\"] {
        assert!(codes(body).is_empty(), "{body}");
    }
    // Ordinary nesting is fine.
    let normal = format!("{}x\n\n{1}x{1}", "> ".repeat(20), "**");
    assert!(codes(&normal).is_empty());
}

#[test]
fn private_use_text_is_not_a_directive() {
    let fake = "\u{E000}0\u{E001}";
    assert_eq!(
        typst(&format!("::pagebreak\n\n{fake}")),
        format!("#pagebreak()\n\n{fake}")
    );
    let signatures = format!("A\n\n{fake}\n\n:::signatures\n::signature{{name=X}}\n:::");
    assert_eq!(
        typst(&signatures),
        format!("A\n\n{fake}\n\n#wisch-signatures(((party: none, name: \"X\", role: none),))")
    );
    assert!(codes(&signatures).is_empty());
}

#[test]
fn null_characters_are_replaced() {
    // CommonMark replaces U+0000 with U+FFFD, like the TypeScript core.
    assert_eq!(typst("a\u{0}b"), "a\u{FFFD}b");
    assert_eq!(to_html("a\u{0}b"), "<p>a\u{FFFD}b</p>");
}
