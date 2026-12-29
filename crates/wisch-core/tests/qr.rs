//! `::qr` directives: Markdown conversion, diagnostics, placeholders, the
//! clipboard text and every built-in layout. The PDF decode test lives in
//! `src/render/compiler.rs` so it can rasterise a page with the test-only
//! renderer.
use serde_json::{Value, json};
use std::collections::BTreeMap;
use wisch_core::markdown::{to_html, to_typst};
use wisch_core::pipeline::{self, Input};

fn typst(body: &str) -> String {
    to_typst(body)["typst"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
}

fn diagnostics(body: &str) -> Vec<Value> {
    to_typst(body)["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

fn codes(body: &str) -> Vec<String> {
    diagnostics(body)
        .iter()
        .map(|d| d["code"].as_str().unwrap_or_default().to_owned())
        .collect()
}

fn analyze(workspace: &BTreeMap<String, Vec<u8>>, source: &str) -> wisch_core::pipeline::Analysis {
    let files: Vec<String> = workspace.keys().cloned().collect();
    let input = Input {
        workspace,
        files: &files,
        path: "doc.md",
        source,
        browser_locale: "en-GB",
        today: "2026-12-21",
    };
    pipeline::analyze(&input).expect("analysis")
}

#[test]
fn converts_to_a_vector_drawing() {
    let output = typst("::qr{value=\"https://example.com\" label=\"Book a call\"}");
    assert!(output.starts_with("#wisch-qr((\""), "{output}");
    assert!(output.contains("width: 35mm"), "{output}");
    assert!(output.contains("label: \"Book a call\""), "{output}");
    assert!(
        output.contains("address: \"https://example.com\""),
        "{output}"
    );
    assert!(codes("::qr{value=\"https://example.com\"}").is_empty());

    // A non-link value prints no address, and size accepts numbers and mm.
    let text = typst("::qr{value=\"Order 42\" size=25}");
    assert!(text.contains("width: 25mm"), "{text}");
    assert!(!text.contains("address:"), "{text}");
    let mm = typst("::qr{value=\"Order 42\" size=\"30mm\"}");
    assert!(mm.contains("width: 30mm"), "{mm}");
    assert!(codes("::qr{value=\"Order 42\" size=20}").is_empty());
    let mail = typst("::qr{value=\"mailto:hi@example.com\"}");
    assert!(
        mail.contains("address: \"mailto:hi@example.com\""),
        "{mail}"
    );

    // Works inside a quote, like other block directives.
    let quoted = typst("> ::qr{value=\"https://example.com\"}");
    assert!(quoted.contains("#wisch-qr("), "{quoted}");
}

#[test]
fn copy_as_formatted_text_keeps_label_and_value() {
    assert_eq!(
        to_html("::qr{value=\"https://example.com\" label=\"Book a call\"}"),
        "<p><strong>Book a call</strong><br>\nhttps://example.com</p>"
    );
    assert_eq!(to_html("::qr{value=\"Order 42\"}"), "<p>Order 42</p>");
    assert_eq!(
        to_html("::qr{value=\"a*b\" label=\"<Scan> & go\"}"),
        "<p><strong>&lt;Scan&gt; &amp; go</strong><br>\na*b</p>"
    );
}

#[test]
fn missing_blank_invalid_and_long_values_are_blocking_problems() {
    for body in [
        "::qr",
        "::qr{}",
        "::qr{value=\"\"}",
        "::qr{value=\"   \"}",
        "::qr{label=\"No value\"}",
    ] {
        let problems = diagnostics(body);
        assert_eq!(codes(body), ["qr-missing-value"], "{body}");
        assert_eq!(problems[0]["severity"], "error", "{body}");
        assert!(
            problems[0]["message"]
                .as_str()
                .unwrap_or_default()
                .contains("non-empty \"value\""),
            "{body}"
        );
        assert!(typst(body).contains("⟨qr: missing value⟩"), "{body}");
    }

    for size in ["10", "20.5.1", "wide", "101mm"] {
        let body = format!("::qr{{value=\"https://example.com\" size=\"{size}\"}}");
        assert_eq!(codes(&body), ["qr-invalid-size"], "{body}");
        assert_eq!(diagnostics(&body)[0]["severity"], "error", "{body}");
        // The preview still draws a code at the default size.
        assert!(typst(&body).contains("width: 35mm"), "{body}");
    }

    let long = format!("::qr{{value=\"{}\"}}", "Größe".repeat(700));
    assert_eq!(codes(&long), ["qr-value-too-long"]);
    let problem = &diagnostics(&long)[0];
    assert_eq!(problem["severity"], "error");
    assert!(
        problem["message"]
            .as_str()
            .unwrap_or_default()
            .contains("too long"),
        "{problem}"
    );
    assert!(typst(&long).contains("⟨qr: value too long⟩"));
}

#[test]
fn placeholders_fill_value_and_label_and_unresolved_ones_block_export() {
    let mut workspace = BTreeMap::new();
    workspace.insert(
        "profiles/daugt.json".to_owned(),
        br#"{"name":"Daugt GmbH"}"#.to_vec(),
    );
    let source = "---\nprofile: daugt\ntheme: classic\nlayout: plain\nwebsite: \"https://example.com/größe?a=1&b=2\"\n---\n::qr{value=\"{{ website }}\" label=\"{{ profile.name }} call\"}\n";
    let analysis = analyze(&workspace, source);
    assert_eq!(analysis.diagnostics, json!([]));
    assert!(analysis.can_export);
    let project = pipeline::compose(&analysis);
    assert!(project.body.contains("#let wisch-qr("), "{}", project.body);
    assert!(
        project
            .body
            .contains("address: \"https://example.com/größe?a=1&b=2\""),
        "{}",
        project.body
    );
    assert!(
        project.body.contains("label: \"Daugt GmbH call\""),
        "{}",
        project.body
    );

    // An unknown placeholder blocks export with the placeholder diagnostic.
    let unknown =
        "---\nprofile: daugt\nlayout: plain\n---\n::qr{value=\"{{ profile.website }}\"}\n";
    let analysis = analyze(&workspace, unknown);
    assert!(!analysis.can_export);
    let problems = analysis.diagnostics.as_array().cloned().unwrap_or_default();
    assert!(
        problems
            .iter()
            .any(|d| { d["source"] == "placeholder" && d["code"] == "unknown-placeholder" }),
        "{problems:?}"
    );
    assert!(
        problems.iter().any(|d| {
            d["message"]
                .as_str()
                .unwrap_or_default()
                .contains("profile.website")
        }),
        "{problems:?}"
    );

    // A blank field resolves to a marker and blocks export too.
    let blank =
        "---\nprofile: daugt\nlayout: plain\nwebsite: \"\"\n---\n::qr{value=\"{{ website }}\"}\n";
    let analysis = analyze(&workspace, blank);
    assert!(!analysis.can_export);
    assert!(
        analysis
            .diagnostics
            .as_array()
            .into_iter()
            .flatten()
            .any(|d| d["code"] == "blank-placeholder"),
        "{}",
        analysis.diagnostics
    );

    // A blank default leaves the directive's own missing-value error.
    let default =
        "---\nprofile: daugt\nlayout: plain\n---\n::qr{value=\"{{ website | default('') }}\"}\n";
    let analysis = analyze(&workspace, default);
    assert!(!analysis.can_export);
    assert!(
        analysis
            .diagnostics
            .as_array()
            .into_iter()
            .flatten()
            .any(|d| d["code"] == "qr-missing-value"),
        "{}",
        analysis.diagnostics
    );
}

#[test]
fn works_in_every_builtin_layout() {
    let cases: [(&str, &str); 5] = [
        ("plain", ""),
        (
            "letter",
            "date: 2026-12-21\nrecipient:\n  name: Alex Carter\n",
        ),
        ("proposal", "title: Website redesign\n"),
        (
            "agreement",
            "title: Mutual NDA\ncounterparty:\n  name: Alex Carter\n",
        ),
        (
            "invoice",
            "title: Invoice 2026-041\nnumber: \"2026-041\"\ndate: 2026-12-21\nservice_date: 2026-12-15\ndue_date: 2027-01-04\nrecipient:\n  name: City of Vienna\n  address: Rathaus, 1010 Wien\nitems:\n  - { description: Work, quantity: 1, unit_price: 10, vat_rate: 20 }\n",
        ),
    ];
    for (layout, extra) in cases {
        let mut workspace = BTreeMap::new();
        workspace.insert(
            "profiles/daugt.json".to_owned(),
            r#"{"name":"Daugt GmbH","address":"Hauptstraße 1\n1010 Wien","vat_id":"ATU12345678"}"#
                .as_bytes()
                .to_vec(),
        );
        let source = format!(
            "---\nprofile: daugt\ntheme: classic\nlayout: {layout}\nlocale: en-GB\n{extra}---\n# Scanning\n\n::qr{{value=\"https://example.com/größe\" label=\"Scan me\"}}\n"
        );
        let analysis = analyze(&workspace, &source);
        assert_eq!(analysis.diagnostics, json!([]), "{layout}");
        assert!(analysis.can_export, "{layout}");
        let project = pipeline::compose(&analysis);
        assert!(project.body.contains("#let wisch-qr("), "{layout}");
        assert!(project.body.contains("#wisch-qr("), "{layout}");
        assert!(project.body.contains("width: 35mm"), "{layout}");
    }
    // The code and its quiet zone are always black on white, never the theme.
    let project = {
        let mut workspace = BTreeMap::new();
        workspace.insert(
            "profiles/daugt.json".to_owned(),
            br#"{"name":"Daugt GmbH"}"#.to_vec(),
        );
        let analysis = analyze(
            &workspace,
            "---\nprofile: daugt\ntheme: modern\nlayout: plain\n---\n::qr{value=\"https://example.com\"}\n",
        );
        pipeline::compose(&analysis)
    };
    assert!(project.body.contains("fill: rgb(\"#ffffff\")"));
    assert!(project.body.contains("fill: rgb(\"#000000\")"));
    assert!(project.body.contains("modules + 8"));
}
