//! The engine's interface without JavaScript types. Fonts are loaded once per
//! `Engine`. The core has no file access of its own: `run` asks for the
//! workspace files it reads, and the caller supplies them and calls again.
use crate::diagnostics;
use crate::pipeline::{self, Analysis, Input};
use crate::render::Compiler;
use crate::requested::Requested;
use serde_json::{Value, json};
use std::collections::BTreeMap;

pub struct Engine {
    compiler: Compiler,
}

/// The result of one `Engine::run`.
pub struct Output {
    pub report: String,
    pub pdf: Option<Vec<u8>>,
}

impl Output {
    fn report_only(report: &Value) -> Self {
        Self {
            report: report.to_string(),
            pdf: None,
        }
    }
}

impl Engine {
    /// Wrap a compiler whose fonts are already loaded.
    pub fn new(compiler: Compiler) -> Self {
        Self { compiler }
    }

    /// Build an engine from the bundled font files, keyed by name as in
    /// `BUNDLED`.
    pub fn from_fonts(files: &BTreeMap<String, Vec<u8>>) -> Result<Self, String> {
        Compiler::new(files)
            .map(Self::new)
            .map_err(|e| e.to_string())
    }

    /// Check a document and, with `render`, typeset it to PDF, even with
    /// problems, like the preview. `paths` lists the workspace's files and
    /// `files` maps workspace paths to their bytes, or `None` when absent.
    #[allow(clippy::too_many_arguments)]
    pub fn run(
        &self,
        paths: &[String],
        files: BTreeMap<String, Option<Vec<u8>>>,
        path: &str,
        source: &str,
        locale: &str,
        today: &str,
        render: bool,
    ) -> Result<Output, String> {
        let workspace = Requested::new(files);
        let input = Input {
            workspace: &workspace,
            files: paths,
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
