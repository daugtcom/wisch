//! The document tracker for the main thread. The caller supplies the files
//! read and runs the planned writes; see `src/core-wasm/track.ts`.
use crate::planned::Planned;
use crate::storage::Error as StorageError;
use crate::sync::{self, ConflictChoice, DocumentTracker, ResolveError, SaveError, TrackEvent};
use crate::wasm::plan;
use filekit::Event;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

fn parse(input: &str) -> Value {
    serde_json::from_str(input).expect("input is JSON")
}

fn parse_events(events: &str) -> Vec<Event> {
    let value = parse(events);
    value
        .as_array()
        .into_iter()
        .flatten()
        .map(|event| {
            let path = plan::text(&event["path"]);
            let tag = plan::text(&event["versionTag"]);
            match event["type"].as_str() {
                Some("deleted") => Event::Deleted { path },
                Some("created") => Event::Created { path, tag },
                _ => Event::Changed { path, tag },
            }
        })
        .collect()
}

fn event_json(event: TrackEvent) -> Value {
    match event {
        TrackEvent::Reloaded { source, tag } => json!({
            "type": "reloaded",
            "source": source,
            "versionTag": tag,
        }),
        TrackEvent::Conflict {
            external_source,
            external_tag,
        } => json!({
            "type": "conflict",
            "externalSource": external_source,
            "externalVersionTag": external_tag,
        }),
    }
}

fn choice(name: &str) -> Option<ConflictChoice> {
    match name {
        "keep-mine" => Some(ConflictChoice::KeepMine),
        "keep-theirs" => Some(ConflictChoice::KeepTheirs),
        "keep-copy" => Some(ConflictChoice::KeepCopy),
        _ => None,
    }
}

fn save_result(value: Result<filekit::Tag, SaveError>, tags: &crate::planned::Tags) -> Value {
    match value {
        Ok(tag) => json!({
            "kind": "saved",
            "versionTag": plan::expect_json(&tags.expr(&tag)),
        }),
        Err(SaveError::Conflict {
            external_source,
            external_tag,
        }) => json!({
            "kind": "conflict",
            "externalSource": external_source,
            "externalVersionTag": external_tag,
        }),
        Err(SaveError::Storage(error)) => json!({
            "kind": "error",
            "error": storage_error(error),
        }),
    }
}

fn resolve_result(
    value: Result<sync::Resolved, ResolveError>,
    tags: &crate::planned::Tags,
) -> Value {
    match value {
        Ok(resolved) => json!({
            "kind": "resolved",
            "source": resolved.source,
            "versionTag": resolved
                .tag
                .as_ref()
                .map(|tag| plan::expect_json(&tags.expr(tag))),
        }),
        Err(error) => json!({"kind": "error", "message": error.to_string()}),
    }
}

fn storage_error(error: StorageError) -> Value {
    match error {
        StorageError::InvalidPath(path) => json!({"code": "invalid-path", "path": path}),
        StorageError::NotFound(path) => json!({"code": "not-found", "path": path}),
        StorageError::Conflict { path, actual } => json!({
            "code": "conflict",
            "path": path,
            "actualVersionTag": actual,
        }),
        StorageError::PermissionLost => json!({"code": "permission-lost"}),
        other => json!({"code": "internal", "message": other.to_string()}),
    }
}

/// One open document's outside-change, conflict and save state.
#[wasm_bindgen(js_name = DocumentTracker)]
pub struct Tracker {
    inner: DocumentTracker,
}

#[wasm_bindgen(js_class = DocumentTracker)]
impl Tracker {
    /// Opens the document. `files` maps paths to `{text, tag}` or null for a
    /// missing file; it must include `path`.
    #[wasm_bindgen(constructor)]
    pub fn new(path: &str, files: &str) -> Result<Tracker, String> {
        let supplied = plan::files(files);
        let planned = Planned::new(&supplied, Vec::new());
        let run = planned.run(async |storage| DocumentTracker::open(storage, path).await);
        if let Some(path) = run.missing {
            return Err(format!("The file {path} was not supplied."));
        }
        match run.value {
            Ok(inner) => Ok(Tracker { inner }),
            Err(error) => Err(error.to_string()),
        }
    }

