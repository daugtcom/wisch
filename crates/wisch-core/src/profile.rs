//! Profile sender facts and their format checks.
//!
//! Profiles are free-form JSON objects; nothing here rewrites or rejects a
//! profile file. Only the suggested structured sender fields are checked, and
//! only for format (nothing is looked up online):
//!
//! - `iban`: a known country code, the country's IBAN length and mod-97 check
//!   digits. Input may contain spaces and lowercase letters; validation
//!   normalizes a copy (strip whitespace, uppercase).
//! - `bic`: 8 or 11 characters, `BBBBCCLL` or `BBBBCCLLBBB`, with letters for
//!   the bank and country codes and letters/digits for the rest. Input is
//!   trimmed, uppercased and internal whitespace removed for validation.
//! - `vat_id`: a known European VAT prefix and the country's usual format.
//!   Austria is checked as `ATU` plus 8 digits. Input may contain spaces,
//!   hyphens, dots or slashes, which validation removes from a copy.
//! - `account_holder`: free text; the default is the profile `name` when the
//!   field is missing or blank. [`with_defaults`] applies that for rendering.
//! - `bank`: the old free-text field is kept as written and is not validated.
//!
//! Missing, null and blank optional fields are not problems.
use serde_json::{Map, Value, json};

const IBAN_MESSAGE: &str = "Invalid IBAN";
const BIC_MESSAGE: &str = "Invalid BIC";
const VAT_MESSAGE: &str = "Invalid VAT ID";

/// Whether `value` is a non-blank string; non-strings are problems when present.
fn present(value: Option<&Value>) -> Option<&Value> {
    match value {
        None | Some(Value::Null) => None,
        Some(Value::String(text)) if text.trim().is_empty() => None,
        Some(value) => Some(value),
    }
}

fn problem(code: &str, message: String, path: &str) -> Value {
    json!({
        "severity": "error",
        "code": code,
        "message": message,
        "path": path,
    })
}

fn string_problem(code: &str, label: &str, path: &str) -> Value {
    problem(code, format!("{label} must be text."), path)
}

fn strip_whitespace(value: &str) -> String {
    value.chars().filter(|c| !c.is_whitespace()).collect()
}

/// Validate the structured sender fields of a profile in a copy.
///
/// Returns an array of `{severity, code, message, path}` problems. Free-form
/// keys, blank optional fields and `bank` never produce problems.
pub fn validate(profile: &Value) -> Value {
    let Some(object) = profile.as_object() else {
        return Value::Array(Vec::new());
    };
    let mut problems = Vec::new();
    if let Some(value) = present(object.get("iban")) {
        match value.as_str() {
            Some(iban) => {
                if let Some(reason) = iban_problem(iban) {
                    problems.push(problem(
                        "invalid-iban",
                        format!("{IBAN_MESSAGE}: {reason}"),
                        "iban",
                    ));
                }
            }
            None => problems.push(string_problem("invalid-iban", IBAN_MESSAGE, "iban")),
        }
    }
    if let Some(value) = present(object.get("bic")) {
        match value.as_str() {
            Some(bic) => {
                if let Some(reason) = bic_problem(bic) {
                    problems.push(problem(
                        "invalid-bic",
                        format!("{BIC_MESSAGE}: {reason}"),
                        "bic",
                    ));
                }
            }
            None => problems.push(string_problem("invalid-bic", BIC_MESSAGE, "bic")),
        }
    }
    if let Some(value) = present(object.get("vat_id")) {
        match value.as_str() {
            Some(vat_id) => {
                if let Some(reason) = vat_problem(vat_id) {
                    problems.push(problem(
                        "invalid-vat-id",
                        format!("{VAT_MESSAGE}: {reason}"),
                        "vat_id",
                    ));
                }
            }
            None => problems.push(string_problem("invalid-vat-id", VAT_MESSAGE, "vat_id")),
        }
    }
    Value::Array(problems)
}

