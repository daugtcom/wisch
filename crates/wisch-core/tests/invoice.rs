//! The shared invoice calculation, rounding and export checks.
use serde_json::{Value, json};
use std::collections::BTreeMap;
use wisch_core::invoice;
use wisch_core::pipeline::{self, Input};

fn calculate(data: Value) -> Value {
    invoice::apply(&data)
}

fn appliable() -> Value {
    json!({
        "capabilities": ["invoice"],
        "fields": {"items": {"type": "list", "of": {"vat_rate": {"type": "number"}}}}
    })
}

fn analyze_with(source: &str, profile: Value) -> pipeline::Analysis {
    analyze_with_layout(None, source, profile)
}

fn analyze_with_layout(
    layout: Option<(&str, &str)>,
    source: &str,
    profile: Value,
) -> pipeline::Analysis {
    let mut workspace = BTreeMap::new();
    workspace.insert(
        "profiles/daugt.json".to_owned(),
        serde_json::to_vec(&profile).unwrap(),
    );
    if let Some((id, layout_source)) = layout {
        workspace.insert(
            format!("layouts/{id}.typ"),
            layout_source.as_bytes().to_vec(),
        );
    }
    workspace.insert("invoice.md".to_owned(), source.as_bytes().to_vec());
    let files: Vec<String> = workspace.keys().cloned().collect();
    let input = Input {
        workspace: &workspace,
        files: &files,
        path: "invoice.md",
        source,
        browser_locale: "en-GB",
        today: "2026-12-21",
    };
    pipeline::analyze(&input).expect("analyze")
}

fn codes(analysis: &pipeline::Analysis) -> Vec<String> {
    analysis
        .diagnostics
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|d| d["code"].as_str().map(str::to_owned))
        .collect()
}

const PROFILE: &str = "{\"name\":\"Daugt\",\"address\":\"Hauptstraße 1\\n1010 Wien\",\"vat_id\":\"ATU12345678\",\"iban\":\"AT61 1904 3002 3457 3201\",\"bic\":\"GIBAATWWXXX\"}";

fn valid_source() -> String {
    "---\nprofile: daugt\nlayout: invoice\nlocale: en-GB\ntitle: Invoice\nnumber: \"2026-001\"\ndate: 2026-12-21\nservice_date: 2026-12-15\ndue_date: 2027-01-04\ncurrency: EUR\nrecipient:\n  name: Orchard & Co.\n  address: 1 Orchard Lane, Bristol\nitems:\n  - { description: Design, quantity: 2, unit_price: 100, vat_rate: 20 }\n  - { description: Hosting, quantity: 1, unit_price: 50, vat_rate: 10 }\n---\nInvoice body.\n".to_owned()
}

#[test]
fn declaration_opens_the_shared_invoice_checks_only_with_the_capability() {
    assert!(invoice::applies(&appliable()));
    assert!(!invoice::applies(
        &json!({"fields": {"items": {"type": "list", "of": {"vat_rate": {"type": "number"}}}}})
    ));
    assert!(!invoice::applies(
        &json!({"fields": {"items": {"type": "list", "of": {}}}})
    ));
    let builtin = wisch_core::layouts::parse(
        wisch_core::layouts::builtin_source("invoice").unwrap_or_default(),
    );
    assert!(invoice::applies(&builtin["declaration"]));
}

const CUSTOM_INVOICE_FIELDS: &str = "// ---\n// capabilities: [invoice]\n// fields:\n//   items:\n//     type: list\n//     of:\n//       description: { type: string }\n//       quantity: { type: number }\n//       unit_price: { type: number }\n//       vat_rate: { type: number }\n//   subtotal: { type: number }\n//   tax: { type: number }\n//   total: { type: number }\n// ---\n";
const CUSTOM_PROPOSAL_FIELDS: &str = "// ---\n// fields:\n//   items:\n//     type: list\n//     of:\n//       description: { type: string }\n//       quantity: { type: number }\n//       unit_price: { type: number }\n//       vat_rate: { type: number }\n//   subtotal: { type: number }\n//   tax: { type: number }\n//   total: { type: number }\n// ---\n";

