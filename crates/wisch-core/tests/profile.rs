//! Profile sender facts: format checks and the export gate.
use serde_json::{Value, json};
use std::collections::BTreeMap;
use wisch_core::pipeline::{self, Input};
use wisch_core::profile;

fn codes(problems: &Value) -> Vec<(String, String)> {
    problems
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .map(|p| {
            (
                p["code"].as_str().unwrap_or_default().to_owned(),
                p["path"].as_str().unwrap_or_default().to_owned(),
            )
        })
        .collect()
}

#[test]
fn valid_ibans_with_and_without_spaces_and_lowercase() {
    for iban in [
        "AT61 1904 3002 3457 3201",
        "AT611904300234573201",
        "at61 1904 3002 3457 3201",
        "DE89 3704 0044 0532 0130 00",
        "FR76 3000 6000 0112 3456 7890 189",
        "GB29 NWBK 6016 1331 9268 19",
        "NL91 ABNA 0417 1643 00",
        "CH93 0076 2011 6238 5295 7",
        "BE68 5390 0754 7034",
        "ES91 2100 0418 4502 0005 1332",
    ] {
        assert!(profile::is_valid_iban(iban), "{iban}");
        assert!(profile::iban_problem(iban).is_none(), "{iban}");
        assert_eq!(
            profile::validate(&json!({"iban": iban})),
            json!([]),
            "{iban}"
        );
    }
}

#[test]
fn invalid_ibans_name_the_problem() {
    let cases = [
        ("AT61 1904 3002 3457 3202", "check digits"),
        ("AT61190430023457320", "characters long"),
        ("XX611904300234573201", "unknown country"),
        ("DE89 3704 0044 0532 0130 0!", "only letters"),
        ("AT61", "characters long"),
        ("AT", "country code and two check digits"),
    ];
    for (iban, expected) in cases {
        assert!(!profile::is_valid_iban(iban), "{iban}");
        let reason = profile::iban_problem(iban).unwrap_or_default();
        assert!(reason.contains(expected), "{iban}: {reason}");
        let problems = profile::validate(&json!({"iban": iban}));
        assert_eq!(
            codes(&problems),
            vec![("invalid-iban".into(), "iban".into())]
        );
        let message = problems[0]["message"].as_str().unwrap_or_default();
        assert!(message.starts_with("Invalid IBAN: "), "{message}");
        assert!(message.contains(expected), "{message}");
    }
    assert!(!profile::is_valid_iban(""));
    assert_eq!(
        codes(&profile::validate(&json!({"iban": 12345}))),
        vec![("invalid-iban".into(), "iban".into())]
    );
}

#[test]
fn valid_and_invalid_bics() {
    for bic in [
        "DEUTDEFF",
        "DEUTDEFF500",
        "deut deff 500",
        "NWBKGB2L",
        "RZBAATWW",
    ] {
        assert!(profile::is_valid_bic(bic), "{bic}");
        assert_eq!(profile::validate(&json!({"bic": bic})), json!([]), "{bic}");
    }
    for bic in ["DEUTDEFF50", "DEUT1EFF", "DEUTDEFF50!", "DEUT", "1234DEFF"] {
        assert!(!profile::is_valid_bic(bic), "{bic}");
        assert_eq!(
            codes(&profile::validate(&json!({"bic": bic}))),
            vec![("invalid-bic".into(), "bic".into())],
            "{bic}"
        );
    }
    assert!(!profile::is_valid_bic(""));
}

