//! Document media and theme files for rendering. Mirrors
//! src/core/assets/resolve.ts. Files come from the caller through
//! `Workspace`; nothing is fetched from the network.
use crate::paths::normalize;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashMap};

/// Why a workspace file could not be read.
#[derive(Clone, Debug, PartialEq)]
pub enum ReadError {
    NotFound,
    InvalidPath,
    Conflict,
    AccessLost,
}

impl ReadError {
    fn reason(&self) -> &'static str {
        match self {
            ReadError::NotFound => "not found",
            ReadError::InvalidPath => "invalid path",
            ReadError::Conflict => "version conflict",
            ReadError::AccessLost => "workspace access was lost",
        }
    }
}

/// Read access to workspace files, supplied by the app, CLI or tests.
pub trait Workspace {
    fn read(&self, path: &str) -> Result<Vec<u8>, ReadError>;
}

impl Workspace for BTreeMap<String, Vec<u8>> {
    fn read(&self, path: &str) -> Result<Vec<u8>, ReadError> {
        self.get(path).cloned().ok_or(ReadError::NotFound)
    }
}

/// One image in a Markdown body, with its 1-based line in the body.
#[derive(Clone, Debug, PartialEq)]
pub struct MediaReference {
    pub path: String,
    pub line: usize,
}

pub fn collect_media_references(body: &str) -> Vec<MediaReference> {
    let images = crate::markdown::images(body);
    images
        .into_iter()
        .map(|(path, line)| MediaReference { path, line })
        .collect()
}

/// The theme fields that point at files in the theme folder.
pub struct ThemeFiles {
    pub id: String,
    pub logo: Option<String>,
    pub fonts: Vec<String>,
}

#[derive(Debug, Default)]
pub struct Assets {
    /// Bytes keyed by the path Typst sees: `media/...` or `theme/...`.
    pub files: BTreeMap<String, Vec<u8>>,
    pub fonts: Vec<Vec<u8>>,
    /// Each media reference as written, mapped to its path in `files`.
    pub path_map: Map<String, Value>,
    pub diagnostics: Vec<Value>,
}

impl Assets {
    pub fn to_json(&self) -> Value {
        let files: Map<String, Value> = self
            .files
            .iter()
            .map(|(k, v)| (k.clone(), json!(v)))
            .collect();
        json!({"files": files, "fonts": self.fonts, "pathMap": self.path_map, "diagnostics": self.diagnostics})
    }
}

fn media_problem(code: &str, message: String, line: usize) -> Value {
    json!({"severity": "error", "code": code, "message": message, "source": "media", "location": {"line": line}})
}

fn theme_problem(code: &str, message: String, file: &str) -> Value {
    json!({"severity": "error", "code": code, "message": message, "source": "media", "location": {"file": file}})
}

/// Protocol-relative URLs and URI schemes with at least two letters, such as
/// `https:` or `data:`. A single letter is a drive, not a scheme.
fn is_remote(path: &str) -> bool {
    if path.starts_with("//") {
        return true;
    }
    let Some((scheme, _)) = path.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    let first = chars.next().is_some_and(|c| c.is_ascii_alphabetic());
    first && scheme.len() >= 2 && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
}

/// Markdown percent-encodes paths: `site plan.png` arrives as
/// `site%20plan.png`. Invalid encodings stay as written.
fn decode_percent(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = path
                .get(index + 1..index + 3)
                .and_then(|h| u8::from_str_radix(h, 16).ok());
            let Some(byte) = hex else {
                return path.to_owned();
            };
            out.push(byte);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| path.to_owned())
}

fn dirname(path: &str) -> &str {
    path.rfind('/').map_or("", |slash| &path[..slash])
}

fn escapes_workspace(base: &str, raw: &str) -> bool {
    let mut depth: usize = 0;
    for part in format!("{base}/{raw}").split('/') {
        match part {
            "" | "." => {}
            ".." if depth == 0 => return true,
            ".." => depth -= 1,
            _ => depth += 1,
        }
    }
    false
}

/// Reads each workspace file at most once.
struct Reader<'w> {
    workspace: &'w dyn Workspace,
    cache: HashMap<String, Result<Vec<u8>, ReadError>>,
}

