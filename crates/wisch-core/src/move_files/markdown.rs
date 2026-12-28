//! Where links and images point in a Markdown body, as byte spans that can
//! be replaced without touching anything else. Mirrors
//! the retired TypeScript core
use markdown::mdast::Node;
use std::collections::{HashMap, HashSet};

/// One destination in a body.
#[derive(Clone, Debug, PartialEq)]
pub struct UrlOccurrence {
    /// Byte offset of the first destination byte in the body.
    pub start: usize,
    /// Byte offset just past the destination.
    pub end: usize,
    /// The destination as written.
    pub url: String,
    /// 1-based line in the body.
    pub line: usize,
}

#[derive(Clone, Copy, PartialEq)]
enum Wanted {
    Images,
    Links,
}

/// Image destinations: inline images and the definitions image references use.
pub fn find_media_occurrences(body: &str) -> Vec<UrlOccurrence> {
    find(body, Wanted::Images)
}

/// Link destinations: inline links and the definitions link references use.
pub fn find_link_occurrences(body: &str) -> Vec<UrlOccurrence> {
    find(body, Wanted::Links)
}

fn find(body: &str, wanted: Wanted) -> Vec<UrlOccurrence> {
    // The plain GFM tree: directives contain no destinations of their own,
    // and their content is parsed as Markdown either way.
    let Ok(root) = markdown::to_mdast(body, &markdown::ParseOptions::gfm()) else {
        return Vec::new();
    };
    let mut definitions: HashMap<String, &Node> = HashMap::new();
    walk(&root, &mut |node| {
        if let Node::Definition(definition) = node {
            definitions
                .entry(definition.identifier.clone())
                .or_insert(node);
        }
    });
    let mut found = Vec::new();
    let mut seen_definitions = HashSet::new();
    walk(&root, &mut |node| {
        let line = node.position().map_or(1, |p| p.start.line);
        let reference = match (node, wanted) {
            (Node::Image(_), Wanted::Images) => {
                found.extend(inline_occurrence(body, node, true));
                return;
            }
            (Node::Link(_), Wanted::Links) => {
                found.extend(inline_occurrence(body, node, false));
                return;
            }
            (Node::ImageReference(r), Wanted::Images) => &r.identifier,
            (Node::LinkReference(r), Wanted::Links) => &r.identifier,
            _ => return,
        };
        // Each definition is rewritten once, at its first use.
        if !seen_definitions.contains(reference)
            && let Some(definition) = definitions.get(reference)
        {
            seen_definitions.insert(reference.clone());
            found.extend(definition_occurrence(body, definition, line));
        }
    });
    found
}

fn walk<'a>(node: &'a Node, visit: &mut dyn FnMut(&'a Node)) {
    visit(node);
    for child in node.children().map(Vec::as_slice).unwrap_or_default() {
        walk(child, visit);
    }
}

/// The node's source text and where it starts.
fn node_span<'a>(body: &'a str, node: &Node) -> Option<(usize, &'a str)> {
    let position = node.position()?;
    let raw = body.get(position.start.offset..position.end.offset)?;
    Some((position.start.offset, raw))
}

/// `![alt](dest)` or `[text](dest)`.
fn inline_occurrence(body: &str, node: &Node, image: bool) -> Option<UrlOccurrence> {
    let (base, raw) = node_span(body, node)?;
    let open = if image { 1 } else { 0 };
    if image && !raw.starts_with('!') {
        return None;
    }
    if raw.as_bytes().get(open) != Some(&b'[') {
        return None;
    }
    let close = closing_bracket(raw, open)?;
    if raw.as_bytes().get(close + 1) != Some(&b'(') {
        return None;
    }
    let (start, end) = destination(raw, close + 2)?;
    occurrence(
        body,
        base,
        start,
        end,
        node.position().map_or(1, |p| p.start.line),
    )
}

/// `[label]: dest "title"`.
fn definition_occurrence(body: &str, node: &Node, line: usize) -> Option<UrlOccurrence> {
    let (base, raw) = node_span(body, node)?;
    if !raw.starts_with('[') {
        return None;
    }
    let close = closing_bracket(raw, 0)?;
    if raw.as_bytes().get(close + 1) != Some(&b':') {
        return None;
    }
    let (start, end) = destination(raw, close + 2)?;
    occurrence(body, base, start, end, line)
}

fn occurrence(
    body: &str,
    base: usize,
    start: usize,
    end: usize,
    line: usize,
) -> Option<UrlOccurrence> {
    Some(UrlOccurrence {
        start: base + start,
        end: base + end,
        url: body.get(base + start..base + end)?.to_owned(),
        line,
    })
}

/// The `]` matching the `[` at `open`, skipping escapes and nested pairs.
fn closing_bracket(raw: &str, open: usize) -> Option<usize> {
    let bytes = raw.as_bytes();
    let mut depth = 0;
    let mut i = open;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => i += 1,
            b'[' => depth += 1,
            b']' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

/// The span of a link destination at or after `from`: `<…>` or a run
/// without spaces and with balanced parentheses.
fn destination(raw: &str, from: usize) -> Option<(usize, usize)> {
    let rest = raw.get(from..)?;
    let skipped = rest.len() - rest.trim_start().len();
    let start = from + skipped;
    let bytes = raw.as_bytes();
    if start >= bytes.len() {
        return None;
    }
    if bytes[start] == b'<' {
        return angle_destination(raw, start + 1);
    }
    let mut depth = 0;
    let mut i = start;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => {
                i += 2;
                continue;
            }
            b'(' => depth += 1,
            b')' if depth == 0 => break,
            b')' => depth -= 1,
            // `get` is `None` inside a multi-byte character: not a space.
            _ if raw
                .get(i..)
                .is_some_and(|r| r.starts_with(char::is_whitespace)) =>
            {
                break;
            }
            _ => {}
        }
        i += 1;
    }
    let end = i.min(bytes.len());
    (end > start).then_some((start, end))
}

fn angle_destination(raw: &str, start: usize) -> Option<(usize, usize)> {
    let bytes = raw.as_bytes();
    let mut i = start;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => {
                i += 2;
                continue;
            }
            b'>' => return Some((start, i)),
            b'\n' => return None,
            _ => i += 1,
        }
    }
    None
}

/// A replacement of `text[start..end]`.
pub struct Replacement {
    pub start: usize,
    pub end: usize,
    pub text: String,
}

/// Apply non-overlapping replacements; overlapping ones are skipped.
pub fn apply_replacements(text: &str, mut replacements: Vec<Replacement>) -> String {
    replacements.sort_by_key(|r| std::cmp::Reverse(r.start));
    let mut out = text.to_owned();
    let mut last_start = usize::MAX;
    for replacement in replacements {
        let fits = replacement.start <= replacement.end
            && out.is_char_boundary(replacement.start)
            && out.is_char_boundary(replacement.end);
        if replacement.end > last_start || !fits {
            continue;
        }
        out.replace_range(replacement.start..replacement.end, &replacement.text);
        last_start = replacement.start;
    }
    out
}
