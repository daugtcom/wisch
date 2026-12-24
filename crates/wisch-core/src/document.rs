use super::*;
use frontmatter::{Error, mapping, region};

pub(crate) fn syntax(yaml: &str, err: Error) -> (String, usize) {
    let Error::Syntax {
        message,
        mut line,
        mut column,
    } = err
    else {
        return (err.to_string(), 1);
    };
    let detail = if message.contains("duplicate") {
        let mut seen = std::collections::BTreeSet::new();
        if let Some(i) = yaml
            .lines()
            .position(|s| s.split_once(':').is_some_and(|(key, _)| !seen.insert(key)))
        {
            line = i + 1;
            column = 1
        }
        "Map keys must be unique"
    } else if yaml.matches('"').count() % 2 == 1 {
        line = yaml.lines().count() + 1;
        column = 1;
        "Missing closing \"quote"
    } else if yaml.matches('[').count() > yaml.matches(']').count() {
        line = yaml.lines().count() + 1;
        column = 1;
        "Flow sequence in block collection must be sufficiently indented and end with a ]"
    } else if yaml.matches('{').count() > yaml.matches('}').count() {
        line = yaml.lines().count();
        column = yaml
            .lines()
            .last()
            .unwrap_or_default()
            .encode_utf16()
            .count()
            + 1;
        "Flow map in block collection must be sufficiently indented and end with a }"
    } else {
        return (message, line);
    };
    (format!("{detail} at line {line}, column {column}:"), line)
}

fn validate(data: &Value, problems: &mut Vec<Value>) -> Value {
    let mut result = json!({"profile":null,"theme":"","layout":"","locale":"","title":"","date":"","template":""});
    for key in [
        "profile", "theme", "layout", "locale", "title", "date", "template",
    ] {
        let Some(v) = data.get(key) else { continue };
        let s = text(v);
        let issue = match key {
            "profile" if v.is_null() => continue,
            "profile" if !v.is_string() => {
                error("invalid-profile", "profile must be a string or null")
            }
            "date" if blank(v) => continue,
            "date" if !numbers::valid_date(s) => {
                let shape = s.len() == 10
                    && s.bytes().enumerate().all(|(i, c)| {
                        if i == 4 || i == 7 {
                            c == b'-'
                        } else {
                            c.is_ascii_digit()
                        }
                    });
                let why = if shape {
                    "is not a valid calendar date"
                } else {
                    "must be a valid ISO date (YYYY-MM-DD)"
                };
                error("invalid-date", &format!("date \"{}\" {why}", string(v)))
            }
            "locale" if !v.is_string() => error("invalid-locale-type", "locale must be a string"),
            "locale" if !numbers::valid_locale(s) => error(
                "invalid-locale",
                &format!("locale \"{s}\" is not a valid BCP 47 tag"),
            ),
            _ if !v.is_string() => error(
                &format!("invalid-{key}"),
                &format!("{key} must be a string"),
            ),
            _ => {
                result[key] = v.clone();
                continue;
            }
        };
        problems.push(issue);
    }
    result
}

fn heading(body: &str) -> Option<&str> {
    let mut code = false;
    for l in body.lines().map(str::trim) {
        if l.starts_with("```") {
            code = !code
        }
        let rest = l.trim_start_matches('#');
        if !code
            && (1..=6).contains(&(l.len() - rest.len()))
            && rest.starts_with(char::is_whitespace)
        {
            return Some(rest.trim());
        }
    }
    None
}

pub fn parse(source: &str, file: &str) -> Value {
    let mut problems = Vec::new();
    let mut data = json!({});
    let mut body = source.strip_prefix('\u{feff}').unwrap_or(source);
    let mut start = 1;
    match region(source) {
        Ok(Some(r)) => {
            body = &source[r.body..];
            start = r.body_line;
            let yaml = &source[r.start..r.end];
            match mapping(yaml) {
                Ok(v) => data = v,
                Err(e) => {
                    let (mut d, line) = if matches!(e, Error::NotMapping) {
                        (
                            error(
                                "frontmatter-not-mapping",
                                "Frontmatter must be a mapping of fields, such as `title: Offer`.",
                            ),
                            2,
                        )
                    } else {
                        let (message, line) = syntax(yaml, e);
                        (error("malformed-yaml", &message), line + 1)
                    };
                    d["line"] = json!(line);
                    problems.push(d);
                }
            }
        }
        Err(_) => {
            let mut d = error(
                "missing-closing-frontmatter",
                "Frontmatter opened with \"---\" but no closing \"---\" found.",
            );
            d["line"] = json!(1);
            problems.push(d)
        }
        _ => {}
    }
    let settings = validate(&data, &mut problems);
    for d in &mut problems {
        d["path"] = json!(file)
    }
    let mut label = text(&settings["title"]).trim();
    if label.is_empty() {
        label = heading(body).unwrap_or_else(|| {
            if file.to_ascii_lowercase().ends_with(".md") {
                &file[..file.len() - 3]
            } else {
                file
            }
        })
    }
    json!({"data":data,"settings":settings,"diagnostics":problems,"body":body,"bodyStartLine":start,"label":label})
}

pub fn record(source: &str, file: &str, active: &Value) -> String {
    let parsed = parse(source, file);
    if !array(&parsed["diagnostics"]).is_empty() {
        return source.into();
    }
    let nl = if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut yaml = region(source)
        .ok()
        .flatten()
        .map_or("", |r| &source[r.start..r.end])
        .to_owned();
    let mut changed = false;
    for key in ["profile", "theme", "layout", "locale"] {
        if parsed["data"].get(key).is_some() {
            continue;
        }
        let v = &active[key];
        let s = match text(v).to_lowercase().as_str() {
            "yes" | "no" | "y" | "n" | "on" | "off" => string(v),
            _ => frontmatter::scalar(v),
        };
        yaml.push_str(&format!("{key}: {s}{nl}"));
        changed = true;
    }
    if changed
        && let Ok(next) = frontmatter::replace(source, &yaml)
        && frontmatter::read(&next).is_ok()
    {
        return next;
    }
    source.into()
}
