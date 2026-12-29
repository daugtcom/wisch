//! EPC QR codes ("Zahlen mit Code", GiroCode) for `::payment-qr` and the
//! built-in invoice layout.
//!
//! The payload follows EPC069-12 for a SEPA Credit Transfer (version 002,
//! which is EEA-only and allows a missing BIC):
//!
//! 1. Service Tag `BCD`
//! 2. Version `002`
//! 3. Character set `1` (UTF-8, so umlauts round-trip)
//! 4. Identification `SCT`
//! 5. BIC, optional, normalized to 8 or 11 characters or empty
//! 6. Account holder (beneficiary name), at most 70 characters
//! 7. IBAN, normalized without spaces
//! 8. Amount `EUR` plus the amount with two decimals, 0.01 to 999999999.99
//! 9. Purpose, empty
//! 10. Structured creditor reference, empty
//! 11. Unstructured remittance information, at most 140 characters
//!
//! Lines are separated by LF and the payload ends with the last non-empty
//! line, without a trailing newline. The QR code uses error correction level
//! M and at most version 13, as EPC069-12 requires.
use crate::profile;
use crate::qr;
use numbers::{Decimal, ToPrimitive, Zero};
use serde_json::{Value, json};

pub const MAX_NAME_CHARS: usize = 70;
pub const MAX_REFERENCE_CHARS: usize = 140;
pub const MAX_QR_VERSION: usize = 13;
pub const MAX_AMOUNT: &str = "999999999.99";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Severity {
    Error,
    Warning,
}

impl Severity {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Error => "error",
            Self::Warning => "warning",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Problem {
    pub severity: Severity,
    pub code: &'static str,
    pub message: String,
    /// Frontmatter/profile field for layout diagnostics of the automatic code.
    pub field: &'static str,
}

/// Sender facts and document defaults for a payment QR code. A directive may
/// override the amount and reference, never the account.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Context {
    pub locale: String,
    pub name: String,
    pub iban: String,
    pub bic: String,
    pub currency: Option<String>,
    pub amount: Option<String>,
    pub reference: Option<String>,
}

/// A generated payment QR code and the text printed beside it.
#[derive(Clone, Debug, PartialEq)]
pub struct PaymentQr {
    pub payload: String,
    pub matrix: qr::Matrix,
    pub title: String,
    /// Label and value pairs: account holder, IBAN, amount and reference.
    pub details: Vec<(String, String)>,
    pub name: String,
    pub iban: String,
    /// Normalized BIC, or empty when the profile has none.
    pub bic: String,
    /// Canonical amount with two decimals, such as `4439.40`.
    pub amount: String,
    pub amount_display: String,
    pub reference: String,
}

