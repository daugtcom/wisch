//! The layouts shipped with Wisch. The Typst sources live in `builtin/` next
//! to this file.
pub const IDS: [&str; 5] = ["plain", "letter", "proposal", "agreement", "invoice"];

/// The Typst source of a built-in layout.
pub fn source(id: &str) -> Option<&'static str> {
    match id {
        "plain" => Some(include_str!("builtin/plain.typ")),
        "letter" => Some(include_str!("builtin/letter.typ")),
        "proposal" => Some(include_str!("builtin/proposal.typ")),
        "agreement" => Some(include_str!("builtin/agreement.typ")),
        "invoice" => Some(include_str!("builtin/invoice.typ")),
        _ => None,
    }
}
