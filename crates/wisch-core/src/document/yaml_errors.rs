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
            position: duplicate_key_line(yaml).map(|line| (line, 1)),
        });
    }
    let line_count = yaml.lines().count();
    if yaml.matches('"').count() % 2 == 1 {
        return Some(Mistake {
            detail: "Missing closing \"quote",
            position: Some((line_count + 1, 1)),
        });
    }
    if yaml.matches('[').count() > yaml.matches(']').count() {
        return Some(Mistake {
            detail: "Flow sequence in block collection must be sufficiently indented and end with a ]",
            position: Some((line_count + 1, 1)),
        });
    }
    if yaml.matches('{').count() > yaml.matches('}').count() {
        let last = yaml.lines().last().unwrap_or_default();
        return Some(Mistake {
            detail: "Flow map in block collection must be sufficiently indented and end with a }",
            position: Some((line_count, last.encode_utf16().count() + 1)),
        });
    }
    None
}

/// The first line whose key (text before `:`) appeared on an earlier line.
fn duplicate_key_line(yaml: &str) -> Option<usize> {
    let mut seen = std::collections::BTreeSet::new();
    yaml.lines()
        .position(|line| {
            line.split_once(':')
                .is_some_and(|(key, _)| !seen.insert(key))
        })
        .map(|index| index + 1)
}
