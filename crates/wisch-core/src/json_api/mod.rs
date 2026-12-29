//! The JSON-string API of the core, callable on every target. The wasm module
//! is a thin `#[wasm_bindgen]` wrapper around these functions, and the local
//! server calls them directly.
pub mod agent_commands;
pub mod agents;
#[cfg(feature = "typst")]
pub mod engine;
pub mod frontmatter;
pub mod history;
pub mod move_files;
pub mod plan;
pub mod templates;
pub mod track;
pub mod workspace;

/// A workspace ID from path parts.
pub fn workspace_identity(parts: &[&[u8]]) -> String {
    crate::workspace_identity::workspace_identity(parts)
}

// ----- Formulas ----------------------------------------------------------------

/// Compute frontmatter formulas such as `total: =sum(items, quantity * price)`.
///
/// Mirrors `crates/wisch-core/src/formulas/mod.rs::compute`.
/// `input` is JSON; the result is JSON of `{data, diagnostics}`.
pub fn compute_formulas(input: &str) -> String {
    let input: serde_json::Value = serde_json::from_str(input).expect("input is not valid JSON");
    let result = crate::formulas::compute(&input);
    serde_json::to_string(&result).expect("result is serializable")
}

// ----- Markdown ----------------------------------------------------------------

/// Markdown -> HTML fragment for the clipboard.
///
/// Mirrors `crates/wisch-core/src/markdown/mod.rs::to_html`.
pub fn markdown_to_html(body: &str) -> String {
    crate::markdown::to_html(body)
}

/// Markdown -> Typst markup with diagnostics and line-map.
///
/// Mirrors `crates/wisch-core/src/markdown/mod.rs::to_typst`.
/// `body` is markdown source; the result is JSON of
/// `{typst, diagnostics, lineMap}`.
pub fn markdown_to_typst(body: &str) -> String {
    let result = crate::markdown::to_typst(body);
    serde_json::to_string(&result).expect("result is serializable")
}

// ----- Layouts -----------------------------------------------------------------

/// IDs of the built-in layouts.
pub fn builtin_layout_ids() -> String {
    serde_json::to_string(&crate::layouts::BUILTIN_IDS).expect("layout IDs are serializable")
}

/// Typst source of a built-in layout, or null if the ID is unknown.
pub fn builtin_layout_source(id: &str) -> Option<String> {
    crate::layouts::builtin_source(id).map(str::to_owned)
}

/// Parse a layout field declaration from Typst source.
///
/// Mirrors `crates/wisch-core/src/layouts/fields.rs::parse`.
/// `source` is Typst source; the result is JSON of `{declaration, diagnostics}`.
pub fn parse_layout_fields(source: &str) -> String {
    let result = crate::layouts::parse(source);
    serde_json::to_string(&result).expect("result is serializable")
}

/// Validate document data against a layout declaration.
///
/// Mirrors `crates/wisch-core/src/layouts/fields.rs::validate`.
/// Returns JSON of the diagnostics array.
pub fn validate_layout_fields(declaration: &str, data: &str, profile: &str) -> String {
    let declaration: serde_json::Value =
        serde_json::from_str(declaration).expect("declaration is not valid JSON");
    let data: serde_json::Value = serde_json::from_str(data).expect("data is not valid JSON");
    let profile: serde_json::Value =
        serde_json::from_str(profile).expect("profile is not valid JSON");
    let result = crate::layouts::validate(&declaration, &data, &profile);
    serde_json::to_string(&result).expect("result is serializable")
}

// ----- Profiles ----------------------------------------------------------------

/// Validate the structured sender fields of a profile JSON object.
///
/// Returns a JSON array of `{severity, code, message, path}` problems.
/// Mirrors `crates/wisch-core/src/profile.rs::validate`.
pub fn validate_profile(profile: &str) -> String {
    let profile: serde_json::Value =
        serde_json::from_str(profile).expect("profile is not valid JSON");
    let result = crate::profile::validate(&profile);
    serde_json::to_string(&result).expect("result is serializable")
}

// ----- Theme -------------------------------------------------------------------

/// Escape a string as a Typst string literal.
pub fn typst_string(value: &str) -> String {
    crate::theme::string(value)
}

/// IDs of the built-in themes.
pub fn builtin_theme_ids() -> String {
    serde_json::to_string(&crate::theme::BUILTIN_IDS).expect("theme IDs are serializable")
}

/// The default theme as theme JSON.
pub fn default_theme() -> String {
    let result = crate::theme::default_theme();
    serde_json::to_string(&result).expect("result is serializable")
}

/// Parse theme JSON, returning `{theme, diagnostics}`.
pub fn parse_theme(source: &str) -> String {
    let source: serde_json::Value = serde_json::from_str(source).expect("source is not valid JSON");
    let result = crate::theme::parse(&source);
    serde_json::to_string(&result).expect("result is serializable")
}

/// Whether `id` names a built-in theme.
pub fn is_builtin_theme(id: &str) -> bool {
    crate::theme::is_builtin(id)
}

/// Lookup a built-in theme by id; returns theme JSON or null.
pub fn builtin_theme(id: &str) -> Option<String> {
    crate::theme::builtin_theme(id)
        .map(|t| serde_json::to_string(&t).expect("builtin theme serializes"))
}

// ----- Date ----------------------------------------------------------------------

/// Check if a string is a real calendar date (`YYYY-MM-DD`).
pub fn is_calendar_date(value: &str) -> bool {
    crate::pipeline::is_calendar_date(value)
}

/// Check if a value is blank (null or empty string).
pub fn is_blank_date(value: &str) -> bool {
    value.trim().is_empty()
}

/// Add / update `currentDate` and `date` fields from an optional `now` date string.
///
/// `data` is JSON; `now` is a `YYYY-MM-DD` string. Mirrors
/// `crates/wisch-core/src/pipeline.rs::with_document_dates` and
/// `the retired TypeScript core::withDocumentDates`.
pub fn with_document_dates(data: &str, now: &str) -> String {
    let data: serde_json::Value = serde_json::from_str(data).expect("data is not valid JSON");
    serde_json::to_string(&crate::pipeline::with_document_dates(&data, now))
        .expect("must be serializable")
}

// ----- Paper ---------------------------------------------------------------------

/// Default paper format.
pub fn default_paper_format() -> String {
    crate::paper::DEFAULT_PAPER_FORMAT.to_owned()
}

/// Paper formats as JSON array: `["a4", "letter"]`.
pub fn paper_formats() -> String {
    serde_json::to_string(&crate::paper::PAPER_FORMATS).expect("must be serializable")
}

/// Whether a value is a valid paper format (`a4` or `letter`).
pub fn is_paper_format(value: &str) -> bool {
    crate::paper::is_paper_format(value)
}

/// Typst name for a paper format (`a4` -> `"a4"`, `letter` -> `"us-letter"`).
pub fn typst_paper(format: &str) -> String {
    crate::paper::typst_paper(format).to_owned()
}
