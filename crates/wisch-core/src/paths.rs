//! Workspace paths. Mirrors `normalizePath` in src/core/storage/provider.ts.

/// A relative path without `.`, `..` or empty parts, or `None` when the path
/// is absolute, uses backslashes, leaves its folder or names a drive.
pub fn normalize(path: &str) -> Option<String> {
    if path.starts_with('/') || path.contains('\\') || path.contains('\0') {
        return None;
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(part),
        }
    }
    let normalized = parts.join("/");
    let bytes = normalized.as_bytes();
    let drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    if normalized.is_empty() || drive {
        return None;
    }
    Some(normalized)
}