fn custom_layout(fields: &str) -> String {
    format!("{fields}#include \"body.typ\"\n")
}

#[test]
fn custom_layout_with_vat_rate_fields_is_not_an_invoice_without_opt_in() {
    let layout = custom_layout(CUSTOM_PROPOSAL_FIELDS);
    let source = "---\nprofile: daugt\nlayout: custom\nnumber: \"2026-001\"\ndate: 2026-12-21\nrecipient:\n  name: Customer\n  address: Street 1\nitems:\n  - { description: Work, quantity: 1, unit_price: 100, vat_rate: 999 }\nsubtotal: 100\ntax: 20\ntotal: 999\n---\nProposal body.\n";
    let analysis = analyze_with_layout(
        Some(("custom", &layout)),
        source,
        serde_json::from_str(PROFILE).unwrap(),
    );
    assert!(
        analysis.can_export,
        "which invoice rules must not run: {:?}",
        analysis.diagnostics
    );
    let found = codes(&analysis);
    for absent in [
        "missing-service-date",
        "invoice-vat-rate",
        "invoice-total-mismatch",
        "invoice-tax-rate-mismatch",
    ] {
        assert!(!found.contains(&absent.to_owned()), "{found:?}");
    }
    assert!(analysis.computed.get("vat_breakdown").is_none());
    assert!(analysis.computed.get("payment_qr_code").is_none());
    assert_eq!(analysis.computed["total"], 999);
}

#[test]
fn custom_layout_opts_into_invoice_checks_with_the_capability() {
    let layout = custom_layout(CUSTOM_INVOICE_FIELDS);
    let source = "---\nprofile: daugt\nlayout: custom\nnumber: \"2026-001\"\ndate: 2026-12-21\nrecipient:\n  name: Customer\n  address: Street 1\nitems:\n  - { description: Work, quantity: 1, unit_price: 100, vat_rate: 20 }\nsubtotal: 100\ntax: 20\ntotal: 999\n---\nInvoice body.\n";
    let analysis = analyze_with_layout(
        Some(("custom", &layout)),
        source,
        serde_json::from_str(PROFILE).unwrap(),
    );
    assert!(!analysis.can_export);
    let found = codes(&analysis);
    for expected in ["missing-service-date", "invoice-total-mismatch"] {
        assert!(found.contains(&expected.to_owned()), "{found:?}");
    }
    assert_eq!(analysis.computed["total"], 120);
    assert_eq!(
        analysis.computed["vat_breakdown"].as_array().map(Vec::len),
        Some(1)
    );
    assert!(analysis.computed.get("payment_qr_code").is_some());
}

#[test]
fn calculates_per_vat_rate_net_vat_and_gross_without_document_totals() {
    let result = calculate(json!({
        "service_date": "2026-12-15",
        "items": [
            {"description": "A", "quantity": 2, "unit_price": 100, "vat_rate": 20},
            {"description": "B", "quantity": 1, "unit_price": 50, "vat_rate": 10}
        ]
    }));
    assert_eq!(result["diagnostics"], json!([]));
    let data = &result["data"];
    assert_eq!(data["items"][0]["amount"], 200);
    assert_eq!(data["items"][1]["amount"], 50);
    assert_eq!(
        data["vat_breakdown"],
        json!([
            {"rate": 10, "net": 50, "tax": 5, "gross": 55},
            {"rate": 20, "net": 200, "tax": 40, "gross": 240}
        ])
    );
    assert_eq!(data["subtotal"], 250);
    assert_eq!(data["tax"], 45);
    assert_eq!(data["total"], 295);
}