/// A profile for rendering: when `account_holder` is missing or blank but
/// `name` is set, it carries `name` as `account_holder`. The profile file is
/// not changed.
pub fn with_defaults(profile: &Value) -> Value {
    let Some(object) = profile.as_object() else {
        return profile.clone();
    };
    let name = object
        .get("name")
        .and_then(Value::as_str)
        .filter(|name| !name.trim().is_empty());
    let Some(name) = name else {
        return profile.clone();
    };
    let has_holder = object
        .get("account_holder")
        .and_then(Value::as_str)
        .is_some_and(|holder| !holder.trim().is_empty());
    if has_holder {
        return profile.clone();
    }
    let mut copy: Map<String, Value> = object.clone();
    copy.insert("account_holder".into(), json!(name));
    Value::Object(copy)
}

// ----- IBAN -------------------------------------------------------------------

/// Normalize an IBAN for comparison or validation: remove whitespace and
/// uppercase.
pub fn normalize_iban(value: &str) -> String {
    strip_whitespace(value).to_ascii_uppercase()
}

/// Country-specific IBAN lengths (IBAN registry / SEPA countries).
fn iban_length(country: &str) -> Option<usize> {
    Some(match country {
        "AD" => 24,
        "AE" => 23,
        "AL" => 28,
        "AT" => 20,
        "AZ" => 28,
        "BA" => 20,
        "BE" => 16,
        "BG" => 22,
        "BH" => 22,
        "BR" => 29,
        "BY" => 28,
        "CH" => 21,
        "CR" => 22,
        "CY" => 28,
        "CZ" => 24,
        "DE" => 22,
        "DK" => 18,
        "DO" => 28,
        "EE" => 20,
        "EG" => 29,
        "ES" => 24,
        "FI" => 18,
        "FO" => 18,
        "FR" => 27,
        "GB" => 22,
        "GE" => 22,
        "GI" => 23,
        "GL" => 18,
        "GR" => 27,
        "GT" => 28,
        "HR" => 21,
        "HU" => 28,
        "IE" => 22,
        "IL" => 23,
        "IQ" => 23,
        "IS" => 26,
        "IT" => 27,
        "JO" => 30,
        "KW" => 30,
        "KZ" => 20,
        "LB" => 28,
        "LC" => 32,
        "LI" => 21,
        "LT" => 20,
        "LU" => 20,
        "LV" => 21,
        "LY" => 25,
        "MC" => 27,
        "MD" => 24,
        "ME" => 22,
        "MK" => 19,
        "MR" => 27,
        "MT" => 31,
        "MU" => 30,
        "NL" => 18,
        "NO" => 15,
        "OM" => 23,
        "PK" => 24,
        "PL" => 28,
        "PS" => 29,
        "PT" => 25,
        "QA" => 29,
        "RO" => 24,
        "RS" => 22,
        "SA" => 24,
        "SC" => 31,
        "SE" => 24,
        "SI" => 19,
        "SK" => 24,
        "SM" => 27,
        "ST" => 25,
        "SV" => 28,
        "TL" => 23,
        "TN" => 24,
        "TR" => 26,
        "UA" => 29,
        "VA" => 22,
        "VG" => 24,
        "XK" => 20,
        _ => return None,
    })
}

fn iban_mod97(normalized: &str) -> u32 {
    let mut remainder = 0u32;
    let rearranged = normalized.bytes().skip(4).chain(normalized.bytes().take(4));
    for byte in rearranged {
        let value = if byte.is_ascii_digit() {
            u32::from(byte - b'0')
        } else {
            u32::from(byte - b'A' + 10)
        };
        let digits = if value >= 10 {
            // Letters A-Z become two decimal digits: 10..=35.
            remainder = (remainder * 10 + value / 10) % 97;
            value % 10
        } else {
            value
        };
        remainder = (remainder * 10 + digits) % 97;
    }
    remainder
}

