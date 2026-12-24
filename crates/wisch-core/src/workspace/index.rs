//! The live index of one workspace: every file classified, the parsed
//! `wisch.json`, and lookups with "did you mean" suggestions. Mirrors
//! `createWorkspaceIndex` in src/core/workspace/index.ts.
//!
//! The TypeScript index subscribes to the provider's watch. filekit watches
//! by polling instead, so the caller polls its `Watch` and passes the
//! events to `apply`; when `apply` returns, the index is up to date and the
//! caller can notify its listeners. Dropping the index stops all updates.
use super::{Entry, Kind, classify_file, closest_name, is_ignored};
use crate::storage::{self, Entry as StorageEntry, Storage};
use filekit::Event;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

/// The defaults stored in `wisch.json`. Missing fields stay `None`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct WorkspaceSettings {
    /// `Some(None)` when `wisch.json` says `"profile": null`.
    pub profile: Option<Option<String>>,
    pub theme: Option<String>,
    pub layout: Option<String>,
    pub locale: Option<String>,
    pub paper: Option<String>,
}

impl WorkspaceSettings {
    pub fn to_json(&self) -> Value {
        let mut object = Map::new();
        if let Some(profile) = &self.profile {
            object.insert("profile".into(), json!(profile));
        }
        for (key, value) in [
            ("theme", &self.theme),
            ("layout", &self.layout),
            ("locale", &self.locale),
            ("paper", &self.paper),
        ] {
            if let Some(value) = value {
                object.insert(key.into(), json!(value));
            }
        }
        Value::Object(object)
    }
}

/// Something wrong in the workspace, such as an invalid `wisch.json` or a
/// missing profile.
#[derive(Clone, Debug, PartialEq)]
pub struct Diagnostic {
    pub code: String,
    pub message: String,
    pub suggestion: Option<String>,
}

impl Diagnostic {
    pub fn to_json(&self) -> Value {
        let mut object = json!({"severity": "error", "code": self.code, "message": self.message});
        if let Some(suggestion) = &self.suggestion {
            object["suggestion"] = json!(suggestion);
        }
        object
    }
}

#[derive(Default)]
pub struct WorkspaceIndex {
    by_path: BTreeMap<String, Entry>,
    sorted: Vec<Entry>,
    directories: Vec<String>,
    settings: Option<WorkspaceSettings>,
    diagnostics: Vec<Diagnostic>,
}

impl WorkspaceIndex {
    /// List and classify every file. A missing `wisch.json` is fine; an
    /// invalid one gives a diagnostic. The index never writes files.
    pub async fn load(storage: &impl Storage) -> Self {
        let mut index = Self::default();
        index.refresh(storage).await;
        index
    }

    /// Reload everything, for example after creating an empty folder. Like
    /// the TypeScript index, a failed listing leaves the index as it was.
    pub async fn refresh(&mut self, storage: &impl Storage) {
        let Ok(entries) = storage.list().await else {
            return;
        };
        self.by_path.clear();
        let mut directories = Vec::new();
        for entry in entries {
            match entry {
                StorageEntry::File { path, .. } => {
                    self.by_path.insert(path.clone(), classify_file(&path));
                }
                StorageEntry::Directory { path } if !is_ignored(&path) => directories.push(path),
                _ => {}
            }
        }
        crate::collation::sort(&mut directories);
        self.directories = directories;
        self.commit();
        self.read_settings(storage).await;
    }

    /// Apply the events from one `Watch::poll`, in order.
    pub async fn apply(&mut self, storage: &impl Storage, events: &[Event]) {
        let mut settings_changed = false;
        for event in events {
            let path = match event {
                Event::Deleted { path } => {
                    self.by_path.remove(path);
                    path
                }
                Event::Created { path, .. } | Event::Changed { path, .. } => {
                    self.by_path.insert(path.clone(), classify_file(path));
                    path
                }
            };
            settings_changed |= path == "wisch.json";
        }
        self.commit();
        if settings_changed {
            self.read_settings(storage).await;
        }
    }