impl Reader<'_> {
    fn read(&mut self, path: &str) -> Result<Vec<u8>, ReadError> {
        if let Some(cached) = self.cache.get(path) {
            return cached.clone();
        }
        let result = self.workspace.read(path);
        self.cache.insert(path.to_owned(), result.clone());
        result
    }
}

/// Read the document's media and the theme's logo and font files.
pub fn resolve(
    workspace: &dyn Workspace,
    document_path: &str,
    media: &[MediaReference],
    theme: Option<&ThemeFiles>,
) -> Assets {
    let mut reader = Reader {
        workspace,
        cache: HashMap::new(),
    };
    let mut assets = Assets::default();
    let document = normalize(document_path).unwrap_or_default();
    let document_dir = dirname(&document);
    for reference in media {
        resolve_media(&mut reader, &mut assets, document_dir, reference);
    }
    if let Some(theme) = theme {
        resolve_theme(&mut reader, &mut assets, theme);
    }
    assets
}

fn resolve_media(
    reader: &mut Reader,
    assets: &mut Assets,
    document_dir: &str,
    reference: &MediaReference,
) {
    let (raw, line) = (&reference.path, reference.line);
    if is_remote(raw) {
        let message = format!(
            "Media \"{raw}\" is remote; media must be local and nothing is fetched from the internet."
        );
        assets
            .diagnostics
            .push(media_problem("remote-media", message, line));
        return;
    }
    let invalid = || format!("Media \"{raw}\" is not a valid relative path inside the workspace.");
    if raw.is_empty() || raw.starts_with('/') || raw.contains('\\') || raw.contains('\0') {
        assets
            .diagnostics
            .push(media_problem("missing-media", invalid(), line));
        return;
    }
    let decoded = decode_percent(raw);
    let joined = if document_dir.is_empty() {
        decoded
    } else {
        format!("{document_dir}/{decoded}")
    };
    let Some(path) = normalize(&joined) else {
        let message = if escapes_workspace(document_dir, raw) {
            format!("Media \"{raw}\" resolves outside the workspace.")
        } else {
            invalid()
        };
        assets
            .diagnostics
            .push(media_problem("missing-media", message, line));
        return;
    };
    match reader.read(&path) {
        Ok(bytes) => {
            let virtual_path = format!("media/{path}");
            assets.files.insert(virtual_path.clone(), bytes);
            assets.path_map.insert(raw.clone(), json!(virtual_path));
        }
        Err(ReadError::NotFound) => {
            let message = format!("Media \"{raw}\" is missing (looked for \"{path}\").");
            assets
                .diagnostics
                .push(media_problem("missing-media", message, line));
        }
        Err(error) => {
            let message = format!(
                "Media \"{raw}\" could not be read from \"{path}\" ({}).",
                error.reason()
            );
            assets
                .diagnostics
                .push(media_problem("missing-media", message, line));
        }
    }
}

fn resolve_theme(reader: &mut Reader, assets: &mut Assets, theme: &ThemeFiles) {
    let theme_dir = format!("themes/{}", theme.id);
    if let Some(raw) = &theme.logo {
        match normalize(raw) {
            None => {
                let message =
                    format!("Theme logo \"{raw}\" is not a valid path inside the theme folder.");
                assets
                    .diagnostics
                    .push(theme_problem("missing-media", message, &theme_dir));
            }
            Some(path) => {
                let workspace_path = format!("{theme_dir}/{path}");
                match reader.read(&workspace_path) {
                    Ok(bytes) => {
                        assets.files.insert(format!("theme/{path}"), bytes);
                    }
                    Err(error) => {
                        let message = read_failure("Theme logo", raw, &workspace_path, &error);
                        assets.diagnostics.push(theme_problem(
                            "missing-media",
                            message,
                            &workspace_path,
                        ));
                    }
                }
            }
        }
    }
    let mut seen = Vec::new();
    for raw in &theme.fonts {
        let Some(path) = normalize(raw) else {
            let message =
                format!("Theme font file \"{raw}\" is not a valid path inside the theme folder.");
            assets.diagnostics.push(theme_problem(
                "missing-font",
                message,
                &format!("{theme_dir}/{raw}"),
            ));
            continue;
        };
        let workspace_path = format!("{theme_dir}/{path}");
        if seen.contains(&workspace_path) {
            continue;
        }
        seen.push(workspace_path.clone());
        match reader.read(&workspace_path) {
            Ok(bytes) => assets.fonts.push(bytes),
            Err(error) => {
                let message = read_failure("Theme font file", raw, &workspace_path, &error);
                assets
                    .diagnostics
                    .push(theme_problem("missing-font", message, &workspace_path));
            }
        }
    }
}

