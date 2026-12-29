//! The native core behind the local UI. Every operation of `wisch_core::json_api`
//! is reachable as `POST /api/core/<operation>` with a JSON array of arguments,
//! and the Typst engine as `POST /api/engine/run`. Authentication, origin
//! checks and body limits happen in `server` before a request reaches here.
use super::api::MAX_FILE;
use super::server::{Answer, reply};
use base64::Engine as _;
use hyper::StatusCode;
use hyper::body::Bytes;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, PoisonError};
use wisch_core::json_api;
use wisch_core::json_api::engine::Engine;
use wisch_core::json_api::track::Tracker;
use wisch_core::json_api::workspace::Index;

/// How many workspace indices and document trackers may be open at once.
const MAX_OBJECTS: usize = 256;

/// What one dispatched operation asks for.
enum Error {
    /// No such operation: 404.
    Unknown,
    /// The request body or its arguments are malformed: 400.
    Invalid(String),
    /// The operation ran and reported an error: 200 with `ok: false`.
    Op(String),
    /// The server itself failed, such as fonts that could not be loaded: 500.
    Server(String),
}

type Dispatched = Result<Value, Error>;

enum Object {
    Index(Index),
    Tracker(Tracker),
}

#[derive(Default)]
struct Registry {
    next: u64,
    objects: HashMap<u64, Object>,
}

/// State shared by all core requests of one server run.
pub struct Core {
    objects: Mutex<Registry>,
    engine: Mutex<Option<Engine>>,
}

impl Core {
    pub fn new() -> Self {
        Self {
            objects: Mutex::new(Registry::default()),
            engine: Mutex::new(None),
        }
    }

    fn insert(&self, object: Object) -> Result<u64, Error> {
        let mut registry = self.objects.lock().unwrap_or_else(PoisonError::into_inner);
        if registry.objects.len() >= MAX_OBJECTS {
            return Err(Error::Op(format!(
                "Too many open core objects (at most {MAX_OBJECTS}); drop one first."
            )));
        }
        let id = registry.next;
        registry.next += 1;
        registry.objects.insert(id, object);
        Ok(id)
    }

    fn with_index<T>(&self, handle: u64, f: impl FnOnce(&mut Index) -> T) -> Result<T, Error> {
        let mut registry = self.objects.lock().unwrap_or_else(PoisonError::into_inner);
        match registry.objects.get_mut(&handle) {
            Some(Object::Index(index)) => Ok(f(index)),
            Some(Object::Tracker(_)) => Err(Error::Op(format!(
                "Handle {handle} is a document tracker, not a workspace index."
            ))),
            None => Err(Error::Op(format!(
                "No workspace index with handle {handle}."
            ))),
        }
    }

    fn with_tracker<T>(&self, handle: u64, f: impl FnOnce(&mut Tracker) -> T) -> Result<T, Error> {
        let mut registry = self.objects.lock().unwrap_or_else(PoisonError::into_inner);
        match registry.objects.get_mut(&handle) {
            Some(Object::Tracker(tracker)) => Ok(f(tracker)),
            Some(Object::Index(_)) => Err(Error::Op(format!(
                "Handle {handle} is a workspace index, not a document tracker."
            ))),
            None => Err(Error::Op(format!(
                "No document tracker with handle {handle}."
            ))),
        }
    }

    fn remove(&self, handle: u64, index: bool) -> Result<(), Error> {
        let mut registry = self.objects.lock().unwrap_or_else(PoisonError::into_inner);
        let right_kind = matches!(
            registry.objects.get(&handle),
            Some(Object::Index(_)) if index
        ) || matches!(
            registry.objects.get(&handle),
            Some(Object::Tracker(_)) if !index
        );
        if !right_kind {
            let kind = if index {
                "workspace index"
            } else {
                "document tracker"
            };
            return Err(Error::Op(format!("No {kind} with handle {handle}.")));
        }
        registry.objects.remove(&handle);
        Ok(())
    }
}

/// Read a positional argument list.
struct Args<'a> {
    values: &'a [Value],
}

impl<'a> Args<'a> {
    fn new(values: &'a [Value]) -> Self {
        Self { values }
    }

