//! Replace one top-level string value in a JSON file without touching any
//! other byte, for renaming references in `wisch.json`. Mirrors
//! `replaceJsonStringField` in the retired TypeScript core
use serde_json::Value;

/// `text` with `field`'s value changed from `old` to `new`, or `None` when
/// the file is not a JSON object whose `field` is `old`.
pub fn replace_string_field(text: &str, field: &str, old: &str, new: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(text).ok()?;
    if parsed.get(field)? != old {
        return None;
    }
    let mut spans: Vec<Span> = top_level_strings(text)
        .into_iter()
        .filter(|(key, value)| key == field && value.value == old)
        .map(|(_, value)| value)
        .collect();
    if spans.is_empty() {
        return None;
    }
    spans.sort_by_key(|span| std::cmp::Reverse(span.start));
    let replacement = serde_json::to_string(new).ok()?;
    let mut out = text.to_owned();
    for span in spans {
        out.replace_range(span.start..span.end, &replacement);
    }
    Some(out)
}

/// A JSON string literal: its bytes and decoded value.
struct Span {
    start: usize,
    end: usize,
    value: String,
}

fn string_at(text: &str, start: usize) -> Option<Span> {
    let bytes = text.as_bytes();
    if bytes.get(start) != Some(&b'"') {
        return None;
    }
    let mut i = start + 1;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => i += 2,
            b'"' => {
                let end = i + 1;
                let value: String = serde_json::from_str(&text[start..end]).ok()?;
                return Some(Span { start, end, value });
            }
            _ => i += 1,
        }
    }
    None
}

/// Skip a non-string value up to the `,` or `}` that ends it.
fn skip_value(text: &str, start: usize) -> usize {
    let bytes = text.as_bytes();
    let mut depth = 0;
    let mut i = start;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => match string_at(text, i) {
                Some(span) => {
                    i = span.end;
                    continue;
                }
                None => return bytes.len(),
            },
            b'{' | b'[' => depth += 1,
            b'}' | b']' if depth == 0 => return i,
            b'}' | b']' => depth -= 1,
            b',' if depth == 0 => return i,
            _ => {}
        }
        i += 1;
    }
    i
}

fn skip_space(text: &str, mut i: usize) -> usize {
    while text
        .as_bytes()
        .get(i)
        .is_some_and(|b| b.is_ascii_whitespace())
    {
        i += 1;
    }
    i
}

/// Every top-level field whose value is a string, with the value's span.
fn top_level_strings(text: &str) -> Vec<(String, Span)> {
    let bytes = text.as_bytes();
    let mut found = Vec::new();
    let mut i = skip_space(text, 0);
    if bytes.get(i) != Some(&b'{') {
        return found;
    }
    i = skip_space(text, i + 1);
    while i < bytes.len() && bytes[i] != b'}' {
        let Some(key) = string_at(text, i) else {
            break;
        };
        i = skip_space(text, key.end);
        if bytes.get(i) != Some(&b':') {
            break;
        }
        i = skip_space(text, i + 1);
        if bytes.get(i) == Some(&b'"') {
            let Some(value) = string_at(text, i) else {
                break;
            };
            i = value.end;
            found.push((key.value, value));
        } else {
            i = skip_value(text, i);
        }
        i = skip_space(text, i);
        if bytes.get(i) != Some(&b',') {
            break;
        }
        i = skip_space(text, i + 1);
    }
    found
}
