//! The browser interface, built twice: with `typst` as the engine that runs in
//! a worker, and without it as the small module of the main thread.
use wasm_bindgen::prelude::*;

mod agent_commands;
mod agents;
#[cfg(feature = "typst")]
mod engine;
mod frontmatter;
mod history;
mod move_files;
mod plan;
#[cfg(feature = "storage-contract")]
mod storage_contract;
mod templates;
mod track;
mod workspace;

/// A workspace ID from path parts [Uint8Array].
#[wasm_bindgen(js_name = workspaceIdentity)]
pub fn workspace_identity(parts: Vec<js_sys::Uint8Array>) -> String {
    let bytes: Vec<_> = parts.iter().map(js_sys::Uint8Array::to_vec).collect();
    let parts: Vec<_> = bytes.iter().map(Vec::as_slice).collect();
    crate::workspace_identity::workspace_identity(&parts)
}

// ----- Formulas ----------------------------------------------------------------

/// Compute frontmatter formulas such as `total: =sum(items, quantity * price)`.
///
/// Mirrors `crates/wisch-core/src/formulas/mod.rs::compute`.
/// `input` is JSON; the result is JSON of `{data, diagnostics}`.
#[wasm_bindgen]
pub fn compute_formulas(input: String) -> String {
    let input: serde_json::Value = serde_json::from_str(&input).expect("input is not valid JSON");
    let result = crate::formulas::compute(&input);
    serde_json::to_string(&result).expect("result is serializable")
}

// ----- Markdown ----------------------------------------------------------------

/// Markdown -> HTML fragment for the clipboard.
///
/// Mirrors `crates/wisch-core/src/markdown/mod.rs::to_html`.
#[wasm_bindgen]
pub fn markdown_to_html(body: String) -> String {
    crate::markdown::to_html(&body)
}

/// Markdown -> Typst markup with diagnostics and line-map.
///
/// Mirrors `crates/wisch-core/src/markdown/mod.rs::to_typst`.
/// `body` is markdown source; the result is JSON of
/// `{typst, diagnostics, lineMap}`.
#[wasm_bindgen]
pub fn markdown_to_typst(body: String) -> String {
    let result = crate::markdown::to_typst(&body);
    serde_json::to_string(&result).expect("result is serializable")
}

// ----- Layouts -----------------------------------------------------------------

/// IDs of the built-in layouts.
#[wasm_bindgen]
pub fn builtin_layout_ids() -> String {
    serde_json::to_string(&crate::layouts::BUILTIN_IDS).expect("layout IDs are serializable")
}

/// Typst source of a built-in layout, or null if the ID is unknown.
#[wasm_bindgen]
pub fn builtin_layout_source(id: String) -> Option<String> {
    crate::layouts::builtin_source(&id).map(str::to_owned)
}

/// Parse a layout field declaration from Typst source.
///
/// Mirrors `crates/wisch-core/src/layouts/fields.rs::parse`.
/// `source` is Typst source; the result is JSON of `{declaration, diagnostics}`.
#[wasm_bindgen]
pub fn parse_layout_fields(source: String) -> String {
    let result = crate::layouts::parse(&source);
    serde_json::to_string(&result).expect("result is serializable")
}

/// Validate document data against a layout declaration.
///
/// Mirrors `crates/wisch-core/src/layouts/fields.rs::validate`.
/// Returns JSON of the diagnostics array.
#[wasm_bindgen]
pub fn validate_layout_fields(declaration: String, data: String, profile: String) -> String {
    let declaration: serde_json::Value =
        serde_json::from_str(&declaration).expect("declaration is not valid JSON");
    let data: serde_json::Value = serde_json::from_str(&data).expect("data is not valid JSON");
    let profile: serde_json::Value =
        serde_json::from_str(&profile).expect("profile is not valid JSON");
    let result = crate::layouts::validate(&declaration, &data, &profile);
    serde_json::to_string(&result).expect("result is serializable")
}

// ----- Theme -------------------------------------------------------------------

/// Escape a string as a Typst string literal.
#[wasm_bindgen]
pub fn typst_string(value: String) -> String {
    crate::theme::string(&value)
}

/// IDs of the built-in themes.
#[wasm_bindgen]
pub fn builtin_theme_ids() -> String {
    serde_json::to_string(&crate::theme::BUILTIN_IDS).expect("theme IDs are serializable")
}

/// The default theme as theme JSON.
#[wasm_bindgen]
pub fn default_theme() -> String {
    let result = crate::theme::default_theme();
    serde_json::to_string(&result).expect("result is serializable")
}

/// Parse theme JSON, returning `{theme, diagnostics}`.
#[wasm_bindgen]
pub fn parse_theme(source: String) -> String {
    let source: serde_json::Value =
        serde_json::from_str(&source).expect("source is not valid JSON");
    let result = crate::theme::parse(&source);
    serde_json::to_string(&result).expect("result is serializable")
}

/// Whether `id` names a built-in theme.
#[wasm_bindgen]
pub fn is_builtin_theme(id: String) -> bool {
    crate::theme::is_builtin(&id)
}

/// Lookup a built-in theme by id; returns theme JSON or null.
#[wasm_bindgen]
pub fn builtin_theme(id: String) -> Option<String> {
    crate::theme::builtin_theme(&id)
        .map(|t| serde_json::to_string(&t).expect("builtin theme serializes"))
}

// ----- Date ----------------------------------------------------------------------

/// Check if a string is a real calendar date (`YYYY-MM-DD`).
#[wasm_bindgen]
pub fn is_calendar_date(value: String) -> bool {
    crate::pipeline::is_calendar_date(&value)
}

/// Check if a value is blank (null or empty string).
#[wasm_bindgen]
pub fn is_blank_date(value: String) -> bool {
    value.trim().is_empty()
}

/// Add / update `currentDate` and `date` fields from an optional `now` date string.
///
/// `data` is JSON; `now` is a `YYYY-MM-DD` string. Mirrors
/// `crates/wisch-core/src/pipeline.rs::with_document_dates` and
/// `the retired TypeScript core::withDocumentDates`.
#[wasm_bindgen]
pub fn with_document_dates(data: String, now: String) -> String {
    let data: serde_json::Value = serde_json::from_str(&data).expect("data is not valid JSON");
    serde_json::to_string(&crate::pipeline::with_document_dates(&data, &now))
        .expect("must be serializable")
}

// ----- Paper ---------------------------------------------------------------------

/// Default paper format.
#[wasm_bindgen]
pub fn default_paper_format() -> String {
    crate::paper::DEFAULT_PAPER_FORMAT.to_owned()
}

/// Paper formats as JSON array: `["a4", "letter"]`.
#[wasm_bindgen]
pub fn paper_formats() -> String {
    serde_json::to_string(&crate::paper::PAPER_FORMATS).expect("must be serializable")
}

/// Whether a value is a valid paper format (`a4` or `letter`).
#[wasm_bindgen]
pub fn is_paper_format(value: String) -> bool {
    crate::paper::is_paper_format(&value)
}

/// Typst name for a paper format (`a4` -> `"a4"`, `letter` -> `"us-letter"`).
#[wasm_bindgen]
pub fn typst_paper(format: String) -> String {
    crate::paper::typst_paper(&format).to_owned()
}
