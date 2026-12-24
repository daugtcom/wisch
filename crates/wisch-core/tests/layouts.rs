//! Layout declaration edge cases, with the results of the TypeScript core.
use serde_json::Value;
use wisch_core::layouts;

fn problems(yaml: &str) -> Vec<(String, u64)> {
    let commented: Vec<String> = yaml.split('\n').map(|l| format!("// {l}")).collect();
    let source = format!("// ---\n{}\n// ---\n#x", commented.join("\n"));
    let result = layouts::parse(&source);
    let list = result["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    list.iter()
        .map(|d: &Value| {
            (
                d["message"].as_str().unwrap_or_default().to_owned(),
                d["location"]["line"].as_u64().unwrap_or(0),
            )
        })
        .collect()
}

const UNION: &str = "Expected a field type (string, text, number, date, boolean, list, object) or a mapping with \"type\".";

#[test]
fn schema_problems_match_the_reference() {
    let union_at_3 = vec![(UNION.to_owned(), 3)];
    for yaml in [
        "fields:\n  a: { type: bogus }",
        "fields:\n  a: { required: true }",
        "fields:\n  a: 7",
        "fields:\n  a: { type: string, required: \"yes\" }",
        "fields:\n  a: { type: string, label: 5 }",
        "fields:\n  a:\n    type: list\n    of:\n      b: 5",
        "fields:\n  a:",
        "fields:\n  a: { type: list, of: 5 }",
        "fields:\n  a: { type: bogus, x: 1 }",
    ] {
        assert_eq!(problems(yaml), union_at_3, "{yaml}");
    }
    let unknown = |key: &str, line| {
        (
            format!("Unknown property \"{key}\" in layout field declaration."),
            line,
        )
    };
    assert_eq!(
        problems("fields:\n  a: { type: string, unknown: 1 }"),
        vec![unknown("unknown", 3)]
    );
    assert_eq!(
        problems("other: 1\nfields:\n  a: string"),
        vec![unknown("other", 2)]
    );
    assert_eq!(
        problems("fields:\n  a: 7\n  b: { type: string, x: 1, y: 2 }"),
        vec![(UNION.to_owned(), 3), unknown("x", 4), unknown("y", 4)]
    );
    assert_eq!(
        problems("fields: 5"),
        vec![(
            "Invalid input: expected record, received number".to_owned(),
            2
        )]
    );
    let mapping = "Layout field declaration must be a mapping with \"fields\" and/or \"profile\".";
    assert_eq!(problems("- a"), vec![(mapping.to_owned(), 2)]);
    assert_eq!(problems("fields:\n  a: \"date\""), vec![]);
}
