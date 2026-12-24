//! Workspace files by kind (docs/spec/workspace.md). Mirrors
//! src/core/workspace/index.ts: `classifyFile` and the name suggestion
//! here, the live index in `index.rs`.
mod index;

pub use index::{Diagnostic, WorkspaceIndex, WorkspaceSettings};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    WorkspaceSettings,
    Profile,
    Theme,
    Layout,
    Template,
    Document,
    Asset,
    /// Inside a dot-folder or `node_modules`.
    Ignored,
}

impl Kind {
    pub fn name(&self) -> &'static str {
        match self {
            Kind::WorkspaceSettings => "workspace-settings",
            Kind::Profile => "profile",
            Kind::Theme => "theme",
            Kind::Layout => "layout",
            Kind::Template => "template",
            Kind::Document => "document",
            Kind::Asset => "asset",
            Kind::Ignored => "ignored",
        }
    }
}

/// A classified workspace file. Profiles, themes, layouts and templates
/// have an id: their file or folder name.
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub kind: Kind,
    pub id: String,
    pub path: String,
}

impl Entry {
    /// The id, for the kinds that have one.
    pub fn id(&self) -> Option<&str> {
        matches!(
            self.kind,
            Kind::Profile | Kind::Theme | Kind::Layout | Kind::Template
        )
        .then_some(self.id.as_str())
    }
}

/// Whether a path is inside a dot-folder or `node_modules`.
pub fn is_ignored(path: &str) -> bool {
    path.split('/')
        .any(|segment| segment.starts_with('.') || segment == "node_modules")
}

/// Classify one workspace-relative file path:
///
/// - `wisch.json`: workspace settings
/// - `profiles/<id>.json`, `themes/<id>/theme.json`, `layouts/<id>.typ`
/// - `templates/<id>.md`, where the id may contain folders
/// - any other `.md` file: a document
/// - files in dot-folders and `node_modules`: ignored
/// - anything else: an asset
pub fn classify_file(path: &str) -> Entry {
    let entry = |kind, id: &str| Entry {
        kind,
        id: id.to_owned(),
        path: path.to_owned(),
    };
    if is_ignored(path) {
        return entry(Kind::Ignored, "");
    }
    if path == "wisch.json" {
        return entry(Kind::WorkspaceSettings, "");
    }
    let segments: Vec<&str> = path.split('/').collect();
    match segments.as_slice() {
        ["profiles", file] if file.ends_with(".json") => {
            return entry(Kind::Profile, &file[..file.len() - 5]);
        }
        ["themes", id, "theme.json"] => return entry(Kind::Theme, id),
        ["layouts", file] if file.ends_with(".typ") => {
            return entry(Kind::Layout, &file[..file.len() - 4]);
        }
        _ => {}
    }
    if let Some(id) = path
        .strip_prefix("templates/")
        .and_then(|rest| rest.strip_suffix(".md"))
    {
        return entry(Kind::Template, id);
    }
    if path.ends_with(".md") {
        return entry(Kind::Document, "");
    }
    entry(Kind::Asset, "")
}

/// A profile, theme or layout, the files the render pipeline looks up.
pub fn classify(path: &str) -> Option<Entry> {
    let entry = classify_file(path);
    matches!(entry.kind, Kind::Profile | Kind::Theme | Kind::Layout).then_some(entry)
}

pub fn find<'e>(entries: &'e [Entry], kind: &Kind, id: &str) -> Option<&'e Entry> {
    entries.iter().find(|e| &e.kind == kind && e.id == id)
}

/// The closest existing id of `kind` to `name`, if any is similar: a prefix
/// match wins, otherwise an edit distance of at most 3.
pub fn closest_name(entries: &[Entry], kind: &Kind, name: &str) -> Option<String> {
    let wanted = name.to_lowercase();
    let mut best: Option<(i64, &str)> = None;
    for entry in entries.iter().filter(|e| &e.kind == kind) {
        let candidate = entry.id.to_lowercase();
        let prefix = candidate.starts_with(&wanted) || wanted.starts_with(&candidate);
        let distance = levenshtein(&wanted, &candidate);
        if !prefix && distance > 3 {
            continue;
        }
        let length_gap = (utf16_len(&candidate) as i64 - utf16_len(&wanted) as i64).abs();
        let score = if prefix {
            -1000 + length_gap
        } else {
            distance as i64
        };
        if best.is_none_or(|(best_score, _)| score < best_score) {
            best = Some((score, &entry.id));
        }
    }
    best.map(|(_, id)| id.to_owned())
}

fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// Edit distance over UTF-16 code units, like the TypeScript core.
fn levenshtein(a: &str, b: &str) -> usize {
    let s: Vec<u16> = a.encode_utf16().collect();
    let t: Vec<u16> = b.encode_utf16().collect();
    let mut previous: Vec<usize> = (0..=s.len()).collect();
    for (i, tc) in t.iter().enumerate() {
        let mut current = vec![i + 1];
        for (j, sc) in s.iter().enumerate() {
            let cost = if sc == tc {
                previous[j]
            } else {
                (previous[j] + 1)
                    .min(previous[j + 1] + 1)
                    .min(current[j] + 1)
            };
            current.push(cost);
        }
        previous = current;
    }
    previous[s.len()]
}
