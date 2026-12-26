//! The browser interface. Fonts are loaded once per `Engine`. The core has no
//! file access of its own: `run` asks for the workspace files it reads, and
//! the caller supplies them and calls again.
use crate::diagnostics;
use crate::pipeline::{self, Analysis, Input};
use crate::render::{BUNDLED, Compiler};
use crate::requested::Requested;
use js_sys::{Map, Uint8Array};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(js_name = workspaceIdentity)]
pub fn workspace_identity(parts: Vec<Uint8Array>) -> String {
    let bytes: Vec<_> = parts.iter().map(Uint8Array::to_vec).collect();
    let parts: Vec<_> = bytes.iter().map(Vec::as_slice).collect();
    crate::workspace_identity::workspace_identity(&parts)
}

#[wasm_bindgen]
pub struct Engine {
    compiler: Compiler,
}

/// The result of one `Engine::run`.
#[wasm_bindgen]
pub struct Output {
    report: String,
    pdf: Option<Vec<u8>>,
}

impl Output {
    fn report_only(report: &Value) -> Self {
        Self {
            report: report.to_string(),
            pdf: None,
        }
    }
}

#[wasm_bindgen]
impl Output {
    /// JSON: `{missing}` when files are still needed, otherwise `missing: []`
    /// with `read`, the problems (`diagnostics`, `blocking`, `canExport`),
    /// `settings`, what the editor needs (`layout`, `body`, `bodyStartLine`,
    /// `markdown`, `lineMap`) and, after rendering, `pageCount` or `error`.
    #[wasm_bindgen(getter)]
    pub fn report(&self) -> String {
        self.report.clone()
    }

    /// The PDF, if one was asked for and could be made.
    #[wasm_bindgen(getter)]
    pub fn pdf(&self) -> Option<Vec<u8>> {
        self.pdf.clone()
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
        Compiler::new(&files)
            .map(|compiler| Engine { compiler })
            .map_err(|e| e.to_string())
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
        let workspace = Requested::new(files_from(files));
        let input = Input {
            workspace: &workspace,
            files: &paths,
            path,
            source,
            browser_locale: locale,
            today,
        };
        let analysis = pipeline::analyze(&input).map_err(|e| e.to_string())?;
        let missing = workspace.missing();
        if !missing.is_empty() {
            return Ok(Output::report_only(&json!({ "missing": missing })));
        }
        let mut report = report_of(&analysis, workspace.read_paths());
        let mut output = None;
        if render {
            // A typesetting failure still returns the problems found before it.
            match self.compiler.compile(&pipeline::compose(&analysis), today) {
                Ok(pdf) => {
                    report["pageCount"] = json!(pdf.pages);
                    output = Some(pdf.bytes);
                }
                Err(error) => report["error"] = json!(error.to_string()),
            }
        }
        Ok(Output {
            report: report.to_string(),
            pdf: output,
        })
    }
}

fn report_of(analysis: &Analysis, read: Vec<String>) -> Value {
    let gate = diagnostics::can_export(&analysis.diagnostics);
    let blocking = gate.get("blocking").cloned();
    json!({
        "missing": [],
        "read": read,
        "diagnostics": analysis.diagnostics,
        "blocking": blocking.unwrap_or_else(|| Value::Array(Vec::new())),
        "canExport": analysis.can_export,
        "settings": analysis.settings,
        "layout": {"declaration": analysis.declaration},
        "body": analysis.body,
        "bodyStartLine": analysis.body_start,
        "markdown": analysis.markdown,
        "lineMap": analysis.line_map,
    })
}
