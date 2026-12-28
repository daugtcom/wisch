//! The themes shipped with Wisch. Mirrors the retired TypeScript core
use serde_json::{Value, json};

pub const IDS: [&str; 3] = ["classic", "modern", "compact"];

pub fn is_builtin(id: &str) -> bool {
    IDS.contains(&id)
}

const COLORS: [&str; 3] = ["#1a1a1a", "#263a2b", "#526253"];

fn theme(
    name: &str,
    body: &str,
    heading: &str,
    sizes: Value,
    paragraph: f64,
    margin: u32,
) -> Value {
    let [text, accent, muted] = COLORS;
    json!({
        "name": name,
        "colors": {"text": text, "accent": accent, "muted": muted},
        "fonts": {"body": body, "heading": heading},
        "sizes": sizes,
        "spacing": {
            "paragraph": crate::js::number(paragraph),
            "margin": {"top": margin, "right": margin, "bottom": margin, "left": margin}
        }
    })
}

/// The built-in theme as theme JSON, or `None` for another id.
pub fn theme_for(id: &str) -> Option<Value> {
    let sizes = |body: f64, small: u32, h1: u32, h2: f64, h3: f64| json!({"body": crate::js::number(body), "small": small, "h1": h1, "h2": crate::js::number(h2), "h3": crate::js::number(h3)});
    match id {
        "classic" => Some(theme(
            "Classic",
            "Literata",
            "Literata",
            sizes(11.0, 9, 22, 15.0, 12.5),
            3.0,
            22,
        )),
        "modern" => Some(theme(
            "Modern",
            "Manrope",
            "Literata",
            sizes(11.0, 9, 23, 15.5, 12.5),
            3.2,
            20,
        )),
        "compact" => Some(theme(
            "Compact",
            "Manrope",
            "Manrope",
            sizes(9.5, 8, 16, 12.0, 10.5),
            1.6,
            16,
        )),
        _ => None,
    }
}
