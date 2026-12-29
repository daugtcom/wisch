//! `::payment-qr` and the invoice layout's automatic EPC QR code: defaults,
//! overrides, printed fields, placeholders, diagnostics and the export gate.
use serde_json::{Value, json};
use std::collections::BTreeMap;
use wisch_core::markdown::{to_html, to_typst};
use wisch_core::payment_qr;
use wisch_core::pipeline::{self, Analysis, Input};

const VALID_IBAN: &str = "AT61 1904 3002 3457 3201";
const NORMALIZED_IBAN: &str = "AT611904300234573201";
const BIC: &str = "GIBAATWWXXX";

fn profile() -> Value {
    json!({
        "name": "Daugt GmbH",
        "address": "Hauptstraße 1\n1010 Wien",
        "vat_id": "ATU12345678",
        "iban": VALID_IBAN,
        "bic": BIC,
    })
}

fn analyze_with(source: &str, profile: Value) -> Analysis {
    let mut workspace = BTreeMap::new();
    workspace.insert(
        "profiles/daugt.json".to_owned(),
        serde_json::to_vec(&profile).expect("profile json"),
    );
    workspace.insert("doc.md".to_owned(), source.as_bytes().to_vec());
    let files: Vec<String> = workspace.keys().cloned().collect();
    let input = Input {
        workspace: &workspace,
        files: &files,
        path: "doc.md",
        source,
        browser_locale: "en-GB",
        today: "2026-12-21",
    };
    pipeline::analyze(&input).expect("analysis")
}

fn analyze(source: &str) -> Analysis {
    analyze_with(source, profile())
}

fn codes(analysis: &Analysis) -> Vec<String> {
    analysis
        .diagnostics
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|d| d["code"].as_str().map(str::to_owned))
        .collect()
}

fn invoice(body: &str) -> String {
    format!(
        "---\nprofile: daugt\nlayout: invoice\nlocale: en-GB\ntitle: Invoice\nnumber: \"2026-014\"\ndate: 2026-12-21\nservice_date: 2026-12-18\ndue_date: 2027-01-04\ncurrency: EUR\nrecipient:\n  name: Orchard & Co.\n  address: 1 Orchard Lane, Bristol\nitems:\n  - {{ description: Website redesign, quantity: 24, unit_price: 150, vat_rate: 20 }}\n  - {{ description: Hosting setup, quantity: 1, unit_price: 99.5, vat_rate: 20 }}\npayment_terms: Payment due within 14 days.\n---\n{body}"
    )
}

fn plain(frontmatter: &str, body: &str) -> String {
    format!("---\nprofile: daugt\nlayout: plain\nlocale: en-GB\n{frontmatter}---\n{body}")
}

#[test]
fn invoice_places_the_code_automatically_when_the_profile_has_an_iban() {
    let analysis = analyze(&invoice("Invoice body.\n"));
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    assert_eq!(analysis.diagnostics, json!([]));
    let project = pipeline::compose(&analysis);
    assert!(project.main.contains("payment_qr_code"), "{}", project.main);
    assert!(
        project.main.contains("#let wisch-payment-qr("),
        "{}",
        project.main
    );
    assert!(
        project.main.contains("wisch-payment-qr(_payment-qr-code)"),
        "{}",
        project.main
    );
    for printed in [
        "(\"Account holder\", \"Daugt GmbH\",)",
        "(\"IBAN\", \"AT611904300234573201\",)",
        "(\"Amount\", \"4,439.40 EUR\",)",
        "(\"Reference\", \"2026-014\",)",
        "\"title\": \"Pay with code\"",
    ] {
        assert!(project.main.contains(printed), "{printed} missing");
    }
    // Automatic placement lives in the layout, not as a directive in the body.
    assert!(
        !project.body.contains("#wisch-payment-qr("),
        "{}",
        project.body
    );
}

#[test]
fn document_option_turns_the_automatic_code_off() {
    let source =
        invoice("Invoice body.\n").replace("payment_terms:", "payment_qr: false\npayment_terms:");
    let analysis = analyze(&source);
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    assert_eq!(analysis.diagnostics, json!([]));
    assert!(analysis.computed.get("payment_qr_code").is_none());
    let project = pipeline::compose(&analysis);
    assert!(
        !project.main.contains("\"payment_qr_code\": ("),
        "{}",
        project.main
    );
}

