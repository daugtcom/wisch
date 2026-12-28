//! Path math for moving documents and media. Mirrors the retired TypeScript core
use crate::paths::normalize;

/// The folder part of a workspace path, `""` at the root.
pub fn dirname(path: &str) -> &str {
    path.rfind('/').map_or("", |slash| &path[..slash])
}

/// The last segment of a workspace path.
pub fn basename(path: &str) -> &str {
    path.rfind('/').map_or(path, |slash| &path[slash + 1..])
}

/// `//host/…` or any URI scheme of two or more letters, such as `https:`.
/// One letter is a Windows drive, not a scheme.
pub fn is_remote_url(url: &str) -> bool {
    if url.starts_with("//") {
        return true;
    }
    let Some(colon) = url.find(':') else {
        return false;
    };
    let scheme = &url[..colon];
    let mut chars = scheme.chars();
    let starts_with_letter = chars.next().is_some_and(|c| c.is_ascii_alphabetic());
    starts_with_letter
        && scheme.len() >= 2
        && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
}

/// Split a URL at its first `?` or `#`; the suffix is kept as written.
pub fn split_url_suffix(url: &str) -> (&str, &str) {
    match url.find(['?', '#']) {
        Some(at) => url.split_at(at),
        None => (url, ""),
    }
}

/// Percent-decode like `decodeURIComponent`, or `None` when the encoding
/// is malformed or not UTF-8.
fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = raw
                .get(i + 1..i + 3)
                .filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()))?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Percent-encode like `encodeURIComponent`.
fn percent_encode(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// A local URL from a document, resolved to a workspace file.
#[derive(Clone, Debug, PartialEq)]
pub struct Target {
    pub workspace_path: String,
    /// `?query` or `#fragment`, kept when the URL is rewritten.
    pub suffix: String,
    /// Whether the URL was percent-encoded.
    pub encoded: bool,
}

/// Resolve a URL written in `document_path` against its folder. `None` for
/// remote URLs, fragments, absolute paths and paths that are invalid or
/// leave the workspace.
pub fn resolve_target(document_path: &str, url: &str) -> Option<Target> {
    if url.is_empty() || is_remote_url(url) {
        return None;
    }
    let (raw_path, suffix) = split_url_suffix(url);
    if raw_path.is_empty() || is_absolute(raw_path) {
        return None;
    }
    let decoded = percent_decode(raw_path).unwrap_or_else(|| raw_path.to_owned());
    if is_absolute(&decoded) {
        return None;
    }
    let workspace_path = join_relative(dirname(document_path), &decoded)?;
    Some(Target {
        workspace_path,
        suffix: suffix.to_owned(),
        encoded: decoded != raw_path,
    })
}

fn is_absolute(path: &str) -> bool {
    let drive = path.as_bytes().get(1) == Some(&b':') && path.as_bytes()[0].is_ascii_alphabetic();
    path.starts_with('/') || path.contains(['\\', '\0']) || drive
}

/// The relative path from a folder to a file, such as `../../bids/img.png`.
pub fn relative_path(from_dir: &str, to_path: &str) -> String {
    let from: Vec<&str> = if from_dir.is_empty() {
        Vec::new()
    } else {
        from_dir.split('/').collect()
    };
    let to: Vec<&str> = to_path.split('/').collect();
    let limit = from.len().min(to.len() - 1);
    let common = (0..limit).take_while(|&i| from[i] == to[i]).count();
    let mut parts = vec![".."; from.len() - common];
    parts.extend(&to[common..]);
    parts.join("/")
}

/// `relative` against `base_dir`, or `None` when the result leaves the
/// workspace or is invalid.
pub fn join_relative(base_dir: &str, relative: &str) -> Option<String> {
    if base_dir.is_empty() {
        normalize(relative)
    } else {
        normalize(&format!("{base_dir}/{relative}"))
    }
}

/// A relative path as a Markdown destination: as written, unless the old
/// URL was percent-encoded or the path has spaces, `(`, `)`, `<` or `>`.
pub fn encode_relative_path(path: &str, originally_encoded: bool) -> String {
    let needs_encoding =
        originally_encoded || path.contains(|c: char| c.is_whitespace() || "()<>".contains(c));
    if !needs_encoding {
        return path.to_owned();
    }
    path.split('/')
        .map(percent_encode)
        .collect::<Vec<_>>()
        .join("/")
}
