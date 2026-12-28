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
    assert_eq!(
        problems("capabilities: [invoice]\nfields:\n  a: string"),
        vec![]
    );
    assert_eq!(
        problems("capabilities: [bogus]"),
        vec![(
            "Unknown layout capability \"bogus\". Supported capabilities: invoice.".to_owned(),
            2
        )]
    );
    assert_eq!(
        problems("capabilities: 5"),
        vec![(
            "Invalid input: expected array, received number".to_owned(),
            2
        )]
    );
    assert_eq!(
        problems("capabilities: [5]"),
        vec![(
            "Invalid input: expected string, received number".to_owned(),
            2
        )]
    );
}

/// Dotted paths of the top-level fields, with `.*` for objects, like the
/// TypeScript test helper.
fn top_level_paths(fields: &Value) -> Vec<String> {
    let map = fields.as_object().cloned().unwrap_or_default();
    map.iter()
        .map(|(name, field)| {
            if field["type"] == "object" {
                format!("{name}.*")
            } else {
                name.clone()
            }
        })
        .collect()
}

#[test]
fn builtin_layouts() {
    assert_eq!(
        layouts::BUILTIN_IDS,
        ["plain", "letter", "proposal", "agreement", "invoice"]
    );
    assert_eq!(wisch_core::settings::LAYOUTS, layouts::BUILTIN_IDS);
    let expected: [(&str, &[&str]); 5] = [
        ("plain", &[]),
        ("letter", &["recipient.*", "date", "subject"]),
        (
            "proposal",
            &[
                "title",
                "date",
                "recipient.*",
                "currency",
                "items",
                "tax_rate",
                "subtotal",
                "tax",
                "total",
            ],
        ),
        (
            "agreement",
            &["title", "date", "counterparty.*", "term_months"],
        ),
        (
            "invoice",
            &[
                "title",
                "number",
                "date",
                "service_date",
                "service_period.*",
                "due_date",
                "recipient.*",
                "currency",
                "reverse_charge",
                "items",
                "tax_rate",
                "subtotal",
                "tax",
                "total",
                "payment_qr",
                "payment_terms",
            ],
        ),
    ];
    for (id, paths) in expected {
        let parsed = layouts::parse(layouts::builtin_source(id).unwrap_or_default());
        assert_eq!(parsed["diagnostics"], serde_json::json!([]), "{id}");
        let declaration = &parsed["declaration"];
        assert_eq!(top_level_paths(&declaration["fields"]), paths, "{id}");
        let profile: Vec<String> = top_level_paths(&declaration["profile"]);
        let expected_profile: &[&str] = match id {
            "plain" => &[],
            "agreement" => &["name", "address"],
            _ => &["name", "address", "vat_id", "iban", "bic", "account_holder"],
        };
        assert_eq!(profile, expected_profile, "{id}");
        if id == "invoice" {
            assert_eq!(declaration["capabilities"], serde_json::json!(["invoice"]));
            assert!(wisch_core::invoice::applies(declaration));
        } else {
            assert!(declaration.get("capabilities").is_none(), "{id}");
            assert!(!wisch_core::invoice::applies(declaration), "{id}");
        }
        if ["letter", "proposal", "invoice"].contains(&id) {
            assert_eq!(
                declaration["fields"]["recipient"]["fields"]["address"]["type"],
                "text"
            );
            assert_eq!(declaration["fields"]["date"]["type"], "date");
        }
        if ["proposal", "invoice"].contains(&id) {
            let items = &declaration["fields"]["items"]["of"];
            assert_eq!(items["description"]["required"], true);
            assert_eq!(items["amount"]["required"], false);
        }
        if id == "invoice" {
            let items = &declaration["fields"]["items"]["of"];
            assert_eq!(items["vat_rate"]["required"], true);
            assert_eq!(declaration["fields"]["number"]["required"], true);
            assert_eq!(declaration["fields"]["due_date"]["required"], true);
            assert_eq!(
                declaration["fields"]["recipient"]["fields"]["address"]["required"],
                true
            );
            assert_eq!(declaration["profile"]["vat_id"]["required"], true);
            assert_eq!(declaration["profile"]["address"]["required"], true);
            assert_eq!(declaration["fields"]["payment_qr"]["type"], "boolean");
            assert_eq!(declaration["fields"]["payment_qr"]["default"], true);
        }
    }
}

#[test]
fn iso_dates() {
    for date in ["2026-12-21", "2024-02-29", "2000-02-29", "1999-12-31"] {
        assert!(numbers::valid_date(date), "{date}");
    }
    let invalid = [
        "2026-2-1",
        "21.12.2026",
        "2026-13-01",
        "2026-00-10",
        "2026-01-00",
        "2026-04-31",
        "2026-02-30",
        "2026-02-29",
        "1900-02-29",
        "2026-12-21T00:00:00Z",
        "",
        "tomorrow",
    ];
    for date in invalid {
        assert!(!numbers::valid_date(date), "{date}");
    }
}
