//! Problems as people read them: file and line, what is wrong, and how to
//! fix it.
//!
//! ```text
//! bids/offer.md:7  error  Unknown field "nope" in a formula.
//!                         Fix: Use a field from the frontmatter, or add it.
//! ```
use crate::terminal::{bold, dim, red, yellow};
use serde_json::Value;

/// A problem with its place resolved to a file and line.
pub struct Problem {
    pub file: String,
    pub line: Option<usize>,
    pub error: bool,
    pub message: String,
    pub fix: Option<String>,
}

/// Resolve each diagnostic's place: a line in the document, the line of a
/// frontmatter field, or another file such as a theme.
/// Sorted by file and line; problems of the whole file come first.
pub fn from_diagnostics(diagnostics: &Value, document: &str, source: &str) -> Vec<Problem> {
    let list = diagnostics
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let mut problems: Vec<Problem> = list.iter().map(|d| problem(d, document, source)).collect();
    problems.sort_by(|a, b| {
        (a.file != document, &a.file, a.line).cmp(&(b.file != document, &b.file, b.line))
    });
    problems
}

/// The reserved field a frontmatter problem is about, such as `date` for
/// `invalid-date`; those problems carry no location of their own.
fn reserved_field(code: &str) -> Option<&'static str> {
    let field = code.strip_prefix("invalid-")?;
    [
        "profile", "theme", "layout", "locale", "title", "date", "template",
    ]
    .into_iter()
    .find(|reserved| field == *reserved || field == format!("{reserved}-type"))
}

fn problem(d: &Value, document: &str, source: &str) -> Problem {
    let location = &d["location"];
    let file = location["file"].as_str().unwrap_or(document).to_owned();
    let code = d["code"].as_str().unwrap_or_default();
    let field = location["field"]
        .as_str()
        .or_else(|| reserved_field(code).filter(|_| d["source"] == "frontmatter"));
    let line = location["line"]
        .as_u64()
        .map(|l| l as usize)
        .or_else(|| field.map(|field| field_line(source, field)))
        .filter(|_| file == document);
    let suggestion = d["suggestion"].as_str();
    Problem {
        file,
        line,
        error: d["severity"] == "error",
        message: d["message"].as_str().unwrap_or_default().to_owned(),
        fix: fix(code, suggestion),
    }
}

/// The 1-based line of a frontmatter field such as `items.0.price` in the
/// file, or the first line when it cannot be found.
fn field_line(source: &str, field: &str) -> usize {
    let Ok(Some(region)) = frontmatter::region(source) else {
        return 1;
    };
    let yaml = &source[region.start..region.end];
    let path: Vec<Value> = field
        .split('.')
        .map(|part| {
            part.parse::<u64>()
                .map_or_else(|_| Value::from(part), Value::from)
        })
        .collect();
    let first_yaml_line = source[..region.start].matches('\n').count();
    first_yaml_line + frontmatter::line_of(yaml, &path)
}

