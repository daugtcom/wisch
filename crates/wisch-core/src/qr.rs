//! Local QR code generation, shared by `::qr` and future directives such as
//! `::payment-qr`. Encoding is pure Rust and makes no network request.
use qrcode::{Color, EcLevel, QrCode};
use std::fmt;

/// Quiet zone around the code, in modules, as required by ISO/IEC 18004.
pub const QUIET_ZONE: usize = 4;

/// Default, minimum and maximum width of a printed code in millimetres.
pub const DEFAULT_SIZE_MM: f64 = 35.0;
pub const MIN_SIZE_MM: f64 = 20.0;
pub const MAX_SIZE_MM: f64 = 100.0;

/// A QR code as a square matrix of dark and light modules, without the quiet
/// zone. Used by the Typst output and by tests.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Matrix {
    size: usize,
    /// Row-major, `size * size` entries; `true` is dark.
    modules: Vec<bool>,
}

impl Matrix {
    /// Number of modules along one side.
    pub fn size(&self) -> usize {
        self.size
    }

    /// Whether the module at column `x`, row `y` is dark.
    pub fn is_dark(&self, x: usize, y: usize) -> bool {
        self.modules
            .get(y * self.size + x)
            .copied()
            .unwrap_or(false)
    }

    /// The rows as strings of `1` (dark) and `0` (light), for the Typst
    /// drawing helper.
    pub fn rows(&self) -> Vec<String> {
        (0..self.size)
            .map(|y| {
                (0..self.size)
                    .map(|x| if self.is_dark(x, y) { '1' } else { '0' })
                    .collect()
            })
            .collect()
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EncodeError {
    Empty,
    TooLong { bytes: usize },
    Failed,
}

impl fmt::Display for EncodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => write!(f, "The value is empty."),
            Self::TooLong { bytes } => write!(
                f,
                "The value is too long to fit in a QR code ({bytes} bytes). Shorten it."
            ),
            Self::Failed => write!(f, "The value could not be encoded as a QR code."),
        }
    }
}

impl std::error::Error for EncodeError {}

#[derive(Clone, Debug, PartialEq)]
pub enum SizeError {
    Invalid(String),
    OutOfRange(f64),
}

impl fmt::Display for SizeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(text) => write!(
                f,
                "QR size \"{text}\" is not a number of millimetres between {MIN_SIZE_MM} and {MAX_SIZE_MM} mm."
            ),
            Self::OutOfRange(size) => write!(
                f,
                "QR size {size} mm is outside the range {MIN_SIZE_MM} to {MAX_SIZE_MM} mm."
            ),
        }
    }
}

impl std::error::Error for SizeError {}

/// Encode `value` as a QR code at error correction level M (about 15%).
/// The value's UTF-8 bytes are encoded as written, so umlauts and other
/// non-ASCII text round-trip exactly.
pub fn encode(value: &str) -> Result<Matrix, EncodeError> {
    if value.trim().is_empty() {
        return Err(EncodeError::Empty);
    }
    let code =
        QrCode::with_error_correction_level(value.as_bytes(), EcLevel::M).map_err(|error| {
            match error {
                qrcode::types::QrError::DataTooLong => EncodeError::TooLong { bytes: value.len() },
                _ => EncodeError::Failed,
            }
        })?;
    let size = code.width();
    let modules = code
        .to_colors()
        .into_iter()
        .map(|color| color == Color::Dark)
        .collect();
    Ok(Matrix { size, modules })
}

/// Parse an optional `size` attribute: a number of millimetres, optionally
/// followed by `mm`. No value gives the default; values outside the allowed
/// range are rejected.
pub fn parse_size(value: Option<&str>) -> Result<f64, SizeError> {
    let Some(raw) = value else {
        return Ok(DEFAULT_SIZE_MM);
    };
    let text = raw.trim();
    let number = text
        .strip_suffix("mm")
        .or_else(|| text.strip_suffix("MM"))
        .unwrap_or(text)
        .trim();
    let Ok(size) = number.parse::<f64>() else {
        return Err(SizeError::Invalid(text.to_owned()));
    };
    if !size.is_finite() || size < MIN_SIZE_MM || size > MAX_SIZE_MM {
        return Err(SizeError::OutOfRange(size));
    }
    Ok(size)
}

/// Format a millimetre size for Typst, without a trailing `.0`.
pub fn typst_length(size: f64) -> String {
    let rounded = (size * 1000.0).round() / 1000.0;
    if rounded.fract() == 0.0 {
        format!("{}mm", rounded as i64)
    } else {
        format!("{rounded}mm")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_text_and_umlauts_to_a_square_matrix() {
        let matrix = encode("https://example.com/größe").expect("encodes");
        assert!(matrix.size() >= 21 && matrix.size() % 4 == 1);
        assert_eq!(matrix.rows().len(), matrix.size());
        assert!(matrix.rows().iter().all(|row| row.len() == matrix.size()));
        assert!(encode("  ").is_err());
    }

    #[test]
    fn rejects_values_that_do_not_fit() {
        let value = "x".repeat(3000);
        assert_eq!(
            encode(&value),
            Err(EncodeError::TooLong { bytes: value.len() })
        );
    }

    #[test]
    fn parses_sizes_with_a_default_and_bounds() {
        assert_eq!(parse_size(None), Ok(DEFAULT_SIZE_MM));
        assert_eq!(parse_size(Some("40")), Ok(40.0));
        assert_eq!(parse_size(Some("40mm")), Ok(40.0));
        assert_eq!(parse_size(Some("33.5 mm")), Ok(33.5));
        assert!(matches!(
            parse_size(Some("10")),
            Err(SizeError::OutOfRange(_))
        ));
        assert!(matches!(
            parse_size(Some("200mm")),
            Err(SizeError::OutOfRange(_))
        ));
        assert!(matches!(
            parse_size(Some("wide")),
            Err(SizeError::Invalid(_))
        ));
        assert!(matches!(
            parse_size(Some("NaN")),
            Err(SizeError::OutOfRange(_))
        ));
    }

    #[test]
    fn formats_typst_lengths() {
        assert_eq!(typst_length(35.0), "35mm");
        assert_eq!(typst_length(33.5), "33.5mm");
    }
}