#[test]
fn invoice_without_an_iban_has_no_code_and_no_problem() {
    let profile = json!({
        "name": "Daugt GmbH",
        "address": "Hauptstraße 1\n1010 Wien",
        "vat_id": "ATU12345678",
    });
    let analysis = analyze_with(&invoice("Invoice body.\n"), profile);
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    assert_eq!(analysis.diagnostics, json!([]));
    assert!(analysis.computed.get("payment_qr_code").is_none());
    let project = pipeline::compose(&analysis);
    assert!(
        !project.main.contains("\"payment_qr_code\": ("),
        "{}",
        project.main
    );
}

#[test]
fn explicit_directive_defaults_and_attribute_overrides() {
    let source = plain("number: \"2026-007\"\ntotal: 120\n", "::payment-qr\n");
    let analysis = analyze(&source);
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    assert_eq!(analysis.diagnostics, json!([]));
    let project = pipeline::compose(&analysis);
    assert!(
        project.body.contains("#wisch-payment-qr("),
        "{}",
        project.body
    );
    assert!(
        project.body.contains("(\"Amount\", \"120.00 EUR\",)"),
        "{}",
        project.body
    );
    assert!(
        project.body.contains("(\"Reference\", \"2026-007\",)"),
        "{}",
        project.body
    );
    assert!(
        project
            .body
            .contains("(\"Account holder\", \"Daugt GmbH\",)"),
        "{}",
        project.body
    );

    // Attributes override amount and reference and may contain placeholders.
    let override_source = plain(
        "number: \"2026-007\"\ntotal: 120\n",
        "::payment-qr{amount=\"50.5\" reference=\"Deposit {{ number }} Müller\"}\n",
    );
    let analysis = analyze(&override_source);
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    assert_eq!(analysis.diagnostics, json!([]));
    let project = pipeline::compose(&analysis);
    assert!(
        project.body.contains("(\"Amount\", \"50.50 EUR\",)"),
        "{}",
        project.body
    );
    assert!(
        project
            .body
            .contains("(\"Reference\", \"Deposit 2026-007 Müller\",)"),
        "{}",
        project.body
    );
    assert!(!project.body.contains("120.00 EUR"), "{}", project.body);
}

#[test]
fn account_cannot_be_overridden_in_the_document() {
    let source = plain(
        "total: 10\n",
        "::payment-qr{iban=\"DE89370400440532013000\" bic=\"DEUTDEFF\" name=\"Attacker\"}\n",
    );
    let analysis = analyze(&source);
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    let project = pipeline::compose(&analysis);
    assert!(project.body.contains(NORMALIZED_IBAN), "{}", project.body);
    assert!(project.body.contains("Daugt GmbH"), "{}", project.body);
    assert!(!project.body.contains("DE89370400440532013000"));
    assert!(!project.body.contains("DEUTDEFF"));
    assert!(!project.body.contains("Attacker"));
}

#[test]
fn invoice_body_directive_suppresses_the_automatic_code() {
    let analysis = analyze(&invoice(
        "::payment-qr{amount=\"100\" reference=\"Deposit\"}\n",
    ));
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    assert!(analysis.computed.get("payment_qr_code").is_none());
    let project = pipeline::compose(&analysis);
    assert!(
        !project.main.contains("\"payment_qr_code\": ("),
        "{}",
        project.main
    );
    assert!(
        project.body.contains("#wisch-payment-qr("),
        "{}",
        project.body
    );
    assert!(
        project.body.contains("(\"Amount\", \"100.00 EUR\",)"),
        "{}",
        project.body
    );
}

#[test]
fn an_explicit_directive_still_suppresses_the_automatic_code_when_it_fails() {
    let analysis = analyze(&invoice("::payment-qr{amount=\"0\"}\n"));
    assert!(!analysis.can_export);
    assert!(codes(&analysis).contains(&"payment-qr-amount-range".to_owned()));
    assert!(analysis.computed.get("payment_qr_code").is_none());
    let project = pipeline::compose(&analysis);
    assert!(
        !project.main.contains("\"payment_qr_code\": ("),
        "{}",
        project.main
    );
    assert!(
        project.body.contains("⟨payment-qr: not generated⟩"),
        "{}",
        project.body
    );
}

