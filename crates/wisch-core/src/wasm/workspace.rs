//! The workspace index and history reads for the main thread. The caller
//! owns all file access; see `src/core-wasm/workspace.ts` and `history.ts`.
use crate::history::{self, Step};
use crate::workspace::{Entry, Kind, WorkspaceIndex, classify_file};
use filekit::{Entry as StorageEntry, Error as StorageError, Event};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

fn parse(input: &str) -> Value {
    serde_json::from_str(input).expect("input is JSON")
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

fn entry_json(entry: &Entry) -> Value {
    let mut object = json!({"kind": entry.kind.name(), "path": entry.path});
    if let Some(id) = entry.id() {
        object["id"] = json!(id);
    }
    object
}

#[wasm_bindgen(js_name = classifyFile)]
pub fn classify(path: &str) -> String {
    entry_json(&classify_file(path)).to_string()
}

#[wasm_bindgen(js_name = WorkspaceIndex)]
#[derive(Default)]
pub struct Index {
    index: WorkspaceIndex,
}

#[wasm_bindgen(js_class = WorkspaceIndex)]
impl Index {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// `entries` is a JSON array of `StorageEntry`.
    pub fn load(&mut self, entries: &str) {
        let entries = parse(entries);
        let entries = entries.as_array().map(Vec::as_slice).unwrap_or_default();
        self.index.replace_listing(
            entries
                .iter()
                .map(|entry| match entry["kind"].as_str() {
                    Some("directory") => StorageEntry::Directory {
                        path: text(&entry["path"]),
                    },
                    _ => StorageEntry::File {
                        path: text(&entry["path"]),
                        size: 0,
                        tag: String::new(),
                    },
                })
                .collect(),
        );
    }

    /// `events` is a JSON array of `StorageEvent`. Returns whether
    /// `wisch.json` has to be read again.
    pub fn apply(&mut self, events: &str) -> bool {
        let events = parse(events);
        let events = events.as_array().map(Vec::as_slice).unwrap_or_default();
        let events: Vec<Event> = events
            .iter()
            .map(|event| {
                let path = text(&event["path"]);
                let tag = text(&event["versionTag"]);
                match event["type"].as_str() {
                    Some("deleted") => Event::Deleted { path },
                    Some("created") => Event::Created { path, tag },
                    _ => Event::Changed { path, tag },
                }
            })
            .collect();
        self.index.apply_events(&events)
    }

    #[wasm_bindgen(js_name = setSettings)]
    pub fn set_settings(&mut self, text: Option<String>) {
        self.index.set_settings_source(text.as_deref());
    }

    pub fn snapshot(&self) -> String {
        let files: Vec<Value> = self.index.files().iter().map(entry_json).collect();
        let diagnostics: Vec<Value> = self
            .index
            .diagnostics()
            .iter()
            .map(|d| d.to_json())
            .collect();
        json!({
            "files": files,
            "directories": self.index.directories(),
            "settings": self.index.settings().map(|s| s.to_json()),
            "diagnostics": diagnostics,
        })
        .to_string()
    }

    /// The entry, or the diagnostic when there is none.
    pub fn resolve(&self, kind: &str, name: &str) -> String {
        let kind = match kind {
            "profile" => Kind::Profile,
            "theme" => Kind::Theme,
            "layout" => Kind::Layout,
            _ => Kind::Template,
        };
        match self.index.resolve(kind, name) {
            Ok(entry) => entry_json(entry),
            Err(diagnostic) => diagnostic.to_json(),
        }
        .to_string()
    }
}

/// `{need}`, `{value}`, `{error}` or `{corrupt}`; `files` maps paths to
/// their text, or null when they do not exist.
fn step<T>(result: history::Result<Step<T>>, value: impl FnOnce(T) -> Value) -> String {
    match result {
        Ok(Step::Done(done)) => json!({"value": value(done)}),
        Ok(Step::Need(path)) => json!({"need": path}),
        Err(history::Error::Storage(StorageError::NotFound(path))) => {
            json!({"error": {"code": "not-found", "path": path}})
        }
        Err(history::Error::Storage(StorageError::InvalidPath(path))) => {
            json!({"error": {"code": "invalid-path", "path": path}})
        }
        Err(error) => json!({"corrupt": error.to_string()}),
    }
    .to_string()
}

fn supplied(files: &str) -> BTreeMap<String, Option<String>> {
    let files = parse(files);
    files
        .as_object()
        .into_iter()
        .flatten()
        .map(|(path, text)| (path.clone(), text.as_str().map(str::to_owned)))
        .collect()
}

#[wasm_bindgen]
pub fn history_entries(document: &str, files: &str) -> String {
    let result = history::with_files(&supplied(files), async |storage| {
        history::list_entries(storage, document).await
    });
    step(result, |entries| {
        entries.iter().map(history::Entry::to_json).collect()
    })
}

#[wasm_bindgen]
pub fn history_entry_path(document: &str, id: &str, files: &str) -> String {
    let result = history::with_files(&supplied(files), async |storage| {
        history::entry_location(storage, document, id).await
    });
    step(result, Value::from)
}

#[wasm_bindgen]
pub fn compare_sources(before: &str, after: &str, file: &str) -> String {
    history::compare_sources(before, after, file)
        .to_json()
        .to_string()
}