#[test]
fn rounds_line_amounts_and_vat_to_cents_half_away_from_zero() {
    // 1.5 × 99.99 = 149.985 -> 149.99; 3 × 0.335 = 1.005 -> 1.01;
    // 7 × 19.99 = 139.93; 1 × 1.05 = 1.05.
    // 20% group net 151.00 -> VAT 30.20; 10% group net 140.98 -> 14.098 -> 14.10.
    let result = calculate(json!({
        "service_date": "2026-12-15",
        "items": [
            {"description": "a", "quantity": 1.5, "unit_price": 99.99, "vat_rate": 20},
            {"description": "b", "quantity": 3, "unit_price": 0.335, "vat_rate": 20},
            {"description": "c", "quantity": 7, "unit_price": 19.99, "vat_rate": 10},
            {"description": "d", "quantity": 1, "unit_price": 1.05, "vat_rate": 10}
        ]
    }));
    assert_eq!(result["diagnostics"], json!([]));
    let data = &result["data"];
    assert_eq!(data["items"][0]["amount"], 149.99);
    assert_eq!(data["items"][1]["amount"], 1.01);
    assert_eq!(data["items"][2]["amount"], 139.93);
    assert_eq!(data["items"][3]["amount"], 1.05);
    let breakdown = data["vat_breakdown"].as_array().expect("breakdown");
    assert_eq!(
        breakdown[0],
        json!({"rate": 10, "net": 140.98, "tax": 14.1, "gross": 155.08})
    );
    assert_eq!(
        breakdown[1],
        json!({"rate": 20, "net": 151, "tax": 30.2, "gross": 181.2})
    );
    assert_eq!(data["subtotal"], 291.98);
    assert_eq!(data["tax"], 44.3);
    assert_eq!(data["total"], 336.28);
}

#[test]
fn vat_is_rounded_once_per_rate_not_per_item() {
    // Two items of 0.05 at 10%: each item VAT would round to 0.01, but the
    // rate's net is 0.10 and its VAT is 0.01.
    let result = calculate(json!({
        "service_date": "2026-12-15",
        "items": [
            {"description": "a", "quantity": 1, "unit_price": 0.05, "vat_rate": 10},
            {"description": "b", "quantity": 1, "unit_price": 0.05, "vat_rate": 10}
        ]
    }));
    assert_eq!(result["diagnostics"], json!([]));
    let data = &result["data"];
    assert_eq!(data["subtotal"], 0.1);
    assert_eq!(data["tax"], 0.01);
    assert_eq!(data["total"], 0.11);
}

#[test]
fn negative_amounts_round_ties_away_from_zero_too() {
    let result = calculate(json!({
        "service_date": "2026-12-15",
        "items": [{"description": "discount", "quantity": -1, "unit_price": 1.005, "vat_rate": 0}]
    }));
    assert_eq!(result["diagnostics"], json!([]));
    assert_eq!(result["data"]["items"][0]["amount"], -1.01);
    assert_eq!(result["data"]["total"], -1.01);
}

#[test]
fn reverse_charge_has_no_vat() {
    let result = calculate(json!({
        "service_date": "2026-12-15",
        "reverse_charge": true,
        "recipient": {"vat_id": "DE123456789"},
        "items": [
            {"description": "Consulting", "quantity": 2, "unit_price": 100, "vat_rate": 0}
        ]
    }));
    assert_eq!(result["diagnostics"], json!([]));
    let data = &result["data"];
    assert_eq!(data["subtotal"], 200);
    assert_eq!(data["tax"], 0);
    assert_eq!(data["total"], 200);
    assert_eq!(
        data["vat_breakdown"],
        json!([{"rate": 0, "net": 200, "tax": 0, "gross": 200}])
    );
}

