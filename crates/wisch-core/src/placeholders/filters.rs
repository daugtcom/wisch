//! The template filters. Mirrors src/core/placeholders/filters.ts: Wisch
//! filters format with the document locale, never the machine's.
//!
//! A failing filter does not stop the template. It returns a `Failed` value
//! that prints as a marker with a problem, like the TypeScript core.
use minijinja::{
    Environment, Value as Jinja, filters,
    value::{Object, ObjectRepr},
};
use std::{fmt, sync::Arc};

const MONEY_CURRENCY: &str = "money filter needs a 3-letter currency code (set currency in frontmatter or pass it as an argument).";
const FRACTION_DIGITS: &str = "number filter fraction digits must be an integer from 0 to 20.";

/// A filter error carried as a value until it is printed.
#[derive(Debug)]
pub struct Failed(pub String);

impl Object for Failed {
    fn repr(self: &Arc<Self>) -> ObjectRepr {
        ObjectRepr::Plain
    }
    fn render(self: &Arc<Self>, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

pub fn failure(value: &Jinja) -> Option<String> {
    value.downcast_object_ref::<Failed>().map(|f| f.0.clone())
}

fn failed(message: impl Into<String>) -> Jinja {
    Jinja::from_object(Failed(message.into()))
}

/// Undefined, none and empty text count as blank. Blank values pass through
/// filters so the placeholder is reported as blank, not as a filter error.
pub fn is_blank(value: &Jinja) -> bool {
    value.is_undefined() || value.is_none() || value.as_str() == Some("")
}

fn passes_through(value: &Jinja) -> bool {
    is_blank(value) || failure(value).is_some()
}

/// Register the allowed built-in filters and the Wisch filters.
pub fn register(env: &mut Environment<'static>, locale: &str, currency: &str) {
    env.add_filter("upper", filters::upper);
    env.add_filter("lower", filters::lower);
    env.add_filter("trim", filters::trim);
    env.add_filter("length", filters::length);
    env.add_filter("join", filters::join);
    env.add_filter("first", filters::first);
    env.add_filter("last", filters::last);
    // Like Liquid, a default also replaces none and empty text.
    env.add_filter("default", |value: Jinja, fallback: Option<Jinja>| {
        if is_blank(&value) {
            fallback.unwrap_or_else(|| Jinja::from(""))
        } else {
            value
        }
    });

    let (locale_money, currency) = (locale.to_owned(), currency.to_owned());
    env.add_filter("money", move |value: Jinja, code: Option<String>| {
        money(&value, code, &locale_money, &currency)
    });
    let locale_number = locale.to_owned();
    env.add_filter(
        "number",
        move |value: Jinja, min: Option<Jinja>, max: Option<Jinja>| {
            number(&value, min, max, &locale_number)
        },
    );
    let locale_date = locale.to_owned();
    env.add_filter("date", move |value: Jinja, style: Option<String>| {
        date(&value, style, &locale_date)
    });
}

/// Read a filter input as an exact decimal. Integers and decimal values from
/// frontmatter print their exact digits; numeric text is accepted too.
fn amount(value: &Jinja, filter: &str) -> Result<numbers::Decimal, String> {
    let expects = || format!("{filter} filter expects a number.");
    if value.as_str().is_some_and(|s| s.trim().is_empty()) {
        return Err(expects());
    }
    if !value.is_number() && value.as_str().is_none() && !super::is_printed_number(value) {
        return Err(expects());
    }
    value.to_string().trim().parse().map_err(|_| expects())
}

fn money(value: &Jinja, code: Option<String>, locale: &str, default: &str) -> Jinja {
    if passes_through(value) {
        return value.clone();
    }
    let code = code
        .filter(|c| !c.is_empty())
        .unwrap_or_else(|| default.to_owned());
    if code.len() != 3 || !code.bytes().all(|c| c.is_ascii_alphabetic()) {
        return failed(MONEY_CURRENCY);
    }
    let formatted = amount(value, "money")
        .and_then(|a| numbers::money(&a, locale, &code).map_err(|e| e.to_string()));
    formatted.map(Jinja::from).unwrap_or_else(failed)
}

/// A digit count: a whole number from 0 to 20, also written as text, so
/// `number("2")` works as in TypeScript and `number(2.5)` is a problem.
fn digits(value: Option<Jinja>) -> Result<Option<u8>, String> {
    let Some(value) = value.filter(|v| !v.is_undefined() && !v.is_none()) else {
        return Ok(None);
    };
    let count: Option<f64> = match value.as_str() {
        Some(text) => text.trim().parse().ok(),
        None => value.to_string().parse().ok(),
    };
    match count {
        Some(n) if n.fract() == 0.0 && (0.0..=20.0).contains(&n) => Ok(Some(n as u8)),
        _ => Err(FRACTION_DIGITS.into()),
    }
}

/// `number(digits)` shows exactly that many fraction digits, `number(min,
/// max)` a range. Without arguments it shows up to three, like Intl.
fn number(value: &Jinja, min: Option<Jinja>, max: Option<Jinja>, locale: &str) -> Jinja {
    if passes_through(value) {
        return value.clone();
    }
    let formatted = (|| {
        let (min, max) = (digits(min)?, digits(max)?);
        if let (Some(min), Some(max)) = (min, max)
            && max < min
        {
            return Err("number filter maxDigits cannot be smaller than digits.".to_owned());
        }
        let max = max.or(min).unwrap_or(3);
        let amount = amount(value, "number")?;
        numbers::number(&amount, locale, min.unwrap_or(0), max).map_err(|e| e.to_string())
    })();
    formatted.map(Jinja::from).unwrap_or_else(failed)
}

fn date(value: &Jinja, style: Option<String>, locale: &str) -> Jinja {
    if passes_through(value) {
        return value.clone();
    }
    let style = match style.as_deref().unwrap_or("long") {
        "full" => numbers::Style::Full,
        "long" => numbers::Style::Long,
        "medium" => numbers::Style::Medium,
        "short" => numbers::Style::Short,
        _ => return failed("date filter style must be one of full, long, medium, short."),
    };
    let Some(text) = value.as_str() else {
        return failed("date filter expects an ISO date string.");
    };
    let trimmed = text.trim();
    match numbers::date(trimmed, locale, style) {
        Ok(formatted) => Jinja::from(formatted),
        Err(_) if looks_like_day(trimmed) => failed(format!(
            "date filter received an invalid ISO date \"{text}\"."
        )),
        Err(_) => failed(format!("date filter expected an ISO date, got \"{text}\".")),
    }
}

/// `YYYY-MM-DD`, valid or not.
fn looks_like_day(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() == 10
        && bytes.iter().enumerate().all(|(i, b)| match i {
            4 | 7 => *b == b'-',
            _ => b.is_ascii_digit(),
        })
}
