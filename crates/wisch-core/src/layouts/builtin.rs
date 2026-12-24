//! The layouts shipped with Wisch. Mirrors src/core/layouts/builtin. The
//! Typst sources are shared with the TypeScript core.
pub const IDS: [&str; 5] = ["plain", "letter", "proposal", "agreement", "invoice"];

/// The Typst source of a built-in layout.
pub fn source(id: &str) -> Option<&'static str> {
    match id {
        "plain" => Some(include_str!(
            "../../../../src/core/layouts/builtin/plain.typ"
        )),
        "letter" => Some(include_str!(
            "../../../../src/core/layouts/builtin/letter.typ"
        )),
        "proposal" => Some(include_str!(
            "../../../../src/core/layouts/builtin/proposal.typ"
        )),
        "agreement" => Some(include_str!(
            "../../../../src/core/layouts/builtin/agreement.typ"
        )),
        "invoice" => Some(include_str!(
            "../../../../src/core/layouts/builtin/invoice.typ"
        )),
        _ => None,
    }
}