#[test]
fn valid_and_invalid_vat_ids() {
    for vat in [
        "ATU12345678",
        "atu 1234 5678",
        "ATU-12345678",
        "DE123456789",
        "FR12345678901",
        "NL123456789B01",
        "ESX1234567X",
        "BE0123456789",
        "IT12345678901",
        "GB123456789",
        "CHE123456789",
        "CHE-123.456.789",
        "DK12345678",
        "SE123456789012",
    ] {
        assert!(profile::is_valid_vat_id(vat), "{vat}");
        assert_eq!(
            profile::validate(&json!({"vat_id": vat})),
            json!([]),
            "{vat}"
        );
    }
    for vat in [
        "ATU1234567",
        "AT12345678",
        "ATU123456789",
        "DE12345678",
        "XX123456789",
        "123456789",
        "ATUABCDEFGH",
    ] {
        assert!(!profile::is_valid_vat_id(vat), "{vat}");
        let problems = profile::validate(&json!({"vat_id": vat}));
        assert_eq!(
            codes(&problems),
            vec![("invalid-vat-id".into(), "vat_id".into())],
            "{vat}"
        );
        assert!(
            problems[0]["message"]
                .as_str()
                .unwrap_or_default()
                .starts_with("Invalid VAT ID: "),
            "{vat}"
        );
    }
    assert!(!profile::is_valid_vat_id(""));
}

#[test]
fn missing_optional_fields_and_free_form_profile_are_fine() {
    assert_eq!(profile::validate(&json!({})), json!([]));
    assert_eq!(
        profile::validate(&json!({
            "name": "Daugt GmbH",
            "bank": "IBAN AT611904300234573201, BIC DEUTDEFF, not validated free text",
            "iban": "",
            "bic": "   ",
            "vat_id": null,
            "favourite_colour": "green"
        })),
        json!([])
    );
    assert_eq!(profile::validate(&Value::Null), json!([]));
}

#[test]
fn account_holder_defaults_to_name_for_rendering_only() {
    assert_eq!(
        profile::with_defaults(&json!({"name": "Daugt GmbH"})),
        json!({"name": "Daugt GmbH", "account_holder": "Daugt GmbH"})
    );
    assert_eq!(
        profile::with_defaults(&json!({"name": "Daugt GmbH", "account_holder": "Branch"})),
        json!({"name": "Daugt GmbH", "account_holder": "Branch"})
    );
    assert_eq!(
        profile::with_defaults(&json!({"name": "Daugt GmbH", "account_holder": "  "})),
        json!({"name": "Daugt GmbH", "account_holder": "Daugt GmbH"})
    );
    assert_eq!(
        profile::with_defaults(&json!({"iban": "AT611904300234573201"})),
        json!({"iban": "AT611904300234573201"})
    );
    assert_eq!(profile::with_defaults(&Value::Null), Value::Null);
}

fn analyze(
    layout: &str,
    profile: &Value,
) -> Result<pipeline::Analysis, Box<dyn std::error::Error>> {
    let source = format!(
        "---\nprofile: daugt\nlayout: {layout}\ntitle: Test\nnumber: \"2026-001\"\ndate: 2026-12-21\nservice_date: 2026-12-15\ndue_date: 2027-01-04\nrecipient:\n  name: Customer\n  address: Customer Street 1\ncounterparty:\n  name: Other\nitems:\n  - description: Work\n    quantity: 1\n    unit_price: 100\n    vat_rate: 20\nsubtotal: 100\ntax: 20\ntotal: 120\n---\nHello.\n"
    );
    let mut workspace = BTreeMap::new();
    workspace.insert(
        "profiles/daugt.json".to_owned(),
        serde_json::to_vec(profile)?,
    );
    workspace.insert(format!("docs/test-{layout}.md"), source.as_bytes().to_vec());
    let path = format!("docs/test-{layout}.md");
    let files: Vec<String> = workspace.keys().cloned().collect();
    let input = Input {
        workspace: &workspace,
        files: &files,
        path: &path,
        source: &source,
        browser_locale: "en-GB",
        today: "2026-12-21",
    };
    Ok(pipeline::analyze(&input)?)
}

