//! The workspace index for the main thread. Thin wrapper around
//! `crate::json_api::workspace`.
use crate::json_api::workspace as api;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = classifyFile)]
pub fn classify(path: &str) -> String {
    api::classify(path)
}

#[wasm_bindgen(js_name = WorkspaceIndex)]
#[derive(Default)]
pub struct Index {
    inner: api::Index,
}

#[wasm_bindgen(js_class = WorkspaceIndex)]
impl Index {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn load(&mut self, entries: &str) {
        self.inner.load(entries);
    }

    pub fn apply(&mut self, events: &str) -> bool {
        self.inner.apply(events)
    }

    #[wasm_bindgen(js_name = setSettings)]
    pub fn set_settings(&mut self, text: Option<String>) {
        self.inner.set_settings(text.as_deref());
    }

    pub fn snapshot(&self) -> String {
        self.inner.snapshot()
    }

    pub fn resolve(&self, kind: &str, name: &str) -> String {
        self.inner.resolve(kind, name)
    }
}