    fn len(&self) -> usize {
        self.values.len()
    }

    fn exact(self, expected: usize) -> Result<Self, Error> {
        if self.values.len() == expected {
            Ok(self)
        } else {
            Err(Error::Invalid(format!(
                "Expected {expected} argument{}, got {}.",
                if expected == 1 { "" } else { "s" },
                self.values.len()
            )))
        }
    }

    fn between(self, min: usize, max: usize) -> Result<Self, Error> {
        if (min..=max).contains(&self.values.len()) {
            Ok(self)
        } else {
            Err(Error::Invalid(format!(
                "Expected between {min} and {max} arguments, got {}.",
                self.values.len()
            )))
        }
    }

    fn raw(&self, index: usize) -> Result<&'a Value, Error> {
        self.values
            .get(index)
            .ok_or_else(|| Error::Invalid(format!("Argument {} is missing.", index + 1)))
    }

    fn str(&self, index: usize) -> Result<&'a str, Error> {
        self.raw(index)?
            .as_str()
            .ok_or_else(|| Error::Invalid(format!("Argument {} must be a string.", index + 1)))
    }

    fn opt_str(&self, index: usize) -> Result<Option<&'a str>, Error> {
        match self.raw(index)? {
            Value::Null => Ok(None),
            Value::String(text) => Ok(Some(text)),
            _ => Err(Error::Invalid(format!(
                "Argument {} must be a string or null.",
                index + 1
            ))),
        }
    }

    fn bool(&self, index: usize) -> Result<bool, Error> {
        self.raw(index)?
            .as_bool()
            .ok_or_else(|| Error::Invalid(format!("Argument {} must be a boolean.", index + 1)))
    }

    fn handle(&self, index: usize) -> Result<u64, Error> {
        self.raw(index)?.as_u64().ok_or_else(|| {
            Error::Invalid(format!(
                "Argument {} must be a non-negative integer handle.",
                index + 1
            ))
        })
    }

    /// A JSON argument as the JSON text the core's string API takes.
    fn json(&self, index: usize) -> Result<String, Error> {
        Ok(self.raw(index)?.to_string())
    }

    fn array(&self, index: usize) -> Result<&'a [Value], Error> {
        self.raw(index)?
            .as_array()
            .map(Vec::as_slice)
            .ok_or_else(|| Error::Invalid(format!("Argument {} must be an array.", index + 1)))
    }

    fn object(&self, index: usize) -> Result<&'a serde_json::Map<String, Value>, Error> {
        self.raw(index)?
            .as_object()
            .ok_or_else(|| Error::Invalid(format!("Argument {} must be an object.", index + 1)))
    }

    /// Path parts for `workspaceIdentity`: arrays of byte values.
    fn byte_parts(&self, index: usize) -> Result<Vec<Vec<u8>>, Error> {
        self.array(index)?
            .iter()
            .enumerate()
            .map(|(part, value)| {
                let bytes = value.as_array().ok_or_else(|| {
                    Error::Invalid(format!(
                        "Argument {} part {} must be an array of bytes.",
                        index + 1,
                        part + 1
                    ))
                })?;
                bytes
                    .iter()
                    .map(|byte| {
                        byte.as_u64()
                            .filter(|b| *b <= 255)
                            .map(|b| b as u8)
                            .ok_or_else(|| {
                                Error::Invalid(format!(
                                    "Argument {} part {} must contain byte values 0-255.",
                                    index + 1,
                                    part + 1
                                ))
                            })
                    })
                    .collect()
            })
            .collect()
    }
}

fn json_string(text: String) -> Result<Value, Error> {
    serde_json::from_str(&text)
        .map_err(|error| Error::Server(format!("The core returned invalid JSON: {error}")))
}

fn optional_json(text: Option<String>) -> Result<Value, Error> {
    match text {
        Some(text) => json_string(text),
        None => Ok(Value::Null),
    }
}

fn result_json(result: Result<String, String>) -> Result<Value, Error> {
    json_string(result.map_err(Error::Op)?)
}

fn result_string(result: Result<String, String>) -> Result<Value, Error> {
    result.map(Value::String).map_err(Error::Op)
}

