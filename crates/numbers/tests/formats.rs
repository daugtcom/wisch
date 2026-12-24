use numbers::{Decimal, Error, Style, date, money, number};

fn decimal(text: &str) -> Decimal {
    text.parse().unwrap_or_default()
}

#[test]
fn no_negative_zero() -> Result<(), Error> {
    for locale in ["en", "de", "de-AT", "de-CH", "fr"] {
        for text in ["-0.001", "-0.004", "-0.0", "-0"] {
            let printed = money(&decimal(text), locale, "EUR")?;
            assert!(!printed.contains('-'), "{locale} {text}: {printed}");
            let digits = number(&decimal(text), locale, 2, 2)?;
            assert!(!digits.contains('-'), "{locale} {text}: {digits}");
        }
    }
    assert_eq!(money(&decimal("-0.005"), "en", "EUR")?, "-€0.01");
    assert_eq!(money(&decimal("-0.4"), "en", "JPY")?, "¥0");
    assert_eq!(number(&decimal("-0.5"), "en", 0, 0)?, "-1");
    Ok(())
}

#[test]
fn date_times_without_offset_keep_the_written_day() -> Result<(), Error> {
    for text in [
        "2026-12-31T23:30:00",
        "2026-12-31T00:30",
        "2026-12-31 10:00",
        "2026-12-31T23:59:59.5",
    ] {
        assert_eq!(date(text, "en-GB", Style::Short)?, "31/12/2026", "{text}");
    }
    assert!(date("2026-12-31T25:00", "en-GB", Style::Short).is_err());
    assert!(date("2026-12-31 later", "en-GB", Style::Short).is_err());
    // With an offset the day is taken in UTC, as before.
    assert_eq!(
        date("2026-01-01T00:30:00+02:00", "en-GB", Style::Short)?,
        "31/12/2025"
    );
    Ok(())
}
