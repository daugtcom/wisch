use bigdecimal::RoundingMode;
pub use bigdecimal::{BigDecimal as Decimal, ToPrimitive, Zero};
use icu_datetime::{
    DateTimeFormatter,
    fieldsets::{YMD, YMDE},
    input::Date,
};
use icu_decimal::DecimalFormatter;
use icu_experimental::dimension::currency::formatter::CurrencyFormatter;
use icu_locale::Locale;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("invalid locale")]
    Locale,
    #[error("invalid currency")]
    Currency,
    #[error("invalid date")]
    Date,
    #[error("number outside formatter range")]
    Range,
}

pub fn round(value: &Decimal, places: u32) -> Decimal {
    if value.fractional_digit_count() <= i64::from(places) {
        return value.clone();
    }
    value.with_scale_round(places.into(), RoundingMode::HalfUp)
}

pub fn precision(value: Decimal, digits: std::num::NonZeroU64) -> Decimal {
    value.with_precision_round(digits, RoundingMode::HalfUp)
}

fn locale(tag: &str) -> Result<Locale, Error> {
    if tag.contains('_') {
        return Err(Error::Locale);
    }
    tag.parse().map_err(|_| Error::Locale)
}

pub fn valid_locale(tag: &str) -> bool {
    locale(tag).is_ok()
}

fn fixed(value: &Decimal) -> Result<fixed_decimal::Decimal, Error> {
    if value.fractional_digit_count().unsigned_abs() > 32767 {
        return Err(Error::Range);
    }
    value.to_plain_string().parse().map_err(|_| Error::Range)
}

pub fn number(value: &Decimal, tag: &str, min: u8, max: u8) -> Result<String, Error> {
    if min > max {
        return Err(Error::Range);
    }
    let rounded = round(value, max.into()).normalized();
    // A tiny negative amount rounds to zero, and zero has no sign.
    let rounded = if rounded.is_zero() {
        Decimal::zero()
    } else {
        rounded
    };
    let mut n = fixed(&rounded)?;
    n.pad_end(-i16::from(min));
    let formatter = DecimalFormatter::try_new(locale(tag)?.into(), Default::default())
        .map_err(|_| Error::Locale)?;
    Ok(formatter.format(&n).to_string())
}

pub fn money(value: &Decimal, tag: &str, code: &str) -> Result<String, Error> {
    let text = money_text(value, tag, code)?;
    // The formatter rounds to the currency's digits. When a negative amount
    // rounds to zero, print zero without a minus sign.
    if value < &Decimal::zero() {
        let zero = money_text(&Decimal::zero(), tag, code)?;
        if money_text(&value.abs(), tag, code)? == zero {
            return Ok(zero);
        }
    }
    Ok(text)
}

fn money_text(value: &Decimal, tag: &str, code: &str) -> Result<String, Error> {
    let loc = locale(tag)?;
    let currency = code
        .to_ascii_uppercase()
        .parse()
        .map_err(|_| Error::Currency)?;
    let formatter =
        CurrencyFormatter::try_new_symbol(loc.clone().into(), currency, Default::default())
            .map_err(|_| Error::Currency)?;
    let text = formatter.format_fixed_decimal(&fixed(value)?).to_string();
    // ICU4X currently uses the decimal group separator even for Austrian
    // currency. Intl uses a dot only between digits, not after the symbol.
    if loc.id.language.as_str() != "de" || loc.id.region.is_none_or(|r| r.as_str() != "AT") {
        return Ok(text);
    }
    let mut result = String::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{a0}'
            && result.ends_with(|c: char| c.is_ascii_digit())
            && chars.peek().is_some_and(char::is_ascii_digit)
        {
            result.push('.');
        } else {
            result.push(c)
        }
    }
    Ok(result)
}

#[derive(Clone, Copy)]
pub enum Style {
    Short,
    Medium,
    Long,
    Full,
}

fn calendar_day(s: &str) -> Option<time::Date> {
    if s.len() != 10 || !s.is_ascii() {
        return None;
    }
    let (year, rest) = s.split_once('-')?;
    let (month, day) = rest.split_once('-')?;
    if year.len() != 4
        || month.len() != 2
        || day.len() != 2
        || !s.bytes().all(|c| c.is_ascii_digit() || c == b'-')
    {
        return None;
    }
    time::Date::from_calendar_date(
        year.parse().ok()?,
        time::Month::try_from(month.parse::<u8>().ok()?).ok()?,
        day.parse().ok()?,
    )
    .ok()
}

pub fn valid_date(s: &str) -> bool {
    calendar_day(s).is_some()
}

/// The day of a date and time without an offset, such as
/// `2026-12-31T23:30` or `2026-12-31 10:00:05`: the day as written.
fn day_of_local_time(s: &str) -> Option<time::Date> {
    let day = calendar_day(s.get(..10)?)?;
    let time = s.get(10..)?.strip_prefix(['T', ' '])?;
    let (clock, fraction) = time.split_once('.').unwrap_or((time, "0"));
    let parts: Vec<&str> = clock.split(':').collect();
    let numbers: Vec<u8> = parts
        .iter()
        .filter(|p| p.len() == 2 && p.bytes().all(|b| b.is_ascii_digit()))
        .filter_map(|p| p.parse().ok())
        .collect();
    let valid = numbers.len() == parts.len()
        && matches!(numbers.as_slice(), [h, m] | [h, m, _] if *h < 24 && *m < 60)
        && numbers.get(2).is_none_or(|s| *s <= 60)
        && !fraction.is_empty()
        && fraction.bytes().all(|b| b.is_ascii_digit());
    valid.then_some(day)
}

pub fn date(s: &str, tag: &str, style: Style) -> Result<String, Error> {
    let d = calendar_day(s)
        .or_else(|| day_of_local_time(s))
        .or_else(|| {
            time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
                .ok()
                .map(|t| t.to_offset(time::UtcOffset::UTC).date())
        })
        .ok_or(Error::Date)?;
    let iso = Date::try_new_iso(d.year(), d.month() as u8, d.day()).map_err(|_| Error::Date)?;
    let prefs = locale(tag)?.into();
    let fields = match style {
        Style::Short => YMD::short(),
        Style::Medium => YMD::medium(),
        Style::Long => YMD::long(),
        Style::Full => {
            return Ok(DateTimeFormatter::try_new(prefs, YMDE::long())
                .map_err(|_| Error::Locale)?
                .format(&iso)
                .to_string());
        }
    };
    Ok(DateTimeFormatter::try_new(prefs, fields)
        .map_err(|_| Error::Locale)?
        .format(&iso)
        .to_string())
}

#[test]
fn austrian_grouping_and_rounding() -> Result<(), Error> {
    let value = "1234.565".parse().map_err(|_| Error::Range)?;
    assert_eq!(number(&value, "de-AT", 2, 2)?, "1\u{a0}234,57");
    assert_eq!(money(&round(&value, 2), "de-AT", "EUR")?, "€\u{a0}1.234,57");
    assert_eq!(date("2026-12-21", "de-AT", Style::Short)?, "21.12.26");
    Ok(())
}
