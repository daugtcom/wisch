//! Template behaviour that the recorded TypeScript calls cannot cover,
//! because it uses MiniJinja syntax or MiniJinja limits.
use serde_json::{Value, json};
use wisch_core::{document, formulas, placeholders::fill};

fn render(source: &str) -> Value {
    let data = json!({"blank": "", "blank_list": null, "value": "*bold*", "discount": 10});
    fill(
        source,
        &json!({"locale": "en-GB", "profile": null, "data": data}),
    )
}

fn first_problem(result: &Value) -> (&str, &str) {
    let problem = &result["diagnostics"][0];
    (
        problem["code"].as_str().unwrap_or_default(),
        problem["message"].as_str().unwrap_or_default(),
    )
}

#[test]
fn expressions() {
    let literals = render("{{ 0.1 + 0.2 }} / {{ 3 * 19.99 }}");
    assert_eq!(literals["markdown"], "0.30000000000000004 / 59.97");
    let source = r#"{{- "x + y" -}}{% raw %}{{ 1 / 2 }}{% endraw %}{% if value != "x" and not blank or missing %}ok{% endif %}"#;
    assert_eq!(render(source)["markdown"], "x + y{{ 1 / 2 }}ok");
    let conditions = "{% if missing %}x{% endif %}{% if blank %}y{% endif %}{% for x in missing_list %}{{ x }}{% endfor %}{% for x in blank_list %}{{ x }}{% endfor %}";
    assert_eq!(
        render(conditions),
        json!({"markdown": "", "diagnostics": []})
    );
}

#[test]
fn line_breaks() {
    // An inline tag keeps the following line break.
    let inline = render("{% if discount %}Includes a {{ discount }}% discount.{% endif %}\nTotal");
    assert_eq!(inline["markdown"], "Includes a 10% discount.\nTotal");
    // A tag alone on its line vanishes with the line, even when indented.
    let alone = render("A\n  {% if discount %}  \nB\n{% endif %}\n\nC");
    assert_eq!(alone["markdown"], "A\nB\n\nC");
    // Line numbers still count the removed lines.
    let later = render("{% if discount %}\n{% endif %}\n{{ missing }}");
    assert_eq!(later["diagnostics"][0]["location"]["line"], 3);
}

#[test]
fn exact_inputs() {
    let source = "---\ncurrency: EUR\nquantity: 3\nunit_price: 19.99\namount: 9007199254740993.115\ntotal: =quantity * unit_price\n---\n";
    let doc = document::parse(source, "doc.md");
    let data = formulas::compute(&doc["data"]);
    let context = json!({"data": data["data"], "locale": "en-GB"});
    let output = fill(
        "{{ amount }} / {{ amount | money }} / {{ total | money }}",
        &context,
    );
    assert_eq!(
        output["markdown"],
        "9007199254740993.115 / €9,007,199,254,740,993.12 / €59.97"
    );
    // Typed decimals print with the digits as written.
    let typed = document::parse("---\nprice: 0.10\nflat: 150.00\n---\n", "doc.md");
    let typed_context = json!({"data": typed["data"], "locale": "en-GB"});
    assert_eq!(
        fill("{{ price }} {{ flat }}", &typed_context)["markdown"],
        "0.10 150.00"
    );
    let product = fill("{{ quantity * unit_price }}", &context);
    assert!(first_problem(&product).1.contains("frontmatter formula"));
}