impl PaymentQr {
    /// The data passed to the `wisch-payment-qr` Typst helper.
    pub fn data(&self) -> Value {
        json!({
            "rows": self.matrix.rows(),
            "title": self.title,
            "details": self.details,
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Resolution {
    pub code: Option<PaymentQr>,
    pub problems: Vec<Problem>,
}

fn error(code: &'static str, message: String, field: &'static str) -> Problem {
    Problem {
        severity: Severity::Error,
        code,
        message,
        field,
    }
}

fn language(locale: &str) -> String {
    locale
        .to_ascii_lowercase()
        .split(['-', '_'])
        .next()
        .unwrap_or("en")
        .to_owned()
}

struct Labels {
    title: &'static str,
    account_holder: &'static str,
    amount: &'static str,
    reference: &'static str,
}

fn labels(locale: &str) -> Labels {
    match language(locale).as_str() {
        "de" => Labels {
            title: "Zahlen mit Code",
            account_holder: "Kontoinhaber",
            amount: "Betrag",
            reference: "Verwendungszweck",
        },
        "fr" => Labels {
            title: "Payer avec un code",
            account_holder: "Titulaire du compte",
            amount: "Montant",
            reference: "Référence",
        },
        "es" => Labels {
            title: "Pagar con código",
            account_holder: "Titular de la cuenta",
            amount: "Importe",
            reference: "Referencia",
        },
        "it" => Labels {
            title: "Paga con codice",
            account_holder: "Intestatario",
            amount: "Importo",
            reference: "Riferimento",
        },
        _ => Labels {
            title: "Pay with code",
            account_holder: "Account holder",
            amount: "Amount",
            reference: "Reference",
        },
    }
}

/// Collapse whitespace and control characters to single spaces and trim, so
/// a value can never break the payload's line structure.
fn flatten(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut pending_space = false;
    for c in value.chars() {
        if c.is_whitespace() || c.is_control() {
            pending_space = !out.is_empty();
        } else {
            if pending_space {
                out.push(' ');
                pending_space = false;
            }
            out.push(c);
        }
    }
    out
}

fn format_amount_display(cents: i64, locale: &str) -> String {
    let decimal_comma = matches!(language(locale).as_str(), "de" | "fr" | "es" | "it" | "nl");
    let group_sep = if decimal_comma { "." } else { "," };
    let decimal_sep = if decimal_comma { "," } else { "." };
    let whole = (cents.abs() / 100).to_string();
    let mut grouped = String::new();
    for (index, c) in whole.chars().enumerate() {
        if index > 0 && (whole.len() - index).is_multiple_of(3) {
            grouped.push_str(group_sep);
        }
        grouped.push(c);
    }
    let fraction = cents.abs() % 100;
    let sign = if cents < 0 { "-" } else { "" };
    format!("{sign}{grouped}{decimal_sep}{fraction:02} EUR")
}

/// Resolve account, defaults and optional amount/reference overrides into a
/// payment QR code or problems. Non-Euro currencies are a warning without a
/// code; every other problem is blocking.
pub fn resolve(
    context: &Context,
    amount_override: Option<&str>,
    reference_override: Option<&str>,
) -> Resolution {
    let mut problems = Vec::new();

    let currency = context.currency.as_deref().unwrap_or("").trim();
    if !currency.is_empty() && !currency.eq_ignore_ascii_case("EUR") {
        problems.push(Problem {
            severity: Severity::Warning,
            code: "payment-qr-unsupported-currency",
            message: format!(
                "Payment QR codes only support Euro amounts; no code was generated for currency \"{currency}\"."
            ),
            field: "currency",
        });
        return Resolution {
            code: None,
            problems,
        };
    }

    let name = flatten(&context.name);
    let name_chars = name.chars().count();
    if name.is_empty() {
        problems.push(error(
            "payment-qr-missing-name",
            "Payment QR codes need an account holder name (profile.account_holder or profile.name).".into(),
            "profile.account_holder",
        ));
    } else if name_chars > MAX_NAME_CHARS {
        problems.push(error(
            "payment-qr-name-too-long",
            format!(
                "The payment QR account holder name is {name_chars} characters long; the maximum is {MAX_NAME_CHARS}."
            ),
            "profile.account_holder",
        ));
    }

    let iban = profile::normalize_iban(&context.iban);
    if iban.is_empty() {
        problems.push(error(
            "payment-qr-missing-iban",
            "Payment QR codes need a profile with an IBAN.".into(),
            "profile.iban",
        ));
    } else if let Some(reason) = profile::iban_problem(&iban) {
        problems.push(error(
            "payment-qr-invalid-iban",
            format!("Invalid payment QR IBAN: {reason}"),
            "profile.iban",
        ));
    }

    let bic = profile::normalize_bic(&context.bic);
    if !bic.is_empty()
        && let Some(reason) = profile::bic_problem(&bic)
    {
        problems.push(error(
            "payment-qr-invalid-bic",
            format!("Invalid payment QR BIC: {reason}"),
            "profile.bic",
        ));
    }

    let raw_amount = amount_override
        .or(context.amount.as_deref())
        .unwrap_or("")
        .trim();
    let mut cents = None;
    if raw_amount.is_empty() {
        problems.push(error(
            "payment-qr-missing-amount",
            "Payment QR codes need an amount (document total or amount attribute).".into(),
            "total",
        ));
    } else {
        match raw_amount.parse::<Decimal>() {
            Ok(value) => {
                let rounded = numbers::round(&value, 2);
                let scaled = numbers::round(&(rounded.clone() * Decimal::from(100)), 0);
                let maximum = MAX_AMOUNT
                    .parse::<Decimal>()
                    .unwrap_or_else(|_| Decimal::zero());
                if value <= Decimal::zero() || scaled <= Decimal::zero() {
                    problems.push(error(
                        "payment-qr-amount-range",
                        "Payment QR amount must be greater than zero.".into(),
                        "total",
                    ));
                } else if value > maximum {
                    problems.push(error(
                        "payment-qr-amount-range",
                        format!("Payment QR amount must be at most {MAX_AMOUNT} EUR."),
                        "total",
                    ));
                } else if let Some(value) = scaled.to_i64() {
                    cents = Some(value);
                } else {
                    problems.push(error(
                        "payment-qr-amount-range",
                        format!("Payment QR amount must be at most {MAX_AMOUNT} EUR."),
                        "total",
                    ));
                }
            }
            Err(_) => problems.push(error(
                "payment-qr-invalid-amount",
                format!("Payment QR amount \"{raw_amount}\" is not a number like 123.45."),
                "total",
            )),
        }
    }

    let reference = flatten(
        reference_override
            .or(context.reference.as_deref())
            .unwrap_or(""),
    );
    let reference_chars = reference.chars().count();
    if reference_chars > MAX_REFERENCE_CHARS {
        problems.push(error(
            "payment-qr-reference-too-long",
            format!(
                "The payment QR reference is {reference_chars} characters long; the maximum is {MAX_REFERENCE_CHARS}."
            ),
            "number",
        ));
    }

    if !problems.is_empty() {
        return Resolution {
            code: None,
            problems,
        };
    }

    let Some(cents) = cents else {
        return Resolution {
            code: None,
            problems,
        };
    };
    let amount = format!("{}.{:02}", cents / 100, cents % 100);
    let amount_display = format_amount_display(cents, &context.locale);
    let mut lines = vec![
        "BCD".to_owned(),
        "002".to_owned(),
        "1".to_owned(),
        "SCT".to_owned(),
        bic.clone(),
        name.clone(),
        iban.clone(),
        format!("EUR{amount}"),
        String::new(),
        String::new(),
        reference.clone(),
    ];
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    let payload = lines.join("\n");

    let matrix = match qr::encode(&payload) {
        Ok(matrix) if matrix.size() <= 17 + 4 * MAX_QR_VERSION => matrix,
        _ => {
            problems.push(error(
                "payment-qr-value-too-long",
                format!(
                    "The payment QR data is too long for an EPC QR code (maximum QR version {MAX_QR_VERSION}). Shorten the name or reference."
                ),
                "number",
            ));
            return Resolution {
                code: None,
                problems,
            };
        }
    };

    let labels = labels(&context.locale);
    let mut details = vec![
        (labels.account_holder.to_owned(), name.clone()),
        ("IBAN".to_owned(), iban.clone()),
        (labels.amount.to_owned(), amount_display.clone()),
    ];
    if !reference.is_empty() {
        details.push((labels.reference.to_owned(), reference.clone()));
    }
    Resolution {
        code: Some(PaymentQr {
            payload,
            matrix,
            title: labels.title.to_owned(),
            details,
            name,
            iban,
            bic,
            amount,
            amount_display,
            reference,
        }),
        problems,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context() -> Context {
        Context {
            locale: "en-GB".into(),
            name: "Daugt GmbH".into(),
            iban: "AT61 1904 3002 3457 3201".into(),
            bic: "GIBAATWWXXX".into(),
            currency: Some("EUR".into()),
            amount: Some("4439.4".into()),
            reference: Some("2026-014".into()),
        }
    }

    #[test]
    fn builds_the_epc_payload() {
        let result = resolve(&context(), None, None);
        assert_eq!(result.problems, Vec::new());
        let code = result.code.expect("code");
        assert_eq!(
            code.payload,
            "BCD\n002\n1\nSCT\nGIBAATWWXXX\nDaugt GmbH\nAT611904300234573201\nEUR4439.40\n\n\n2026-014"
        );
        assert_eq!(code.amount, "4439.40");
        assert_eq!(code.amount_display, "4,439.40 EUR");
    }

    #[test]
    fn formats_amounts_for_the_document_locale() {
        assert_eq!(format_amount_display(443940, "de-AT"), "4.439,40 EUR");
        assert_eq!(format_amount_display(5, "en-GB"), "0.05 EUR");
        assert_eq!(
            format_amount_display(123456789, "en-GB"),
            "1,234,567.89 EUR"
        );
    }
}