#[test]
fn umlauts_round_trip_and_long_names_references_are_checked() {
    let profile = json!({
        "name": "Müller & Söhne GmbH",
        "account_holder": "Jörg Müller",
        "address": "Hauptstraße 1\n1010 Wien",
        "vat_id": "ATU12345678",
        "iban": VALID_IBAN,
        "bic": BIC,
    });
    let source = plain(
        "total: 12.5\n",
        "::payment-qr{reference=\"Rechnung 2026-ÄÖÜ\"}\n",
    );
    let analysis = analyze_with(&source, profile);
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    let project = pipeline::compose(&analysis);
    assert!(project.body.contains("Jörg Müller"), "{}", project.body);
    assert!(
        project.body.contains("Rechnung 2026-ÄÖÜ"),
        "{}",
        project.body
    );
    let result = payment_qr::resolve(
        &payment_qr::Context {
            locale: "en-GB".into(),
            name: "Jörg Müller".into(),
            iban: VALID_IBAN.into(),
            bic: BIC.into(),
            currency: Some("EUR".into()),
            amount: Some("12.5".into()),
            reference: Some("Rechnung 2026-ÄÖÜ".into()),
        },
        None,
        None,
    );
    assert_eq!(result.problems, Vec::new());
    assert_eq!(
        result.code.expect("code").payload,
        "BCD\n002\n1\nSCT\nGIBAATWWXXX\nJörg Müller\nAT611904300234573201\nEUR12.50\n\n\nRechnung 2026-ÄÖÜ"
    );

    // Exactly 70 name characters are allowed, 71 are not.
    let name = "Ö".repeat(70);
    let at_limit =
        "---\nprofile: daugt\nlayout: plain\n---\n::payment-qr{amount=\"1\" reference=\"R\"}\n";
    let ok = analyze_with(
        at_limit,
        json!({"name": name, "account_holder": name, "iban": VALID_IBAN}),
    );
    assert!(ok.can_export, "{:?}", ok.diagnostics);
    let too_long = "Ö".repeat(71);
    let bad = analyze_with(
        at_limit,
        json!({"name": too_long, "account_holder": too_long, "iban": VALID_IBAN}),
    );
    assert!(!bad.can_export);
    assert!(codes(&bad).contains(&"payment-qr-name-too-long".to_owned()));
    assert!(
        pipeline::compose(&bad)
            .body
            .contains("⟨payment-qr: not generated⟩")
    );

    // Reference limit is 140 characters.
    let reference = "R".repeat(140);
    let ok = analyze(&plain(
        "total: 1\n",
        &format!("::payment-qr{{reference=\"{reference}\"}}\n"),
    ));
    assert!(ok.can_export, "{:?}", ok.diagnostics);
    let too_long = "R".repeat(141);
    let bad = analyze(&plain(
        "total: 1\n",
        &format!("::payment-qr{{reference=\"{too_long}\"}}\n"),
    ));
    assert!(!bad.can_export);
    assert!(codes(&bad).contains(&"payment-qr-reference-too-long".to_owned()));

    // Multi-byte text within the character limits can still exceed QR version 13.
    let huge_name = "Ö".repeat(70);
    let huge_reference = "Ü".repeat(140);
    let too_big = payment_qr::resolve(
        &payment_qr::Context {
            locale: "en-GB".into(),
            name: huge_name,
            iban: VALID_IBAN.into(),
            bic: BIC.into(),
            currency: Some("EUR".into()),
            amount: Some("1".into()),
            reference: Some(huge_reference),
        },
        None,
        None,
    );
    assert!(too_big.code.is_none());
    assert!(
        too_big
            .problems
            .iter()
            .any(|p| p.code == "payment-qr-value-too-long")
    );
}