/// The reason an IBAN is invalid, or `None` when it is valid.
pub fn iban_problem(value: &str) -> Option<String> {
    let normalized = normalize_iban(value);
    if normalized.len() < 4 {
        return Some("must start with a two-letter country code and two check digits.".into());
    }
    let bytes = normalized.as_bytes();
    if !bytes[..4].iter().enumerate().all(|(index, byte)| {
        if index < 2 {
            byte.is_ascii_uppercase()
        } else {
            byte.is_ascii_digit()
        }
    }) {
        return Some("must start with a two-letter country code and two check digits.".into());
    }
    if !normalized.bytes().all(|byte| byte.is_ascii_alphanumeric()) {
        return Some("only letters and digits are allowed.".into());
    }
    let country = &normalized[..2];
    let Some(expected) = iban_length(country) else {
        return Some(format!("unknown country code \"{country}\"."));
    };
    if normalized.len() != expected {
        return Some(format!(
            "{country} IBANs must be {expected} characters long (got {}).",
            normalized.len()
        ));
    }
    if iban_mod97(&normalized) != 1 {
        return Some("check digits do not match.".into());
    }
    None
}

/// Whether a value is a valid IBAN (spaces and lowercase accepted).
pub fn is_valid_iban(value: &str) -> bool {
    !normalize_iban(value).is_empty() && iban_problem(value).is_none()
}

// ----- BIC --------------------------------------------------------------------

/// Normalize a BIC for comparison or validation: remove whitespace and
/// uppercase.
pub fn normalize_bic(value: &str) -> String {
    strip_whitespace(value).to_ascii_uppercase()
}

/// The reason a BIC is invalid, or `None` when it is valid.
pub fn bic_problem(value: &str) -> Option<String> {
    let normalized = normalize_bic(value);
    if !normalized
        .bytes()
        .all(|byte| byte.is_ascii_alphabetic() || byte.is_ascii_digit())
    {
        return Some("only letters and digits are allowed.".into());
    }
    if !matches!(normalized.len(), 8 | 11) {
        return Some(format!(
            "must be 8 or 11 characters long (got {}).",
            normalized.len()
        ));
    }
    let bytes = normalized.as_bytes();
    let letters = bytes[..6].iter().all(u8::is_ascii_uppercase);
    let rest = bytes[6..]
        .iter()
        .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit());
    if !letters || !rest {
        return Some(
            "must be 4 bank letters, a 2-letter country code, 2 location characters and optional 3 branch characters, like DEUTDEFF or DEUTDEFF500."
                .into(),
        );
    }
    None
}

/// Whether a value is a valid BIC (spaces and lowercase accepted).
pub fn is_valid_bic(value: &str) -> bool {
    !normalize_bic(value).is_empty() && bic_problem(value).is_none()
}

// ----- VAT ID -----------------------------------------------------------------

/// Normalize a VAT ID for comparison or validation: remove whitespace,
/// hyphens, dots and slashes, then uppercase.
pub fn normalize_vat_id(value: &str) -> String {
    value
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '-' | '.' | '/'))
        .collect::<String>()
        .to_ascii_uppercase()
}

fn digits(value: &str, length: usize) -> bool {
    value.len() == length && value.bytes().all(|byte| byte.is_ascii_digit())
}

fn digits_between(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len()) && value.bytes().all(|byte| byte.is_ascii_digit())
}

fn digits_then_alpha(value: &str, digit_count: usize, letter_count: usize) -> bool {
    digits(&value[..digit_count.min(value.len())], digit_count)
        && value.len() == digit_count + letter_count
        && value[digit_count..]
            .bytes()
            .all(|byte| byte.is_ascii_uppercase())
}

fn alnum(value: &str) -> bool {
    value
        .bytes()
        .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
}

/// Whether a VAT country prefix is one this format check knows.
fn known_vat_country(country: &str) -> bool {
    matches!(
        country,
        "AT" | "BE"
            | "BG"
            | "CH"
            | "CY"
            | "CZ"
            | "DE"
            | "DK"
            | "EE"
            | "EL"
            | "ES"
            | "FI"
            | "FR"
            | "GB"
            | "GR"
            | "HR"
            | "HU"
            | "IE"
            | "IS"
            | "IT"
            | "LI"
            | "LT"
            | "LU"
            | "LV"
            | "MT"
            | "NL"
            | "NO"
            | "PL"
            | "PT"
            | "RO"
            | "SE"
            | "SI"
            | "SK"
            | "XI"
    )
}

