//! Escaping Markdown text for Typst markup.

/// Characters that always mean something in Typst markup. `//` and `/*`
/// start comments, so `/` is escaped too.
const ALWAYS_ESCAPED: &str = "\\#$*_`<>@[]~/";

/// Escape text so Typst prints it literally. `at_line_start` tells whether
/// the first line begins a Typst line; later lines always do.
pub fn escape_text(value: &str, at_line_start: bool) -> String {
    let value = value.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<String> = value
        .split('\n')
        .enumerate()
        .map(|(index, line)| escape_segment(line, index > 0 || at_line_start))
        .collect();
    lines.join("\n")
}

fn escape_segment(text: &str, at_line_start: bool) -> String {
    let chars: Vec<char> = text.chars().collect();
    // `1.` at a line start would become a numbered list item.
    let digits = chars.iter().take_while(|c| c.is_ascii_digit()).count();
    let enum_dot =
        (at_line_start && digits > 0 && chars.get(digits) == Some(&'.')).then_some(digits);
    let mut out = String::with_capacity(text.len());
    for (index, &c) in chars.iter().enumerate() {
        let next = chars.get(index + 1).copied();
        if ALWAYS_ESCAPED.contains(c)
            || at_line_start && index == 0 && "=-+/".contains(c)
            || enum_dot == Some(index)
        {
            out.push('\\');
            out.push(c);
        } else if c == '-' && next == Some('-') {
            // `--` and `---` would become en and em dashes.
            out.push_str("-\\");
        } else if c == '.' && next == Some('.') && chars.get(index + 2) == Some(&'.') {
            // `...` would become an ellipsis.
            out.push_str(".\\");
        } else {
            out.push(c);
        }
    }
    out
}

/// A Typst string literal.
pub fn string(value: &str) -> String {
    let escaped = value
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\r', "\\r")
        .replace('\n', "\\n")
        .replace('\t', "\\t");
    format!("\"{escaped}\"")
}

pub fn raw_inline(value: &str) -> String {
    let normalized = value.replace("\r\n", "\n").replace('\r', "\n");
    if !normalized.contains('`') && !normalized.contains('\n') {
        return format!("`{normalized}`");
    }
    format!("#raw({})", string(&normalized))
}

/// A fenced raw block whose fence is longer than any backtick run inside.
pub fn raw_block(value: &str, lang: &str) -> String {
    let value = value.replace("\r\n", "\n").replace('\r', "\n");
    let mut longest = 0;
    let mut run = 0;
    for c in value.chars() {
        run = if c == '`' { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    let fence = "`".repeat((longest + 1).max(3));
    let trailing = if value.ends_with('\n') { "" } else { "\n" };
    format!("{fence}{}\n{value}{trailing}{fence}", lang.trim())
}