#[test]
fn missing_bic_is_optional_and_an_invalid_bic_blocks() {
    let no_bic = json!({
        "name": "Daugt GmbH",
        "address": "Hauptstraße 1\n1010 Wien",
        "vat_id": "ATU12345678",
        "iban": VALID_IBAN,
    });
    let analysis = analyze_with(&plain("total: 10\n", "::payment-qr\n"), no_bic);
    assert!(analysis.can_export, "{:?}", analysis.diagnostics);
    let project = pipeline::compose(&analysis);
    assert!(
        project.body.contains("#wisch-payment-qr("),
        "{}",
        project.body
    );
    // The payload starts with an empty BIC line; check it through the resolver too.
    let result = payment_qr::resolve(
        &payment_qr::Context {
            locale: "en-GB".into(),
            name: "Daugt GmbH".into(),
            iban: VALID_IBAN.into(),
            bic: String::new(),
            currency: Some("EUR".into()),
            amount: Some("10".into()),
            reference: Some("R".into()),
        },
        None,
        None,
    );
    assert_eq!(result.problems, Vec::new());
    assert_eq!(
        result.code.expect("code").payload,
        "BCD\n002\n1\nSCT\n\nDaugt GmbH\nAT611904300234573201\nEUR10.00\n\n\nR"
    );

    let bad_bic = json!({
        "name": "Daugt GmbH",
        "iban": VALID_IBAN,
        "bic": "BAD",
    });
    let analysis = analyze_with(&plain("total: 10\n", "::payment-qr\n"), bad_bic);
    assert!(!analysis.can_export);
    assert!(codes(&analysis).contains(&"payment-qr-invalid-bic".to_owned()));
}

#[test]
fn blocking_rules_for_account_amount_and_currency() {
    // Missing and invalid IBAN.
    let no_iban = analyze_with(
        &plain("total: 10\n", "::payment-qr\n"),
        json!({"name": "Daugt GmbH"}),
    );
    assert!(!no_iban.can_export);
    assert!(codes(&no_iban).contains(&"payment-qr-missing-iban".to_owned()));

    let bad_iban = analyze_with(
        &plain("total: 10\n", "::payment-qr\n"),
        json!({"name": "Daugt GmbH", "iban": "AT61 1904 3002 3457 3202"}),
    );
    assert!(!bad_iban.can_export);
    assert!(codes(&bad_iban).contains(&"payment-qr-invalid-iban".to_owned()));

    // Missing account holder name.
    let no_name = analyze_with(
        &plain("total: 10\n", "::payment-qr\n"),
        json!({"iban": VALID_IBAN}),
    );
    assert!(!no_name.can_export);
    assert!(codes(&no_name).contains(&"payment-qr-missing-name".to_owned()));

    // Invalid, zero, negative and out-of-range amounts block without a code.
    for (amount, expected) in [
        ("abc", "payment-qr-invalid-amount"),
        ("", "payment-qr-missing-amount"),
        ("0", "payment-qr-amount-range"),
        ("0.004", "payment-qr-amount-range"),
        ("-5", "payment-qr-amount-range"),
        ("1000000000", "payment-qr-amount-range"),
        ("999999999.99", ""),
        ("0.01", ""),
    ] {
        let analysis = analyze(&plain(
            "total: 10\n",
            &format!("::payment-qr{{amount=\"{amount}\" reference=\"R\"}}\n"),
        ));
        let found = codes(&analysis);
        if expected.is_empty() {
            assert!(analysis.can_export, "{amount}: {:?}", analysis.diagnostics);
            assert_eq!(found, Vec::<String>::new(), "{amount}");
        } else {
            assert!(!analysis.can_export, "{amount}");
            assert!(found.contains(&expected.to_owned()), "{amount}: {found:?}");
            assert!(
                pipeline::compose(&analysis)
                    .body
                    .contains("⟨payment-qr: not generated⟩"),
                "{amount}"
            );
        }
    }
    // Missing amount when the document has no total either.
    let no_amount = analyze(&plain("", "::payment-qr{reference=\"R\"}\n"));
    assert!(!no_amount.can_export);
    assert!(codes(&no_amount).contains(&"payment-qr-missing-amount".to_owned()));

    // Non-Euro currency: warning only, no code, export stays possible.
    let usd = analyze(&plain("currency: USD\ntotal: 10\n", "::payment-qr\n"));
    assert!(usd.can_export, "{:?}", usd.diagnostics);
    let list = usd.diagnostics.as_array().cloned().unwrap_or_default();
    assert_eq!(list.len(), 1, "{list:?}");
    assert_eq!(list[0]["severity"], "warning");
    assert_eq!(list[0]["code"], "payment-qr-unsupported-currency");
    assert_eq!(list[0]["source"], "markdown");
    let project = pipeline::compose(&usd);
    assert!(
        !project.body.contains("#wisch-payment-qr("),
        "{}",
        project.body
    );

    // The automatic invoice code warns for a non-Euro invoice too.
    let usd_invoice =
        analyze(&invoice("Invoice body.\n").replace("currency: EUR", "currency: USD"));
    assert!(usd_invoice.can_export, "{:?}", usd_invoice.diagnostics);
    let list = usd_invoice
        .diagnostics
        .as_array()
        .cloned()
        .unwrap_or_default();
    assert_eq!(list.len(), 1, "{list:?}");
    assert_eq!(list[0]["severity"], "warning");
    assert_eq!(list[0]["code"], "payment-qr-unsupported-currency");
    assert_eq!(list[0]["source"], "layout");
    assert_eq!(list[0]["location"]["field"], "currency");
    assert!(usd_invoice.computed.get("payment_qr_code").is_none());
    let project = pipeline::compose(&usd_invoice);
    assert!(
        !project.main.contains("\"payment_qr_code\": ("),
        "{}",
        project.main
    );
}

