//! A limit on nesting, checked before parsing. Quotes, lists, containers,
//! emphasis or links nested thousands of levels deep exhaust the stack
//! while the tree is converted, and in WebAssembly that breaks the engine
//! for every later call. No real document comes near the limit.

/// The deepest nesting of quotes, lists and containers accepted.
pub const MAX_DEPTH: usize = 100;
/// The deepest nesting of emphasis and links accepted. Markers that are
/// never closed count too, so this is higher.
const MAX_INLINE_DEPTH: usize = 400;

/// The 1-based line where nesting first goes deeper than `MAX_DEPTH`.
pub fn too_deep(body: &str) -> Option<usize> {
    let mut containers = 0usize;
    // Emphasis and brackets still open in the current paragraph.
    let mut inline = 0usize;
    for (index, line) in body.split('\n').enumerate() {
        let (blocks, rest) = block_depth(line.trim_end_matches('\r'));
        // A table row is a paragraph of its own for inline markup.
        if rest.trim().is_empty() || rest.starts_with('|') {
            inline = 0;
        }
        let colons = rest.bytes().take_while(|b| *b == b':').count();
        if colons >= 3 {
            let after = &rest[colons..];
            if after.trim().is_empty() {
                containers = containers.saturating_sub(1);
            } else if after.starts_with(|c: char| c.is_ascii_alphabetic()) {
                containers += 1;
            }
        }
        let (after_line, deepest) = inline_depth(rest, inline);
        inline = after_line;
        if blocks + containers > MAX_DEPTH || deepest > MAX_INLINE_DEPTH {
            return Some(index + 1);
        }
    }
    None
}

/// Quote markers, list markers and indentation at the start of a line, and
/// the rest of the line.
fn block_depth(line: &str) -> (usize, &str) {
    let bytes = line.as_bytes();
    let (mut depth, mut spaces, mut i) = (0, 0, 0);
    while i < bytes.len() {
        let next_is_space = bytes.get(i + 1).is_none_or(|b| *b == b' ' || *b == b'\t');
        match bytes[i] {
            b' ' => spaces += 1,
            b'\t' => spaces += 4,
            b'>' | b'-' | b'*' | b'+' if bytes[i] == b'>' || next_is_space => {
                depth += 1;
                // The space after a marker is not indentation.
                if bytes.get(i + 1) == Some(&b' ') {
                    i += 1;
                }
            }
            b'0'..=b'9' => {
                let digits = bytes[i..].iter().take_while(|b| b.is_ascii_digit()).count();
                let marker = bytes
                    .get(i + digits)
                    .is_some_and(|b| matches!(b, b'.' | b')'));
                let spaced = bytes
                    .get(i + digits + 1)
                    .is_none_or(|b| *b == b' ' || *b == b'\t');
                if !(marker && spaced) {
                    break;
                }
                depth += 1;
                i += digits + 1;
            }
            _ => break,
        }
        i += 1;
    }
    (depth + spaces / 2, line.get(i..).unwrap_or_default())
}

/// The open emphasis and brackets after `line`, starting from `open`, and
/// the deepest point within the line.
fn inline_depth(line: &str, open: usize) -> (usize, usize) {
    let chars: Vec<char> = line.chars().collect();
    let (mut depth, mut deepest) = (open, open);
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '\\' => i += 1,
            '[' => depth += 1,
            ']' => depth = depth.saturating_sub(1),
            '*' | '_' | '~' => {
                let run = chars[i..].iter().take_while(|x| **x == c).count();
                // A single tilde, as in "~5 kg", is not strikethrough.
                if c == '~' && run == 1 {
                    i += 1;
                    continue;
                }
                let before = i.checked_sub(1).map_or(' ', |p| chars[p]);
                let after = chars.get(i + run).copied().unwrap_or(' ');
                let opens = !after.is_whitespace();
                let closes = !before.is_whitespace();
                if opens && (!closes || depth == 0) {
                    depth += run;
                } else if closes {
                    depth = depth.saturating_sub(run);
                }
                i += run - 1;
            }
            _ => {}
        }
        deepest = deepest.max(depth);
        i += 1;
    }
    (depth, deepest)
}
