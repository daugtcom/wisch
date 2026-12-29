//! The shared invoice calculation and the checks that go with the built-in
//! invoice layout (docs/spec/profiles-themes-layouts.md).
//!
//! The layout only formats the numbers computed here. Every forward VAT rate
//! gets net, VAT and gross totals; line nets are rounded to whole cents with
//! ties away from zero, VAT is calculated once per rate on the rate's net sum
//! and rounded to cents the same way. Reverse charge invoices always have
//! zero VAT.
use crate::pipeline::is_calendar_date;
use crate::profile;
use numbers::{Decimal, Zero};
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// Rounds to whole cents with the same rule as formula `round`: half away
/// from zero. `numbers::round` implements and tests that behaviour.
fn round_cents(value: &Decimal) -> Decimal {
    numbers::round(value, 2)
}

fn decimal(value: &Value) -> Option<Decimal> {
    let number = value.as_number()?;
    number.to_string().parse().ok()
}

/// A Decimal as a JSON number in the same shape formulas store results:
/// whole numbers as integers, everything else as a finite float.
fn json_number(value: &Decimal) -> Value {
    let text = value.normalized().to_plain_string();
    let float: f64 = text.parse().unwrap_or(0.0);
    if float.fract() == 0.0 && float.abs() < 9_007_199_254_740_992.0 {
        json!(float as i64)
    } else {
        Value::Number(serde_json::Number::from_f64(float).unwrap_or_else(|| 0.into()))
    }
}

/// Formats a Decimal for a human-readable diagnostic.
fn shown(value: &Decimal) -> String {
    value.normalized().to_plain_string()
}

fn problem(code: &str, message: String, path: &str) -> Value {
    json!({
        "severity": "error",
        "code": code,
        "message": message,
        "path": path,
    })
}

fn non_blank(value: Option<&Value>) -> Option<&Value> {
    match value {
        None | Some(Value::Null) => None,
        Some(Value::String(text)) if text.trim().is_empty() => None,
        Some(value) => Some(value),
    }
}

fn date_string(value: Option<&Value>) -> Option<&str> {
    value
        .and_then(Value::as_str)
        .filter(|text| is_calendar_date(text))
}

/// Whether a layout declaration asks for the invoice calculation. The
/// built-in invoice layout (and copies of it) declare `items[].vat_rate`.
pub fn applies(declaration: &Value) -> bool {
    declaration.pointer("/fields/items/of/vat_rate").is_some()
}

struct Group {
    rate: Decimal,
    net: Decimal,
}