fn dispatch(core: &Core, operation: &str, values: &[Value]) -> Dispatched {
    match operation {
        // ----- Core value operations -----------------------------------------
        "workspaceIdentity" => {
            let args = Args::new(values).exact(1)?;
            let parts = args.byte_parts(0)?;
            let refs: Vec<&[u8]> = parts.iter().map(Vec::as_slice).collect();
            Ok(Value::String(json_api::workspace_identity(&refs)))
        }
        "compute_formulas" => {
            let args = Args::new(values).exact(1)?;
            json_string(json_api::compute_formulas(&args.json(0)?))
        }
        "markdown_to_html" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::String(json_api::markdown_to_html(args.str(0)?)))
        }
        "markdown_to_typst" => {
            let args = Args::new(values).exact(1)?;
            json_string(json_api::markdown_to_typst(args.str(0)?))
        }
        "builtin_layout_ids" => {
            Args::new(values).exact(0)?;
            json_string(json_api::builtin_layout_ids())
        }
        "builtin_layout_source" => {
            let args = Args::new(values).exact(1)?;
            Ok(json_api::builtin_layout_source(args.str(0)?).map_or(Value::Null, Value::String))
        }
        "parse_layout_fields" => {
            let args = Args::new(values).exact(1)?;
            json_string(json_api::parse_layout_fields(args.str(0)?))
        }
        "validate_layout_fields" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::validate_layout_fields(
                &args.json(0)?,
                &args.json(1)?,
                &args.json(2)?,
            ))
        }
        "validate_profile" => {
            let args = Args::new(values).exact(1)?;
            json_string(json_api::validate_profile(&args.json(0)?))
        }
        "typst_string" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::String(json_api::typst_string(args.str(0)?)))
        }
        "builtin_theme_ids" => {
            Args::new(values).exact(0)?;
            json_string(json_api::builtin_theme_ids())
        }
        "default_theme" => {
            Args::new(values).exact(0)?;
            json_string(json_api::default_theme())
        }
        "parse_theme" => {
            let args = Args::new(values).exact(1)?;
            json_string(json_api::parse_theme(&args.json(0)?))
        }
        "is_builtin_theme" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::Bool(json_api::is_builtin_theme(args.str(0)?)))
        }
        "builtin_theme" => {
            let args = Args::new(values).exact(1)?;
            optional_json(json_api::builtin_theme(args.str(0)?))
        }
        "is_calendar_date" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::Bool(json_api::is_calendar_date(args.str(0)?)))
        }
        "is_blank_date" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::Bool(json_api::is_blank_date(args.str(0)?)))
        }
        "with_document_dates" => {
            let args = Args::new(values).exact(2)?;
            json_string(json_api::with_document_dates(&args.json(0)?, args.str(1)?))
        }
        "default_paper_format" => {
            Args::new(values).exact(0)?;
            Ok(Value::String(json_api::default_paper_format()))
        }
        "paper_formats" => {
            Args::new(values).exact(0)?;
            json_string(json_api::paper_formats())
        }
        "is_paper_format" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::Bool(json_api::is_paper_format(args.str(0)?)))
        }
        "typst_paper" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::String(json_api::typst_paper(args.str(0)?)))
        }

        // ----- Frontmatter ---------------------------------------------------
        "parse_document" => {
            let args = Args::new(values).exact(2)?;
            json_string(json_api::frontmatter::parse_document(
                args.str(0)?,
                args.str(1)?,
            ))
        }
        "frontmatter_region" => {
            let args = Args::new(values).exact(1)?;
            json_string(json_api::frontmatter::frontmatter_region(args.str(0)?))
        }
        "frontmatter_field_line" => {
            let args = Args::new(values).exact(2)?;
            Ok(json!(json_api::frontmatter::frontmatter_field_line(
                args.str(0)?,
                args.str(1)?
            )))
        }
        "set_frontmatter_field" => {
            let args = Args::new(values).between(2, 3)?;
            let source = args.str(0)?;
            let path = args.json(1)?;
            let value = if args.len() == 3 {
                Some(args.json(2)?)
            } else {
                None
            };
            result_json(json_api::frontmatter::set_frontmatter_field(
                source,
                &path,
                value.as_deref(),
            ))
        }
        "replace_frontmatter" => {
            let args = Args::new(values).exact(2)?;
            json_string(json_api::frontmatter::replace_frontmatter(
                args.str(0)?,
                args.str(1)?,
            ))
        }
        "get_frontmatter_field" => {
            let args = Args::new(values).exact(2)?;
            result_json(json_api::frontmatter::get_frontmatter_field(
                &args.json(0)?,
                &args.json(1)?,
            ))
        }
        "format_frontmatter_scalar" => {
            let args = Args::new(values).exact(1)?;
            result_string(json_api::frontmatter::format_frontmatter_scalar(
                &args.json(0)?,
            ))
        }
        "document_settings" => {
            let args = Args::new(values).exact(1)?;
            result_json(json_api::frontmatter::document_settings(&args.json(0)?))
        }
        "resolve_settings" => {
            let args = Args::new(values).exact(1)?;
            result_json(json_api::frontmatter::resolve_settings(&args.json(0)?))
        }
        "record_settings" => {
            let args = Args::new(values).exact(3)?;
            result_json(json_api::frontmatter::record_settings(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
            ))
        }
        "set_template_field" => {
            let args = Args::new(values).exact(2)?;
            result_string(json_api::frontmatter::set_template_field(
                args.str(0)?,
                args.str(1)?,
            ))
        }
        "remove_template_field" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::String(json_api::frontmatter::remove_template_field(
                args.str(0)?,
            )))
        }

        // ----- Workspace and history ----------------------------------------
        "classifyFile" => {
            let args = Args::new(values).exact(1)?;
            json_string(json_api::workspace::classify(args.str(0)?))
        }
        "history_entries" => {
            let args = Args::new(values).exact(2)?;
            json_string(json_api::history::history_entries(
                args.str(0)?,
                &args.json(1)?,
            ))
        }
        "history_entry_path" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::history::history_entry_path(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
            ))
        }
        "compare_sources" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::history::compare_sources(
                args.str(0)?,
                args.str(1)?,
                args.str(2)?,
            ))
        }
        "recordEntry" => {
            let args = Args::new(values).exact(4)?;
            json_string(json_api::history::record_entry(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
                &args.json(3)?,
            ))
        }
        "renameDocumentHistory" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::history::rename_document_history(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
            ))
        }
        "pruneEntries" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::history::prune_entries(
                args.str(0)?,
                &args.json(1)?,
                &args.json(2)?,
            ))
        }
        "restoreEntry" => {
            let args = Args::new(values).exact(4)?;
            json_string(json_api::history::restore_entry(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
                &args.json(3)?,
            ))
        }
        "restoreField" => {
            let args = Args::new(values).exact(4)?;
            json_string(json_api::history::restore_field(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
                &args.json(3)?,
            ))
        }
        "restoreTextChanges" => {
            let args = Args::new(values).exact(4)?;
            json_string(json_api::history::restore_text_changes(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
                &args.json(3)?,
            ))
        }

        // ----- Templates and moves ------------------------------------------
        "createFromTemplate" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::templates::create_from_template(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
            ))
        }
        "duplicateDocument" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::templates::duplicate_document(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
            ))
        }
        "saveAsTemplate" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::templates::save_as_template(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
            ))
        }
        "moveDocument" => {
            let args = Args::new(values).exact(5)?;
            json_string(json_api::move_files::move_document(
                args.str(0)?,
                args.str(1)?,
                &args.json(2)?,
                &args.json(3)?,
                &args.json(4)?,
            ))
        }
        "renameEntity" => {
            let args = Args::new(values).exact(6)?;
            json_string(json_api::move_files::rename_entity(
                args.str(0)?,
                args.str(1)?,
                args.str(2)?,
                args.bool(3)?,
                &args.json(4)?,
                &args.json(5)?,
            ))
        }

        // ----- Agent commands and AGENTS.md ---------------------------------
        "agentToolSchemas" => {
            Args::new(values).exact(0)?;
            json_string(json_api::agent_commands::tool_schemas())
        }
        "agentCommand" => {
            let args = Args::new(values).exact(5)?;
            json_string(json_api::agent_commands::agent_command(
                args.str(0)?,
                &args.json(1)?,
                &args.json(2)?,
                &args.json(3)?,
                &args.json(4)?,
            ))
        }
        "agentAnalyze" => {
            let args = Args::new(values).exact(3)?;
            json_string(json_api::agent_commands::agent_analyze(
                &args.json(0)?,
                &args.json(1)?,
                &args.json(2)?,
            ))
        }
        "agentDocumentPath" => {
            let args = Args::new(values).exact(1)?;
            json_string(json_api::agent_commands::document_path(&args.json(0)?))
        }
        "agentsMdPath" => {
            Args::new(values).exact(0)?;
            Ok(Value::String(json_api::agents::agents_md_path()))
        }
        "agentsMdMarker" => {
            Args::new(values).exact(0)?;
            Ok(Value::String(json_api::agents::agents_md_marker()))
        }
        "agentsFormatGuide" => {
            Args::new(values).exact(0)?;
            Ok(Value::String(json_api::agents::format_guide()))
        }
        "agentsMdContent" => {
            let args = Args::new(values).between(0, 1)?;
            let guide = if args.len() == 1 {
                args.opt_str(0)?.map(str::to_owned)
            } else {
                None
            };
            Ok(Value::String(json_api::agents::agents_md_content(guide)))
        }
        "agentFenceFor" => {
            let args = Args::new(values).exact(2)?;
            Ok(Value::String(json_api::agents::fence_for(
                args.str(0)?,
                args.str(1)?,
            )))
        }
        "buildCopyForAiText" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::String(json_api::agents::build_copy_for_ai_text(
                &args.json(0)?,
            )))
        }
        "extractMarkdownFromAiAnswer" => {
            let args = Args::new(values).exact(1)?;
            Ok(Value::String(
                json_api::agents::extract_markdown_from_ai_answer(args.str(0)?),
            ))
        }
        "writeAgentsMd" => {
            let args = Args::new(values).exact(2)?;
            json_string(json_api::agents::write_agents_md(
                args.str(0)?,
                &args.json(1)?,
            ))
        }
        "collectCopyForAiText" => {
            let args = Args::new(values).exact(4)?;
            json_string(json_api::agents::collect_copy_for_ai_text(
                &args.json(0)?,
                args.str(1)?,
                args.str(2)?,
                &args.json(3)?,
            ))
        }

        // ----- Stateful workspace index -------------------------------------
        "index.create" => {
            Args::new(values).exact(0)?;
            Ok(json!(core.insert(Object::Index(Index::new()))?))
        }
        "index.load" => {
            let args = Args::new(values).exact(2)?;
            let handle = args.handle(0)?;
            args.array(1)?;
            let entries = args.json(1)?;
            core.with_index(handle, |index| index.load(&entries))?;
            Ok(Value::Null)
        }
        "index.apply" => {
            let args = Args::new(values).exact(2)?;
            let handle = args.handle(0)?;
            args.array(1)?;
            let events = args.json(1)?;
            Ok(Value::Bool(
                core.with_index(handle, |index| index.apply(&events))?,
            ))
        }
        "index.setSettings" => {
            let args = Args::new(values).exact(2)?;
            let handle = args.handle(0)?;
            let text = args.opt_str(1)?.map(str::to_owned);
            core.with_index(handle, |index| {
                index.set_settings(text.as_deref());
            })?;
            Ok(Value::Null)
        }
        "index.snapshot" => {
            let args = Args::new(values).exact(1)?;
            let handle = args.handle(0)?;
            let snapshot = core.with_index(handle, |index| index.snapshot())?;
            json_string(snapshot)
        }
        "index.resolve" => {
            let args = Args::new(values).exact(3)?;
            let handle = args.handle(0)?;
            let kind = args.str(1)?;
            let name = args.str(2)?;
            let resolved = core.with_index(handle, |index| index.resolve(kind, name))?;
            json_string(resolved)
        }
        "index.drop" => {
            let args = Args::new(values).exact(1)?;
            let handle = args.handle(0)?;
            core.remove(handle, true)?;
            Ok(Value::Null)
        }

        // ----- Stateful document tracker ------------------------------------
        "tracker.create" => {
            let args = Args::new(values).exact(2)?;
            let path = args.str(0)?;
            let file = args.raw(1)?;
            if !file.is_null() && !file.is_object() {
                return Err(Error::Invalid(
                    "Argument 2 must be a file object ({text, tag}) or null.".into(),
                ));
            }
            let mut initial = serde_json::Map::new();
            initial.insert(path.to_owned(), file.clone());
            let files = Value::Object(initial).to_string();
            let tracker = Tracker::new(path, &files).map_err(Error::Op)?;
            Ok(json!(core.insert(Object::Tracker(tracker))?))
        }
        "tracker.path" => {
            let args = Args::new(values).exact(1)?;
            let handle = args.handle(0)?;
            Ok(Value::String(
                core.with_tracker(handle, |tracker| tracker.path())?,
            ))
        }
        "tracker.baseVersionTag" => {
            let args = Args::new(values).exact(1)?;
            let handle = args.handle(0)?;
            Ok(json!(core.with_tracker(handle, |tracker| {
                tracker.base_version_tag()
            })?))
        }
        "tracker.savedSource" => {
            let args = Args::new(values).exact(1)?;
            let handle = args.handle(0)?;
            Ok(json!(
                core.with_tracker(handle, |tracker| tracker.saved_source())?
            ))
        }
        "tracker.isDirty" => {
            let args = Args::new(values).exact(1)?;
            let handle = args.handle(0)?;
            Ok(Value::Bool(
                core.with_tracker(handle, |tracker| tracker.is_dirty())?,
            ))
        }
        "tracker.edit" => {
            let args = Args::new(values).exact(2)?;
            let handle = args.handle(0)?;
            let source = args.str(1)?;
            core.with_tracker(handle, |tracker| tracker.edit(source))?;
            Ok(Value::Null)
        }
        "tracker.confirmTag" => {
            let args = Args::new(values).exact(2)?;
            let handle = args.handle(0)?;
            let tag = args.str(1)?.to_owned();
            core.with_tracker(handle, |tracker| tracker.confirm_tag(tag))?;
            Ok(Value::Null)
        }
        "tracker.duplicate" => {
            let args = Args::new(values).exact(1)?;
            let handle = args.handle(0)?;
            let copy = core.with_tracker(handle, |tracker| tracker.duplicate())?;
            Ok(json!(core.insert(Object::Tracker(copy))?))
        }
        "tracker.free" => {
            let args = Args::new(values).exact(1)?;
            let handle = args.handle(0)?;
            core.remove(handle, false)?;
            Ok(Value::Null)
        }
        "tracker.apply" => {
            let args = Args::new(values).exact(3)?;
            let handle = args.handle(0)?;
            args.array(1)?;
            args.object(2)?;
            let events = args.json(1)?;
            let files = args.json(2)?;
            let step = core.with_tracker(handle, |tracker| tracker.apply(&events, &files))?;
            json_string(step)
        }
        "tracker.save" => {
            let args = Args::new(values).exact(3)?;
            let handle = args.handle(0)?;
            let source = args.str(1)?;
            args.object(2)?;
            let files = args.json(2)?;
            let step = core.with_tracker(handle, |tracker| tracker.save(source, &files))?;
            json_string(step)
        }
        "tracker.resolveConflict" => {
            let args = Args::new(values).exact(4)?;
            let handle = args.handle(0)?;
            let choice = args.str(1)?;
            let mine = args.opt_str(2)?.map(str::to_owned);
            args.object(3)?;
            let files = args.json(3)?;
            let step = core.with_tracker(handle, |tracker| {
                tracker.resolve_conflict(choice, mine.as_deref(), &files)
            })?;
            json_string(step)
        }

        _ => Err(Error::Unknown),
    }
}

