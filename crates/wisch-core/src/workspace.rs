//! Workspace files by kind. Mirrors `classifyFile` and the name suggestion
//! in src/core/workspace/index.ts.

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Profile,
    Theme,
    Layout,
}

impl Kind {
    pub fn name(&self) -> &'static str {
        match self {
            Kind::Profile => "profile",
            Kind::Theme => "theme",
            Kind::Layout => "layout",
        }
    }
}

/// A profile, theme or layout file and its id.
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub kind: Kind,
    pub id: String,
    pub path: String,
}

/// `profiles/<id>.json`, `themes/<id>/theme.json` or `layouts/<id>.typ`.
pub fn classify(path: &str) -> Option<Entry> {
    let segments: Vec<&str> = path.split('/').collect();
    if segments
        .iter()
        .any(|s| s.starts_with('.') || *s == "node_modules")
    {
        return None;
    }
    let entry = |kind, id: &str| {
        Some(Entry {
            kind,
            id: id.to_owned(),
            path: path.to_owned(),
        })
    };
    match segments.as_slice() {
        ["profiles", file] => entry(Kind::Profile, file.strip_suffix(".json")?),
        ["themes", id, "theme.json"] => entry(Kind::Theme, id),
        ["layouts", file] => entry(Kind::Layout, file.strip_suffix(".typ")?),
        _ => None,
    }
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
