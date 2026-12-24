//! Template syntax details around MiniJinja: which lines vanish, and clear
//! messages for the Liquid forms used before.
use super::scan::{Kind, Tag, Token, TokenKind, tokens};
use serde_json::Value;
use std::collections::BTreeMap;

/// Tags that vanish together with their line when they stand alone on it.
const LINE_TAGS: [&str; 18] = [
    "for",
    "endfor",
    "if",
    "elif",
    "else",
    "endif",
    "set",
    "endset",
    "with",
    "endwith",
    "break",
    "continue",
    "filter",
    "endfilter",
    "unless",
    "endunless",
    "elsif",
    "assign",
];

/// Remove lines that contain only one block tag, like the TypeScript core,
/// so loops over table rows leave no blank lines. Inline tags keep the line
/// break that follows them. Raw blocks stay untouched.
///
/// The removed line break moves into a template comment, so line numbers in
/// problems stay the same.
pub fn trim_tag_lines(source: &str) -> String {
    let lines: Vec<&str> = source.split('\n').collect();
    let mut out = String::with_capacity(source.len() + 16);
    let mut in_raw = false;
    let mut close_comment = false;
    for (index, line) in lines.iter().enumerate() {
        if index > 0 {
            out.push('\n');
        }
        if close_comment {
            out.push_str("##}");
            close_comment = false;
        }
        let tag = standalone_tag(line);
        match tag.map(tag_name) {
            Some("raw") => in_raw = true,
            Some("endraw") => in_raw = false,
            _ => {}
        }
        let is_last = index + 1 == lines.len();
        match tag {
            Some(tag) if !in_raw && !is_last && LINE_TAGS.contains(&tag_name(tag)) => {
                out.push_str(tag);
                out.push_str("{##");
                close_comment = true;
            }
            _ => out.push_str(line),
        }
    }
    out
}

/// The tag when the line holds nothing else but spaces.
fn standalone_tag(line: &str) -> Option<&str> {
    let trimmed = line.trim_end_matches('\r').trim_matches([' ', '\t']);
    let inner = trimmed.strip_prefix("{%")?.strip_suffix("%}")?;
    if inner.contains("%}") || inner.trim_end().ends_with('-') {
        return None;
    }
    Some(trimmed)
}

fn tag_name(tag: &str) -> &str {
    let inner = tag.trim_start_matches("{%").trim_start_matches(['-', '+']);
    inner.split_whitespace().next().unwrap_or_default()
}

/// The filters a template may use.
pub const FILTERS: [&str; 11] = [
    "upper", "lower", "trim", "length", "join", "first", "last", "default", "money", "number",
    "date",
];

/// Problems for Liquid forms and unsupported tags, as `(line, message)`.
/// Only code inside tags counts, never plain text, string literals or raw
/// blocks. `data` holds the document fields and `profile`; it tells a field
/// that happens to be called `size` from the Liquid `items.size`.
pub fn old_forms(source: &str, tags: &[Tag], data: &Value) -> Vec<(usize, String)> {
    let mut problems = Vec::new();
    // The first item of the list each loop variable walks over, if known.
    let mut loops: BTreeMap<String, Value> = BTreeMap::new();
    for tag in tags {
        let tokens = tokens(&source[tag.code.clone()]);
        if tag.kind == Kind::Statement {
            if let Some(message) = statement_problem(&tokens) {
                problems.push((tag.line, message));
            }
            remember_loop(&tokens, data, &mut loops);
        }
        for message in code_problems(&tokens, data, &loops) {
            problems.push((tag.line, message));
        }
    }
    problems
}

fn statement_problem(tokens: &[Token]) -> Option<String> {
    let name = tokens.first().filter(|t| t.kind == TokenKind::Name)?.text;
    let message = match name {
        "unless" | "endunless" => "Use if not instead of unless in MiniJinja.".to_owned(),
        "elsif" => "Use elif instead of elsif in MiniJinja.".to_owned(),
        "assign" => "Use set instead of assign in MiniJinja.".to_owned(),
        "capture" | "endcapture" => {
            "Capturing text is not supported; use {% set x = … %} instead of capture.".to_owned()
        }
        "case" | "when" | "endcase" => {
            "Use if and elif instead of case and when in MiniJinja.".to_owned()
        }
        "comment" | "endcomment" => {
            "Use {## … ##} instead of {% comment %} in Wisch templates.".to_owned()
        }
        "echo" => "Use {{ … }} instead of {% echo %} in MiniJinja.".to_owned(),
        "liquid" => "Write each tag as {% … %} instead of using {% liquid %}.".to_owned(),
        "increment" | "decrement" | "cycle" | "tablerow" | "endtablerow" | "ifchanged" => {
            format!("Tag \"{name}\" from Liquid is not supported in Wisch templates.")
        }
        "include" | "render" | "layout" | "import" | "from" | "extends" | "block" | "macro"
        | "call" => format!("Tag \"{name}\" is not allowed in Wisch templates."),
        // `{% set x %}…{% endset %}` captures output, which would hide
        // placeholder problems.
        "set" if !tokens.iter().any(|t| t.is("=")) => {
            "Block set is not supported; use {% set x = … %} on one line.".to_owned()
        }
        "filter" => {
            "Filter blocks are not supported; apply the filter inside each {{ … }}.".to_owned()
        }
        "for" => {
            let option = tokens.iter().enumerate().skip(3).find(|(i, t)| {
                t.is("reversed")
                    || (t.is("limit") || t.is("offset"))
                        && tokens.get(i + 1).is_some_and(|n| n.is(":"))
            });
            let (_, word) = option?;
            format!(
                "The Liquid loop option {} is not supported in MiniJinja; loop over the list as it is.",
                word.text
            )
        }
        _ => return None,
    };
    Some(message)
}

