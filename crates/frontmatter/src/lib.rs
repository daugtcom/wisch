//! Source-preserving edits to a fenced YAML mapping. Offsets are UTF-8 bytes.
use serde_json::{Value, json};
use yaml_edit::{Document, YamlNode};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("unclosed frontmatter")]
    Unclosed,
    #[error("expected a mapping")]
    NotMapping,
    #[error("{message}")]
    Syntax {
        message: String,
        line: usize,
        column: usize,
    },
    #[error("cannot safely edit this path")]
    Unsupported,
}

#[derive(Debug, Default)]
pub struct Region {
    pub start: usize,
    pub end: usize,
    pub body: usize,
    pub body_line: usize,
}

/// A byte order mark that some editors put at the start of a file. It is
/// kept where it is and never counts as part of the text.
const BOM: char = '\u{feff}';

pub fn region(source: &str) -> Result<Option<Region>, Error> {
    let mut lines = source.split_inclusive('\n');
    let first = lines.next().unwrap_or_default();
    if first.trim_start_matches(BOM).trim() != "---" {
        return Ok(None);
    }
    let mut end = first.len();
    for (i, line) in lines.enumerate() {
        if line.trim() == "---" {
            return Ok(Some(Region {
                start: first.len(),
                end,
                body: end + line.len(),
                body_line: i + 3,
            }));
        }
        end += line.len();
    }
    Err(Error::Unclosed)
}

pub fn mapping(yaml: &str) -> Result<Value, Error> {
    let mut data: Value = serde_yaml_bw::from_str(yaml).map_err(|e| {
        let loc = e.location();
        Error::Syntax {
            message: e.to_string(),
            line: loc.as_ref().map_or(1, |l| l.line()),
            column: loc.map_or(1, |l| l.column()),
        }
    })?;
    match data {
        Value::Null => Ok(json!({})),
        Value::Object(_) => {
            if has_decimal(&data)
                && let Ok(doc) = yaml.parse::<Document>()
                && let Some(map) = doc.as_mapping()
            {
                exact_numbers(&mut data, YamlNode::Mapping(map), &anchors(yaml));
            }
            Ok(data)
        }
        _ => Err(Error::NotMapping),
    }
}

fn has_decimal(v: &Value) -> bool {
    match v {
        Value::Number(n) => !n.is_i64() && !n.is_u64(),
        Value::Array(a) => a.iter().any(has_decimal),
        Value::Object(m) => m.values().any(has_decimal),
        _ => false,
    }
}

// The YAML decoder determines types, but its floating point approximation
// should not supply the digits of a decimal such as 19.99. Read the digits
// from the source instead. Where the source node cannot be found (aliases,
// unusual keys), the decoded value stays.
/// Each anchor's written value, as in `price: &p 1.10`, so an alias
/// (`total: *p`) keeps the same digits.
fn anchors(yaml: &str) -> std::collections::HashMap<String, String> {
    let mut found = std::collections::HashMap::new();
    for (at, _) in yaml.match_indices('&') {
        let before = yaml[..at].chars().next_back();
        if before.is_some_and(|c| !c.is_whitespace() && !"[,{:-".contains(c)) {
            continue;
        }
        let rest = &yaml[at + 1..];
        let ends = |c: char| c.is_whitespace() || ",[]{}".contains(c);
        let name_end = rest.find(ends).unwrap_or(rest.len());
        let value = rest[name_end..].trim_start_matches([' ', '\t']);
        let value_end = value
            .find(|c: char| ends(c) || c == '#')
            .unwrap_or(value.len());
        if name_end > 0 && value_end > 0 {
            found.insert(rest[..name_end].to_owned(), value[..value_end].to_owned());
        }
    }
    found
}

fn exact_numbers(
    v: &mut Value,
    node: YamlNode,
    anchors: &std::collections::HashMap<String, String>,
) {
    match v {
        Value::Number(n) => {
            let written = match node.as_alias() {
                Some(alias) => anchors.get(alias.name().as_str()).cloned(),
                None => node.as_scalar().map(|s| s.value()),
            };
            if let Some(exact) = written.as_deref().and_then(decimal) {
                *v = Value::Number(exact);
            } else if let Some(whole) = whole_number(n) {
                // `1e3` is 1000, not 1000.0.
                *v = Value::Number(whole);
            }
        }
        Value::Object(m) => {
            let Some(map) = node.as_mapping() else { return };
            for (k, x) in m.iter_mut() {
                if has_decimal(x)
                    && let Some(child) = map.get(k.as_str())
                {
                    exact_numbers(x, child, anchors)
                }
            }
        }
        Value::Array(a) => {
            let Some(seq) = node.as_sequence() else {
                return;
            };
            for (i, x) in a.iter_mut().enumerate() {
                if has_decimal(x)
                    && let Some(child) = seq.get(i)
                {
                    exact_numbers(x, child, anchors)
                }
            }
        }
        _ => {}
    }
}

