//! Themes (docs/spec/theme.md). Mirrors the retired TypeScript core: parsing never fails;
//! every invalid field gets a problem and falls back to its default.
mod builtin;
mod typst;

pub use builtin::{IDS as BUILTIN_IDS, is_builtin, theme_for as builtin_theme};
pub use typst::{paper, preamble, string};

use serde_json::{Map, Value, json};

/// The defaults for every field; `name` is required in a theme file.
pub fn default_theme() -> Value {
    json!({
        "name": "Untitled",
        "colors": {"text": "#1a1a1a", "accent": "#165949", "muted": "#6b7280"},
        "fonts": {"body": "Inter", "heading": "Inter"},
        "sizes": {"body": 11, "small": 9, "h1": 24, "h2": 16, "h3": 13},
        "spacing": {"paragraph": 3, "margin": {"top": 22, "right": 22, "bottom": 22, "left": 22}}
    })
}

/// A value check: the accepted value or the message for the problem.
type Check = fn(&Value) -> Result<Value, String>;

/// The type name used in messages, as the TypeScript core's zod prints it.
fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn expected(kind: &str, value: &Value) -> String {
    format!(
        "Invalid input: expected {kind}, received {}",
        type_name(value)
    )
}

fn text(value: &Value) -> Result<&str, String> {
    value.as_str().ok_or_else(|| expected("string", value))
}

fn not_empty(value: &Value) -> Result<Value, String> {
    let s = text(value)?;
    if s.trim().is_empty() {
        Err("must not be empty".into())
    } else {
        Ok(value.clone())
    }
}

fn color(value: &Value) -> Result<Value, String> {
    let s = text(value)?;
    let hex = s
        .strip_prefix('#')
        .is_some_and(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()));
    if hex {
        Ok(value.clone())
    } else {
        Err("must be a #rrggbb hex color".into())
    }
}

fn relative_path(value: &Value) -> Result<Value, String> {
    let path = crate::paths::normalize(text(value)?);
    path.map(Value::String)
        .ok_or_else(|| "must be a relative path inside the theme folder".into())
}

fn font_file(value: &Value) -> Result<Value, String> {
    let path = relative_path(value)?;
    let lower = path.as_str().unwrap_or_default().to_ascii_lowercase();
    if lower.ends_with(".ttf") || lower.ends_with(".otf") {
        Ok(path)
    } else {
        Err("must be a .ttf or .otf font file".into())
    }
}

fn number(value: &Value) -> Result<f64, String> {
    value.as_f64().ok_or_else(|| expected("number", value))
}

fn size(value: &Value) -> Result<Value, String> {
    if number(value)? > 0.0 {
        Ok(value.clone())
    } else {
        Err("Too small: expected number to be >0".into())
    }
}

fn spacing(value: &Value) -> Result<Value, String> {
    if number(value)? >= 0.0 {
        Ok(value.clone())
    } else {
        Err("Too small: expected number to be >=0".into())
    }
}

struct Parser {
    diagnostics: Vec<Value>,
}

impl Parser {
    fn problem(&mut self, code: &str, message: &str, path: &str) {
        self.diagnostics
            .push(json!({"severity": "error", "code": code, "message": message, "path": path}));
    }

    /// Check one field; a missing field silently uses the default.
    fn field(
        &mut self,
        source: &Value,
        key: &str,
        path: &str,
        fallback: &Value,
        check: Check,
        code: &str,
    ) -> Value {
        let Some(value) = source.get(key) else {
            return fallback.clone();
        };
        match check(value) {
            Ok(value) => value,
            Err(message) => {
                self.problem(code, &message, path);
                fallback.clone()
            }
        }
    }