fn json_reply(status: StatusCode, value: &Value) -> Answer {
    reply(status, "application/json", value.to_string().into())
}

fn failure_answer(error: Error) -> Answer {
    match error {
        Error::Unknown => json_reply(
            StatusCode::NOT_FOUND,
            &json!({"ok": false, "error": "Unknown operation."}),
        ),
        Error::Invalid(message) => json_reply(
            StatusCode::BAD_REQUEST,
            &json!({"ok": false, "error": message}),
        ),
        Error::Op(message) => json_reply(StatusCode::OK, &json!({"ok": false, "error": message})),
        Error::Server(message) => json_reply(
            StatusCode::INTERNAL_SERVER_ERROR,
            &json!({"ok": false, "error": message}),
        ),
    }
}

/// A request body above `MAX_FILE`.
pub fn too_large() -> Answer {
    let message = format!(
        "The request is larger than {} MiB, the most `wisch ui` accepts.",
        MAX_FILE / (1024 * 1024)
    );
    json_reply(
        StatusCode::PAYLOAD_TOO_LARGE,
        &json!({"ok": false, "error": message}),
    )
}

/// Answer `POST /api/core/<operation>`. The body is a JSON array of positional
/// arguments. Every exported operation of the core is available here.
pub async fn answer(core: Arc<Core>, path: &str, body: Bytes) -> Answer {
    let operation = path
        .strip_prefix("/api/core/")
        .unwrap_or_default()
        .to_owned();
    let task = tokio::task::spawn_blocking(move || -> Dispatched {
        let value: Value = serde_json::from_slice(&body)
            .map_err(|error| Error::Invalid(format!("The body is not valid JSON: {error}")))?;
        let Value::Array(arguments) = value else {
            return Err(Error::Invalid(
                "The body must be a JSON array of positional arguments.".into(),
            ));
        };
        dispatch(&core, &operation, &arguments)
    });
    let result = match task.await {
        Ok(result) => result,
        Err(error) => {
            return failure_answer(Error::Server(format!("The core task stopped: {error}.")));
        }
    };
    match result {
        Ok(value) => json_reply(StatusCode::OK, &json!({"ok": true, "value": value})),
        Err(error) => failure_answer(error),
    }
}

