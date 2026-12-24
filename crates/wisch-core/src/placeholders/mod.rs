//! Fill placeholders in a document body (docs/spec/markdown-and-variables.md).
//! Mirrors src/core/placeholders, with MiniJinja instead of Liquid.
//!
//! The engine is sandboxed: no loaders, so no includes or imports; only the
//! filters in `filters.rs`; fuel bounds the work and memory; the output size
//! is bounded. Inserted values are escaped so they print as plain text. A
//! blank or unknown placeholder prints as `⟨path⟩` with a problem.
mod escape;
mod filters;
mod syntax;

pub use escape::escape;

use minijinja::{
    Environment, Error, ErrorKind, OutputSpanKind, UndefinedBehavior, Value as Jinja,
    syntax::SyntaxConfig,
    value::{Object, ObjectRepr},
};
use serde_json::{Value, json};
use std::{collections::BTreeMap, fmt, sync::Arc};

const TEMPLATE_LIMIT: usize = 1_000_000;
const OUTPUT_LIMIT: usize = 1_000_000;
/// Enough for 10 000 loop iterations with a few placeholders each.
const FUEL: u64 = 150_000;

/// Fill `source` with the data in `context`: `{data, profile, locale,
/// currency?}`. Returns `{markdown, diagnostics}`; on a template error the
/// source comes back unchanged with one problem.
pub fn fill(source: &str, context: &Value) -> Value {
    if source.encode_utf16().count() > TEMPLATE_LIMIT {
        let message = format!("Template is too large (maximum {TEMPLATE_LIMIT} characters).");
        return failed(source, 1, &message);
    }
    if let Some(line) = syntax::old_range(source) {
        let message = "Use range(start, exclusive_end) instead of (start..end) in MiniJinja.";
        return failed(source, line, message);
    }
    match render(source, context) {
        Ok(result) => result,
        Err(error) => failed(source, error.line().unwrap_or(1), &explain(source, &error)),
    }
}

fn failed(source: &str, line: usize, message: &str) -> Value {
    json!({"markdown": source, "diagnostics": [diagnostic(line, "liquid-error", message)]})
}

fn diagnostic(line: usize, code: &str, message: &str) -> Value {
    json!({
        "severity": "error",
        "code": code,
        "message": message,
        "source": "placeholder",
        "location": {"line": line}
    })
}

// MiniJinja repeats strings on multiplication and computes in binary floats.
// A decimal from frontmatter is therefore an opaque value: it prints its exact
// digits, and arithmetic on it fails with a hint to use a formula instead.
#[derive(Debug)]
struct PrintedNumber(serde_json::Number);

impl Object for PrintedNumber {
    fn repr(self: &Arc<Self>) -> ObjectRepr {
        ObjectRepr::Plain
    }
    fn render(self: &Arc<Self>, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
    fn is_true(self: &Arc<Self>) -> bool {
        let digits = self.0.to_string();
        digits
            .parse::<numbers::Decimal>()
            .is_ok_and(|d| !numbers::Zero::is_zero(&d))
    }
}

fn is_printed_number(value: &Jinja) -> bool {
    value.downcast_object_ref::<PrintedNumber>().is_some()
}

fn to_template_value(value: &Value) -> Jinja {
    match value {
        Value::Null => Jinja::from(()),
        Value::Bool(b) => Jinja::from(*b),
        Value::String(s) => Jinja::from(s.as_str()),
        Value::Number(n) => match (n.as_i64(), n.as_u64()) {
            (Some(i), _) => Jinja::from(i),
            (None, Some(u)) => Jinja::from(u),
            _ => Jinja::from_object(PrintedNumber(n.clone())),
        },
        Value::Array(items) => Jinja::from(items.iter().map(to_template_value).collect::<Vec<_>>()),
        Value::Object(fields) => Jinja::from_pairs(
            fields
                .iter()
                .map(|(k, v)| (k.as_str(), to_template_value(v))),
        ),
    }
}

fn environment(context: &Value) -> Result<Environment<'static>, Error> {
    let mut env = Environment::empty();
    // Markdown heading IDs use `{#id}`, so comments need other delimiters.
    // Whitespace handling is done by `syntax::trim_tag_lines`.
    let syntax = SyntaxConfig::builder()
        .comment_delimiters("{##", "##}")
        .keep_trailing_newline(true)
        .build()?;
    env.set_syntax(syntax);
    env.set_fuel(Some(FUEL));
    env.set_undefined_behavior(UndefinedBehavior::Chainable);
    env.add_function("range", minijinja::functions::range);