    /// An object section such as `colors`, or `None` when missing or invalid.
    fn section<'v>(&mut self, source: &'v Value, key: &str, path: &str) -> Option<&'v Value> {
        let value = source.get(key)?;
        if value.is_object() {
            return Some(value);
        }
        self.problem("invalid-type", "must be an object", path);
        None
    }

    /// Check every listed key of a section against the same rule.
    fn fields(
        &mut self,
        source: &Value,
        key: &str,
        keys: &[&str],
        defaults: &Value,
        check: Check,
        code: &str,
    ) -> Value {
        let Some(section) = self.section(source, key, key) else {
            return defaults.clone();
        };
        let mut out = Map::new();
        for name in keys {
            let path = format!("{key}.{name}");
            out.insert(
                (*name).into(),
                self.field(section, name, &path, &defaults[*name], check, code),
            );
        }
        Value::Object(out)
    }

    fn fonts(&mut self, source: &Value, defaults: &Value) -> Value {
        let Some(section) = self.section(source, "fonts", "fonts") else {
            return defaults.clone();
        };
        let body = self.field(
            section,
            "body",
            "fonts.body",
            &defaults["body"],
            not_empty,
            "invalid-font",
        );
        let heading = self.field(
            section,
            "heading",
            "fonts.heading",
            &defaults["heading"],
            not_empty,
            "invalid-font",
        );
        let mut fonts = json!({"body": body, "heading": heading});
        match section.get("files") {
            None => {}
            Some(Value::Array(entries)) => {
                let mut files = Vec::new();
                for (index, entry) in entries.iter().enumerate() {
                    match font_file(entry) {
                        Ok(file) => files.push(file),
                        Err(message) => self.problem(
                            "invalid-font-file",
                            &message,
                            &format!("fonts.files[{index}]"),
                        ),
                    }
                }
                fonts["files"] = Value::Array(files);
            }
            Some(_) => {
                let message = "must be a list of .ttf or .otf font file paths";
                self.problem("invalid-font-file", message, "fonts.files");
            }
        }
        fonts
    }

    fn spacing(&mut self, source: &Value, defaults: &Value) -> Value {
        let Some(section) = self.section(source, "spacing", "spacing") else {
            return defaults.clone();
        };
        let paragraph = self.field(
            section,
            "paragraph",
            "spacing.paragraph",
            &defaults["paragraph"],
            spacing,
            "invalid-spacing",
        );
        let margin_defaults = &defaults["margin"];
        let margin = match self.section(section, "margin", "spacing.margin") {
            None => margin_defaults.clone(),
            Some(margin) => {
                let mut out = Map::new();
                for side in ["top", "right", "bottom", "left"] {
                    let path = format!("spacing.margin.{side}");
                    let value = self.field(
                        margin,
                        side,
                        &path,
                        &margin_defaults[side],
                        spacing,
                        "invalid-spacing",
                    );
                    out.insert(side.into(), value);
                }
                Value::Object(out)
            }
        };
        json!({"paragraph": paragraph, "margin": margin})
    }
}

/// Parse theme JSON. Returns `{theme, diagnostics}`.
pub fn parse(source: &Value) -> Value {
    let defaults = default_theme();
    let mut parser = Parser {
        diagnostics: Vec::new(),
    };
    if !source.is_object() {
        parser.problem("invalid-theme", "theme must be a JSON object", "");
        return json!({"theme": defaults, "diagnostics": parser.diagnostics});
    }
    let name = match source.get("name") {
        None => {
            parser.problem("missing-name", "is required", "name");
            defaults["name"].clone()
        }
        Some(_) => parser.field(
            source,
            "name",
            "name",
            &defaults["name"],
            not_empty,
            "invalid-name",
        ),
    };
    let mut logo = None;
    if let Some(value) = source.get("logo") {
        match relative_path(value) {
            Ok(path) => logo = Some(path),
            Err(message) => parser.problem("invalid-logo", &message, "logo"),
        }
    }
    let colors = parser.fields(
        source,
        "colors",
        &["text", "accent", "muted"],
        &defaults["colors"],
        color,
        "invalid-color",
    );
    let fonts = parser.fonts(source, &defaults["fonts"]);
    let size_keys = ["body", "small", "h1", "h2", "h3"];
    let sizes = parser.fields(
        source,
        "sizes",
        &size_keys,
        &defaults["sizes"],
        size,
        "invalid-size",
    );
    let spacing = parser.spacing(source, &defaults["spacing"]);

    let mut theme = Map::new();
    theme.insert("name".into(), name);
    if let Some(logo) = logo {
        theme.insert("logo".into(), logo);
    }
    theme.insert("colors".into(), colors);
    theme.insert("fonts".into(), fonts);
    theme.insert("sizes".into(), sizes);
    theme.insert("spacing".into(), spacing);
    json!({"theme": theme, "diagnostics": parser.diagnostics})
}
