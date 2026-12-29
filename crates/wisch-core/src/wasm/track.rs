//! The document tracker for the main thread. Thin wrapper around
//! `crate::json_api::track`.
use crate::json_api::track as api;
use wasm_bindgen::prelude::*;

/// One open document's outside-change, conflict and save state.
#[wasm_bindgen(js_name = DocumentTracker)]
pub struct Tracker {
    inner: api::Tracker,
}

#[wasm_bindgen(js_class = DocumentTracker)]
impl Tracker {
    /// Opens the document. `files` maps paths to `{text, tag}` or null for a
    /// missing file; it must include `path`.
    #[wasm_bindgen(constructor)]
    pub fn new(path: &str, files: &str) -> Result<Tracker, String> {
        api::Tracker::new(path, files).map(|inner| Tracker { inner })
    }

    /// The normalized document path.
    pub fn path(&self) -> String {
        self.inner.path()
    }

    #[wasm_bindgen(js_name = baseVersionTag)]
    pub fn base_version_tag(&self) -> Option<String> {
        self.inner.base_version_tag()
    }

    #[wasm_bindgen(js_name = savedSource)]
    pub fn saved_source(&self) -> Option<String> {
        self.inner.saved_source()
    }

    #[wasm_bindgen(js_name = isDirty)]
    pub fn is_dirty(&self) -> bool {
        self.inner.is_dirty()
    }

    pub fn edit(&mut self, source: &str) {
        self.inner.edit(source);
    }

    #[wasm_bindgen(js_name = confirmTag)]
    pub fn confirm_tag(&mut self, tag: String) {
        self.inner.confirm_tag(tag);
    }

    /// A copy of the tracker's state, for retrying a failed write.
    pub fn duplicate(&self) -> Tracker {
        Tracker {
            inner: self.inner.duplicate(),
        }
    }

    /// Handles the watch events of one poll. Returns `{need}` or
    /// `{events}`.
    pub fn apply(&mut self, events: &str, files: &str) -> String {
        self.inner.apply(events, files)
    }

    /// Saves the editor text if the file is still at the base tag. Returns
    /// `{need}`, or `{actions, result}`.
    pub fn save(&mut self, source: &str, files: &str) -> String {
        self.inner.save(source, files)
    }

    /// Resolves a conflict with `keep-mine`, `keep-theirs` or `keep-copy`.
    #[wasm_bindgen(js_name = resolveConflict)]
    pub fn resolve_conflict(&mut self, name: &str, mine: Option<String>, files: &str) -> String {
        self.inner.resolve_conflict(name, mine.as_deref(), files)
    }
}