/// A float such as 1000.0 as the integer 1000, while it is exact.
fn whole_number(n: &serde_json::Number) -> Option<serde_json::Number> {
    let float = n.as_f64()?;
    let exact = float.fract() == 0.0 && float.abs() < 9_007_199_254_740_992.0;
    exact.then(|| serde_json::Number::from(float as i64))
}

/// `1.5`, `.5`, `-.5`, `5.` and `+1.5` as an exact JSON number.
fn decimal(raw: &str) -> Option<serde_json::Number> {
    let raw = raw.trim().trim_start_matches('+');
    let normalized = if let Some(tail) = raw.strip_prefix('.') {
        format!("0.{tail}")
    } else if let Some(tail) = raw.strip_prefix("-.") {
        format!("-0.{tail}")
    } else if raw.ends_with('.') {
        format!("{raw}0")
    } else {
        raw.to_owned()
    };
    let n: serde_json::Number = normalized.parse().ok()?;
    // Only plain decimals; leave forms such as 1e3 or .inf to the decoder.
    let plain = normalized
        .bytes()
        .all(|b| b.is_ascii_digit() || b == b'.' || b == b'-');
    plain.then_some(n)
}

pub fn read(source: &str) -> Result<Value, Error> {
    match region(source)? {
        Some(r) => mapping(&source[r.start..r.end]),
        None => Ok(json!({})),
    }
}

fn newline(source: &str) -> &str {
    if source.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

pub fn replace(source: &str, yaml: &str) -> Result<String, Error> {
    let nl = newline(source);
    let text = if yaml.trim().is_empty() {
        String::new()
    } else if yaml.ends_with('\n') {
        yaml.to_owned()
    } else {
        format!("{yaml}{nl}")
    };
    match region(source)? {
        Some(r) => Ok(format!(
            "{}{}{}",
            &source[..r.start],
            text,
            &source[r.end..]
        )),
        None if text.is_empty() => Ok(source.to_owned()),
        None => {
            let (mark, rest) = match source.strip_prefix(BOM) {
                Some(rest) => ("\u{feff}", rest),
                None => ("", source),
            };
            Ok(format!("{mark}---{nl}{text}---{nl}{rest}"))
        }
    }
}

pub fn scalar(v: &Value) -> String {
    let Some(s) = v.as_str() else {
        return v.to_string();
    };
    if s.trim() != s
        || s.is_empty()
        || s.chars().any(char::is_control)
        || s.starts_with([
            '-', '?', ':', ',', '[', ']', '{', '}', '#', '&', '*', '!', '|', '>', '\'', '"', '%',
            '@', '`',
        ])
        || s.ends_with(':')
        || s.contains(": ")
        || s.contains(" #")
        || s.starts_with("...")
        || matches!(
            s.to_ascii_lowercase().as_str(),
            "true"
                | "false"
                | "null"
                | "~"
                | "yes"
                | "no"
                | "on"
                | "off"
                | "y"
                | "n"
                | ".inf"
                | ".nan"
                | "+.inf"
        )
        || s.replace('_', "").parse::<f64>().is_ok()
        || ["0x", "0o", "0b"]
            .iter()
            .any(|prefix| s.to_ascii_lowercase().starts_with(prefix))
    {
        return v.to_string();
    }
    s.to_owned()
}

pub fn get<'a>(mut data: &'a Value, path: &[Value]) -> Option<&'a Value> {
    for key in path {
        data = if let Some(name) = key.as_str() {
            data.get(name)?
        } else {
            data.get(usize::try_from(key.as_u64()?).ok()?)?
        }
    }
    Some(data)
}

/// A mapping or list as block YAML, one line per field, each line ending
/// in `nl`. Used where a whole frontmatter is written anew.
pub fn to_yaml(v: &Value, nl: &str) -> String {
    let text = render(v, 0, nl);
    if text.is_empty() {
        text
    } else {
        format!("{text}{nl}")
    }
}

fn render(v: &Value, indent: usize, nl: &str) -> String {
    let pad = " ".repeat(indent);
    let mut lines = Vec::new();
    if let Some(map) = v.as_object() {
        for (k, child) in map {
            let key = if k
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "_-".contains(c))
            {
                scalar(&json!(k))
            } else {
                json!(k).to_string()
            };
            lines.push(format!("{pad}{key}:{}", suffix(child, indent, nl)));
        }
    } else if let Some(list) = v.as_array() {
        for child in list {
            let part = suffix(child, indent, nl);
            if child.is_object() {
                lines.push(format!("{pad}- {}", part.trim_start()))
            } else {
                lines.push(format!("{pad}-{part}"))
            }
        }
    }
    lines.join(nl)
}

