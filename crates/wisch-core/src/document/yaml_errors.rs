//! YAML syntax messages. The Rust YAML library words errors differently
//! from the `yaml` package the TypeScript core uses, so the common mistakes
//! are recognised here and get the reference wording and line.
use frontmatter::Error;

/// The message and 1-based line (within `yaml`) for a syntax error.
pub fn syntax(yaml: &str, err: Error) -> (String, usize) {
    let Error::Syntax {
        message,
        line,
        column,
    } = err
    else {
        return (err.to_string(), 1);
    };
    match known_mistake(yaml, &message) {
        Some(mistake) => {
            let (line, column) = mistake.position.unwrap_or((line, column));
            let text = format!("{} at line {line}, column {column}:", mistake.detail);
            (text, line)
        }
        None => (message, line),
    }
}

struct Mistake {
    detail: &'static str,
    /// Where the reference reports it; `None` keeps the library's position.
    position: Option<(usize, usize)>,
}

fn known_mistake(yaml: &str, message: &str) -> Option<Mistake> {
    if message.contains("duplicate") {
        return Some(Mistake {
            detail: "Map keys must be unique",
            position: duplicate_key(yaml),
        });
    }
    // The library names the mistake; the reference reports these at the
    // end of the frontmatter, where the parser gave up.
    let line_count = yaml.lines().count();
    if message.starts_with("unclosed quote") {
        let detail = if quote_at(yaml, message) == Some('\'') {
            "Missing closing 'quote"
        } else {
            "Missing closing \"quote"
        };
        return Some(Mistake {
            detail,
            position: Some((line_count + 1, 1)),
        });
    }
    if message.starts_with("unclosed bracket '['") {
        return Some(Mistake {
            detail: "Flow sequence in block collection must be sufficiently indented and end with a ]",
            position: Some((line_count + 1, 1)),
        });
    }
    if message.starts_with("unclosed bracket '{'") {
        let last = yaml.lines().last().unwrap_or_default();
        return Some(Mistake {
            detail: "Flow map in block collection must be sufficiently indented and end with a }",
            position: Some((line_count, last.encode_utf16().count() + 1)),
        });
    }
    None
}

/// The quote character at the byte the library names (`at byte 7`).
fn quote_at(yaml: &str, message: &str) -> Option<char> {
    let byte: usize = message
        .split("at byte ")
        .nth(1)?
        .split(' ')
        .next()?
        .parse()
        .ok()?;
    yaml.get(byte..)?.chars().next()
}

/// Line and column of the first key that already appeared in the same
/// mapping. Keys of a nested mapping or of another list item belong to
/// their own mapping.
fn duplicate_key(yaml: &str) -> Option<(usize, usize)> {
    // The keys seen so far, per indentation of the open mappings.
    let mut scopes: Vec<(usize, std::collections::BTreeSet<&str>)> = Vec::new();
    for (index, line) in yaml.lines().enumerate() {
        let text = line.trim_start();
        if text.is_empty() || text.starts_with('#') {
            continue;
        }
        let mut indent = line.len() - text.len();
        let mut text = text;
        if let Some(item) = text.strip_prefix("- ") {
            // A new list item starts a new mapping.
            indent += 2;
            scopes.retain(|(depth, _)| *depth < indent);
            text = item.trim_start();
        }
        scopes.retain(|(depth, _)| *depth <= indent);
        let Some((key, _)) = text.split_once(':') else {
            continue;
        };
        if scopes.last().is_none_or(|(depth, _)| *depth != indent) {
            scopes.push((indent, Default::default()));
        }
        let Some((_, keys)) = scopes.last_mut() else {
            continue;
        };
        if !keys.insert(key.trim()) {
            return Some((index + 1, indent + 1));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::duplicate_key;

    #[test]
    fn finds_the_repeated_key_in_its_own_mapping() {
        assert_eq!(duplicate_key("a: 1\nb: 2\na: 3\n"), Some((3, 1)));
        let nested = "one:\n  name: x\ntwo:\n  name: y\n  name: z\n";
        assert_eq!(duplicate_key(nested), Some((5, 3)));
        let items = "items:\n  - name: a\n  - name: b\n    name: c\n";
        assert_eq!(duplicate_key(items), Some((4, 5)));
        assert_eq!(duplicate_key("one:\n  name: x\ntwo:\n  name: y\n"), None);
    }
}