    /// The normalized document path.
    pub fn path(&self) -> String {
        self.inner.path().to_owned()
    }

    #[wasm_bindgen(js_name = baseVersionTag)]
    pub fn base_version_tag(&self) -> Option<String> {
        self.inner.base_version_tag().map(str::to_owned)
    }

    #[wasm_bindgen(js_name = savedSource)]
    pub fn saved_source(&self) -> Option<String> {
        self.inner.saved_source().map(str::to_owned)
    }

    #[wasm_bindgen(js_name = isDirty)]
    pub fn is_dirty(&self) -> bool {
        self.inner.is_dirty()
    }

    pub fn edit(&mut self, source: &str) {
        self.inner.edit(source);
    }

    /// Replace the placeholder tag of a planned write with the tag the
    /// provider returned.
    #[wasm_bindgen(js_name = confirmTag)]
    pub fn confirm_tag(&mut self, tag: String) {
        self.inner.confirm_version_tag(tag);
    }

    /// A copy of the tracker's state, for retrying a failed write.
    pub fn duplicate(&self) -> Tracker {
        Tracker {
            inner: self.inner.clone(),
        }
    }

    /// Handles the watch events of one poll. Returns `{need}` or
    /// `{events}`.
    pub fn apply(&mut self, events: &str, files: &str) -> String {
        let events = parse_events(events);
        let supplied = plan::files(files);
        let planned = Planned::new(&supplied, Vec::new());
        let snapshot = self.inner.clone();
        let run = planned.run(async |storage| self.inner.apply(storage, &events).await);
        if let Some(path) = run.missing {
            self.inner = snapshot;
            return json!({"need": path}).to_string();
        }
        let events: Vec<Value> = run.value.into_iter().map(event_json).collect();
        json!({"actions": [], "result": events}).to_string()
    }

    /// Saves the editor text if the file is still at the base tag. Returns
    /// `{need}`, or `{actions, result}`.
    pub fn save(&mut self, source: &str, files: &str) -> String {
        let supplied = plan::files(files);
        let planned = Planned::new(&supplied, Vec::new());
        let snapshot = self.inner.clone();
        let run = planned.run(async |storage| self.inner.save(storage, source).await);
        if let Some(path) = run.missing {
            self.inner = snapshot;
            return json!({"need": path}).to_string();
        }
        let crate::planned::PlanRun {
            value,
            actions,
            tags,
            ..
        } = run;
        let result = save_result(value, &tags);
        let actions: Vec<Value> = actions.iter().map(plan::action_json).collect();
        json!({"actions": actions, "result": result}).to_string()
    }

    /// Resolves a conflict with `keep-mine`, `keep-theirs` or `keep-copy`.
    #[wasm_bindgen(js_name = resolveConflict)]
    pub fn resolve_conflict(&mut self, name: &str, mine: Option<String>, files: &str) -> String {
        let Some(choice) = choice(name) else {
            return json!({
                "actions": [],
                "result": {"kind": "error", "message": "Unknown choice."},
            })
            .to_string();
        };
        let supplied = plan::files(files);
        let planned = Planned::new(&supplied, Vec::new());
        let snapshot = self.inner.clone();
        let run = planned.run(async |storage| {
            self.inner
                .resolve_conflict(storage, choice, mine.as_deref())
                .await
        });
        if let Some(path) = run.missing {
            self.inner = snapshot;
            return json!({"need": path}).to_string();
        }
        let crate::planned::PlanRun {
            value,
            actions,
            tags,
            ..
        } = run;
        let result = resolve_result(value, &tags);
        let actions: Vec<Value> = actions.iter().map(plan::action_json).collect();
        json!({"actions": actions, "result": result}).to_string()
    }
}