#[test]
fn filters() {
    let context = json!({"locale": "de-AT", "profile": null, "data": {"currency": "EUR", "amount": 1234.5, "date": "2026-12-21"}});
    let output = fill(
        r#"{{ amount | money }} {{ amount | money("usd") }} {{ amount | number(2) }} {{ date | date("short") }}"#,
        &context,
    );
    assert_eq!(
        output["markdown"],
        "€\u{a0}1.234,50 $\u{a0}1.234,50 1\u{a0}234,50 21.12.26"
    );
    // A failing filter prints a marker and the rest of the template renders.
    let failing = fill(r#"{{ amount | number(3, 1) }} after"#, &context);
    assert_eq!(failing["markdown"], "⟨amount⟩ after");
    assert_eq!(
        first_problem(&failing),
        (
            "liquid-error",
            "number filter maxDigits cannot be smaller than digits."
        )
    );
    // Digit counts may be written as text, but must be whole numbers.
    let text = fill(
        r#"{{ amount | number("2") }} {{ amount | number(1, "3") }}"#,
        &context,
    );
    assert_eq!(text["markdown"], "1\u{a0}234,50 1\u{a0}234,5");
    let fraction = fill("{{ amount | number(2.5) }}", &context);
    assert_eq!(
        first_problem(&fraction).1,
        "number filter fraction digits must be an integer from 0 to 20."
    );
    // Markers write list indexes with dots, like field paths.
    let indexed = fill(
        "{{ items[5].n }}",
        &json!({"locale": "en-GB", "data": {"items": [{"n": 1}]}}),
    );
    assert_eq!(indexed["markdown"], "⟨items.5.n⟩");
    let unknown = render("{{ value | escape }}");
    assert_eq!(first_problem(&unknown).1, "undefined filter: escape");
}

#[test]
fn old_liquid_forms() {
    let cases = [
        (
            "{{ value | money: \"USD\" }}",
            "Use parentheses for MiniJinja filter arguments, for example money(\"USD\") instead of money: \"USD\".",
        ),
        (
            "{% unless value %}x{% endunless %}",
            "Use if not instead of unless in MiniJinja.",
        ),
        (
            "{% assign x = 1 %}",
            "Use set instead of assign in MiniJinja.",
        ),
        (
            "{% for i in (1..3) %}{% endfor %}",
            "Use range(start, exclusive_end) instead of (start..end) in MiniJinja.",
        ),
        (
            "{% include 'other' %}",
            "Tag \"include\" is not allowed in Wisch templates.",
        ),
    ];
    for (source, message) in cases {
        assert_eq!(
            first_problem(&render(source)),
            ("liquid-error", message),
            "{source}"
        );
    }
}

#[test]
fn output_locations() {
    let result = render(
        "{{ missing.person.name }} {{ blank }}\n{% for i in range(2) %}{{ i.unknown }}{{ value }}{% endfor %}",
    );
    assert_eq!(
        result["markdown"],
        "⟨missing.person.name⟩ ⟨blank⟩\n⟨i.unknown⟩\\*bold\\*⟨i.unknown⟩\\*bold\\*"
    );
    assert_eq!(result["diagnostics"][2]["location"]["line"], 2);
}

#[test]
fn limits() {
    // The TypeScript core allows 10 000 loop iterations; fuel allows at least as many.
    assert_eq!(
        render("{% for i in range(10000) %}x{% endfor %}")["markdown"],
        "x".repeat(10000)
    );
    let long = "x".repeat(120);
    let output = render(&format!(
        "{{% for i in range(10000) %}}{{{{ \"{long}\" }}}}{{% endfor %}}"
    ));
    assert_eq!(
        first_problem(&output),
        ("liquid-error", "Output size limit exceeded.")
    );
    let too_large = render(&"x".repeat(1_000_001));
    assert_eq!(
        first_problem(&too_large).1,
        "Template is too large (maximum 1000000 characters)."
    );
    let sources = [
        "{{ range(1000000000) }}",
        "{{ 'x' * 1000000000 }}",
        "{% for i in range(10000) %}{% for j in range(10000) %}x{% endfor %}{% endfor %}",
        "{{ 'x' * 1000001 }}",
        "{% macro m() %}x{% endmacro %}",
        "{% import 'file' as f %}",
        "{% include 'other' %}",
    ];
    for source in sources {
        assert_eq!(first_problem(&render(source)).0, "liquid-error", "{source}");
    }
}

fn render_with(source: &str) -> Value {
    let data = json!({
        "items": [{"name": "A"}, {"name": "B"}],
        "note": "",
        "zero": 0,
        "none": [],
        "yes": true,
        "no": false,
        "person": {"name": "Alex"},
        "shirt": {"size": "L", "first": "x"},
        "total": 5,
        "currency": "EUR",
        "bad_date": "nope",
        "value": "*bold*"
    });
    fill(
        source,
        &json!({"locale": "en-GB", "profile": null, "data": data}),
    )
}

fn codes(result: &Value) -> Vec<(String, String)> {
    let list = result["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    list.iter()
        .map(|d| {
            (
                d["severity"].as_str().unwrap_or_default().to_owned(),
                d["code"].as_str().unwrap_or_default().to_owned(),
            )
        })
        .collect()
}

#[test]
fn captured_blocks_are_rejected() {
    let sources = [
        "{% set x %}{{ total | money }}{% endset %}Total: {{ x }}",
        "{% set x %}{{ missing }}{% endset %}[{{ x }}]",
        "{% filter upper %}Hi {{ value }}{% endfilter %}",
    ];
    for source in sources {
        let result = render_with(source);
        assert_eq!(result["markdown"], source, "{source}");
        let (code, message) = first_problem(&result);
        assert_eq!(code, "liquid-error", "{source}");
        assert!(message.contains("not supported"), "{source}: {message}");
    }
    // The one-line form still works.
    assert_eq!(
        render_with("{% set x = value %}{{ x }}")["markdown"],
        "\\*bold\\*"
    );
}

#[test]
fn old_forms_in_conditions() {
    let cases = [
        (
            "{% for i in items %}{% if forloop.first %}H{% endif %}{% endfor %}",
            "loop.first",
        ),
        ("{% if items.size > 1 %}x{% endif %}", "| length"),
        ("{% if items.size %}x{% endif %}", "| length"),
        ("{% if items.first %}x{% endif %}", "| first"),
        ("{% if items.last.name %}x{% endif %}", "| last"),
        ("{% if note == empty %}x{% endif %}", "empty"),
        ("{% if note == blank %}x{% endif %}", "blank"),
        ("{% if note != nil %}x{% endif %}", "none"),
        ("{% if person.name contains \"A\" %}x{% endif %}", " in "),
        ("{% case zero %}{% when 0 %}x{% endcase %}", "case"),
        ("{% capture x %}a{% endcapture %}", "capture"),
        ("{% comment %}a{% endcomment %}", "{##"),
        ("{% echo value %}", "{{"),
        ("{% for i in items reversed %}{% endfor %}", "reversed"),
        ("{% for i in items limit:1 %}{% endfor %}", "limit"),
        ("{% if value | upcase == \"X\" %}x{% endif %}", "upper"),
        ("{{ value | append: \"!\" }}", "parentheses"),
        ("{% elsif x %}", "elif"),
    ];
    for (source, hint) in cases {
        let result = render_with(source);
        assert_eq!(result["markdown"], source, "{source}");
        let (code, message) = first_problem(&result);
        assert_eq!(code, "liquid-error", "{source}");
        assert!(message.contains(hint), "{source}: {message}");
    }
}

#[test]
fn old_forms_only_inside_tags() {
    let text = "Assignment: forloop.first, items.size, x contains y, upcase: yes, (1..3)";
    assert_eq!(
        render_with(text),
        json!({"markdown": text, "diagnostics": []})
    );
    let literal = render_with(r#"{{ "items.size contains forloop | upcase: x" }}"#);
    assert_eq!(literal["diagnostics"], json!([]));
    let raw = "{% raw %}{% unless x %}{{ y | upcase }}{% endraw %}";
    assert_eq!(
        render_with(raw)["markdown"],
        "{% unless x %}{{ y | upcase }}"
    );
    // Fields that happen to be called size or first are fine.
    assert_eq!(
        render_with("{{ shirt.size }} {{ shirt.first }}")["markdown"],
        "L x"
    );
    let unknown_filter = render_with("Assignment details: {{ value | foo }}");
    assert_eq!(first_problem(&unknown_filter).1, "undefined filter: foo");
}

#[test]
fn printed_values() {
    assert_eq!(render_with("{{ yes }} {{ no }}")["markdown"], "true false");
    for source in ["{{ items }}", "{{ person }}", "{{ range(3) }}"] {
        let result = render_with(source);
        assert!(
            result["markdown"]
                .as_str()
                .is_some_and(|m| m.starts_with('⟨')),
            "{source}"
        );
        assert_eq!(
            codes(&result),
            [("error".to_owned(), "liquid-error".to_owned())],
            "{source}"
        );
    }
    // Like Python and Jinja, 0, empty text and empty lists are false.
    let falsy = render_with(
        "{% if zero %}a{% endif %}{% if note %}b{% endif %}{% if none %}c{% endif %}ok",
    );
    assert_eq!(falsy["markdown"], "ok");
}

#[test]
fn blank_and_unknown_through_filters() {
    let blocked = [
        ("{{ missing | length }}", "unknown-placeholder"),
        ("{{ note | length }}", "blank-placeholder"),
        ("{{ missing ~ \"x\" }}", "unknown-placeholder"),
        ("{{ missing + 1 }}", "unknown-placeholder"),
        ("{{ person.age | upper }}", "unknown-placeholder"),
        ("{{ total * missing }}", "unknown-placeholder"),
    ];
    for (source, code) in blocked {
        let result = render_with(source);
        assert_eq!(
            codes(&result),
            [("error".to_owned(), code.to_owned())],
            "{source}"
        );
        assert!(
            result["markdown"]
                .as_str()
                .is_some_and(|m| m.starts_with('⟨')),
            "{source}"
        );
    }
    // An explicit default covers blank and missing fields silently ...
    let covered = render_with(r#"{{ note | default("-") }} {{ person.age | default("?") }}"#);
    assert_eq!(covered, json!({"markdown": "\\- ?", "diagnostics": []}));
    // ... but an unknown name still warns, so typos stay visible.
    let typo = render_with(r#"{{ persn.name | default("-") }}"#);
    assert_eq!(typo["markdown"], "\\-");
    assert_eq!(
        codes(&typo),
        [("warning".to_owned(), "unknown-placeholder".to_owned())]
    );
    // Filter errors inside a loop are reported once per line with the marker.
    let failing = render_with("{% for i in items %}{{ bad_date | date }}{% endfor %}");
    assert_eq!(failing["markdown"], "⟨bad_date⟩⟨bad_date⟩");
    assert_eq!(
        codes(&failing),
        [("error".to_owned(), "liquid-error".to_owned())]
    );
}