#[derive(Deserialize)]
struct EngineRequest {
    paths: Vec<String>,
    /// Workspace path -> base64 bytes, or null for an absent file.
    files: BTreeMap<String, Option<String>>,
    path: String,
    source: String,
    locale: String,
    today: String,
    render: bool,
}

/// Answer `POST /api/engine/run`.
pub async fn engine_run(core: Arc<Core>, body: Bytes) -> Answer {
    let task = tokio::task::spawn_blocking(move || -> Dispatched { run_engine(&core, &body) });
    let result = match task.await {
        Ok(result) => result,
        Err(error) => {
            return failure_answer(Error::Server(format!("The engine task stopped: {error}.")));
        }
    };
    match result {
        Ok(value) => json_reply(StatusCode::OK, &value),
        Err(error) => failure_answer(error),
    }
}

fn run_engine(core: &Core, body: &[u8]) -> Dispatched {
    let request: EngineRequest = serde_json::from_slice(body).map_err(|error| {
        Error::Invalid(format!(
            "The body must be a JSON object with paths, files, path, source, locale, today and render: {error}."
        ))
    })?;
    let mut files = BTreeMap::new();
    for (path, encoded) in request.files {
        let bytes = match encoded {
            None => None,
            Some(text) => Some(
                base64::engine::general_purpose::STANDARD
                    .decode(text.as_bytes())
                    .map_err(|error| {
                        Error::Invalid(format!("The file {path} is not valid base64: {error}."))
                    })?,
            ),
        };
        files.insert(path, bytes);
    }
    let mut engine = core.engine.lock().unwrap_or_else(PoisonError::into_inner);
    if engine.is_none() {
        let compiler =
            crate::fonts::compiler().map_err(|failure| Error::Server(failure.message))?;
        *engine = Some(Engine::new(compiler));
    }
    let output = engine
        .as_ref()
        .expect("the engine was just created")
        .run(
            &request.paths,
            files,
            &request.path,
            &request.source,
            &request.locale,
            &request.today,
            request.render,
        )
        .map_err(Error::Op)?;
    let report = json_string(output.report)?;
    let missing = report
        .get("missing")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if !missing.is_empty() {
        return Ok(json!({"missing": missing}));
    }
    let pdf = output
        .pdf
        .map(|bytes| base64::engine::general_purpose::STANDARD.encode(bytes));
    Ok(json!({
        "missing": [],
        "report": report,
        "pdf": pdf,
    }))
}