#[test]
fn invalid_iban_blocks_export_only_when_the_layout_prints_sender_details() {
    let invalid = json!({"name": "Daugt GmbH", "iban": "AT611904300234573202"});
    for layout in ["invoice", "letter", "proposal"] {
        let analysis = analyze(layout, &invalid).expect("analyze");
        assert!(!analysis.can_export, "{layout}");
        let diagnostics = analysis.diagnostics.as_array().cloned().unwrap_or_default();
        let problem = diagnostics
            .iter()
            .find(|d| d["code"] == "invalid-iban")
            .unwrap_or_else(|| panic!("{layout} missing invalid-iban"));
        assert_eq!(problem["source"], "profile", "{layout}");
        assert_eq!(problem["location"]["field"], "profile.iban", "{layout}");
    }
    for layout in ["plain", "agreement"] {
        let analysis = analyze(layout, &invalid).expect("analyze");
        assert!(analysis.can_export, "{layout}");
        let diagnostics = analysis.diagnostics.as_array().cloned().unwrap_or_default();
        assert!(
            !diagnostics.iter().any(|d| d["code"] == "invalid-iban"),
            "{layout}"
        );
    }
}

#[test]
fn invalid_bic_and_vat_block_when_printed_and_valid_details_export() {
    let valid = json!({
        "name": "Daugt GmbH",
        "address": "Hauptstraße 1\n1010 Wien",
        "vat_id": "ATU12345678",
        "iban": "AT61 1904 3002 3457 3201",
        "bic": "DEUTDEFF",
        "bank": "old free text kept as written"
    });
    for layout in ["invoice", "letter", "proposal"] {
        let analysis = analyze(layout, &valid).expect("analyze");
        assert!(analysis.can_export, "{layout}: {:?}", analysis.diagnostics);
        let project = pipeline::compose(&analysis);
        assert!(
            project.main.contains("\"account_holder\": \"Daugt GmbH\""),
            "{layout}"
        );
    }
    let invalid = json!({
        "name": "Daugt GmbH",
        "vat_id": "AT123",
        "iban": "AT611904300234573201",
        "bic": "BAD"
    });
    let analysis = analyze("invoice", &invalid).expect("analyze");
    assert!(!analysis.can_export);
    let diagnostics = analysis.diagnostics.as_array().cloned().unwrap_or_default();
    let found: Vec<&str> = diagnostics
        .iter()
        .filter_map(|d| d["code"].as_str())
        .filter(|code| code.starts_with("invalid-"))
        .collect();
    assert!(found.contains(&"invalid-vat-id"), "{found:?}");
    assert!(found.contains(&"invalid-bic"), "{found:?}");
}

#[test]
fn old_profile_with_only_bank_text_still_analyzes_and_renders_unchanged() {
    let old = json!({
        "name": "Daugt GmbH",
        "address": "Hauptstraße 1\n1010 Wien",
        "theme": "classic",
        "bank": "IBAN AT611904300234573201\nBIC DEUTDEFF"
    });
    for layout in ["letter", "proposal", "plain"] {
        let analysis = analyze(layout, &old).expect("analyze");
        assert!(analysis.can_export, "{layout}: {:?}", analysis.diagnostics);
        let diagnostics = analysis.diagnostics.as_array().cloned().unwrap_or_default();
        assert!(
            !diagnostics.iter().any(|d| d["source"] == "profile"),
            "{layout}"
        );
        let project = pipeline::compose(&analysis);
        assert!(
            project
                .main
                .contains("\"bank\": \"IBAN AT611904300234573201\\nBIC DEUTDEFF\""),
            "{layout}"
        );
    }
    // The invoice layout now prints sender VAT ID and address, so its clear
    // missing-field messages block export instead of silently omitting them.
    let invoice = analyze("invoice", &old).expect("analyze");
    assert!(!invoice.can_export);
    let diagnostics = invoice.diagnostics.as_array().cloned().unwrap_or_default();
    let missing: Vec<&str> = diagnostics
        .iter()
        .filter(|d| d["code"] == "missing-required-field")
        .filter_map(|d| d["location"]["field"].as_str())
        .collect();
    assert!(missing.contains(&"profile.vat_id"), "{missing:?}");
    assert!(
        !diagnostics.iter().any(|d| d["source"] == "profile"),
        "the old free-text bank field is not validated"
    );
    let project = pipeline::compose(&invoice);
    assert!(
        project
            .main
            .contains("\"bank\": \"IBAN AT611904300234573201\\nBIC DEUTDEFF\"")
    );
}
