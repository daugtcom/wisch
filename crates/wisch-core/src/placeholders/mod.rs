//! Fill placeholders in a document body (docs/spec/markdown-and-variables.md).
//! Mirrors the retired TypeScript core, with MiniJinja instead of Liquid.
//!
//! The engine is sandboxed: no loaders, so no includes or imports; only the
//! filters in `filters.rs`; fuel bounds the work and memory; the output size
//! is bounded.
//!
//! Before rendering, every tag is checked (`syntax.rs`) and every `{{ … }}`
//! is rewritten to pass through two functions (`output.rs`): one checks the
//! fields the expression starts from, the other turns the result into the
//! printed text and records any problem. Inserted values are escaped so they
//! print as plain text. A blank or unknown placeholder prints as `⟨name⟩`
//! with a problem.
mod escape;
mod filters;
mod output;
mod scan;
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
const FUEL: u64 = 400_000;

/// Fill `source` with the data in `context`: `{data, profile, locale,
/// currency?}`. Returns `{markdown, diagnostics}`; on a template error the
/// source comes back unchanged with its problems.
pub fn fill(source: &str, context: &Value) -> Value {
    if source.encode_utf16().count() > TEMPLATE_LIMIT {
        let message = format!("Template is too large (maximum {TEMPLATE_LIMIT} characters).");
        return failed(source, &[(1, message)]);
    }
    let prepared = syntax::trim_tag_lines(source);
    let tags = scan::tags(&prepared);
    let mut fields = context["data"].as_object().cloned().unwrap_or_default();
    fields.insert("profile".into(), context["profile"].clone());
    let old = syntax::old_forms(&prepared, &tags, &Value::Object(fields));
    if !old.is_empty() {
        return failed(source, &old);
    }
    match render(&prepared, &tags, context) {
        Ok(result) => result,
        Err(error) => {
            let line = error.line().unwrap_or(1);
            failed(source, &[(line, explain(&error))])
        }
    }
}

fn failed(source: &str, problems: &[(usize, String)]) -> Value {
    let mut diagnostics: Vec<Value> = Vec::new();
    for (line, message) in problems {
        let problem = diagnostic("error", *line, "liquid-error", message);
        if !diagnostics.contains(&problem) {
            diagnostics.push(problem);
        }
    }
    json!({"markdown": source, "diagnostics": diagnostics})
}

fn diagnostic(severity: &str, line: usize, code: &str, message: &str) -> Value {
    json!({
        "severity": severity,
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
    Ok(env)
}

fn render(prepared: &str, tags: &[scan::Tag], context: &Value) -> Result<Value, Error> {
    let mut env = environment(context)?;
    // Compile the template as written first, so syntax errors name the
    // user's code and not the rewritten one.
    env.template_from_str(prepared)?;

    let (rewritten, outputs) = output::rewrite(prepared, tags);
    let report = output::register(&mut env, outputs);
    let mut data = BTreeMap::new();
    if let Some(fields) = context["data"].as_object() {
        for (key, value) in fields.iter().filter(|(k, _)| !output::is_reserved(k)) {
            data.insert(key.as_str(), to_template_value(value));
        }
    }
    data.insert("profile", to_template_value(&context["profile"]));
    let template = env.template_from_str(&rewritten)?;
    let (rendered, spans) = template.render_with_spans(data)?;

    // Every printed expression went through the output function, which
    // recorded its text. Escape values by their place in the output.
    let (printed, problems) = report.finish();
    let mut printed = printed.into_iter();
    let mut out = String::new();
    for span in spans {
        let text = &rendered[span.output_range()];
        if span.kind() == OutputSpanKind::Raw {
            out.push_str(text);
            continue;
        }
        match printed.next() {
            Some(entry) if entry.text == text && entry.escape => {
                out.push_str(&escape(text, at_line_start(&out)))
            }
            Some(entry) if entry.text == text => out.push_str(text),
            _ => {
                let message = "Template output could not be checked.";
                return Err(Error::new(ErrorKind::InvalidOperation, message));
            }
        }
        if out.len() > OUTPUT_LIMIT {
            return Err(Error::new(
                ErrorKind::InvalidOperation,
                "Output size limit exceeded.",
            ));
        }
    }
    Ok(json!({"markdown": out, "diagnostics": problems}))
}

fn at_line_start(out: &str) -> bool {
    let before = out.trim_end_matches([' ', '\t']);
    before.is_empty() || before.ends_with('\n')
}

/// Turn an engine error into a message for people who write documents.
fn explain(error: &Error) -> String {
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
    if error.kind() == ErrorKind::OutOfFuel {
        return "Template work limit exceeded.".into();
    }
    if detail.is_empty() {
        error.kind().to_string()
    } else {
        detail.to_owned()
    }
}
