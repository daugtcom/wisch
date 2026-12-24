//! "Paste from AI": the document out of an assistant's answer. Mirrors
//! src/core/agents/paste-from-ai.ts.

/// The document in a ```` ```markdown ```` or ```` ```md ```` fence, or
/// the whole answer when there is none. Line breaks become `\n`, outer
/// blank lines go, and a non-empty result ends with one line break.
pub fn extract_markdown_from_ai_answer(answer: &str) -> String {
    let normalized = answer.replace("\r\n", "\n").replace('\r', "\n");
    let content = fenced(&normalized).unwrap_or(&normalized);
    finish(content)
}

/// The content of the first Markdown fence, like the regex
/// ```` /```(?:markdown|md)[ \t]*\r?\n([\s\S]*?)\r?\n?[ \t]*```/i ````.
fn fenced(text: &str) -> Option<&str> {
    let mut search = 0;
    while let Some(found) = text[search..].find("```") {
        let fence = search + found;
        search = fence + 1;
        let Some(start) = content_start(text, fence + 3) else {
            continue;
        };
        let close = start + text[start..].find("```")?;
        let before = text[start..close].trim_end_matches([' ', '\t']);
        return Some(before.strip_suffix('\n').unwrap_or(before));
    }
    None
}

/// Where the content starts when `markdown` or `md` (any case), spaces or
/// tabs and a line break follow the opening fence.
fn content_start(text: &str, after_fence: usize) -> Option<usize> {
    let rest = &text[after_fence..];
    let lower = rest
        .get(..8)
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let info = if lower == "markdown" {
        8
    } else if rest.get(..2).is_some_and(|s| s.eq_ignore_ascii_case("md")) {
        2
    } else {
        return None;
    };
    let after_info = &rest[info..];
    let spaces = after_info.len() - after_info.trim_start_matches([' ', '\t']).len();
    after_info[spaces..]
        .starts_with('\n')
        .then_some(after_fence + info + spaces + 1)
}

/// JavaScript's `\s`.
fn is_js_space(c: char) -> bool {
    c.is_whitespace() && c != '\u{85}' || c == '\u{FEFF}'
}

fn finish(text: &str) -> String {
    let trimmed = text.trim_start_matches('\n').trim_end_matches(is_js_space);
    if trimmed.is_empty() {
        String::new()
    } else {
        format!("{trimmed}\n")
    }
}