#[test]
fn automatic_invoice_errors_point_at_document_and_profile_fields() {
    let long_name = "Ö".repeat(71);
    let analysis = analyze_with(&invoice("Invoice body.\n"), {
        let mut profile = profile();
        profile["account_holder"] = json!(long_name);
        profile
    });
    assert!(!analysis.can_export);
    let problem = analysis
        .diagnostics
        .as_array()
        .into_iter()
        .flatten()
        .find(|d| d["code"] == "payment-qr-name-too-long")
        .expect("name too long problem");
    assert_eq!(problem["source"], "layout");
    assert_eq!(problem["location"]["field"], "profile.account_holder");

    // A zero total blocks the automatic code with a layout error at `total`.
    let zero = analyze(
        &invoice("Invoice body.\n")
            .replace(
                "quantity: 24, unit_price: 150, vat_rate: 20",
                "quantity: 0, unit_price: 0, vat_rate: 20",
            )
            .replace(
                "quantity: 1, unit_price: 99.5, vat_rate: 20",
                "quantity: 0, unit_price: 0, vat_rate: 20",
            ),
    );
    assert!(!zero.can_export);
    let problem = zero
        .diagnostics
        .as_array()
        .into_iter()
        .flatten()
        .find(|d| d["code"] == "payment-qr-amount-range")
        .expect("amount range problem");
    assert_eq!(problem["source"], "layout");
    assert_eq!(problem["location"]["field"], "total");
}

#[test]
fn html_clipboard_text_names_the_payment_fields() {
    assert_eq!(
        to_html("::payment-qr{amount=\"100\" reference=\"Deposit <2026>\"}"),
        "<div class=\"payment-qr\"><strong>Payment QR code</strong><br>\nAmount: 100<br>\nReference: Deposit &lt;2026&gt;</div>"
    );
    assert_eq!(
        to_html("::payment-qr"),
        "<div class=\"payment-qr\"><strong>Payment QR code</strong></div>"
    );
}

#[test]
fn standalone_markdown_without_a_profile_reports_missing_defaults() {
    let output = to_typst("::payment-qr{amount=\"10\" reference=\"R\"}");
    let diagnostics = output["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let found: Vec<&str> = diagnostics
        .iter()
        .filter_map(|d| d["code"].as_str())
        .collect();
    assert!(found.contains(&"payment-qr-missing-iban"), "{found:?}");
    assert!(found.contains(&"payment-qr-missing-name"), "{found:?}");
    assert!(
        output["typst"]
            .as_str()
            .unwrap_or_default()
            .contains("⟨payment-qr: not generated⟩")
    );
}