fn suffix(v: &Value, indent: usize, nl: &str) -> String {
    if v.as_array().is_some_and(|a| !a.is_empty()) || v.as_object().is_some_and(|m| !m.is_empty()) {
        format!("{nl}{}", render(v, indent + 2, nl))
    } else {
        format!(" {}", scalar(v))
    }
}

fn change(data: &mut Value, path: &[Value], value: Option<&Value>) -> Result<(), Error> {
    let Some((head, tail)) = path.split_first() else {
        *data = value.ok_or(Error::Unsupported)?.clone();
        return Ok(());
    };
    if let Some(key) = head.as_str() {
        if data.is_null() {
            *data = json!({})
        }
        let map = data.as_object_mut().ok_or(Error::Unsupported)?;
        if tail.is_empty() && value.is_none() {
            map.shift_remove(key);
            return Ok(());
        }
        change(map.entry(key).or_insert(Value::Null), tail, value)
    } else {
        let i = head.as_u64().ok_or(Error::Unsupported)? as usize;
        if data.is_null() {
            *data = json!([])
        }
        let list = data.as_array_mut().ok_or(Error::Unsupported)?;
        if tail.is_empty() && value.is_none() {
            if i < list.len() {
                list.remove(i);
            }
            return Ok(());
        }
        if i == list.len() {
            list.push(Value::Null)
        }
        change(list.get_mut(i).ok_or(Error::Unsupported)?, tail, value)
    }
}

/// The bytes of `source` that hold the top-level field `key` of its
/// frontmatter: from the start of the key's line to the end of the last line
/// of its value, so a multi-line value or list goes with it. A key of the
/// same name nested in another field does not count. `None` when there is
/// no such field or the frontmatter cannot be read.
pub fn field_span(source: &str, key: &str) -> Option<std::ops::Range<usize>> {
    let region = region(source).ok()??;
    let yaml = source.get(region.start..region.end)?;
    let doc = yaml.parse::<Document>().ok()?;
    let map = doc.as_mapping()?;
    let entry = map.entries().find(|e| e.key_matches(key))?;
    let key_range = entry.key_node()?.byte_range();
    let value_end = match entry.value_node() {
        Some(value) => {
            let range = value.byte_range();
            let start = range.start as usize;
            start + yaml.get(start..range.end as usize)?.trim_end().len()
        }
        None => key_range.end as usize,
    };
    let start = start_line(yaml, key_range.start as usize);
    let end = after_line(yaml, value_end);
    Some(region.start + start..region.start + end)
}

fn start_line(text: &str, pos: usize) -> usize {
    text[..pos].rfind('\n').map_or(0, |p| p + 1)
}
fn after_line(text: &str, pos: usize) -> usize {
    text[pos..].find('\n').map_or(text.len(), |i| pos + i + 1)
}