    let locale = context["locale"].as_str().unwrap_or("en-GB");
    let currency = context["currency"]
        .as_str()
        .or_else(|| context["data"]["currency"].as_str())
        .unwrap_or_default();
    filters::register(&mut env, locale, currency);

    // Empty output is dropped from the spans, so every printed expression
    // gets a one-letter prefix: V value, U unknown, B blank, E filter error.
    env.set_formatter(|out, _, value| {
        if let Some(message) = filters::failure(value) {
            write!(out, "E{message}")?
        } else if value.is_undefined() {
            out.write_str("U")?
        } else if filters::is_blank(value) {
            out.write_str("B")?
        } else {
            write!(out, "V{value}")?
        }
        Ok(())
    });
    Ok(env)
}

fn render(source: &str, context: &Value) -> Result<Value, Error> {
    let env = environment(context)?;
    let mut data = BTreeMap::new();
    if let Some(fields) = context["data"].as_object() {
        for (key, value) in fields {
            data.insert(key.as_str(), to_template_value(value));
        }
    }
    data.insert("profile", to_template_value(&context["profile"]));

    let prepared = syntax::trim_tag_lines(source);
    let template = env.template_from_str(&prepared)?;
    let (rendered, spans) = template.render_with_spans(data)?;

    let mut out = String::new();
    let mut diagnostics: Vec<Value> = Vec::new();
    for span in spans {
        let printed = &rendered[span.output_range()];
        if span.kind() == OutputSpanKind::Raw {
            out.push_str(printed);
        } else if let Some(value) = printed.strip_prefix('V') {
            out.push_str(&escape(value, at_line_start(&out)));
        } else {
            let name = marker_name(&prepared[span.source_range()]);
            let issue = expression_problem(printed, &name, span.line());
            if !diagnostics.contains(&issue) {
                diagnostics.push(issue);
            }
            out.push_str(&format!("⟨{name}⟩"));
        }
        if out.len() > OUTPUT_LIMIT {
            return Err(Error::new(
                ErrorKind::InvalidOperation,
                "Output size limit exceeded.",
            ));
        }
    }
    Ok(json!({"markdown": out, "diagnostics": diagnostics}))
}

fn at_line_start(out: &str) -> bool {
    let before = out.trim_end_matches([' ', '\t']);
    before.is_empty() || before.ends_with('\n')
}

/// The path before the first filter, as shown in the marker.
fn marker_name(expression: &str) -> String {
    let name = expression.split('|').next().unwrap_or(expression);
    name.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn expression_problem(printed: &str, name: &str, line: usize) -> Value {
    if let Some(message) = printed.strip_prefix('E') {
        return diagnostic(line, "liquid-error", message);
    }
    if name.starts_with("forloop.") {
        return diagnostic(
            line,
            "liquid-error",
            "Use loop instead of forloop in MiniJinja.",
        );
    }
    if printed == "U" {
        let message = format!("Unknown placeholder \"{name}\".");
        return diagnostic(line, "unknown-placeholder", &message);
    }
    diagnostic(
        line,
        "blank-placeholder",
        &format!("Placeholder \"{name}\" is blank."),
    )
}

/// Turn an engine error into a message for people who write documents.
fn explain(source: &str, error: &Error) -> String {
    let line_number = error.line().unwrap_or(1).saturating_sub(1);
    let line = source.lines().nth(line_number).unwrap_or_default();
    if let Some(hint) = syntax::old_form_hint(line) {
        return hint;
    }
    let detail = error.detail().unwrap_or_default();
    let unsupported = [
        "unsupported",
        "cannot perform",
        "plain object",
        "impossible operation",
    ];
    if unsupported.iter().any(|word| detail.contains(word)) {
        return format!("{detail}. For decimal amounts use a frontmatter formula.");
    }
    if error.kind() == ErrorKind::UnknownFilter {
        let filter = line.split('|').next_back().unwrap_or_default();
        let mut words = filter.split(|c: char| !c.is_alphanumeric() && c != '_');
        let filter = words.find(|s| !s.is_empty()).unwrap_or_default();
        return format!("undefined filter: {filter}");
    }
    if error.kind() == ErrorKind::OutOfFuel {
        return "Template work limit exceeded.".into();
    }
    if detail.is_empty() {
        error.kind().to_string()
    } else {
        detail.to_owned()
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn check_template(source: &str, context: &str) -> Result<String, String> {
    let context = serde_json::from_str(context).map_err(|e| e.to_string())?;
    Ok(fill(source, &context).to_string())
}
