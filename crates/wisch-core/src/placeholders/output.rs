//! Printed expressions. Each `{{ code }}` is rewritten to
//!
//! ```text
//! {{ __wisch_show(n, (code) if __wisch_check(n, root, path, …) else none) }}
//! ```
//!
//! `__wisch_check` looks at the fields the expression starts from, before
//! any filter or operator can hide that they are blank or unknown.
//! `__wisch_show` turns the result into the printed text, or into the
//! `⟨name⟩` marker, and records any problem outside the text.
use super::scan::{Kind, Tag, Token, TokenKind, tokens};
use super::{diagnostic, filters};
use minijinja::{
    Environment, Value as Jinja,
    value::{Rest, ValueKind},
};
use serde_json::Value;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

const SHOW: &str = "__wisch_show";
const CHECK: &str = "__wisch_check";

/// Data fields with this prefix are left out so they cannot hide the
/// functions above.
pub fn is_reserved(name: &str) -> bool {
    name.starts_with("__wisch")
}

/// What Wisch knows about one `{{ … }}` before rendering.
#[derive(Debug)]
pub struct Expression {
    line: usize,
    /// The name in the marker: the code before the first filter.
    marker: String,
    /// The field paths the expression starts from, as written.
    paths: Vec<String>,
    /// `| default(…)` covers blank and missing fields.
    has_default: bool,
}

/// The text one expression printed, and whether it is a value to escape
/// (a marker is not).
pub struct Printed {
    pub text: String,
    pub escape: bool,
}

#[derive(Default)]
struct State {
    expressions: Vec<Expression>,
    printed: Vec<Printed>,
    problems: Vec<Value>,
    /// Set by the check, read by the next show.
    check_failed: bool,
}

impl State {
    fn add(&mut self, severity: &str, line: usize, code: &str, message: &str) {
        let problem = diagnostic(severity, line, code, message);
        if !self.problems.contains(&problem) {
            self.problems.push(problem);
        }
    }
}

pub struct Report(Mutex<State>);

impl Report {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The printed texts in output order, and the problems.
    pub fn finish(&self) -> (Vec<Printed>, Vec<Value>) {
        let mut state = self.lock();
        (
            std::mem::take(&mut state.printed),
            std::mem::take(&mut state.problems),
        )
    }
}

/// Rewrite every `{{ … }}` in `source` as described at the top.
pub fn rewrite(source: &str, tags: &[Tag]) -> (String, Vec<Expression>) {
    let mut out = String::with_capacity(source.len() * 2);
    let mut expressions = Vec::new();
    let mut copied = 0;
    for tag in tags.iter().filter(|t| t.kind == Kind::Output) {
        let code = &source[tag.code.clone()];
        let tokens = tokens(code);
        let paths = starting_paths(&tokens);
        let n = expressions.len();
        out.push_str(&source[copied..tag.code.start]);
        if paths.is_empty() {
            out.push_str(&format!(" {SHOW}({n}, ({code})) "));
        } else {
            let pairs: Vec<String> = paths
                .iter()
                .map(|(root, path)| format!("{root}, {path}"))
                .collect();
            let check = format!("{CHECK}({n}, {})", pairs.join(", "));
            out.push_str(&format!(" {SHOW}({n}, ({code}) if {check} else none) "));
        }
        copied = tag.code.end;
        expressions.push(Expression {
            line: tag.line,
            marker: marker_name(code),
            paths: paths.into_iter().map(|(_, path)| path).collect(),
            has_default: tokens
                .windows(2)
                .any(|pair| pair[0].is("|") && pair[1].is("default")),
        });
    }
    out.push_str(&source[copied..]);
    (out, expressions)
}

/// The path before the first filter, as shown in the marker. List indexes
/// are written with dots, `items.5.n`, like the field paths elsewhere.
fn marker_name(expression: &str) -> String {
    let name = expression.split('|').next().unwrap_or(expression);
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    dotted_indexes(&name)
}

