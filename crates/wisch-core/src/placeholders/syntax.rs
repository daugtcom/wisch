//! Template syntax details around MiniJinja: which lines vanish, and clear
//! messages for the Liquid forms used before.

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

/// The old inclusive range `(1..3)` parses as an attribute lookup and would
/// silently render an empty loop, so it is reported before rendering.
pub fn old_range(source: &str) -> Option<usize> {
    let mut offset = 0;
    while let Some(start) = source[offset..].find("{%") {
        let begin = offset + start;
        let end = source[begin..]
            .find("%}")
            .map_or(source.len(), |e| begin + e);
        let tag = &source[begin..end];
        let is_for =
            tag.contains(" for ") || tag.starts_with("{% for") || tag.starts_with("{%- for");
        if is_for
            && let Some(range) = tag.split(" in ").nth(1)
            && range.trim().starts_with('(')
            && range.contains("..")
        {
            return Some(source[..begin].matches('\n').count() + 1);
        }
        offset = end.max(begin + 2);
    }
    None
}

/// A short hint for a Liquid form on the failing line, if there is one.
pub fn old_form_hint(line: &str) -> Option<String> {
    for tag in ["include", "render", "layout"] {
        if line.contains(&format!("{{% {tag}")) || line.contains(&format!("{{%- {tag}")) {
            return Some(format!("Tag \"{tag}\" is not allowed in Wisch templates."));
        }
    }
    let replacements = [
        ("elsif", "elif"),
        ("unless", "if not"),
        ("assign", "set"),
        (" contains ", "in (reverse the operands)"),
        ("upcase", "upper"),
        ("downcase", "lower"),
        ("forloop.", "loop."),
        (".size", "| length"),
    ];
    for (old, new) in replacements {
        if line.contains(old) {
            return Some(format!("Use {new} instead of {} in MiniJinja.", old.trim()));
        }
    }
    if line.contains('|') && line.contains(':') {
        return Some(
            "Use parentheses for MiniJinja filter arguments, for example money(\"USD\") instead of money: \"USD\".".into(),
        );
    }
    None
}
