//! Escape inserted values so the following Markdown parse prints them as
//! plain text. Mirrors src/core/placeholders/escape.ts.

/// Characters that are meaningful anywhere in a Markdown line.
const ALWAYS_ESCAPED: &str = "\\`*_[]{}()#!|<>~&@";

/// Escape `value`. `at_line_start` tells whether the first line of the value
/// begins a Markdown line; later lines always do.
pub fn escape(value: &str, at_line_start: bool) -> String {
    let value = value.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<String> = value
        .split('\n')
        .enumerate()
        .map(|(index, line)| escape_line(line, index > 0 || at_line_start))
        .collect();
    lines.join("\n")
}

fn escape_line(line: &str, at_line_start: bool) -> String {
    if !at_line_start {
        return escape_always(line, 0, None);
    }
    let rest = line.trim_start_matches([' ', '\t']);
    if rest.is_empty() {
        return line.to_owned();
    }
    let indent = &line[..line.len() - rest.len()];
    // Four spaces or a tab would start an indented code block.
    let mut out = if indent.len() >= 4 || indent.contains('\t') {
        indent.replace(' ', "&#32;").replace('\t', "&#9;")
    } else {
        indent.to_owned()
    };
    let first = if starts_block(rest) { Some(0) } else { None };
    out.push_str(&escape_always(rest, ordered_marker(rest), first));
    out
}

/// Escape the always-meaningful characters, plus the byte positions `extra`
/// and `first` that would otherwise start block syntax.
fn escape_always(text: &str, extra: usize, first: Option<usize>) -> String {
    let mut out = String::with_capacity(text.len());
    for (index, c) in text.char_indices() {
        let marker = extra > 0 && index == extra || first == Some(index);
        if ALWAYS_ESCAPED.contains(c) || marker {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Directives (`::pagebreak`), setext underlines (`===`), list markers
/// (`- item`, `+ item`) and thematic breaks (`---`).
fn starts_block(rest: &str) -> bool {
    let trailing = rest.trim_end_matches([' ', '\t']);
    let list_marker = rest
        .strip_prefix(['-', '+'])
        .is_some_and(|tail| tail.is_empty() || tail.starts_with([' ', '\t']));
    rest.starts_with(':')
        || trailing.bytes().all(|b| b == b'=')
        || trailing.bytes().all(|b| b == b'-')
        || list_marker
}

/// Byte position of the `.` or `)` in an ordered list marker such as
/// `1. item`, or 0 when there is none.
fn ordered_marker(rest: &str) -> usize {
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    if !(1..=9).contains(&digits) {
        return 0;
    }
    let after = &rest[digits..];
    let Some(tail) = after.strip_prefix(['.', ')']) else {
        return 0;
    };
    if tail.is_empty() || tail.starts_with([' ', '\t']) {
        digits
    } else {
        0
    }
}
