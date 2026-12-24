//! Numbers printed the way the TypeScript core prints JavaScript numbers,
//! so generated Typst matches it.
use serde_json::Number;

/// `String(value)` for a JSON number: `11`, `12.5`, `1e-7`, `1e+21`.
pub fn number_text(value: &Number) -> String {
    if value.is_i64() || value.is_u64() {
        return value.to_string();
    }
    let float = value.as_f64().unwrap_or(f64::NAN);
    float_text(float)
}

pub fn float_text(value: f64) -> String {
    if !value.is_finite() {
        return if value.is_nan() {
            "NaN".into()
        } else if value > 0.0 {
            "Infinity".into()
        } else {
            "-Infinity".into()
        };
    }
    if value == 0.0 {
        return "0".into();
    }
    let magnitude = value.abs();
    if !(1e-7..1e21).contains(&magnitude) {
        // JavaScript switches to exponent form outside this range.
        let text = format!("{value:e}");
        return match text.split_once('e') {
            Some((mantissa, exponent)) if !exponent.starts_with('-') => {
                format!("{mantissa}e+{exponent}")
            }
            _ => text,
        };
    }
    format!("{value}")
}

/// A JSON number from a float, written without a trailing `.0`.
pub fn number(value: f64) -> Number {
    if value.fract() == 0.0 && value.abs() < 9_007_199_254_740_992.0 {
        return Number::from(value as i64);
    }
    Number::from_f64(value).unwrap_or_else(|| Number::from(0))
}
