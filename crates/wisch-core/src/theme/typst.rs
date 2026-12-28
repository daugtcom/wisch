//! A theme as a Typst preamble. Mirrors the retired TypeScript core
use crate::js::number_text;
use serde_json::Value;

/// A Typst string literal, with quotes, backslashes and control characters
/// escaped.
pub fn string(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len() + 2);
    escaped.push('"');
    for c in value.chars() {
        match c {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            c if (c as u32) < 0x20 || c as u32 == 0x7f => {
                escaped.push_str(&format!("\\u{{{:x}}}", c as u32))
            }
            c => escaped.push(c),
        }
    }
    escaped.push('"');
    escaped
}

/// Typst's name for a paper format.
pub fn paper(format: &str) -> &'static str {
    if format == "letter" {
        "us-letter"
    } else {
        "a4"
    }
}

fn number(value: &Value) -> String {
    value
        .as_number()
        .map(number_text)
        .unwrap_or_else(|| "0".into())
}

fn text(value: &Value) -> String {
    string(value.as_str().unwrap_or_default())
}

/// The preamble that sets page, text, paragraph and heading styles.
pub fn preamble(theme: &Value, paper_format: &str) -> String {
    let (colors, fonts, sizes) = (&theme["colors"], &theme["fonts"], &theme["sizes"]);
    let margin = &theme["spacing"]["margin"];
    let logo = theme
        .get("logo")
        .and_then(Value::as_str)
        .map_or("none".into(), string);
    let lines = [
        format!(
            "#set page(paper: {}, margin: (top: {}mm, right: {}mm, bottom: {}mm, left: {}mm))",
            string(paper(paper_format)),
            number(&margin["top"]),
            number(&margin["right"]),
            number(&margin["bottom"]),
            number(&margin["left"])
        ),
        format!(
            "#set text(font: {}, size: {}pt, fill: rgb({}))",
            text(&fonts["body"]),
            number(&sizes["body"]),
            text(&colors["text"])
        ),
        format!(
            "#set par(spacing: {}mm)",
            number(&theme["spacing"]["paragraph"])
        ),
        format!("#show heading: set text(font: {})", text(&fonts["heading"])),
        format!(
            "#show heading.where(level: 1): set text(size: {}pt)",
            number(&sizes["h1"])
        ),
        format!(
            "#show heading.where(level: 2): set text(size: {}pt)",
            number(&sizes["h2"])
        ),
        format!(
            "#show heading.where(level: 3): set text(size: {}pt)",
            number(&sizes["h3"])
        ),
        format!(
            "#let wisch-theme = (accent: rgb({}), muted: rgb({}), logo: {logo})",
            text(&colors["accent"]),
            text(&colors["muted"])
        ),
        String::new(),
    ];
    lines.join("\n")
}