#[test]
fn reverse_charge_blocks_non_zero_rates_and_missing_recipient_vat_id() {
    let result = calculate(json!({
        "service_date": "2026-12-15",
        "reverse_charge": true,
        "recipient": {"name": "Acme"},
        "items": [{"description": "Consulting", "quantity": 1, "unit_price": 100, "vat_rate": 20}]
    }));
    let diagnostics = result["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let list: Vec<(&str, &str)> = diagnostics
        .iter()
        .map(|d| {
            (
                d["code"].as_str().unwrap_or(""),
                d["path"].as_str().unwrap_or(""),
            )
        })
        .collect();
    assert!(
        list.contains(&("invoice-reverse-charge-vat", "items.0.vat_rate")),
        "{list:?}"
    );
    assert!(
        list.contains(&("missing-recipient-vat-id", "recipient.vat_id")),
        "{list:?}"
    );
    assert_eq!(result["data"]["tax"], 0);
    assert_eq!(result["data"]["total"], 100);
}

#[test]
fn totals_and_tax_rate_must_match_the_shared_calculation() {
    let result = calculate(json!({
        "service_date": "2026-12-15",
        "tax_rate": 10,
        "subtotal": 190,
        "tax": 30,
        "total": 230,
        "items": [
            {"description": "A", "quantity": 2, "unit_price": 100, "vat_rate": 20}
        ]
    }));
    let diagnostics = result["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let list: Vec<(&str, &str)> = diagnostics
        .iter()
        .map(|d| {
            (
                d["code"].as_str().unwrap_or(""),
                d["path"].as_str().unwrap_or(""),
            )
        })
        .collect();
    assert!(
        list.contains(&("invoice-total-mismatch", "subtotal")),
        "{list:?}"
    );
    assert!(
        list.contains(&("invoice-total-mismatch", "tax")),
        "{list:?}"
    );
    assert!(
        list.contains(&("invoice-total-mismatch", "total")),
        "{list:?}"
    );
    assert!(
        list.contains(&("invoice-tax-rate-mismatch", "tax_rate")),
        "{list:?}"
    );
}

#[test]
fn document_tax_rate_cannot_describe_multiple_rates() {
    let result = calculate(json!({
        "service_date": "2026-12-15",
        "tax_rate": 20,
        "items": [
            {"description": "A", "quantity": 1, "unit_price": 100, "vat_rate": 20},
            {"description": "B", "quantity": 1, "unit_price": 100, "vat_rate": 10}
        ]
    }));
    assert_eq!(
        result["diagnostics"][0]["code"],
        "invoice-tax-rate-mismatch"
    );
    assert_eq!(result["diagnostics"][0]["path"], "tax_rate");
}

#[test]
fn explicit_item_amounts_must_match_quantity_times_unit_price() {
    let ok = calculate(json!({
        "service_date": "2026-12-15",
        "items": [{"description": "A", "quantity": 3, "unit_price": 0.335, "amount": 1.01, "vat_rate": 20}]
    }));
    assert_eq!(ok["diagnostics"], json!([]));
    let bad = calculate(json!({
        "service_date": "2026-12-15",
        "items": [{"description": "A", "quantity": 1, "unit_price": 100, "amount": 90, "vat_rate": 20}]
    }));
    let diagnostics = bad["diagnostics"].as_array().cloned().unwrap_or_default();
    assert_eq!(diagnostics.len(), 1);
    assert_eq!(diagnostics[0]["code"], "invoice-line-amount-mismatch");
    assert_eq!(diagnostics[0]["path"], "items.0.amount");
    // The shared calculation is authoritative for the printed amount.
    assert_eq!(bad["data"]["items"][0]["amount"], 100);
}

#[test]
fn service_date_or_complete_period_and_due_date_are_checked() {
    let result = calculate(json!({"date": "2026-12-21", "due_date": "2026-12-01"}));
    let diagnostics = result["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let list: Vec<(&str, &str)> = diagnostics
        .iter()
        .map(|d| {
            (
                d["code"].as_str().unwrap_or(""),
                d["path"].as_str().unwrap_or(""),
            )
        })
        .collect();
    assert!(
        list.contains(&("missing-service-date", "service_date")),
        "{list:?}"
    );
    assert!(
        list.contains(&("invoice-due-before-date", "due_date")),
        "{list:?}"
    );

    let partial = calculate(json!({"service_period": {"start": "2026-12-01"}}));
    let diagnostics = partial["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert_eq!(diagnostics[0]["code"], "invoice-service-period");
    assert_eq!(diagnostics[0]["path"], "service_period.end");

    let reversed =
        calculate(json!({"service_period": {"start": "2026-12-10", "end": "2026-12-01"}}));
    let diagnostics = reversed["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert_eq!(diagnostics[0]["code"], "invoice-service-period");
    assert_eq!(diagnostics[0]["path"], "service_period.end");

    let period = calculate(json!({"service_period": {"start": "2026-12-01", "end": "2026-12-10"}}));
    assert_eq!(period["diagnostics"], json!([]));
}

#[test]
fn recipient_vat_id_is_format_checked_when_present() {
    let result = calculate(json!({"service_date": "2026-12-15", "recipient": {"vat_id": "AT123"}}));
    let diagnostics = result["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert_eq!(diagnostics[0]["code"], "invalid-recipient-vat-id");
    assert_eq!(diagnostics[0]["path"], "recipient.vat_id");
    assert!(
        diagnostics[0]["message"]
            .as_str()
            .unwrap_or("")
            .starts_with("Invalid recipient VAT ID: ")
    );
}

#[test]
fn valid_invoice_exports_and_passes_totals_to_body_and_layout() {
    let source = valid_source().replace(
        "---\nInvoice body.\n",
        "subtotal: =sum(items, quantity * unit_price)\ntax: 45\ntotal: 295\n---\nTotal {{ total | money }}.\n",
    );
    let analysis = analyze_with(&source, serde_json::from_str(PROFILE).unwrap());
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    assert_eq!(
        analysis.computed["vat_breakdown"].as_array().map(Vec::len),
        Some(2)
    );
    assert_eq!(analysis.computed["total"], 295);
    let project = pipeline::compose(&analysis);
    assert!(
        project.main.contains("\"vat_breakdown\""),
        "{}",
        project.main
    );
    assert!(project.main.contains("\"rate\": 10"), "{}", project.main);
    assert!(project.body.contains("Total €295.00."), "{}", project.body);
}

#[test]
fn formulas_can_reference_calculated_invoice_totals_and_item_amounts() {
    let source = valid_source().replace(
        "---\nInvoice body.\n",
        "deposit: =round(total / 2, 2)\nitem_total: =sum(items, amount)\n---\nDeposit {{ deposit | money }}. Total {{ total | money }}. Items {{ item_total | money }}.\n",
    );
    let analysis = analyze_with(&source, serde_json::from_str(PROFILE).unwrap());
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    assert_eq!(analysis.diagnostics, json!([]));
    assert_eq!(analysis.computed["subtotal"], 250);
    assert_eq!(analysis.computed["tax"], 45);
    assert_eq!(analysis.computed["total"], 295);
    assert_eq!(analysis.computed["deposit"], 147.5);
    assert_eq!(analysis.computed["item_total"], 250);
    let project = pipeline::compose(&analysis);
    assert!(
        project.body.contains("Deposit €147.50."),
        "{}",
        project.body
    );
    assert!(project.body.contains("Total €295.00."), "{}", project.body);
    assert!(project.body.contains("Items €250.00."), "{}", project.body);
}

#[test]
fn explicit_total_formulas_are_checked_and_circular_ones_are_reported() {
    let profile: Value = serde_json::from_str(PROFILE).unwrap();
    let mismatch =
        valid_source().replace("---\nInvoice body.\n", "total: =subtotal * 2\n---\nBody.\n");
    let analysis = analyze_with(&mismatch, profile.clone());
    assert!(!analysis.can_export);
    assert!(codes(&analysis).contains(&"invoice-total-mismatch".to_owned()));
    let diagnostic = analysis
        .diagnostics
        .as_array()
        .into_iter()
        .flatten()
        .find(|d| d["code"] == "invoice-total-mismatch")
        .cloned()
        .unwrap_or_default();
    assert_eq!(diagnostic["location"]["field"], "total");
    assert_eq!(analysis.computed["total"], 295);

    let circular =
        valid_source().replace("---\nInvoice body.\n", "total: =total / 2\n---\nBody.\n");
    let analysis = analyze_with(&circular, profile);
    assert!(!analysis.can_export);
    let found = codes(&analysis);
    assert!(found.contains(&"formula-cycle".to_owned()), "{found:?}");
    assert_eq!(analysis.computed["total"], 295);
}

#[test]
fn unrepresentable_amounts_block_export_instead_of_becoming_zero() {
    let huge_line = calculate(json!({
        "service_date": "2026-12-15",
        "items": [{"description": "Huge", "quantity": 10, "unit_price": 1e308, "vat_rate": 20}]
    }));
    let diagnostics = huge_line["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert!(
        diagnostics
            .iter()
            .any(|d| { d["code"] == "invoice-amount-range" && d["path"] == "items.0.amount" }),
        "{diagnostics:?}"
    );
    assert!(huge_line["data"]["items"][0].get("amount").is_none());
    assert!(huge_line["data"].get("total").is_none());

    let huge_total = calculate(json!({
        "service_date": "2026-12-15",
        "items": [
            {"description": "A", "quantity": 1, "unit_price": 1e308, "vat_rate": 0},
            {"description": "B", "quantity": 1, "unit_price": 1e308, "vat_rate": 0}
        ]
    }));
    let diagnostics = huge_total["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for field in ["subtotal", "total"] {
        assert!(
            diagnostics
                .iter()
                .any(|d| d["code"] == "invoice-amount-range" && d["path"] == field),
            "{field}: {diagnostics:?}"
        );
        assert!(
            huge_total["data"].get(field).is_none(),
            "{field} became a value"
        );
    }
    assert_eq!(huge_total["data"]["items"][0]["amount"], 1e308);
    assert_eq!(huge_total["data"]["tax"], 0);
    assert!(huge_total["data"].get("vat_breakdown").is_none());

    let source = valid_source().replace("unit_price: 100", "unit_price: 1e308");
    let analysis = analyze_with(&source, serde_json::from_str(PROFILE).unwrap());
    assert!(!analysis.can_export);
    assert!(codes(&analysis).contains(&"invoice-amount-range".to_owned()));
}

#[test]
fn missing_required_invoice_details_block_export_with_clear_messages() {
    let source = "---\nprofile: daugt\nlayout: invoice\ndate: 2026-12-21\nrecipient:\n  name: Orchard & Co.\nitems:\n  - { description: Design, quantity: 1, unit_price: 100 }\n---\nBody.\n";
    let analysis = analyze_with(source, json!({"name": "Daugt"}));
    assert!(!analysis.can_export);
    let found = codes(&analysis);
    for expected in ["missing-required-field", "missing-service-date"] {
        assert!(found.contains(&expected.to_owned()), "{found:?}");
    }
    let diagnostics = analysis.diagnostics.as_array().cloned().unwrap_or_default();
    let fields: Vec<String> = diagnostics
        .iter()
        .filter_map(|d| d["location"]["field"].as_str().map(str::to_owned))
        .collect();
    for field in [
        "number",
        "due_date",
        "recipient.address",
        "items.0.vat_rate",
        "profile.address",
        "profile.vat_id",
        "service_date",
    ] {
        assert!(
            fields.iter().any(|f| f == field),
            "{field} missing from {fields:?}"
        );
    }
}

#[test]
fn old_invoice_document_gets_missing_messages_and_still_renders() {
    let source = "---\nprofile: daugt\nlayout: invoice\nlocale: en-GB\ntitle: Invoice\nnumber: \"2026-014\"\ndate: 2026-12-21\ncurrency: EUR\nrecipient:\n  name: Orchard & Co.\nitems:\n  - { description: Website redesign, quantity: 24, unit_price: 150 }\n  - { description: Hosting setup, quantity: 1, unit_price: 99.5 }\ntax_rate: 20\nsubtotal: =sum(items, quantity * unit_price)\ntax: =round(subtotal * tax_rate / 100, 2)\ntotal: =subtotal + tax\n---\nTotal: {{ total | money }}\n";
    let analysis = analyze_with(
        source,
        json!({"name": "Daugt GmbH", "address": "Hauptstraße 1\n1010 Wien"}),
    );
    assert!(!analysis.can_export);
    let found = codes(&analysis);
    for expected in ["missing-required-field", "missing-service-date"] {
        assert!(found.contains(&expected.to_owned()), "{found:?}");
    }
    let diagnostics = analysis.diagnostics.as_array().cloned().unwrap_or_default();
    let missing: Vec<String> = diagnostics
        .iter()
        .filter(|d| d["code"] == "missing-required-field")
        .filter_map(|d| d["location"]["field"].as_str().map(str::to_owned))
        .collect();
    assert!(
        missing.contains(&"items.0.vat_rate".to_owned()),
        "{missing:?}"
    );
    assert!(
        missing.contains(&"items.1.vat_rate".to_owned()),
        "{missing:?}"
    );
    assert!(
        missing.contains(&"profile.vat_id".to_owned()),
        "{missing:?}"
    );
    assert!(missing.contains(&"due_date".to_owned()), "{missing:?}");
    // The pinned preview still composes and still shows the old totals.
    let project = pipeline::compose(&analysis);
    assert!(
        project.main.contains("Website redesign"),
        "{}",
        project.main
    );
    assert!(project.main.contains("3699.5"), "{}", project.main);
    assert!(
        project.body.contains("Total: €4,439.40"),
        "{}",
        project.body
    );
}

#[test]
fn can_export_accepts_valid_english_and_german_invoices() {
    for locale in ["en-GB", "de-AT"] {
        let source = valid_source().replace("locale: en-GB", &format!("locale: {locale}"));
        let analysis = analyze_with(&source, serde_json::from_str(PROFILE).unwrap());
        assert!(analysis.can_export, "{locale}: {:?}", analysis.diagnostics);
    }
}

fn compile(source: &str, profile: &str) -> Result<u32, String> {
    use std::fs;
    use std::path::Path;
    use wisch_core::render::{BUNDLED, Compiler};
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut fonts = BTreeMap::new();
    for name in BUNDLED {
        fonts.insert(
            name.to_owned(),
            fs::read(root.join("src/render/fonts").join(name)).map_err(|e| e.to_string())?,
        );
    }
    let compiler = Compiler::new(&fonts).map_err(|e| e.to_string())?;
    let analysis = analyze_with(source, serde_json::from_str(profile).unwrap());
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    let pdf = compiler
        .compile(&pipeline::compose(&analysis), "2026-12-21")
        .map_err(|e| e.to_string())?;
    Ok(pdf.pages as u32)
}

#[test]
fn compiles_english_german_multi_rate_and_reverse_charge_pdfs() {
    let de = valid_source()
        .replace("locale: en-GB", "locale: de-AT")
        .replace("Orchard & Co.", "Muster GmbH");
    for source in [valid_source(), de] {
        assert_eq!(
            compile(&source, PROFILE).unwrap_or_else(|e| panic!("{e}")),
            1
        );
    }
    let reverse = "---\nprofile: daugt\nlayout: invoice\nlocale: de-AT\ntitle: Rechnung\nnumber: \"2026-002\"\ndate: 2026-12-21\nservice_period:\n  start: 2026-12-01\n  end: 2026-12-15\ndue_date: 2027-01-04\ncurrency: EUR\nreverse_charge: true\nrecipient:\n  name: Muster GmbH\n  address: Musterstraße 2, Berlin\n  vat_id: DE123456789\nitems:\n  - { description: Beratung, quantity: 2, unit_price: 100, vat_rate: 0 }\n---\nLeistung im Dezember.\n";
    assert_eq!(
        compile(reverse, PROFILE).unwrap_or_else(|e| panic!("{e}")),
        1
    );
    let reverse_en = reverse
        .replace("locale: de-AT", "locale: en-GB")
        .replace("Rechnung", "Invoice")
        .replace("Beratung", "Consulting")
        .replace("Leistung im Dezember.", "Services in December.");
    assert_eq!(
        compile(&reverse_en, PROFILE).unwrap_or_else(|e| panic!("{e}")),
        1
    );
}

#[test]
fn invoice_currency_defaults_to_eur_when_omitted() {
    let source = valid_source().replace("currency: EUR\n", "");
    let analysis = analyze_with(&source, serde_json::from_str(PROFILE).unwrap());
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    let project = pipeline::compose(&analysis);
    assert!(
        project.main.contains("\"currency\": \"EUR\""),
        "{}",
        project.main
    );
}
