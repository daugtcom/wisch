//! Paper formats used by Wisch.
//! Mirrors `the retired TypeScript core`.

/// Page formats a workspace can choose. Typst names differ for US Letter.
pub const PAPER_FORMATS: [&str; 2] = ["a4", "letter"];

/// The default paper format.
pub const DEFAULT_PAPER_FORMAT: &str = "a4";

/// Page format as Typst paper name (`a4` -> `"a4"`, `letter` -> `"us-letter"`).
pub fn typst_paper(format: &str) -> &'static str {
    if format == "letter" {
        "us-letter"
    } else {
        "a4"
    }
}

/// Whether a value is a valid paper format (`a4` or `letter`).
pub fn is_paper_format(value: &str) -> bool {
    PAPER_FORMATS.contains(&value)
}
