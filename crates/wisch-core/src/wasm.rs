//! The browser interface, built twice: with `typst` as the engine that runs in
//! a worker, and without it as the small module of the main thread. Every
//! export is a thin `#[wasm_bindgen]` wrapper around `crate::json_api`.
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
    crate::json_api::workspace_identity(&parts)
}

// ----- Formulas ----------------------------------------------------------------

/// Compute frontmatter formulas such as `total: =sum(items, quantity * price)`.
#[wasm_bindgen]
pub fn compute_formulas(input: String) -> String {
    crate::json_api::compute_formulas(&input)
}

// ----- Markdown ----------------------------------------------------------------

/// Markdown -> HTML fragment for the clipboard.
#[wasm_bindgen]
pub fn markdown_to_html(body: String) -> String {
    crate::json_api::markdown_to_html(&body)
}

/// Markdown -> Typst markup with diagnostics and line-map.
#[wasm_bindgen]
pub fn markdown_to_typst(body: String) -> String {
    crate::json_api::markdown_to_typst(&body)
}

// ----- Layouts -----------------------------------------------------------------

/// IDs of the built-in layouts.
#[wasm_bindgen]
pub fn builtin_layout_ids() -> String {
    crate::json_api::builtin_layout_ids()
}

/// Typst source of a built-in layout, or null if the ID is unknown.
#[wasm_bindgen]
pub fn builtin_layout_source(id: String) -> Option<String> {
    crate::json_api::builtin_layout_source(&id)
}

/// Parse a layout field declaration from Typst source.
#[wasm_bindgen]
pub fn parse_layout_fields(source: String) -> String {
    crate::json_api::parse_layout_fields(&source)
}

/// Validate document data against a layout declaration.
#[wasm_bindgen]
pub fn validate_layout_fields(declaration: String, data: String, profile: String) -> String {
    crate::json_api::validate_layout_fields(&declaration, &data, &profile)
}

// ----- Profiles ----------------------------------------------------------------

/// Validate the structured sender fields of a profile JSON object.
#[wasm_bindgen]
pub fn validate_profile(profile: String) -> String {
    crate::json_api::validate_profile(&profile)
}

// ----- Theme -------------------------------------------------------------------

/// Escape a string as a Typst string literal.
#[wasm_bindgen]
pub fn typst_string(value: String) -> String {
    crate::json_api::typst_string(&value)
}

/// IDs of the built-in themes.
#[wasm_bindgen]
pub fn builtin_theme_ids() -> String {
    crate::json_api::builtin_theme_ids()
}

/// The default theme as theme JSON.
#[wasm_bindgen]
pub fn default_theme() -> String {
    crate::json_api::default_theme()
}

/// Parse theme JSON, returning `{theme, diagnostics}`.
#[wasm_bindgen]
pub fn parse_theme(source: String) -> String {
    crate::json_api::parse_theme(&source)
}

/// Whether `id` names a built-in theme.
#[wasm_bindgen]
pub fn is_builtin_theme(id: String) -> bool {
    crate::json_api::is_builtin_theme(&id)
}

/// Lookup a built-in theme by id; returns theme JSON or null.
#[wasm_bindgen]
pub fn builtin_theme(id: String) -> Option<String> {
    crate::json_api::builtin_theme(&id)
}

// ----- Date ----------------------------------------------------------------------

/// Check if a string is a real calendar date (`YYYY-MM-DD`).
#[wasm_bindgen]
pub fn is_calendar_date(value: String) -> bool {
    crate::json_api::is_calendar_date(&value)
}

/// Check if a value is blank (null or empty string).
#[wasm_bindgen]
pub fn is_blank_date(value: String) -> bool {
    crate::json_api::is_blank_date(&value)
}

/// Add / update `currentDate` and `date` fields from an optional `now` date string.
#[wasm_bindgen]
pub fn with_document_dates(data: String, now: String) -> String {
    crate::json_api::with_document_dates(&data, &now)
}

// ----- Paper ---------------------------------------------------------------------

/// Default paper format.
#[wasm_bindgen]
pub fn default_paper_format() -> String {
    crate::json_api::default_paper_format()
}

/// Paper formats as JSON array: `["a4", "letter"]`.
#[wasm_bindgen]
pub fn paper_formats() -> String {
    crate::json_api::paper_formats()
}

/// Whether a value is a valid paper format (`a4` or `letter`).
#[wasm_bindgen]
pub fn is_paper_format(value: String) -> bool {
    crate::json_api::is_paper_format(&value)
}

/// Typst name for a paper format (`a4` -> `"a4"`, `letter` -> `"us-letter"`).
#[wasm_bindgen]
pub fn typst_paper(format: String) -> String {
    crate::json_api::typst_paper(&format)
}