fn patch(text: &str, node: YamlNode, path: &[Value], updated: &Value, nl: &str) -> Option<String> {
    let (head, tail) = path.split_first()?;
    let range = node.byte_range();
    let start = range.start as usize;
    let end = range.end as usize;
    let fragment = text.get(start..end)?;
    if fragment.trim_start().starts_with(['{', '[']) {
        return None;
    }
    let mut out = text.to_owned();
    if let Some(map) = node.as_mapping() {
        let key = head.as_str()?;
        let Some(entry) = map.entries().find(|e| e.key_matches(key)) else {
            let value = updated.get(key)?;
            let indent = map.keys().next().map_or(0, |k| {
                let at = k.byte_range().start as usize;
                at - start_line(text, at)
            });
            let at = after_line(text, start + fragment.trim_end().len());
            out.insert_str(
                at,
                &format!("{}{nl}", render(&json!({(key):value}), indent, nl)),
            );
            return Some(out);
        };
        let key_range = entry.key_node()?.byte_range();
        let key_start = key_range.start as usize;
        let line = start_line(text, key_start);
        let colon = key_range.end as usize;
        let colon = colon + text.get(colon..)?.find(':')? + 1;
        let child = entry.value_node();
        let child_range = child.as_ref().map(YamlNode::byte_range);
        let a = child_range.as_ref().map_or(colon, |r| r.start as usize);
        let b = child_range.map_or(colon, |r| r.end as usize);
        let old = text.get(a..b)?.trim_end();
        let Some(value) = updated.get(key) else {
            out.replace_range(line..after_line(text, a + old.len()), "");
            return Some(out);
        };
        if !tail.is_empty()
            && let Some(n) = child
            && let Some(result) = patch(text, n, tail, value, nl)
        {
            return Some(result);
        }
        if !old.is_empty() && !old.contains('\n') && !value.is_object() && !value.is_array() {
            out.replace_range(a..a + old.len(), &scalar(value));
        } else {
            if old.contains('#') {
                return None;
            }
            out.replace_range(colon..a + old.len(), &suffix(value, key_start - line, nl));
        }
    } else {
        let seq = node.as_sequence()?;
        let i = head.as_u64()? as usize;
        let list = updated.as_array()?;
        let indent = start - start_line(text, start);
        if let Some(item) = seq.get(i) {
            if !tail.is_empty() {
                return patch(text, item, tail, list.get(i)?, nl);
            }
            if list.is_empty() {
                return None;
            }
            let r = item.byte_range();
            let at = r.start as usize;
            let last = at + text.get(at..r.end as usize)?.trim_end().len();
            let replacement = if list.len() < seq.values().count() {
                String::new()
            } else {
                format!("{}{nl}", render(&json!([list.get(i)?]), indent, nl))
            };
            out.replace_range(start_line(text, at)..after_line(text, last), &replacement);
        } else {
            let at = after_line(text, start + fragment.trim_end().len());
            out.insert_str(
                at,
                &format!("{}{nl}", render(&json!([list.get(i)?]), indent, nl)),
            );
        }
    }
    Some(out)
}

/// `None` removes the field. Reparse the result before returning it so a
/// syntax-tree ambiguity can never silently modify an unrelated value.
pub fn set(source: &str, path: &[Value], value: Option<&Value>) -> Result<String, Error> {
    if path.is_empty() || path.len() > 64 {
        return Err(Error::Unsupported);
    }
    let text = region(source)?.map_or("", |r| &source[r.start..r.end]);
    let mut data = mapping(text)?;
    if get(&data, path) == value {
        return Ok(source.to_owned());
    }
    change(&mut data, path, value)?;
    let nl = newline(source);
    let next = if text
        .lines()
        .all(|l| l.trim().is_empty() || l.trim_start().starts_with('#'))
    {
        format!("{text}{}{nl}", render(&data, 0, nl))
    } else {
        let doc = text.parse::<Document>().map_err(|_| Error::Unsupported)?;
        let root = YamlNode::Mapping(doc.as_mapping().ok_or(Error::Unsupported)?);
        patch(text, root, path, &data, nl).ok_or(Error::Unsupported)?
    };
    if mapping(&next)? != data {
        return Err(Error::Unsupported);
    }
    replace(source, &next)
}

/// The 1-based line where the value at `path` is written in `yaml`, or its
/// key for a mapping entry. Where the full path cannot be found, the deepest
/// part that exists is used. Path parts are keys or list indexes.
pub fn line_of(yaml: &str, path: &[Value]) -> usize {
    let Ok(doc) = yaml.parse::<Document>() else {
        return 1;
    };
    let Some(root) = doc.as_mapping().map(|m| YamlNode::Mapping(m.clone())) else {
        let start = doc.byte_range().start as usize;
        return line_at(yaml, start);
    };
    for length in (0..=path.len()).rev() {
        if let Some(offset) = locate(&root, &path[..length]) {
            return line_at(yaml, offset);
        }
    }
    1
}

/// Byte offset of the key (for mapping entries) or value at `path`.
fn locate(root: &YamlNode, path: &[Value]) -> Option<usize> {
    let Some((last, parents)) = path.split_last() else {
        return Some(root.byte_range().start as usize);
    };
    let mut node = root.clone();
    for part in parents {
        node = child(&node, part)?;
    }
    if let (Some(map), Some(key)) = (node.as_mapping(), last.as_str()) {
        let entry = map.entries().find(|e| e.key_matches(key))?;
        return Some(entry.key_node()?.byte_range().start as usize);
    }
    Some(child(&node, last)?.byte_range().start as usize)
}

fn child(node: &YamlNode, part: &Value) -> Option<YamlNode> {
    match (node.as_mapping(), node.as_sequence()) {
        (Some(map), _) => map.get(part.as_str()?),
        (_, Some(list)) => list.get(usize::try_from(part.as_u64()?).ok()?),
        _ => None,
    }
}

fn line_at(text: &str, offset: usize) -> usize {
    text.get(..offset)
        .map_or(1, |before| before.matches('\n').count() + 1)
}