    /// Every file, classified and sorted by path.
    pub fn files(&self) -> &[Entry] {
        &self.sorted
    }

    /// Every folder outside dot-folders and `node_modules`, sorted.
    pub fn directories(&self) -> &[String] {
        &self.directories
    }

    /// The parsed `wisch.json`, or `None` when it is missing or invalid.
    pub fn settings(&self) -> Option<&WorkspaceSettings> {
        self.settings.as_ref()
    }

    pub fn diagnostics(&self) -> &[Diagnostic] {
        &self.diagnostics
    }

    /// The profile, theme, layout or template named `name`, or a
    /// diagnostic with the closest existing name as a suggestion.
    pub fn resolve(&self, kind: Kind, name: &str) -> Result<&Entry, Diagnostic> {
        if let Some(entry) = self
            .sorted
            .iter()
            .find(|e| e.kind == kind && e.id() == Some(name))
        {
            return Ok(entry);
        }
        Err(Diagnostic {
            code: format!("missing-{}", kind.name()),
            message: format!("No {} named '{name}' in this workspace.", kind.name()),
            suggestion: closest_name(&self.sorted, &kind, name),
        })
    }

    fn commit(&mut self) {
        let mut sorted: Vec<Entry> = self.by_path.values().cloned().collect();
        sorted.sort_by(|a, b| crate::collation::compare(&a.path, &b.path));
        self.sorted = sorted;
    }

    async fn read_settings(&mut self, storage: &impl Storage) {
        self.settings = None;
        self.diagnostics.clear();
        if !self.by_path.contains_key("wisch.json") {
            return;
        }
        let Ok(file) = storage::read_text(storage, "wisch.json").await else {
            return;
        };
        let parsed = match serde_json::from_str::<Value>(&file.text) {
            Ok(Value::Object(object)) => object,
            Ok(_) => return self.problem("wisch.json must contain a JSON object."),
            Err(error) => return self.problem(&format!("wisch.json is not valid JSON: {error}")),
        };
        let (settings, problem) = parse_settings(&parsed);
        self.settings = Some(settings);
        if let Some(message) = problem {
            self.problem(message);
        }
    }

    fn problem(&mut self, message: &str) {
        self.diagnostics = vec![Diagnostic {
            code: "invalid-workspace-settings".into(),
            message: message.into(),
            suggestion: None,
        }];
    }
}

/// The valid fields, and the message for the last invalid one: like the
/// TypeScript index, each invalid field replaces the previous message.
fn parse_settings(object: &Map<String, Value>) -> (WorkspaceSettings, Option<&'static str>) {
    let mut settings = WorkspaceSettings::default();
    let mut problem = None;
    let non_empty = |key: &str| {
        object
            .get(key)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    if let Some(profile) = object.get("profile") {
        match profile {
            Value::Null => settings.profile = Some(None),
            Value::String(id) => settings.profile = Some(Some(id.clone())),
            _ => problem = Some("The profile setting must be a string or null."),
        }
    }
    if object.contains_key("theme") {
        settings.theme = non_empty("theme");
        if settings.theme.is_none() {
            problem = Some("The theme setting must be a string.");
        }
    }
    if object.contains_key("layout") {
        settings.layout = non_empty("layout");
        if settings.layout.is_none() {
            problem = Some("The layout setting must be a string.");
        }
    }
    if let Some(paper) = object.get("paper") {
        if paper == "a4" || paper == "letter" {
            settings.paper = paper.as_str().map(str::to_owned);
        } else {
            problem = Some("The paper setting must be 'a4' or 'letter'.");
        }
    }
    if object.contains_key("locale") {
        match non_empty("locale") {
            Some(locale) if numbers::valid_locale(&locale) => settings.locale = Some(locale),
            Some(_) => problem = Some("The locale is not a valid BCP 47 language tag."),
            None => problem = Some("The locale setting must be a string."),
        }
    }
    (settings, problem)
}