/// After `{% for x in list %}`, remember the first item of `list` as `x`.
fn remember_loop(tokens: &[Token], data: &Value, loops: &mut BTreeMap<String, Value>) {
    let [first, variable, keyword, rest @ ..] = tokens else {
        return;
    };
    if !first.is("for") || variable.kind != TokenKind::Name || !keyword.is("in") {
        return;
    }
    let path = path_from(rest);
    let item = resolve(&path, data, loops)
        .and_then(|list| list.get(0))
        .cloned();
    match item {
        Some(item) => loops.insert(variable.text.to_owned(), item),
        None => loops.remove(variable.text),
    };
}

/// The names of a dotted path at the start of `tokens`.
fn path_from<'a>(tokens: &[Token<'a>]) -> Vec<&'a str> {
    let mut path = Vec::new();
    for (i, token) in tokens.iter().enumerate() {
        let expect_name = i % 2 == 0;
        match (expect_name, token.kind) {
            (true, TokenKind::Name) => path.push(token.text),
            (false, _) if token.is(".") => {}
            _ => break,
        }
    }
    path
}

fn resolve<'v>(
    path: &[&str],
    data: &'v Value,
    loops: &'v BTreeMap<String, Value>,
) -> Option<&'v Value> {
    let (root, rest) = path.split_first()?;
    let mut value = loops.get(*root).or_else(|| data.get(*root))?;
    for name in rest {
        value = value.get(*name)?;
    }
    Some(value)
}

fn code_problems(tokens: &[Token], data: &Value, loops: &BTreeMap<String, Value>) -> Vec<String> {
    let mut problems = Vec::new();
    for (i, token) in tokens.iter().enumerate() {
        let before = i.checked_sub(1).and_then(|p| tokens.get(p));
        let after = tokens.get(i + 1);
        let after_dot = before.is_some_and(|t| t.is("."));
        let is_name = token.kind == TokenKind::Name && !after_dot;
        if token.is("..") {
            problems.push(
                "Use range(start, exclusive_end) instead of (start..end) in MiniJinja.".to_owned(),
            );
        } else if is_name && token.text == "forloop" {
            let field = tokens
                .get(i + 2)
                .filter(|_| after.is_some_and(|t| t.is(".")));
            problems.push(match field {
                Some(field) => format!(
                    "Use loop.{0} instead of forloop.{0} in MiniJinja.",
                    field.text
                ),
                None => "Use loop instead of forloop in MiniJinja.".to_owned(),
            });
        } else if is_name
            && matches!(token.text, "empty" | "blank" | "nil")
            && data.get(token.text).is_none()
            && !after.is_some_and(|t| t.is("("))
        {
            problems.push(if token.text == "nil" {
                "Use none instead of nil in MiniJinja.".to_owned()
            } else {
                format!(
                    "Liquid's {} does not exist in MiniJinja; write \"not x\" to test for empty text or an empty list.",
                    token.text
                )
            });
        } else if is_name && token.text == "contains" && !before.is_some_and(|t| t.is("|")) {
            problems.push("Use \"b in a\" instead of \"a contains b\" in MiniJinja.".to_owned());
        } else if token.is("|")
            && let Some(filter) = after.filter(|t| t.kind == TokenKind::Name)
        {
            problems.extend(filter_problem(filter.text, tokens.get(i + 2)));
        } else if token.is(".")
            && let Some(field) = after.filter(|t| matches!(t.text, "size" | "first" | "last"))
        {
            problems.extend(list_field_problem(&tokens[..i], field.text, data, loops));
        }
    }
    problems
}

fn filter_problem(filter: &str, next: Option<&Token>) -> Option<String> {
    if next.is_some_and(|t| t.is(":")) {
        return Some("Use parentheses for MiniJinja filter arguments, for example money(\"USD\") instead of money: \"USD\".".to_owned());
    }
    let new = match filter {
        "upcase" => "upper",
        "downcase" => "lower",
        "size" => "length",
        "strip" => "trim",
        "append" | "prepend" => "~ to join text",
        "plus" | "minus" | "times" | "divided_by" | "modulo" | "round" => "a frontmatter formula",
        _ if FILTERS.contains(&filter) => return None,
        _ => return Some(format!("undefined filter: {filter}")),
    };
    Some(format!("Use {new} instead of {filter} in MiniJinja."))
}

/// `items.size`, `items.first` and `items.last` on a list (or `.size` on
/// text) are Liquid; in MiniJinja they are silently undefined.
fn list_field_problem(
    before: &[Token],
    field: &str,
    data: &Value,
    loops: &BTreeMap<String, Value>,
) -> Option<String> {
    // Walk back over `name.name.name` to find the path before the dot.
    let start = before
        .iter()
        .rev()
        .enumerate()
        .take_while(|(i, t)| {
            if i % 2 == 0 {
                t.kind == TokenKind::Name
            } else {
                t.is(".")
            }
        })
        .count();
    let start = before.len() - start;
    let tail = &before[start..];
    let tail = if tail.first().is_some_and(|t| t.is(".")) {
        &tail[1..]
    } else {
        tail
    };
    let path = path_from(tail);
    let base = resolve(&path, data, loops)?;
    let is_list = base.is_array() || base.is_string() && field == "size";
    if !is_list {
        return None;
    }
    let name = path.join(".");
    let new = if field == "size" { "length" } else { field };
    Some(format!(
        "Use {name} | {new} instead of {name}.{field} in MiniJinja."
    ))
}
