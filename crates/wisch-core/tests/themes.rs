//! Built-in themes, ported from src/core/theme/builtin.test.ts.
use serde_json::json;
use wisch_core::{render::BUNDLED, settings, theme};

#[test]
fn builtin_themes() {
    assert_eq!(settings::THEMES, theme::BUILTIN_IDS);
    for id in theme::BUILTIN_IDS {
        let builtin = theme::builtin_theme(id).unwrap_or_default();
        let parsed = theme::parse(&builtin);
        assert_eq!(parsed["diagnostics"], json!([]), "{id}");
        assert_eq!(parsed["theme"], builtin, "{id}");
        assert_eq!(
            builtin["colors"],
            json!({"text": "#1a1a1a", "accent": "#263a2b", "muted": "#526253"})
        );
        for font in [&builtin["fonts"]["body"], &builtin["fonts"]["heading"]] {
            let family = font.as_str().unwrap_or_default();
            assert!(
                BUNDLED
                    .iter()
                    .any(|file| file.starts_with(&format!("{family}-"))),
                "{id} uses {family}"
            );
        }
    }
    let classic = theme::builtin_theme("classic").unwrap_or_default();
    assert_eq!(
        classic["sizes"],
        json!({"body": 11, "small": 9, "h1": 22, "h2": 15, "h3": 12.5})
    );
    let compact = theme::builtin_theme("compact").unwrap_or_default();
    assert_eq!(
        compact["spacing"],
        json!({"paragraph": 1.6, "margin": {"top": 16, "right": 16, "bottom": 16, "left": 16}})
    );
    assert_eq!(BUNDLED[0], "Inter-Regular.ttf");
}
