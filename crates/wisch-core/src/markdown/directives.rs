//! Generic Markdown directives (`::pagebreak`, `::qr`, `:::signatures` … `:::`,
//! `:name[label]`), which the `markdown` crate does not parse.
//!
//! Before parsing, each block directive line is replaced by a token made of
//! private-use characters, so it reaches the tree as plain paragraph text at
//! the right place, also inside lists and quotes. The converter turns those
//! tokens back into directives. A token that ends up somewhere else, such as
//! inside a code block, prints as the original line.
use std::collections::BTreeMap;

/// The two private-use characters around a token. They are chosen per body
/// so that neither occurs in it; text can never pose as a token.
#[derive(Clone, Copy, Debug)]
pub struct Marks {
    start: char,
    end: char,
}

impl Marks {
    fn for_body(body: &str) -> Marks {
        let unused = |c: &char| !body.contains(*c);
        let mut free = ('\u{E000}'..='\u{F8FF}').filter(unused);
        match (free.next(), free.next()) {
            (Some(start), Some(end)) => Marks { start, end },
            // Only a body with all 6400 private-use characters gets here.
            _ => Marks {
                start: '\u{E000}',
                end: '\u{E001}',
            },
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    /// `::name[label]{attributes}`
    Leaf,
    /// `:::name[label]{attributes}`, with its number of colons.
    Open(usize),
    /// `:::` closing containers. Holds the number of colons while
    /// scanning, then how many open containers it closes.
    Close(usize),
}

#[derive(Clone, Debug)]
pub struct Directive {
    pub kind: Kind,
    pub name: String,
    pub label: Option<String>,
    pub attributes: BTreeMap<String, String>,
    /// 1-based line in the Markdown body.
    pub line: usize,
    /// The original text after the line's indentation and quote markers.
    pub original: String,
}

/// The body with directive lines replaced by tokens, and the directives.
pub struct Prepared {
    pub markdown: String,
    pub directives: Vec<Directive>,
    pub marks: Marks,
}

impl Prepared {
    /// A body that is used as it is, without directives.
    pub fn unchanged(body: &str) -> Prepared {
        Prepared {
            markdown: body.to_owned(),
            directives: Vec::new(),
            marks: Marks::for_body(body),
        }
    }
}

pub fn prepare(body: &str) -> Prepared {
    let marks = Marks::for_body(body);
    let mut markdown = String::with_capacity(body.len());
    let mut directives = Vec::new();
    // Colons of the open containers. A bare `:::` is only a closing fence
    // while a container is open; otherwise it stays text.
    let mut open: Vec<usize> = Vec::new();
    for (index, line) in body.split('\n').enumerate() {
        if index > 0 {
            markdown.push('\n');
        }
        let (prefix, rest) = split_prefix(line);
        let mut parsed = parse_line(rest.trim_end_matches('\r'), index + 1);
        let keep = parsed.as_mut().is_some_and(|d| match d.kind {
            Kind::Open(colons) => {
                open.push(colons);
                true
            }
            // Like micromark, the outermost container whose fence is not
            // longer closes first, together with everything inside it.
            Kind::Close(colons) => match open.iter().position(|opened| *opened <= colons) {
                Some(outermost) => {
                    d.kind = Kind::Close(open.len() - outermost);
                    open.truncate(outermost);
                    true
                }
                None => false,
            },
            Kind::Leaf => true,
        });
        match parsed.filter(|_| keep) {
            Some(directive) => {
                markdown.push_str(prefix);
                markdown.push_str(&token(directives.len(), marks));
                directives.push(directive);
            }
            None => markdown.push_str(line),
        }
    }
    Prepared {
        markdown,
        directives,
        marks,
    }
}

fn token(index: usize, marks: Marks) -> String {
    format!("{}{index}{}", marks.start, marks.end)
}

/// Indentation and blockquote markers before the content of a line.
fn split_prefix(line: &str) -> (&str, &str) {
    let rest = line.trim_start_matches([' ', '\t', '>']);
    (&line[..line.len() - rest.len()], rest)
}

/// The directive index when `text` is exactly one token.
pub fn token_index(text: &str, marks: Marks) -> Option<usize> {
    text.trim()
        .strip_prefix(marks.start)?
        .strip_suffix(marks.end)?
        .parse()
        .ok()
}

/// Put the original lines back in place of tokens.
pub fn restore(text: &str, directives: &[Directive], marks: Marks) -> String {
    if !text.contains(marks.start) {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find(marks.start) {
        out.push_str(&rest[..start]);
        let after = &rest[start..];
        let end = after.find(marks.end).map(|e| e + marks.end.len_utf8());
        let original = end
            .and_then(|e| token_index(&after[..e], marks))
            .and_then(|i| directives.get(i));
        match (end, original) {
            (Some(end), Some(directive)) => {
                out.push_str(&directive.original);
                rest = &after[end..];
            }
            _ => {
                out.push(marks.start);
                rest = &after[marks.start.len_utf8()..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn parse_line(text: &str, line: usize) -> Option<Directive> {
    let colons = text.bytes().take_while(|b| *b == b':').count();
    if colons < 2 {
        return None;
    }
    let after = &text[colons..];
    if colons >= 3 && after.trim().is_empty() {
        return Some(directive(
            Kind::Close(colons),
            String::new(),
            None,
            BTreeMap::new(),
            line,
            text,
        ));
    }
    let (name, rest) = parse_name(after)?;
    let (label, rest) = parse_label(rest)?;
    let (attributes, rest) = parse_attributes(rest)?;
    if !rest.trim().is_empty() {
        return None;
    }
    let kind = if colons == 2 {
        Kind::Leaf
    } else {
        Kind::Open(colons)
    };
    Some(directive(kind, name, label, attributes, line, text))
}

fn directive(
    kind: Kind,
    name: String,
    label: Option<String>,
    attributes: BTreeMap<String, String>,
    line: usize,
    text: &str,
) -> Directive {
    let original = text.to_owned();
    Directive {
        kind,
        name,
        label,
        attributes,
        line,
        original,
    }
}

fn is_name_char(c: char) -> bool {
    c.is_alphanumeric() || c == '-' || c == '_'
}

/// A name starts with a letter or digit, continues with letters, digits,
/// `-` and `_`, and does not end with `-` or `_`.
pub fn parse_name(text: &str) -> Option<(String, &str)> {
    let first = text.chars().next()?;
    if !first.is_alphanumeric() {
        return None;
    }
    let end = text.find(|c: char| !is_name_char(c)).unwrap_or(text.len());
    let name = &text[..end];
    if name.ends_with(['-', '_']) {
        return None;
    }
    Some((name.to_owned(), &text[end..]))
}

/// An optional `[label]` with balanced brackets.
fn parse_label(text: &str) -> Option<(Option<String>, &str)> {
    if !text.starts_with('[') {
        return Some((None, text));
    }
    let end = closing_bracket(text)?;
    Some((Some(text[1..end].to_owned()), &text[end + 1..]))
}

/// Byte index of the `]` that closes the `[` at the start of `text`.
pub fn closing_bracket(text: &str) -> Option<usize> {
    let mut depth = 0;
    let mut escaped = false;
    for (index, c) in text.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\\' => escaped = true,
            '[' => depth += 1,
            ']' => {
                depth -= 1;
                if depth == 0 {
                    return Some(index);
                }
            }
            _ => {}
        }
    }
    None
}

/// Optional `{#id .class key=value key="value" key='value' key}`.
/// Returns `None` when the braces are malformed, so the line stays text.
pub fn parse_attributes(text: &str) -> Option<(BTreeMap<String, String>, &str)> {
    let mut attributes = BTreeMap::new();
    let Some(mut rest) = text.strip_prefix('{') else {
        return Some((attributes, text));
    };
    loop {
        rest = rest.trim_start_matches([' ', '\t']);
        if let Some(after) = rest.strip_prefix('}') {
            return Some((attributes, after));
        }
        let (key, value, after) = parse_attribute(rest)?;
        if key == "class" {
            let classes = attributes.entry(key).or_insert_with(String::new);
            if !classes.is_empty() {
                classes.push(' ');
            }
            classes.push_str(&value);
        } else {
            attributes.insert(key, value);
        }
        rest = after;
    }
}

fn parse_attribute(text: &str) -> Option<(String, String, &str)> {
    let stops = |c: char| c.is_whitespace() || "\"'<=>`}#.".contains(c);
    if let Some(after) = text.strip_prefix(['#', '.']) {
        let end = after.find(stops).unwrap_or(after.len());
        if end == 0 {
            return None;
        }
        let key = if text.starts_with('#') { "id" } else { "class" };
        return Some((key.into(), decode_entities(&after[..end]), &after[end..]));
    }
    let end = text
        .find(|c: char| c.is_whitespace() || "\"'<=>`}".contains(c))
        .unwrap_or(text.len());
    let key = &text[..end];
    if key.is_empty() || !key.starts_with(|c: char| c.is_alphabetic() || c == '_' || c == ':') {
        return None;
    }
    let Some(after) = text[end..].trim_start().strip_prefix('=') else {
        return Some((key.into(), String::new(), &text[end..]));
    };
    let after = after.trim_start();
    let (value, rest) = match after.chars().next()? {
        quote @ ('"' | '\'') => {
            let close = after[1..].find(quote)? + 1;
            (&after[1..close], &after[close + 1..])
        }
        _ => {
            let end = after
                .find(|c: char| c.is_whitespace() || "\"'<=>`}".contains(c))
                .unwrap_or(after.len());
            if end == 0 {
                return None;
            }
            (&after[..end], &after[end..])
        }
    };
    Some((key.into(), decode_entities(value), rest))
}

/// The HTML character references that attribute values may use.
fn decode_entities(value: &str) -> String {
    if !value.contains('&') {
        return value.to_owned();
    }
    let mut out = String::new();
    let mut rest = value;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        let after = &rest[start..];
        let decoded = after
            .find(';')
            .and_then(|end| Some((entity(&after[1..end])?, end)));
        match decoded {
            Some((c, end)) => {
                out.push(c);
                rest = &after[end + 1..];
            }
            None => {
                out.push('&');
                rest = &after[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn entity(name: &str) -> Option<char> {
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some('\u{a0}'),
        _ => {
            let number = name.strip_prefix('#')?;
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => number.parse().ok()?,
            };
            char::from_u32(code)
        }
    }
}

/// Resolve backslash escapes in an attribute value: directive attributes are
/// not parsed as Markdown, but placeholders escape `&`, `*` and friends.
pub fn unescape_attribute(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\'
            && let Some(next) = chars.peek().copied()
            && next.is_ascii_punctuation()
        {
            out.push(next);
            chars.next();
            continue;
        }
        out.push(c);
    }
    out
}

/// A text directive `:name[` starting at byte `start` of `text`: returns
/// the name and the byte index where the label content starts.
pub fn text_directive(text: &str, start: usize) -> Option<(String, usize)> {
    let after = text[start..].strip_prefix(':')?;
    if text[..start].ends_with(':') {
        return None;
    }
    let (name, rest) = parse_name(after)?;
    if !rest.starts_with('[') {
        return None;
    }
    Some((name, text.len() - rest.len() + 1))
}
