//! Formulas beyond the recorded TypeScript calls.
use serde_json::{Value, json};
use wisch_core::formulas::compute;

fn problems(result: &Value) -> Vec<(String, String)> {
    let list = result["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    list.iter()
        .map(|d| {
            (
                d["code"].as_str().unwrap_or_default().to_owned(),
                d["path"].as_str().unwrap_or_default().to_owned(),
            )
        })
        .collect()
}

#[test]
fn long_sums() {
    let terms = vec!["1"; 250].join(" + ");
    let result = compute(&json!({"total": format!("={terms}")}));
    assert_eq!(result["data"]["total"], 250);
    assert!(problems(&result).is_empty());
}

#[test]
fn item_fields_come_first() {
    // A formula in a list item uses the item's own fields, then the
    // document's, even when the document has fields of the same name.
    let input = json!({
        "price": 100,
        "tax_rate": 20,
        "items": [
            {"price": 2, "quantity": 3, "net": "=price * quantity", "gross": "=net * (1 + tax_rate / 100)"},
            {"price": 5, "quantity": 1, "net": "=price * quantity", "gross": "=net * (1 + tax_rate / 100)"}
        ],
        "subtotal": "=sum(items, net)",
        "total": "=sum(items, gross)"
    });
    let result = compute(&input);
    assert!(problems(&result).is_empty(), "{result}");
    let data = &result["data"];
    assert_eq!(data["items"][0]["net"], 6);
    assert_eq!(data["items"][1]["gross"], 6);
    assert_eq!(data["subtotal"], 11);
    assert_eq!(data["total"], json!(13.2));
    // Fields outside the item still resolve.
    let outer = compute(&json!({"rate": 2, "items": [{"a": 3, "b": "=a * rate"}]}));
    assert_eq!(outer["data"]["items"][0]["b"], 6);
    // A cycle inside one item is reported for that item.
    let cycle = compute(&json!({"items": [{"a": "=b", "b": "=a"}]}));
    assert_eq!(
        problems(&cycle),
        [
            ("formula-cycle".to_owned(), "items.0.a".to_owned()),
            ("formula-cycle".to_owned(), "items.0.b".to_owned())
        ]
    );
    // Nested objects look outward one level at a time.
    let nested = compute(&json!({"x": 1, "a": {"x": 2, "b": {"y": "=x"}}}));
    assert_eq!(nested["data"]["a"]["b"]["y"], 2);
}
