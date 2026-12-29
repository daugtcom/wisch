//! The render pipeline (docs/spec/document-format.md):
//!
//! source → frontmatter → profile, theme and layout → formulas →
//! placeholders → Markdown to Typst → theme preamble and layout → Typst
//! project with media and fonts.
//!
//! Mirrors `analyzeSource` in the retired TypeScript core and
//! `composeTypst` in the retired TypeScript core Workspace files come from
//! the caller, and so does today's date: the core has no clock.
use crate::assets::{self, Assets, ReadError, Workspace};
use crate::render::Project;
use crate::workspace::{self, Entry, Kind};
use crate::{
    diagnostics, document, formulas, invoice, layouts, markdown, payment_qr, placeholders, profile,
    settings, theme,
};
use serde_json::{Map, Value, json};

/// Signature lines for `:::signatures`, one column per signer, never split
/// across pages.
const SIGNATURES: &str = r#"#let wisch-signatures(signers) = block(breakable: false, grid(
  columns: (1fr,) * calc.max(signers.len(), 1),
  column-gutter: 12mm,
  ..signers.map(s => block(breakable: false)[
    #v(14mm)
    #line(length: 100%, stroke: 0.5pt)
    #if s.name != none [#s.name \ ]
    #if s.role != none [#s.role \ ]
    #if s.party != none [#s.party]
  ])
))
"#;