/// Format rules by country, after normalization. Austria is `ATU` + 8 digits;
/// the other countries use the common structure of their VAT number (digits,
/// letters, or both), without checking the check digit.
fn valid_vat_format(country: &str, body: &str) -> bool {
    match country {
        "AT" => body.len() == 9 && body.starts_with('U') && digits(&body[1..], 8),
        "BE" => digits_between(body, 9, 10),
        "BG" => digits_between(body, 9, 10),
        "CH" => {
            (body.len() == 10 && body.starts_with('E') && digits(&body[1..], 9)) || digits(body, 9)
        }
        "CY" => digits_then_alpha(body, 8, 1),
        "CZ" => digits_between(body, 8, 10),
        "DE" => digits(body, 9),
        "DK" => digits(body, 8),
        "EE" => digits(body, 9),
        "EL" | "GR" => digits(body, 9),
        "ES" => {
            body.len() == 9
                && body.as_bytes()[0].is_ascii_alphanumeric()
                && digits(&body[1..8], 7)
                && body.as_bytes()[8].is_ascii_alphanumeric()
        }
        "FI" => digits(body, 8),
        "FR" => body.len() == 11 && alnum(&body[..2]) && digits(&body[2..], 9),
        "GB" | "XI" => {
            digits_between(body, 9, 9)
                || digits_between(body, 12, 12)
                || ((body.starts_with("GD") || body.starts_with("HA")) && digits(&body[2..], 3))
        }
        "HR" => digits(body, 11),
        "HU" => digits(body, 8),
        "IE" => {
            (8..=10).contains(&body.len())
                && digits(&body[..7], 7)
                && body[7..].bytes().all(|byte| byte.is_ascii_alphanumeric())
        }
        "IS" => digits_between(body, 5, 6),
        "IT" => digits(body, 11),
        "LI" => digits(body, 8),
        "LT" => digits_between(body, 9, 9) || digits_between(body, 12, 12),
        "LU" => digits(body, 8),
        "LV" => digits(body, 11),
        "MT" => digits(body, 8),
        "NL" => {
            body.len() == 12
                && digits(&body[..9], 9)
                && &body[9..10] == "B"
                && digits(&body[10..], 2)
        }
        "NO" => digits(body, 9),
        "PL" => digits(body, 10),
        "PT" => digits(body, 9),
        "RO" => digits_between(body, 2, 10),
        "SE" => digits(body, 12),
        "SI" => digits(body, 8),
        "SK" => digits(body, 10),
        _ => false,
    }
}

/// The reason a VAT ID is invalid, or `None` when it is valid.
pub fn vat_problem(value: &str) -> Option<String> {
    let normalized = normalize_vat_id(value);
    if normalized.len() < 2 {
        return Some("must start with a two-letter country code, like ATU12345678.".into());
    }
    let bytes = normalized.as_bytes();
    if !bytes[..2].iter().all(u8::is_ascii_uppercase) {
        return Some("must start with a two-letter country code, like ATU12345678.".into());
    }
    if !bytes[2..].iter().all(|byte| byte.is_ascii_alphanumeric()) {
        return Some("only letters and digits are allowed.".into());
    }
    let country = &normalized[..2];
    if !known_vat_country(country) {
        return Some(format!("unknown country prefix \"{country}\"."));
    }
    if !valid_vat_format(country, &normalized[2..]) {
        if country == "AT" {
            return Some("Austrian VAT IDs are ATU followed by 8 digits, like ATU12345678.".into());
        }
        return Some(format!("does not match the {country} VAT ID format."));
    }
    None
}

/// Whether a value is a valid VAT ID (spaces and separators accepted).
pub fn is_valid_vat_id(value: &str) -> bool {
    !normalize_vat_id(value).is_empty() && vat_problem(value).is_none()
}