/// `items[5].n` → `items.5.n`; other brackets stay.
fn dotted_indexes(name: &str) -> String {
    let mut out = String::new();
    let mut rest = name;
    while let Some(open) = rest.find('[') {
        let after = &rest[open + 1..];
        let digits = after.len() - after.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        if digits > 0 && after[digits..].starts_with(']') {
            out.push_str(&rest[..open]);
            out.push('.');
            out.push_str(&after[..digits]);
            rest = &after[digits + 1..];
        } else {
            out.push_str(&rest[..=open]);
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

const KEYWORDS: [&str; 13] = [
    "and", "or", "not", "if", "else", "in", "is", "true", "false", "none", "True", "False", "None",
];

/// The fields an expression reads directly, as `(root, path)`: not filter
/// or function names, not filter arguments, and not the condition of an
/// inline `if`.
fn starting_paths(tokens: &[Token]) -> Vec<(String, String)> {
    let mut paths = Vec::new();
    // For each open bracket: is it the argument list of a call?
    let mut calls: Vec<bool> = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let token = &tokens[i];
        let before = i.checked_sub(1).and_then(|p| tokens.get(p));
        let in_call = calls.contains(&true);
        if token.is("(") || token.is("[") || token.is("{") {
            let follows_value =
                before.is_some_and(|t| t.kind == TokenKind::Name || t.is(")") || t.is("]"));
            calls.push(token.is("(") && follows_value);
        } else if token.is(")") || token.is("]") || token.is("}") {
            calls.pop();
        } else if token.is("if") && !in_call && calls.is_empty() {
            break;
        } else if token.kind == TokenKind::Name
            && !in_call
            && !KEYWORDS.contains(&token.text)
            && !before.is_some_and(|t| t.is(".") || t.is("|") || t.is("is"))
            && !tokens.get(i + 1).is_some_and(|t| t.is("("))
        {
            let (path, end) = path_at(tokens, i);
            let entry = (token.text.to_owned(), path);
            if !paths.contains(&entry) {
                paths.push(entry);
            }
            i = end;
            continue;
        }
        i += 1;
    }
    paths
}

/// The path that starts at `tokens[start]`: names joined by `.`, and
/// subscripts with a literal such as `[0]` or `["key"]`. Returns the text
/// and the index after it.
fn path_at(tokens: &[Token], start: usize) -> (String, usize) {
    let mut text = tokens[start].text.to_owned();
    let mut i = start + 1;
    loop {
        let next = |k: usize| tokens.get(i + k);
        let method_call = next(2).is_some_and(|t| t.is("("));
        if next(0).is_some_and(|t| t.is("."))
            && next(1).is_some_and(|t| t.kind == TokenKind::Name)
            && !method_call
        {
            text.push('.');
            text.push_str(next(1).map_or("", |t| t.text));
            i += 2;
        } else if next(0).is_some_and(|t| t.is("["))
            && next(1).is_some_and(|t| matches!(t.kind, TokenKind::Number | TokenKind::Text))
            && next(2).is_some_and(|t| t.is("]"))
        {
            text.push('[');
            text.push_str(next(1).map_or("", |t| t.text));
            text.push(']');
            i += 3;
        } else {
            return (text, i);
        }
    }
}

/// Add the two functions to `env`, sharing one report.
pub fn register(env: &mut Environment<'static>, expressions: Vec<Expression>) -> Arc<Report> {
    let report = Arc::new(Report(Mutex::new(State {
        expressions,
        ..State::default()
    })));
    let checks = Arc::clone(&report);
    env.add_function(CHECK, move |n: usize, pairs: Rest<Jinja>| {
        check(&mut checks.lock(), n, &pairs)
    });
    let shows = Arc::clone(&report);
    env.add_function(SHOW, move |n: usize, value: Jinja| {
        Jinja::from(show(&mut shows.lock(), n, &value))
    });
    report
}

/// Report unknown and blank starting fields. False means: print the marker.
fn check(state: &mut State, n: usize, pairs: &[Jinja]) -> bool {
    let Some(expression) = state.expressions.get(n) else {
        return false;
    };
    let (line, has_default) = (expression.line, expression.has_default);
    let mut issues = Vec::new();
    for (pair, name) in pairs.chunks(2).zip(&expression.paths) {
        let root = &pair[0];
        let value = pair.get(1).cloned().unwrap_or_default();
        let unknown = format!("Unknown placeholder \"{name}\".");
        if root.is_undefined() {
            // A typo in the first name stays visible even with a default.
            if has_default {
                let message = format!("Unknown placeholder \"{name}\"; the default is used.");
                issues.push(("warning", "unknown-placeholder", message));
            } else {
                issues.push(("error", "unknown-placeholder", unknown));
            }
        } else if has_default {
            continue;
        } else if value.is_undefined() {
            issues.push(("error", "unknown-placeholder", unknown));
        } else if filters::is_blank(&value) {
            let message = format!("Placeholder \"{name}\" is blank.");
            issues.push(("error", "blank-placeholder", message));
        }
    }
    let ok = issues.iter().all(|(severity, _, _)| *severity != "error");
    for (severity, code, message) in issues {
        state.add(severity, line, code, &message);
    }
    state.check_failed = !ok;
    ok
}

/// The text printed for one expression result.
fn show(state: &mut State, n: usize, value: &Jinja) -> String {
    let Some(expression) = state.expressions.get(n) else {
        return String::new();
    };
    let (line, name, has_default) = (
        expression.line,
        expression.marker.clone(),
        expression.has_default,
    );
    let marker = format!("⟨{name}⟩");
    let check_failed = std::mem::take(&mut state.check_failed);
    let mut problem = |code: &str, message: String| {
        state.add("error", line, code, &message);
        Printed {
            text: marker.clone(),
            escape: false,
        }
    };
    let printed = if check_failed {
        Printed {
            text: marker.clone(),
            escape: false,
        }
    } else if let Some(message) = filters::failure(value) {
        problem("liquid-error", message)
    } else if value.is_undefined() {
        problem(
            "unknown-placeholder",
            format!("Unknown placeholder \"{name}\"."),
        )
    } else if filters::is_blank(value) && !has_default {
        problem(
            "blank-placeholder",
            format!("Placeholder \"{name}\" is blank."),
        )
    } else if filters::is_blank(value) {
        Printed {
            text: String::new(),
            escape: true,
        }
    } else if value.kind() == ValueKind::Bool {
        Printed {
            text: value.is_true().to_string(),
            escape: true,
        }
    } else if matches!(value.kind(), ValueKind::Seq | ValueKind::Iterable) {
        problem(
            "liquid-error",
            format!(
                "Placeholder \"{name}\" is a list; print one item such as {name}[0], or join the items with | join(\", \")."
            ),
        )
    } else if value.kind() == ValueKind::Map {
        problem(
            "liquid-error",
            format!(
                "Placeholder \"{name}\" holds several fields; print one of them, such as {name}.name."
            ),
        )
    } else {
        Printed {
            text: value.to_string(),
            escape: true,
        }
    };
    let text = printed.text.clone();
    if !text.is_empty() {
        state.printed.push(printed);
    }
    text
}
