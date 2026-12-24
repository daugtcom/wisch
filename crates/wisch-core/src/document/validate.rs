//! Checks of the reserved frontmatter fields. Mirrors
//! src/core/frontmatter/validate.ts.
use crate::{blank, error, string, text};
use serde_json::{Value, json};

const RESERVED: [&str; 7] = [
    "profile", "theme", "layout", "locale", "title", "date", "template",
];

/// The reserved fields as settings, with an empty value for each missing or
/// invalid one, and a problem for each invalid one.
pub fn reserved_fields(data: &Value, problems: &mut Vec<Value>) -> Value {
    let mut settings = json!({
        "profile": null, "theme": "", "layout": "", "locale": "",
        "title": "", "date": "", "template": ""
    });
    for key in RESERVED {
        let Some(value) = data.get(key) else {
            continue;
        };
        match check(key, value) {
            Check::Keep => settings[key] = value.clone(),
            Check::Skip => {}
            Check::Problem(problem) => problems.push(problem),
        }
    }
    settings
}

enum Check {
    Keep,
    /// Allowed, but leaves the empty setting: a `null` profile or a blank date.
    Skip,
    Problem(Value),
}

fn check(key: &str, value: &Value) -> Check {
    match key {
        "profile" => check_profile(value),
        "date" => check_date(value),
        "locale" => check_locale(value),
        _ if value.is_string() => Check::Keep,
        _ => Check::Problem(error(
            &format!("invalid-{key}"),
            &format!("{key} must be a string"),
        )),
    }
}

fn check_profile(value: &Value) -> Check {
    if value.is_null() {
        Check::Skip
    } else if value.is_string() {
        Check::Keep
    } else {
        Check::Problem(error("invalid-profile", "profile must be a string or null"))
    }
}

fn check_date(value: &Value) -> Check {
    if blank(value) {
        return Check::Skip;
    }
    let date = text(value);
    if numbers::valid_date(date) {
        return Check::Keep;
    }
    let why = if looks_like_iso_date(date) {
        "is not a valid calendar date"
    } else {
        "must be a valid ISO date (YYYY-MM-DD)"
    };
    let message = format!("date \"{}\" {why}", string(value));
    Check::Problem(error("invalid-date", &message))
}

/// `NNNN-NN-NN`, whether or not the day exists.
fn looks_like_iso_date(text: &str) -> bool {
    text.len() == 10
        && text.bytes().enumerate().all(|(i, c)| match i {
            4 | 7 => c == b'-',
            _ => c.is_ascii_digit(),
        })
}

fn check_locale(value: &Value) -> Check {
    let Some(locale) = value.as_str() else {
        return Check::Problem(error("invalid-locale-type", "locale must be a string"));
    };
    if numbers::valid_locale(locale) {
        Check::Keep
    } else {
        let message = format!("locale \"{locale}\" is not a valid BCP 47 tag");
        Check::Problem(error("invalid-locale", &message))
    }
}