/// Check the invoice fields and add the shared totals to a copy of `data`.
/// Returns `{data, diagnostics}` with diagnostics as `{severity, code,
/// message, path}`; the pipeline locates them on document fields.
pub fn apply(data: &Value) -> Value {
    let mut output = data.clone();
    let mut diagnostics: Vec<Value> = Vec::new();
    let reverse_charge = matches!(data.get("reverse_charge"), Some(Value::Bool(true)));

    check_service(data, &mut diagnostics);
    check_due_date(data, &mut diagnostics);
    check_recipient_vat(data, reverse_charge, &mut diagnostics);

    let items = data.get("items").and_then(Value::as_array);
    if let Some(items) = items {
        if items.is_empty() {
            diagnostics.push(problem(
                "invoice-no-items",
                "An invoice needs at least one item.".into(),
                "items",
            ));
        }
        let mut groups: BTreeMap<String, Group> = BTreeMap::new();
        let mut complete = !items.is_empty();
        for (index, item) in items.iter().enumerate() {
            let Some(object) = item.as_object() else {
                complete = false;
                continue;
            };
            let path = |field: &str| format!("items.{index}.{field}");
            let line = match (
                decimal(object.get("quantity").unwrap_or(&Value::Null)),
                decimal(object.get("unit_price").unwrap_or(&Value::Null)),
            ) {
                (Some(quantity), Some(price)) => {
                    let line = round_cents(&(quantity * price));
                    if let Some(Value::Number(_)) = object.get("amount")
                        && let Some(amount) = decimal(object.get("amount").unwrap_or(&Value::Null))
                        && !(round_cents(&amount) - &line).is_zero()
                    {
                        diagnostics.push(problem(
                            "invoice-line-amount-mismatch",
                            format!(
                                "Item amount {} does not match quantity times unit price ({}).",
                                shown(&amount),
                                shown(&line)
                            ),
                            &path("amount"),
                        ));
                    }
                    if let Some(slot) = output
                        .pointer_mut(&format!("/items/{index}"))
                        .and_then(Value::as_object_mut)
                    {
                        slot.insert("amount".into(), json_number(&line));
                    }
                    Some(line)
                }
                _ => {
                    complete = false;
                    None
                }
            };
            let rate = match object.get("vat_rate") {
                Some(Value::Number(_)) => decimal(object.get("vat_rate").unwrap_or(&Value::Null)),
                _ => {
                    complete = false;
                    None
                }
            };
            let Some(rate) = rate else {
                complete = false;
                continue;
            };
            if rate < Decimal::zero() || rate > 100 {
                diagnostics.push(problem(
                    "invoice-vat-rate",
                    format!("VAT rate {} must be between 0 and 100.", shown(&rate)),
                    &path("vat_rate"),
                ));
                complete = false;
                continue;
            }
            if reverse_charge && !rate.is_zero() {
                diagnostics.push(problem(
                    "invoice-reverse-charge-vat",
                    format!(
                        "Reverse charge invoices must use a 0% VAT rate on every item, not {}%.",
                        shown(&rate)
                    ),
                    &path("vat_rate"),
                ));
            }
            let Some(line) = line else {
                continue;
            };
            let effective = if reverse_charge {
                Decimal::zero()
            } else {
                rate.clone()
            };
            let key = effective.normalized().to_plain_string();
            match groups.get_mut(&key) {
                Some(group) => group.net += line,
                None => {
                    groups.insert(
                        key,
                        Group {
                            rate: effective,
                            net: line,
                        },
                    );
                }
            }
        }

        if complete {
            let mut groups: Vec<Group> = groups.into_values().collect();
            groups.sort_by(|a, b| {
                a.rate
                    .partial_cmp(&b.rate)
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
            let mut breakdown = Vec::new();
            let mut subtotal = Decimal::zero();
            let mut tax = Decimal::zero();
            for group in &groups {
                let net = round_cents(&group.net);
                let group_tax =
                    round_cents(&(net.clone() * group.rate.clone() / Decimal::from(100)));
                let gross = net.clone() + group_tax.clone();
                subtotal += net.clone();
                tax += group_tax.clone();
                breakdown.push(json!({
                    "rate": json_number(&group.rate),
                    "net": json_number(&net),
                    "tax": json_number(&group_tax),
                    "gross": json_number(&gross),
                }));
            }
            let subtotal = round_cents(&subtotal);
            let tax = round_cents(&tax);
            let total = subtotal.clone() + tax.clone();
            check_total(data, "subtotal", &subtotal, "net total", &mut diagnostics);
            check_total(data, "tax", &tax, "VAT total", &mut diagnostics);
            check_total(data, "total", &total, "gross total", &mut diagnostics);
            check_tax_rate(data, &groups, &mut diagnostics);
            if let Some(object) = output.as_object_mut() {
                object.insert("vat_breakdown".into(), Value::Array(breakdown));
                object.insert("subtotal".into(), json_number(&subtotal));
                object.insert("tax".into(), json_number(&tax));
                object.insert("total".into(), json_number(&total));
                if reverse_charge {
                    object.insert("reverse_charge".into(), json!(true));
                }
            }
        }
    }

    json!({"data": output, "diagnostics": diagnostics})
}

fn check_total(
    data: &Value,
    field: &str,
    expected: &Decimal,
    what: &str,
    diagnostics: &mut Vec<Value>,
) {
    let Some(Value::Number(_)) = data.get(field) else {
        return;
    };
    let Some(actual) = decimal(data.get(field).unwrap_or(&Value::Null)) else {
        return;
    };
    if !(actual.clone() - expected).is_zero() {
        diagnostics.push(problem(
            "invoice-total-mismatch",
            format!(
                "Field \"{field}\" is {} but the invoice items' {what} is {}.",
                shown(&actual),
                shown(expected)
            ),
            field,
        ));
    }
}

fn check_tax_rate(data: &Value, groups: &[Group], diagnostics: &mut Vec<Value>) {
    let Some(Value::Number(_)) = data.get("tax_rate") else {
        return;
    };
    let Some(rate) = decimal(data.get("tax_rate").unwrap_or(&Value::Null)) else {
        return;
    };
    if groups.len() > 1 {
        diagnostics.push(problem(
            "invoice-tax-rate-mismatch",
            "Document field \"tax_rate\" cannot represent multiple item VAT rates; set vat_rate on each item and remove tax_rate.".into(),
            "tax_rate",
        ));
    } else if let Some(group) = groups.first()
        && !(rate.clone() - group.rate.clone()).is_zero()
    {
        diagnostics.push(problem(
            "invoice-tax-rate-mismatch",
            format!(
                "Document field \"tax_rate\" is {} but the items use {}%.",
                shown(&rate),
                shown(&group.rate)
            ),
            "tax_rate",
        ));
    }
}

fn check_service(data: &Value, diagnostics: &mut Vec<Value>) {
    let service_date = non_blank(data.get("service_date"));
    let period = data.get("service_period").and_then(Value::as_object);
    let start = non_blank(period.and_then(|p| p.get("start")));
    let end = non_blank(period.and_then(|p| p.get("end")));
    if start.is_some() != end.is_some() {
        let missing = if start.is_none() {
            "service_period.start"
        } else {
            "service_period.end"
        };
        diagnostics.push(problem(
            "invoice-service-period",
            "A service period needs both a start date and an end date.".into(),
            missing,
        ));
    }
    if let (Some(start), Some(end)) = (start, end)
        && let (Some(start_date), Some(end_date)) =
            (date_string(Some(start)), date_string(Some(end)))
        && end_date < start_date
    {
        diagnostics.push(problem(
            "invoice-service-period",
            format!("Service period end {end_date} is before its start {start_date}."),
            "service_period.end",
        ));
    }
    if service_date.is_none() && start.is_none() && end.is_none() {
        diagnostics.push(problem(
            "missing-service-date",
            "A service date (service_date) or a service period (service_period.start and service_period.end) is required.".into(),
            "service_date",
        ));
    }
}

fn check_due_date(data: &Value, diagnostics: &mut Vec<Value>) {
    if let (Some(date), Some(due)) = (
        date_string(data.get("date")),
        date_string(data.get("due_date")),
    ) && due < date
    {
        diagnostics.push(problem(
            "invoice-due-before-date",
            format!("Due date {due} is before the invoice date {date}."),
            "due_date",
        ));
    }
}

fn check_recipient_vat(data: &Value, reverse_charge: bool, diagnostics: &mut Vec<Value>) {
    let recipient = data.get("recipient").and_then(Value::as_object);
    let vat = non_blank(recipient.and_then(|r| r.get("vat_id")));
    if let Some(vat) = vat {
        if let Some(text) = vat.as_str()
            && let Some(reason) = profile::vat_problem(text)
        {
            diagnostics.push(problem(
                "invalid-recipient-vat-id",
                format!("Invalid recipient VAT ID: {reason}"),
                "recipient.vat_id",
            ));
        }
    } else if reverse_charge {
        diagnostics.push(problem(
            "missing-recipient-vat-id",
            "Reverse charge invoices need both the sender's VAT ID (profile.vat_id) and the recipient's VAT ID (recipient.vat_id).".into(),
            "recipient.vat_id",
        ));
    }
}
