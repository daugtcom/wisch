//! The engine's JavaScript interface. Thin wrapper around
//! `crate::json_api::engine`.
use crate::json_api::engine as api;
use crate::render::BUNDLED;
use js_sys::{Map, Uint8Array};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Engine {
    inner: api::Engine,
}

/// The result of one `Engine::run`.
#[wasm_bindgen]
pub struct Output {
    inner: api::Output,
}

#[wasm_bindgen]
impl Output {
    /// JSON: `{missing}` when files are still needed, otherwise `missing: []`
    /// with `read`, the problems (`diagnostics`, `blocking`, `canExport`),
    /// `settings`, what the editor needs (`layout`, `body`, `bodyStartLine`,
    /// `markdown`, `lineMap`) and, after rendering, `pageCount` or `error`.
    #[wasm_bindgen(getter)]
    pub fn report(&self) -> String {
        self.inner.report.clone()
    }

    /// The PDF, if one was asked for and could be made.
    #[wasm_bindgen(getter)]
    pub fn pdf(&self) -> Option<Vec<u8>> {
        self.inner.pdf.clone()
    }
}

/// Paths to file bytes, with `null` for a file that does not exist.
fn files_from(map: &Map) -> BTreeMap<String, Option<Vec<u8>>> {
    let mut files = BTreeMap::new();
    map.for_each(&mut |bytes, path| {
        if let Some(path) = path.as_string() {
            let bytes = (!bytes.is_null()).then(|| Uint8Array::new(&bytes).to_vec());
            files.insert(path, bytes);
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
        api::Engine::from_fonts(&files).map(|inner| Engine { inner })
    }

    /// Check a document and, with `render`, typeset it to PDF, even with
    /// problems, like the preview. `paths` lists the workspace's files.
    #[allow(clippy::too_many_arguments)]
    pub fn run(
        &self,
        paths: Vec<String>,
        files: &Map,
        path: &str,
        source: &str,
        locale: &str,
        today: &str,
        render: bool,
    ) -> Result<Output, String> {
        let files = files_from(files);
        self.inner
            .run(&paths, files, path, source, locale, today, render)
            .map(|inner| Output { inner })
    }
}