/// Vector QR code for `::qr`: dark modules as rectangles on a white square
/// with a four-module quiet zone, always black on white regardless of the
/// theme colours. The optional label and link address sit under the code.
const QR: &str = r##"#let wisch-qr(rows, width: 35mm, label: none, address: none) = block(
  breakable: false,
  width: 100%,
  align(center, {
    let modules = rows.len()
    let cell = width / (modules + 8)
    box(width: width, height: width, {
      place(top + left, rect(width: width, height: width, fill: rgb("#ffffff"), stroke: none))
      for (y, row) in rows.enumerate() {
        let cells = row.clusters()
        let x = 0
        while x < cells.len() {
          if cells.at(x) == "1" {
            let start = x
            while x < cells.len() and cells.at(x) == "1" { x += 1 }
            place(
              top + left,
              dx: (start + 4) * cell,
              dy: (y + 4) * cell,
              rect(width: (x - start) * cell, height: cell, fill: rgb("#000000"), stroke: none),
            )
          } else {
            x += 1
          }
        }
      }
    })
    if label != none or address != none {
      v(2mm)
      if label != none { text(label) }
      if label != none and address != none { linebreak() }
      if address != none {
        text(size: 0.85em, link(address)[#address])
      }
    }
  })
)
"##;

/// EPC payment QR code with its printed account, amount and reference text.
/// Account holder, IBAN, amount and reference are always printed beside the
/// code, which stays black on white with a quiet zone in every theme.
const PAYMENT_QR: &str = r##"#let wisch-payment-qr(data, width: 35mm) = block(
  breakable: false,
  grid(
    columns: (width, 1fr),
    column-gutter: 6mm,
    align: (left + top, left + top),
    wisch-qr(data.rows, width: width),
    {
      text(size: 0.75em, weight: "bold", tracking: 0.06em, upper(data.title))
      v(2mm)
      set text(size: 0.9em)
      for row in data.details {
        text([#row.at(0): #row.at(1)])
        linebreak()
      }
    },
  ),
)
"##;

fn value_text(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn payment_qr_context(
    computed: &Value,
    profile: &Value,
    locale: &str,
    currency: &Value,
) -> payment_qr::Context {
    payment_qr::Context {
        locale: locale.to_owned(),
        name: profile
            .get("account_holder")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        iban: profile
            .get("iban")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        bic: profile
            .get("bic")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        currency: currency
            .as_str()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_owned),
        amount: value_text(computed.get("total")),
        reference: value_text(computed.get("number")),
    }
}

pub struct Input<'a> {
    pub workspace: &'a dyn Workspace,
    /// All file paths in the workspace.
    pub files: &'a [String],
    pub path: &'a str,
    pub source: &'a str,
    pub browser_locale: &'a str,
    /// Today's local date as `YYYY-MM-DD`.
    pub today: &'a str,
}

/// Everything rendering needs, plus every problem found on the way.
pub struct Analysis {
    pub path: String,
    pub computed: Value,
    pub settings: Value,
    pub profile: Option<Value>,
    pub theme_id: String,
    /// A parsed workspace theme; `None` for built-in or missing themes.
    pub theme: Option<Value>,
    pub layout_source: Option<String>,
    /// The fields the layout declares, for forms.
    pub declaration: Value,
    /// The body as written, and its first line in the source.
    pub body: String,
    pub body_start: usize,
    pub markdown: String,
    pub typst: String,
    pub line_map: Value,
    pub assets: Assets,
    pub diagnostics: Value,
    pub can_export: bool,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum Error {
    #[error("Invalid path '{0}'.")]
    InvalidPath(String),
    #[error("Document paths must end in .md.")]
    NotMarkdown,
    #[error("Path '{0}' is inside an ignored folder.")]
    Ignored(String),
    #[error("Path '{0}' is reserved for workspace files, not documents.")]
    Reserved(String),
}

/// Check a document path like `normalizeDocumentPath`.
pub fn document_path(input: &str) -> Result<String, Error> {
    let path =
        crate::paths::normalize(input).ok_or_else(|| Error::InvalidPath(input.to_owned()))?;
    if !path.ends_with(".md") {
        return Err(Error::NotMarkdown);
    }
    let segments: Vec<&str> = path.split('/').collect();
    if segments
        .iter()
        .any(|s| s.starts_with('.') || *s == "node_modules")
    {
        return Err(Error::Ignored(path));
    }
    let reserved = ["profiles", "themes", "layouts", "templates"];
    if segments.len() > 1 && reserved.contains(&segments[0]) {
        return Err(Error::Reserved(path));
    }
    Ok(path)
}

fn read_text(workspace: &dyn Workspace, path: &str) -> Result<String, ReadError> {
    let bytes = workspace.read(path)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// A JSON object from a workspace file, if it is one.
fn read_object(workspace: &dyn Workspace, path: &str) -> Result<Option<Value>, ReadError> {
    let text = read_text(workspace, path)?;
    Ok(serde_json::from_str::<Value>(&text)
        .ok()
        .filter(Value::is_object))
}

fn workspace_problem(message: String) -> Value {
    json!({
        "severity": "error",
        "code": "invalid-workspace-settings",
        "message": message,
        "source": "workspace",
        "location": {"file": "wisch.json"}
    })
}

/// `wisch.json`, if present, and its problems.
fn workspace_settings(workspace: &dyn Workspace) -> (Value, Vec<Value>) {
    let text = match read_text(workspace, "wisch.json") {
        Ok(text) => text,
        Err(_) => return (Value::Null, Vec::new()),
    };
    match serde_json::from_str::<Value>(&text) {
        Ok(value) if value.is_object() => (value, Vec::new()),
        Ok(_) => (
            Value::Null,
            vec![workspace_problem(
                "wisch.json must contain a JSON object.".into(),
            )],
        ),
        Err(error) => {
            let message = format!("wisch.json is not valid JSON: {error}");
            (Value::Null, vec![workspace_problem(message)])
        }
    }
}

/// Add `offset` to the line of every problem located by line.
fn shift_lines(problems: &Value, offset: usize) -> Value {
    let mut shifted = problems.clone();
    for problem in shifted.as_array_mut().into_iter().flatten() {
        if let Some(line) = problem["location"]["line"].as_u64() {
            problem["location"]["line"] = json!(line + offset as u64);
        }
    }
    shifted
}

/// The explicit document date, or today when it is missing or blank, plus
/// `currentDate`. Never written back to the source.
pub fn with_document_dates(data: &Value, today: &str) -> Value {
    let mut dated = data.as_object().cloned().unwrap_or_default();
    let explicit = dated.get("date").cloned().unwrap_or(Value::Null);
    let valid = explicit.as_str().filter(|d| is_calendar_date(d));
    let current = valid.unwrap_or(today).to_owned();
    let blank = explicit.is_null() || explicit.as_str().is_some_and(|s| s.trim().is_empty());
    if blank {
        dated.insert("date".into(), json!(current));
    }
    dated.insert("currentDate".into(), json!(current));
    Value::Object(dated)
}

/// `YYYY-MM-DD` with a real calendar day.
pub fn is_calendar_date(text: &str) -> bool {
    let bytes = text.as_bytes();
    let shape = bytes.len() == 10 && bytes[4] == b'-' && bytes[7] == b'-';
    shape && numbers::valid_date(text)
}

/// The lookups resolution needs: each live entry, and a problem with a
/// suggestion for each missing name it may ask for.
fn reference_index(
    entries: &[Entry],
    document: &Value,
    workspace: &Value,
    suggested: &Value,
) -> Value {
    let mut index = Map::new();
    for entry in entries {
        index.insert(
            format!("{}:{}", entry.kind.name(), entry.id),
            json!({"path": entry.path}),
        );
    }
    for kind in [Kind::Profile, Kind::Theme, Kind::Layout] {
        let mut names = vec![&document[kind.name()], &workspace[kind.name()]];
        if kind == Kind::Theme {
            names.push(suggested);
        }
        for name in names.into_iter().filter_map(Value::as_str) {
            let key = format!("{}:{name}", kind.name());
            if index.contains_key(&key) {
                continue;
            }
            let message = format!("No {} named '{name}' in this workspace.", kind.name());
            let mut problem = json!({"severity": "error", "code": format!("missing-{}", kind.name()), "message": message});
            if let Some(suggestion) = workspace::closest_name(entries, &kind, name) {
                problem["suggestion"] = json!(suggestion);
            }
            index.insert(key, problem);
        }
    }
    Value::Object(index)
}

fn settings_problems(resolved: &Value) -> Value {
    let list = resolved["diagnostics"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let mapped: Vec<Value> = list
        .iter()
        .map(|d| {
            let mut problem = json!({"severity": d["severity"], "code": d["code"], "message": d["message"], "source": "settings"});
            if d["suggestion"].is_string() {
                problem["suggestion"] = d["suggestion"].clone();
            }
            problem
        })
        .collect();
    Value::Array(mapped)
}

struct LoadedTheme {
    theme: Option<Value>,
    problems: Value,
}

fn load_theme(input: &Input, entries: &[Entry], id: &str) -> LoadedTheme {
    let none = LoadedTheme {
        theme: None,
        problems: json!([]),
    };
    if theme::is_builtin(id) {
        return none;
    }
    let Some(entry) = workspace::find(entries, &Kind::Theme, id) else {
        return none;
    };
    let Ok(text) = read_text(input.workspace, &entry.path) else {
        return none;
    };
    match serde_json::from_str::<Value>(&text) {
        Ok(json) => {
            let parsed = theme::parse(&json);
            let problems = diagnostics::adapt("theme", &parsed["diagnostics"], 1, &entry.path);
            LoadedTheme {
                theme: Some(parsed["theme"].clone()),
                problems,
            }
        }
        Err(_) => {
            let problem = json!({
                "severity": "error",
                "code": "invalid-theme",
                "message": "Theme file is not valid JSON.",
                "source": "theme",
                "location": {"file": entry.path}
            });
            LoadedTheme {
                theme: None,
                problems: json!([problem]),
            }
        }
    }
}

/// A workspace layout wins over the built-in layout with the same id.
fn load_layout(input: &Input, entries: &[Entry], id: &str) -> Option<String> {
    let from_workspace = workspace::find(entries, &Kind::Layout, id)
        .and_then(|e| read_text(input.workspace, &e.path).ok());
    from_workspace.or_else(|| layouts::builtin_source(id).map(str::to_owned))
}

fn theme_files(id: &str, theme: &Value) -> assets::ThemeFiles {
    let fonts = theme["fonts"]["files"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    assets::ThemeFiles {
        id: id.to_owned(),
        logo: theme["logo"].as_str().map(str::to_owned),
        fonts: fonts
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
    }
}

/// Whether the document left a derived invoice field out (missing, null or
/// blank), so the shared calculation can supply it to formulas.
fn omitted(value: Option<&Value>) -> bool {
    value.is_none_or(is_blank)
}

/// Copy derived invoice values (`subtotal`, `tax`, `total`, item `amount`)
/// into formula input where the document did not set those fields itself.
/// Returns whether anything changed.
fn inject_invoice_values(base: &Value, derived: &Value, target: &mut Value) -> bool {
    let mut changed = false;
    for field in ["subtotal", "tax", "total"] {
        if omitted(base.get(field))
            && let (Some(value), Some(object)) = (derived.get(field), target.as_object_mut())
            && object.get(field) != Some(value)
        {
            object.insert(field.to_owned(), value.clone());
            changed = true;
        }
    }
    if let (Some(base_items), Some(derived_items), Some(target_items)) = (
        base.get("items").and_then(Value::as_array),
        derived.get("items").and_then(Value::as_array),
        target.get_mut("items").and_then(Value::as_array_mut),
    ) {
        for ((base_item, derived_item), target_item) in base_items
            .iter()
            .zip(derived_items)
            .zip(target_items.iter_mut())
        {
            if omitted(base_item.get("amount"))
                && let (Some(value), Some(object)) =
                    (derived_item.get("amount"), target_item.as_object_mut())
                && object.get("amount") != Some(value)
            {
                object.insert("amount".into(), value.clone());
                changed = true;
            }
        }
    }
    changed
}

fn formula_diagnostics(result: &Value) -> Vec<Value> {
    result["diagnostics"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .map(|d| {
            json!({
                "severity": d["severity"],
                "code": d["code"],
                "message": d["message"],
                "source": "formula",
                "location": {"field": d["path"]}
            })
        })
        .collect()
}

fn invoice_diagnostics(result: &Value) -> Vec<Value> {
    result["diagnostics"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .map(|d| {
            json!({
                "severity": d["severity"],
                "code": d["code"],
                "message": d["message"],
                "source": "layout",
                "location": {"field": d["path"]}
            })
        })
        .collect()
}

/// Run every check and conversion for a document.
pub fn analyze(input: &Input) -> Result<Analysis, Error> {
    let path = document_path(input.path)?;
    let parsed = document::parse(input.source, &path);
    let data = &parsed["data"];
    let body = parsed["body"].as_str().unwrap_or_default();
    let body_start = parsed["bodyStartLine"].as_u64().unwrap_or(1) as usize;
    let frontmatter_problems = diagnostics::adapt("frontmatter", &parsed["diagnostics"], 1, "");

    let entries: Vec<Entry> = input
        .files
        .iter()
        .filter_map(|f| workspace::classify(f))
        .collect();
    let (workspace_settings, workspace_problems) = workspace_settings(input.workspace);

    // Read the profile resolution is about to select, for its suggested theme.
    let document_settings = settings::from_document(data);
    let candidate_id = match document_settings.get("profile") {
        Some(profile) => profile.clone(),
        None => workspace_settings
            .get("profile")
            .cloned()
            .unwrap_or(Value::Null),
    };
    let candidate = candidate_id
        .as_str()
        .and_then(|id| workspace::find(&entries, &Kind::Profile, id))
        .map(|entry| read_object(input.workspace, &entry.path));
    let candidate = match candidate {
        Some(Ok(object)) => Some(object.unwrap_or_else(|| json!({}))),
        _ => None,
    };
    let suggested = candidate
        .as_ref()
        .map_or(Value::Null, |p| p["theme"].clone());
    let suggested = if suggested.is_string() {
        suggested
    } else {
        Value::Null
    };

    let resolved = settings::resolve(&json!({
        "document": document_settings,
        "workspace": workspace_settings,
        "index": reference_index(&entries, &document_settings, &workspace_settings, &suggested),
        "suggested": suggested,
        "browserLocale": input.browser_locale,
    }));
    let mut settings = resolved["settings"].clone();
    let paper = workspace_settings["paper"]
        .as_str()
        .filter(|p| *p == "a4" || *p == "letter")
        .unwrap_or("a4");
    settings["paper"] = json!(paper);
    let settings_problems = settings_problems(&resolved);

    let profile = match settings["profile"].as_str() {
        None => None,
        Some(id) if candidate_id.as_str() == Some(id) => candidate,
        Some(id) => workspace::find(&entries, &Kind::Profile, id)
            .and_then(|entry| read_object(input.workspace, &entry.path).ok())
            .map(|object| object.unwrap_or_else(|| json!({}))),
    };
    let profile_data = profile.clone().unwrap_or(Value::Null);
    // `account_holder` defaults to `name` for rendering without changing the file.
    let render_profile = profile::with_defaults(&profile_data);

    let layout_id = settings["layout"].as_str().unwrap_or("plain").to_owned();
    let layout_source = load_layout(input, &entries, &layout_id);
    let layout = layout_source.as_deref().map(layouts::parse);
    let declaration = layout
        .as_ref()
        .map_or(json!({"fields": {}, "profile": {}}), |l| {
            l["declaration"].clone()
        });
    let layout_problems = layout
        .as_ref()
        .map_or(json!([]), |l| l["diagnostics"].clone());

    let theme_id = settings["theme"].as_str().unwrap_or("classic").to_owned();
    let loaded_theme = load_theme(input, &entries, &theme_id);

    // The invoice layout uses one shared core calculation for line amounts,
    // per-VAT-rate totals and the reverse charge checks (see invoice.rs).
    // Calculate it from the items first, inject the derived totals into data
    // where the document omits them, then evaluate formulas so formulas can
    // reference `subtotal`, `tax`, `total` and item `amount`. Explicit totals
    // or total formulas stay in place, are evaluated with the rest, and are
    // checked against the shared calculation afterwards; a formula that
    // defines `total` in terms of itself is a normal `formula-cycle`. If item
    // formulas change the items, repeat once with the new derived totals.
    let base = with_document_dates(data, input.today);
    let applies_invoice = invoice::applies(&declaration);
    let mut computed = base.clone();
    let mut formula_problems: Vec<Value> = Vec::new();
    let mut invoice_problems: Vec<Value> = Vec::new();
    if applies_invoice {
        let mut current = base.clone();
        for _ in 0..3 {
            let seed = invoice::apply(&current);
            let mut seeded = current.clone();
            inject_invoice_values(&base, &seed["data"], &mut seeded);
            let formula_result = formulas::compute(&seeded);
            formula_problems = formula_diagnostics(&formula_result);
            let result = invoice::apply(&formula_result["data"]);
            invoice_problems = invoice_diagnostics(&result);
            computed = result["data"].clone();
            let mut probe = seeded;
            if !inject_invoice_values(&base, &computed, &mut probe) {
                break;
            }
            current = computed.clone();
        }
    } else {
        let formula_result = formulas::compute(&base);
        formula_problems = formula_diagnostics(&formula_result);
        computed = formula_result["data"].clone();
    }

    let document_currency = effective_currency(&declaration, &computed, &profile_data);
    let locale = settings["locale"].as_str().unwrap_or("en-GB").to_owned();
    let payment_context =
        payment_qr_context(&computed, &render_profile, &locale, &document_currency);
    let fill = placeholders::fill(
        body,
        &json!({
            "data": computed,
            "profile": render_profile,
            "locale": settings["locale"],
            "currency": document_currency
        }),
    );
    let markdown_text = fill["markdown"].as_str().unwrap_or_default().to_owned();
    let placeholder_problems = shift_lines(&fill["diagnostics"], body_start - 1);

    let (converted, has_explicit_payment_qr) =
        markdown::to_typst_with_payment(&markdown_text, &payment_context);
    let markdown_problems =
        diagnostics::adapt("markdown", &converted["diagnostics"], body_start, "");
    let field_problems = layouts::validate(&declaration, &computed, &render_profile);
    // Format problems in structured sender facts only matter for a layout that
    // declares (and therefore prints) that profile field.
    let profile_problems: Vec<Value> = profile::validate(&profile_data)
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|problem| {
            problem["path"]
                .as_str()
                .is_some_and(|path| declaration["profile"].get(path).is_some())
        })
        .map(|problem| {
            json!({
                "severity": problem["severity"],
                "code": problem["code"],
                "message": problem["message"],
                "source": "profile",
                "location": {"field": format!("profile.{}", problem["path"].as_str().unwrap_or_default())}
            })
        })
        .collect();

    // The built-in invoice layout gets its payment QR code automatically when
    // the profile has an IBAN, unless the document turns it off or brings its
    // own `::payment-qr` directive.
    let mut payment_qr_problems: Vec<Value> = Vec::new();
    let payment_qr_enabled = !matches!(computed.get("payment_qr"), Some(Value::Bool(false)));
    let profile_has_iban = render_profile
        .get("iban")
        .and_then(Value::as_str)
        .is_some_and(|iban| !iban.trim().is_empty());
    if invoice::applies(&declaration)
        && payment_qr_enabled
        && !has_explicit_payment_qr
        && profile_has_iban
    {
        let result = payment_qr::resolve(&payment_context, None, None);
        payment_qr_problems = result
            .problems
            .iter()
            .map(|problem| {
                json!({
                    "severity": problem.severity.as_str(),
                    "code": problem.code,
                    "message": problem.message,
                    "source": "layout",
                    "location": {"field": problem.field}
                })
            })
            .collect();
        if let Some(code) = &result.code
            && let Some(object) = computed.as_object_mut()
        {
            object.insert("payment_qr_code".into(), code.data());
        }
    }

    let theme_assets = loaded_theme
        .theme
        .as_ref()
        .map(|t| theme_files(&theme_id, t));
    let media = assets::collect_media_references(&markdown_text);
    let assets = assets::resolve(input.workspace, &path, &media, theme_assets.as_ref());
    let media_problems = shift_lines(&json!(assets.diagnostics), body_start - 1);

    let all = diagnostics::collect(&[
        frontmatter_problems,
        json!(workspace_problems),
        settings_problems,
        json!(formula_problems),
        json!(invoice_problems),
        placeholder_problems,
        markdown_problems,
        layout_problems,
        field_problems,
        json!(profile_problems),
        json!(payment_qr_problems),
        loaded_theme.problems,
        media_problems,
    ]);
    let can_export = diagnostics::can_export(&all)["ok"] == true;
    Ok(Analysis {
        path,
        computed,
        settings,
        profile,
        theme_id,
        theme: loaded_theme.theme,
        layout_source,
        declaration,
        body: body.to_owned(),
        body_start,
        markdown: markdown_text,
        typst: converted["typst"].as_str().unwrap_or_default().to_owned(),
        line_map: converted["lineMap"].clone(),
        assets,
        diagnostics: all,
        can_export,
    })
}

fn is_blank(value: &Value) -> bool {
    value.is_null() || value.as_str().is_some_and(|s| s.trim().is_empty())
}

/// Frontmatter data as a Typst value, following the layout convention in
/// crates/wisch-core/src/layouts/builtin/README.md: quoted keys, trailing commas, `(:)`
/// for empty objects, and blank object values left out so layout defaults
/// apply.
pub fn typst_value(value: &Value) -> String {
    match value {
        Value::Null => "none".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => crate::js::number_text(n).replace("e+", "e"),
        Value::String(s) => theme::string(s),
        Value::Array(items) if items.is_empty() => "()".into(),
        Value::Array(items) => {
            let parts: Vec<String> = items.iter().map(typst_value).collect();
            format!("({},)", parts.join(", "))
        }
        Value::Object(fields) => {
            let parts: Vec<String> = fields
                .iter()
                .filter(|(_, v)| !is_blank(v))
                .map(|(k, v)| format!("{}: {}", theme::string(k), typst_value(v)))
                .collect();
            if parts.is_empty() {
                "(:)".into()
            } else {
                format!("({},)", parts.join(", "))
            }
        }
    }
}

/// The currency for `money` and layouts: the document's `currency`, or
/// else the profile's, so `wisch init`'s answer applies to every document.
/// (The TypeScript core reads only the document's.)
fn currency(data: &Value, profile: &Value) -> Value {
    [&data["currency"], &profile["currency"]]
        .into_iter()
        .find(|value| value.as_str().is_some_and(|text| !text.trim().is_empty()))
        .cloned()
        .unwrap_or(Value::Null)
}

/// The document's or profile's currency. Invoice layouts also honour their
/// declared `currency` default (EUR), so amounts always print a currency.
fn effective_currency(declaration: &Value, data: &Value, profile: &Value) -> Value {
    let chosen = currency(data, profile);
    if !is_blank(&chosen) {
        return chosen;
    }
    if invoice::applies(declaration) {
        return declaration
            .pointer("/fields/currency/default")
            .cloned()
            .unwrap_or(Value::Null);
    }
    Value::Null
}

/// The Typst project for an analysed document: `main.typ` holds the theme
/// preamble, `doc`, `profile` and the layout; `body.typ` the converted body,
/// which the layout includes.
pub fn compose(analysis: &Analysis) -> Project {
    let mut theme = match (&analysis.theme, theme::builtin_theme(&analysis.theme_id)) {
        (Some(theme), _) => theme.clone(),
        (None, Some(builtin)) => builtin,
        // A missing workspace theme blocks export; the preview uses defaults.
        (None, None) => theme::default_theme(),
    };
    let files = analysis.assets.files.clone();
    // Point the logo at its mapped file, or drop it when it could not be read.
    let logo = theme["logo"]
        .as_str()
        .map(|l| format!("theme/{l}"))
        .filter(|p| files.contains_key(p));
    match (logo, theme.as_object_mut()) {
        (Some(path), Some(fields)) => {
            fields.insert("logo".into(), json!(format!("/{path}")));
        }
        (None, Some(fields)) => {
            fields.shift_remove("logo");
        }
        _ => {}
    }

    let mut doc = analysis.computed.clone();
    doc["locale"] = analysis.settings["locale"].clone();
    let profile = analysis.profile.clone().unwrap_or_else(|| json!({}));
    let profile = profile::with_defaults(&profile);
    // Layouts read the currency from `doc`, like `money` does.
    if doc.is_object() {
        let chosen = effective_currency(&analysis.declaration, &doc, &profile);
        if !is_blank(&chosen) {
            doc["currency"] = chosen;
        }
    }
    let layout = analysis
        .layout_source
        .as_deref()
        .or(layouts::builtin_source("plain"))
        .unwrap_or_default();
    let paper = analysis.settings["paper"].as_str().unwrap_or("a4");
    // Layouts that draw a payment QR code call the helper from the main file
    // scope, where it is available before and after the body include.
    let main_helpers = if layout.contains("wisch-payment-qr(") {
        format!("{QR}{PAYMENT_QR}")
    } else {
        String::new()
    };
    let main = [
        theme::preamble(&theme, paper),
        format!("#let doc = {}\n", typst_value(&doc)),
        format!("#let profile = {}\n", typst_value(&profile)),
        main_helpers,
        layout.to_owned(),
    ]
    .concat();
    let body = crate::assets::rewrite_image_paths(&analysis.typst, &analysis.assets.path_map);
    let body_payment_qr = analysis.typst.contains("#wisch-payment-qr(");
    let qr = if analysis.typst.contains("#wisch-qr(") || body_payment_qr {
        QR
    } else {
        ""
    };
    let payment = if body_payment_qr { PAYMENT_QR } else { "" };
    Project {
        main,
        body: format!("{SIGNATURES}{qr}{payment}{body}\n"),
        files,
        fonts: analysis.assets.fonts.clone(),
    }
}
