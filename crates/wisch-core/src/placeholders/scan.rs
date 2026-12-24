//! Find the template tags in a document body, so Wisch can check and adjust
//! them before MiniJinja runs. Plain text, raw blocks and comments are
//! skipped, and inside a tag string literals are kept apart from the code.
use std::ops::Range;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    /// `{{ … }}`
    Output,
    /// `{% … %}`
    Statement,
}

#[derive(Debug)]
pub struct Tag {
    pub kind: Kind,
    /// Byte range of the code between the delimiters, without the `-` or `+`
    /// whitespace markers.
    pub code: Range<usize>,
    /// 1-based line where the tag starts.
    pub line: usize,
}

/// All tags in `source`, in order. An unclosed tag ends the scan; MiniJinja
/// reports it.
pub fn tags(source: &str) -> Vec<Tag> {
    let mut found = Vec::new();
    let mut at = 0;
    while let Some(offset) = source[at..].find('{') {
        let start = at + offset;
        let rest = &source[start..];
        if rest.starts_with("{##") {
            match rest.find("##}") {
                Some(end) => at = start + end + 3,
                None => break,
            }
            continue;
        }
        let kind = if rest.starts_with("{{") {
            Kind::Output
        } else if rest.starts_with("{%") {
            Kind::Statement
        } else {
            at = start + 1;
            continue;
        };
        let Some((code, end)) = tag_code(source, start + 2, kind) else {
            break;
        };
        let line = source[..start].matches('\n').count() + 1;
        let is_raw = kind == Kind::Statement && source[code.clone()].trim() == "raw";
        found.push(Tag { kind, code, line });
        at = end;
        if is_raw {
            match end_of_raw(source, at) {
                Some(after) => at = after,
                None => break,
            }
        }
    }
    found
}

/// The code range of a tag whose delimiter ends at `from`, and the offset
/// after its closing delimiter.
fn tag_code(source: &str, from: usize, kind: Kind) -> Option<(Range<usize>, usize)> {
    let bytes = source.as_bytes();
    let mut start = from;
    if matches!(bytes.get(start), Some(b'-' | b'+')) {
        start += 1;
    }
    let close = if kind == Kind::Output { b'}' } else { b'%' };
    let mut quote = None;
    let mut depth = 0usize;
    let mut i = start;
    while i < bytes.len() {
        let b = bytes[i];
        match quote {
            Some(q) => {
                if b == b'\\' {
                    i += 1;
                } else if b == q {
                    quote = None;
                }
            }
            None => match b {
                b'"' | b'\'' => quote = Some(b),
                b'{' => depth += 1,
                b'}' if depth > 0 => depth -= 1,
                _ if b == close && depth == 0 && bytes.get(i + 1) == Some(&b'}') => {
                    let mut end = i;
                    if end > start && matches!(bytes[end - 1], b'-' | b'+') {
                        end -= 1;
                    }
                    return Some((start..end, i + 2));
                }
                _ => {}
            },
        }
        i += 1;
    }
    None
}

/// The offset after the `{% endraw %}` that closes a raw block.
fn end_of_raw(source: &str, from: usize) -> Option<usize> {
    let mut at = from;
    while let Some(offset) = source[at..].find("{%") {
        let start = at + offset;
        let (code, end) = tag_code(source, start + 2, Kind::Statement)?;
        if source[code].trim() == "endraw" {
            return Some(end);
        }
        at = start + 2;
    }
    None
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TokenKind {
    Name,
    Text,
    Number,
    Symbol,
}

#[derive(Debug)]
pub struct Token<'a> {
    pub kind: TokenKind,
    pub text: &'a str,
}

impl Token<'_> {
    pub fn is(&self, text: &str) -> bool {
        self.kind != TokenKind::Text && self.text == text
    }
}

/// The tokens of the code inside a tag. Text tokens keep their quotes.
pub fn tokens(code: &str) -> Vec<Token<'_>> {
    let bytes = code.as_bytes();
    let mut found = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        let start = i;
        let kind = if b.is_ascii_whitespace() {
            i += 1;
            continue;
        } else if b.is_ascii_alphabetic() || b == b'_' {
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            TokenKind::Name
        } else if b.is_ascii_digit() {
            while i < bytes.len() && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if bytes.get(i) == Some(&b'.') && bytes.get(i + 1).is_some_and(u8::is_ascii_digit) {
                i += 1;
                while i < bytes.len() && bytes[i].is_ascii_digit() {
                    i += 1;
                }
            }
            TokenKind::Number
        } else if b == b'"' || b == b'\'' {
            i += 1;
            while i < bytes.len() && bytes[i] != b {
                i += if bytes[i] == b'\\' { 2 } else { 1 };
            }
            i = (i + 1).min(bytes.len());
            TokenKind::Text
        } else {
            let pair = code.get(i..i + 2).unwrap_or_default();
            let doubled = ["==", "!=", "<=", ">=", "//", "**", ".."];
            i += if doubled.contains(&pair) {
                2
            } else {
                code[i..].chars().next().map_or(1, char::len_utf8)
            };
            TokenKind::Symbol
        };
        found.push(Token {
            kind,
            text: &code[start..i],
        });
    }
    found
}