/// How to fix a problem, in one short sentence. A "did you mean" suggestion
/// from the check comes first.
fn fix(code: &str, suggestion: Option<&str>) -> Option<String> {
    if let Some(name) = suggestion {
        return Some(format!("Did you mean {name}?"));
    }
    let text = match code {
        "missing-closing-frontmatter" => "Add a line with --- after the last field.",
        "malformed-yaml" => "Check the quotes, colons and indentation on that line.",
        "frontmatter-not-mapping" => "Write each field as `name: value`.",
        "invalid-date" => "Write the date as YYYY-MM-DD, or leave it empty for today.",
        "invalid-locale" | "invalid-locale-type" => "Use a language tag such as en-GB or de-AT.",
        "invalid-profile" | "invalid-theme" | "invalid-layout" | "invalid-title"
        | "invalid-template" => "Write the value as plain text.",
        "missing-profile" => "Create the profile in profiles/, or pick one that exists.",
        "missing-theme" => "Create the theme in themes/, or use classic, modern or compact.",
        "missing-layout" => {
            "Create the layout in layouts/, or use plain, letter, proposal, agreement or invoice."
        }
        "missing-template" => "Create the template in templates/, or pick one that exists.",
        "blank-placeholder" => "Fill in the field in the frontmatter.",
        "unknown-placeholder" => "Add the field to the frontmatter, or fix its name.",
        "liquid-error" => "Use the form the message names; `wisch guide` lists them.",
        "formula-syntax" => "Check the formula for a missing bracket or operator.",
        "formula-unknown-field" => "Use a field from the frontmatter, or add it.",
        "formula-not-a-number" => "Give the field a number, or a formula that gives one.",
        "formula-cycle" => "Break the loop: one of these fields must not depend on the others.",
        "formula-division-by-zero" => "Make sure the divisor is not zero.",
        "formula-unknown-function" => "Use sum(list, expression) or round(value, places).",
        "formula-bad-arguments" => "Check the arguments the message names.",
        "missing-required-field" => {
            "Add the field to the frontmatter; `wisch fields <layout>` lists them."
        }
        "wrong-field-type" => "Change the value to the type the layout expects.",
        "invalid-layout-fields" => "Fix the field list at the top of the layout file.",
        "missing-media" => "Put the file next to the document, or fix the path.",
        "remote-media" => "Download the image into the workspace and link to it.",
        "missing-font" => "Put the font file in the theme folder, or fix its name in theme.json.",
        "broken-reference" => "Label the heading with {#name}, or fix the reference.",
        "duplicate-label" => "Give each heading its own label.",
        "invalid-label" => "Use letters, digits and dashes in labels.",
        "qr-missing-value" => {
            "Add a non-empty value attribute, for example ::qr{value=\"https://example.com\"}."
        }
        "qr-invalid-size" => {
            "Write the size as millimetres between 20 and 100, for example size=35."
        }
        "qr-value-too-long" => "Shorten the value; it must fit in a QR code.",
        "qr-invalid-value" => "Check the value; it could not be encoded as a QR code.",
        "payment-qr-unsupported-currency" => {
            "Use EUR for a payment QR code, or remove the directive or set payment_qr: false."
        }
        "payment-qr-missing-name" => {
            "Set account_holder or name in the profile, or remove the payment QR code."
        }
        "payment-qr-name-too-long" => {
            "Shorten the account holder name in the profile to 70 characters or fewer."
        }
        "payment-qr-missing-iban" => {
            "Add iban to the profile, or remove the ::payment-qr directive."
        }
        "payment-qr-invalid-iban" => {
            "Fix iban in the profile; check its country length and check digits."
        }
        "payment-qr-invalid-bic" => {
            "Fix bic in the profile, or remove it; the BIC is optional in EPC version 002."
        }
        "payment-qr-missing-amount" => {
            "Add a total to the invoice, or set amount=\"123.45\" on ::payment-qr."
        }
        "payment-qr-invalid-amount" => {
            "Write the amount as a number with two decimals, like 123.45."
        }
        "payment-qr-amount-range" => "Use an amount from 0.01 to 999999999.99 EUR.",
        "payment-qr-reference-too-long" => "Shorten the reference to 140 characters or fewer.",
        "payment-qr-value-too-long" => {
            "Shorten the account holder name or reference; the code must fit in QR version 13."
        }
        "raw-html" => "Write it in Markdown; HTML is shown as text.",
        "unknown-directive" => "Use ::pagebreak, ::qr, ::payment-qr, :::signatures or ::signature.",
        "nesting-too-deep" => "Use fewer nested lists, quotes or brackets.",
        "invalid-workspace-settings" => "Fix wisch.json; it must be a JSON object.",
        _ => return None,
    };
    Some(text.into())
}

/// The problems as aligned lines, styled for stdout or stderr.
pub fn render(problems: &[Problem], stderr: bool) -> String {
    let places: Vec<String> = problems
        .iter()
        .map(|p| match p.line {
            Some(line) => format!("{}:{line}", p.file),
            None => p.file.clone(),
        })
        .collect();
    let width = places.iter().map(|p| p.chars().count()).max().unwrap_or(0);
    let mut out = String::new();
    for (problem, place) in problems.iter().zip(&places) {
        let label = if problem.error {
            red("error  ", stderr)
        } else {
            yellow("warning", stderr)
        };
        let padding = " ".repeat(width - place.chars().count());
        out.push_str(&format!(
            "{}{padding}  {label}  {}\n",
            bold(place, stderr),
            problem.message
        ));
        if let Some(fix) = &problem.fix {
            let indent = " ".repeat(width + 2 + 7 + 2);
            out.push_str(&format!(
                "{indent}{}\n",
                dim(&format!("Fix: {fix}"), stderr)
            ));
        }
    }
    out
}

/// "2 errors and 1 warning." or "No problems."
pub fn summary(problems: &[Problem]) -> String {
    let errors = problems.iter().filter(|p| p.error).count();
    let warnings = problems.len() - errors;
    let count = |n: usize, word: &str| format!("{n} {word}{}", if n == 1 { "" } else { "s" });
    match (errors, warnings) {
        (0, 0) => "No problems.".into(),
        (0, w) => format!("{}. The PDF can be created.", count(w, "warning")),
        (1, 0) => "1 error. The PDF cannot be created until it is fixed.".into(),
        (e, 0) => format!(
            "{}. The PDF cannot be created until they are fixed.",
            count(e, "error")
        ),
        (e, w) => format!(
            "{} and {}. The PDF cannot be created until the errors are fixed.",
            count(e, "error"),
            count(w, "warning")
        ),
    }
}
