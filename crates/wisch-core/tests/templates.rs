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
