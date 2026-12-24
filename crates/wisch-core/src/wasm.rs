//! The browser interface. Fonts are loaded once per `Engine`; workspace
//! files are passed in as a `Map` from path to bytes, since the core has no
//! file access of its own.
use crate::pipeline::{self, Input};
use crate::render::{BUNDLED, Compiler};
use js_sys::{Map, Uint8Array};
use serde_json::json;
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Engine {
    compiler: Compiler,
}

fn files_from(map: &Map) -> BTreeMap<String, Vec<u8>> {
    let mut files = BTreeMap::new();
    map.for_each(&mut |bytes, path| {
        if let Some(path) = path.as_string() {
            files.insert(path, Uint8Array::new(&bytes).to_vec());
        }
    });
    files
}

#[wasm_bindgen]
impl Engine {
    /// `fonts` are the bundled font files in the order of `BUNDLED`.
    #[wasm_bindgen(constructor)]
    pub fn new(fonts: Vec<Uint8Array>) -> Result<Engine, String> {
        let files = BUNDLED
            .iter()
            .zip(fonts)
            .map(|(name, bytes)| ((*name).to_owned(), bytes.to_vec()))
            .collect();
        Compiler::new(&files)
            .map(|compiler| Engine { compiler })
            .map_err(|e| e.to_string())
    }

    /// Check a document. Returns JSON: `{diagnostics, canExport, settings}`.
    pub fn check(
        &self,
        files: &Map,
        path: &str,
        source: &str,
        locale: &str,
        today: &str,
    ) -> Result<String, String> {
        let workspace = files_from(files);
        let paths: Vec<String> = workspace.keys().cloned().collect();
        let input = Input {
            workspace: &workspace,
            files: &paths,
            path,
            source,
            browser_locale: locale,
            today,
        };
        let analysis = pipeline::analyze(&input).map_err(|e| e.to_string())?;
        let result = json!({"diagnostics": analysis.diagnostics, "canExport": analysis.can_export, "settings": analysis.settings});
        Ok(result.to_string())
    }

    /// Check and render a document to PDF bytes, even with problems, like
    /// the preview.
    pub fn render(
        &self,
        files: &Map,
        path: &str,
        source: &str,
        locale: &str,
        today: &str,
    ) -> Result<Vec<u8>, String> {
        let workspace = files_from(files);
        let paths: Vec<String> = workspace.keys().cloned().collect();
        let input = Input {
            workspace: &workspace,
            files: &paths,
            path,
            source,
            browser_locale: locale,
            today,
        };
        let analysis = pipeline::analyze(&input).map_err(|e| e.to_string())?;
        let project = pipeline::compose(&analysis);
        self.compiler
            .compile(&project, today)
            .map(|pdf| pdf.bytes)
            .map_err(|e| e.to_string())
    }
}
