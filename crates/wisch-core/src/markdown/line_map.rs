//! Which Markdown line each Typst line came from, for showing Typst errors
//! at the right place in the editor.
//!
//! While rendering, blocks are prefixed with markers holding their Markdown
//! line. The markers are removed at the end and turned into the map. NUL
//! does not appear in Markdown text and stays clear of Typst syntax.
use std::collections::BTreeMap;

const MARK: char = '\u{0}';

pub fn line_mark(line: usize) -> String {
    format!("{MARK}{line}{MARK}")
}

/// Mark each line of `text` with consecutive Markdown lines from `start`.
pub fn mark_lines(text: &str, start: usize) -> String {
    if text.is_empty() {
        return String::new();
    }
    let lines: Vec<String> = text
        .split('\n')
        .enumerate()
        .map(|(index, line)| format!("{}{line}", line_mark(start + index)))
        .collect();
    lines.join("\n")
}

/// Remove the markers. Returns the Typst text and the map from 1-based
/// Typst line to 1-based Markdown line.
pub fn extract(marked: &str) -> (String, BTreeMap<usize, usize>) {
    let mut state = State::default();
    let mut rest = marked;
    while let Some(start) = rest.find(MARK) {
        let after = &rest[start + 1..];
        let Some(end) = after.find(MARK) else { break };
        let digits = &after[..end];
        if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
            // Not a marker: keep the text up to the second NUL's position.
            state.write(&rest[..start + 1]);
            rest = after;
            continue;
        }
        state.write(&rest[..start]);
        if !state.has_content {
            state.pending = digits.parse().ok();
        }
        rest = &after[end + 1..];
    }
    state.write(rest);
    (state.out, state.map)
}

#[derive(Default)]
struct State {
    out: String,
    map: BTreeMap<usize, usize>,
    line: usize,
    current: Option<usize>,
    pending: Option<usize>,
    has_content: bool,
}

impl State {
    fn write(&mut self, text: &str) {
        for c in text.chars() {
            if c == '\n' {
                self.out.push(c);
                self.line += 1;
                self.has_content = false;
                self.pending = None;
                continue;
            }
            if !self.has_content && c != ' ' && c != '\t' {
                let source = self.pending.or(self.current);
                if let Some(source) = source {
                    self.map.insert(self.line + 1, source);
                }
                self.current = source;
                self.pending = None;
                self.has_content = true;
            }
            self.out.push(c);
        }
    }
}
