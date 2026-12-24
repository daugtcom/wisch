use numbers::{Decimal, Error, money, number};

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
