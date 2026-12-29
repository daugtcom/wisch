//! The twelve agent tools (docs/spec/agents.md and agent-commands.md), for
//! the command line tool, the MCP server and WebMCP in the browser.
//! Mirrors the retired TypeScript core: the same names, JSON input and output
//! shapes and error codes, and the same schemas (`schemas.json` is
//! generated from the retired TypeScript core).
//!
//! Every write takes `baseVersionTag` and goes through storage with that
//! tag, so an agent can never overwrite a newer file: a mismatch writes
//! nothing and returns `stale` with the current tag. Sending and payment status belong to bookkeeping
//! outside Wisch.
//!
//! Rendering uses the Rust engine through `Renderer`, which
//! `render::Compiler` implements.
mod analyze;
pub(crate) mod edits;
mod error;
pub(crate) mod input;
mod tools;
mod versions;

pub use analyze::{Analyzed, analyze_document, analyze_source};
pub use edits::{add_template_field, replace_exact_text, set_frontmatter_field};
pub use error::{AgentError, Code};
pub use versions::version_tool_schemas;

use crate::history::Timestamp;
use crate::pipeline::Analysis;
use crate::storage::Storage;
use serde_json::{Value, json};

/// The tool names, in the order of the schemas.
pub const TOOL_NAMES: [&str; 12] = [
    "list_workspace",
    "read_file",
    "get_layout_fields",
    "create_document",
    "set_field",
    "replace_text",
    "write_document",
    "write_file",
    "validate",
    "render_preview",
    "save_version",
    "prepare_export",
];

/// `{name, description, inputSchema, outputSchema}` for every tool, for
/// MCP and WebMCP registration. Identical to `AGENT_COMMAND_SCHEMAS`.
pub fn tool_schemas() -> Value {
    serde_json::from_str(include_str!("schemas.json")).unwrap_or(Value::Null)
}

/// The core has no clock: the caller supplies the time for history
/// entries and today's local date for documents without a date.
pub trait Clock {
    fn now(&self) -> Timestamp;
    /// Today in the user's time zone, as `YYYY-MM-DD`.
    fn today(&self) -> String;
}

/// A rendered document.
pub struct RenderOutput {
    pub pdf: Vec<u8>,
    pub page_count: usize,
    /// Small page images for previews; may be empty.
    pub pages: Vec<Vec<u8>>,
    pub warnings: Vec<String>,
}

pub trait Renderer {
    fn render(&self, analysis: &Analysis, today: &str) -> Result<RenderOutput, String>;

    fn render_preview(&self, analysis: &Analysis, today: &str) -> Result<Preview, String> {
        let output = self.render(analysis, today)?;
        Ok(Preview {
            page_count: output.page_count,
            pages: output.pages,
            warnings: output.warnings,
        })
    }
}

/// The Rust engine. Page images need the `pages` feature.
#[cfg(feature = "typst")]
impl Renderer for crate::render::Compiler {
    fn render(&self, analysis: &Analysis, today: &str) -> Result<RenderOutput, String> {
        let project = crate::pipeline::compose(analysis);
        let pdf = self.compile(&project, today).map_err(|e| e.to_string())?;
        Ok(RenderOutput {
            pdf: pdf.bytes,
            page_count: pdf.pages,
            pages: Vec::new(),
            warnings: Vec::new(),
        })
    }

    #[cfg(feature = "pages")]
    fn render_preview(&self, analysis: &Analysis, today: &str) -> Result<Preview, String> {
        let project = crate::pipeline::compose(analysis);
        let (page_count, pages) = self.preview(&project, today).map_err(|e| e.to_string())?;
        Ok(Preview {
            page_count,
            pages,
            warnings: Vec::new(),
        })
    }
}

/// The tools over one workspace.
pub struct AgentCommands<'a, S> {
    pub storage: S,
    pub clock: &'a dyn Clock,
    pub renderer: Option<&'a dyn Renderer>,
    /// Used when neither the document nor `wisch.json` sets a locale.
    pub browser_locale: String,
}

impl<S: Storage> AgentCommands<'_, S> {
    /// Run a tool by name with JSON input. Returns `{ok: true, value}` or
    /// `{ok: false, error}`, never panics. PDF and page bytes are base64
    /// strings.
    pub async fn call(&self, name: &str, input: &Value) -> Value {
        let result = match name {
            "list_workspace" => self.list_workspace().await,
            "read_file" => self.read_file(input).await,
            "get_layout_fields" => self.get_layout_fields(input).await,
            "create_document" => self.create_document(input).await,
            "set_field" => self.set_field(input).await,
            "replace_text" => self.replace_text(input).await,
            "write_document" => self.write_document(input).await,
            "write_file" => self.write_file(input).await,
            "validate" => self.validate(input).await,
            "render_preview" => self
                .render_preview(input)
                .await
                .map(|preview| preview.to_json()),
            "save_version" => self.save_version(input).await,
            "prepare_export" => self
                .prepare_export(input)
                .await
                .map(|export| export.to_json()),
            _ => Err(AgentError::invalid_input(format!("Unknown tool '{name}'."))),
        };
        match result {
            Ok(value) => json!({"ok": true, "value": value}),
            Err(error) => json!({"ok": false, "error": error.to_json()}),
        }
    }
}

/// `render_preview`'s value.
pub struct Preview {
    pub page_count: usize,
    pub pages: Vec<Vec<u8>>,
    pub warnings: Vec<String>,
}

impl Preview {
    pub fn to_json(&self) -> Value {
        let pages: Vec<String> = self.pages.iter().map(|page| base64(page)).collect();
        json!({"pageCount": self.page_count, "pages": pages, "warnings": self.warnings})
    }
}

/// `prepare_export`'s value.
pub struct Export {
    pub pdf: Vec<u8>,
    pub page_count: usize,
    pub warnings: Vec<String>,
}

impl Export {
    pub fn to_json(&self) -> Value {
        json!({"pdf": base64(&self.pdf), "pageCount": self.page_count, "warnings": self.warnings})
    }
}

/// Standard base64 with padding, for bytes in JSON results.
fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn encodes_base64() {
        assert_eq!(super::base64(b""), "");
        assert_eq!(super::base64(b"f"), "Zg==");
        assert_eq!(super::base64(b"fo"), "Zm8=");
        assert_eq!(super::base64(b"foo"), "Zm9v");
        assert_eq!(super::base64(b"%PDF-fake"), "JVBERi1mYWtl");
    }
}