fn read_failure(what: &str, raw: &str, path: &str, error: &ReadError) -> String {
    match error {
        ReadError::NotFound => format!("{what} \"{raw}\" is missing (looked for \"{path}\")."),
        _ => format!(
            "{what} \"{raw}\" could not be read from \"{path}\" ({}).",
            error.reason()
        ),
    }
}

// ----- Image paths in generated Typst ------------------------------------

/// A Typst string literal starting at byte `start`: its value and the byte
/// index after the closing quote, or `None` when malformed.
fn parse_string(source: &str, start: usize) -> Option<(String, usize)> {
    let rest = source.get(start..)?.strip_prefix('"')?;
    let mut value = String::new();
    let mut chars = rest.char_indices().peekable();
    while let Some((index, c)) = chars.next() {
        if c == '"' {
            return Some((value, start + 1 + index + 1));
        }
        if c != '\\' {
            value.push(c);
            continue;
        }
        let (at, escaped) = chars.next()?;
        match escaped {
            'n' => value.push('\n'),
            'r' => value.push('\r'),
            't' => value.push('\t'),
            'u' => {
                // `\u{hex}`
                let inner = rest[at + 1..].strip_prefix('{')?;
                let close = inner.find('}')?;
                let hex = &inner[..close];
                if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return None;
                }
                let code = u32::from_str_radix(hex, 16).ok()?;
                value.push(char::from_u32(code)?);
                let brace = at + 2 + close;
                while chars.next_if(|(i, _)| *i <= brace).is_some() {}
            }
            other => value.push(other),
        }
    }
    None
}

fn is_escaped(source: &str, index: usize) -> bool {
    source[..index]
        .bytes()
        .rev()
        .take_while(|b| *b == b'\\')
        .count()
        % 2
        == 1
}

/// Generated Typst only uses string literals in code after `(`, `,`, `:` or
/// `=`. A bare quote in text must not start a skipped string.
fn starts_string(source: &str, index: usize) -> bool {
    let before = source[..index].trim_end();
    before.ends_with(['(', ',', ':', '='])
}

/// Point `#image("...")` paths found in `path_map` at their files. Raw
/// text, comments, strings and other commands stay untouched.
pub fn rewrite_image_paths(typst: &str, path_map: &Map<String, Value>) -> String {
    const IMAGE: &str = "#image(";
    if !typst.contains(IMAGE) {
        return typst.to_owned();
    }
    let mut out = String::with_capacity(typst.len());
    let mut index = 0;
    while let Some(c) = typst[index..].chars().next() {
        let rest = &typst[index..];
        let skip_to = if c == '`' {
            let run = rest.bytes().take_while(|b| *b == b'`').count();
            let fence = &rest[..run];
            Some(
                rest[run..]
                    .find(fence)
                    .map_or(typst.len(), |close| index + run + close + run),
            )
        } else if rest.starts_with("//") {
            Some(
                rest.find('\n')
                    .map_or(typst.len(), |newline| index + newline),
            )
        } else if let Some(comment) = rest.strip_prefix("/*") {
            let close = comment.find("*/");
            Some(close.map_or(typst.len(), |close| index + 2 + close + 2))
        } else if c == '"' && starts_string(typst, index) {
            parse_string(typst, index).map(|(_, end)| end)
        } else {
            None
        };
        if let Some(end) = skip_to {
            out.push_str(&typst[index..end]);
            index = end;
            continue;
        }
        if c == '#' && !is_escaped(typst, index) && rest.starts_with(IMAGE) {
            let after = index + IMAGE.len();
            let argument = after + (typst[after..].len() - typst[after..].trim_start().len());
            if let Some((value, end)) = parse_string(typst, argument)
                && let Some(target) = path_map.get(&value).and_then(Value::as_str)
            {
                out.push_str(&typst[index..argument]);
                out.push_str(&crate::theme::string(target));
                index = end;
                continue;
            }
            out.push_str(IMAGE);
            index = after;
            continue;
        }
        out.push(c);
        index += c.len_utf8();
    }
    out
}
