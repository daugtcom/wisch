//! The twelve tools. Mirrors the retired TypeScript core
use super::analyze::{Analyzed, analyze_document};
use super::edits::{add_template_field, replace_exact_text, set_frontmatter_field};
use super::error::{AgentError, Code};
use super::input;
use super::{AgentCommands, Export, Preview, RenderOutput};
use crate::history::{Kind as EntryKind, Record, plan_entry};
use crate::storage::{self, Entry, Error as StorageError, Storage, Tag};
use crate::workspace::{self, Kind, classify_file};
use serde_json::{Value, json};

/// A document as it is now: its source and tag, or missing.
enum Existing {
    Found { source: String, tag: Tag },
    Missing,
}

impl Existing {
    fn tag(&self) -> Option<&str> {
        match self {
            Existing::Found { tag, .. } => Some(tag),
            Existing::Missing => None,
        }
    }
}

/// The edit is based on `base`; the document is at `existing`. A mismatch
/// is stale, with the current tag.
fn check_base(base: Option<&str>, existing: &Existing) -> Result<(), AgentError> {
    if base == existing.tag() {
        Ok(())
    } else {
        Err(AgentError::stale(existing.tag().map(str::to_owned)))
    }
}

fn write_result(path: &str, tag: &str) -> Value {
    json!({"path": path, "versionTag": tag})
}

impl<S: Storage> AgentCommands<'_, S> {
    async fn read_existing(&self, path: &str) -> Result<Existing, AgentError> {
        match storage::read_text(&self.storage, path).await {
            Ok(file) => Ok(Existing::Found {
                source: file.text,
                tag: file.tag,
            }),
            Err(StorageError::NotFound(_)) => Ok(Existing::Missing),
            Err(error) => Err(error.into()),
        }
    }

    /// An existing document whose tag is `base`.
    async fn read_for_edit(
        &self,
        path: &str,
        base: Option<&str>,
    ) -> Result<(String, Tag), AgentError> {
        match self.read_existing(path).await? {
            Existing::Missing if base.is_some() => Err(AgentError::stale(None)),
            Existing::Missing => Err(AgentError::new(
                Code::NotFound,
                format!("Document '{path}' was not found."),
            )
            .with_path(path)),
            Existing::Found { tag, .. } if Some(tag.as_str()) != base => {
                Err(AgentError::stale(Some(tag)))
            }
            Existing::Found { source, tag } => Ok((source, tag)),
        }
    }

    /// Publish the document last. Nothing after its rename can turn a
    /// successful edit into a reported failure.
    async fn commit_document(
        &self,
        path: &str,
        base: Option<&str>,
        existing: &Existing,
        source: &str,
    ) -> Result<Value, AgentError> {
        check_base(base, existing)?;
        let (kind, snapshot) = match existing {
            Existing::Found { source, .. } => (EntryKind::AgentEdit, source.as_str()),
            Existing::Missing => (EntryKind::Created, source),
        };
        let record = Record::new(kind, self.clock.now());
        let (_, mut changes) = plan_entry(&self.storage, path, snapshot, &record).await?;
        changes.push(filekit::Change {
            path: path.into(),
            bytes: source.as_bytes().to_vec(),
            base: base.map(str::to_owned),
        });
        let tag = self
            .storage
            .commit(path, storage::expect(base), &changes)
            .await?
            .ok_or_else(|| AgentError::new(Code::Internal, "Missing document change."))?;
        Ok(write_result(path, &tag))
    }

    async fn files(&self) -> Result<Vec<Entry>, AgentError> {
        Ok(self.storage.list().await?)
    }

    pub async fn list_workspace(&self) -> Result<Value, AgentError> {
        let mut files = Vec::new();
        for entry in self.files().await? {
            let Entry::File { path, size, tag } = entry else {
                continue;
            };
            let classified = classify_file(&path);
            if classified.kind == Kind::Ignored {
                continue;
            }
            let mut file = json!({"path": path, "kind": classified.kind.name()});
            if let Some(id) = classified.id() {
                file["id"] = json!(id);
            }
            file["size"] = json!(size);
            file["versionTag"] = json!(tag);
            files.push(file);
        }
        files.sort_by(|a, b| {
            crate::collation::compare(
                a["path"].as_str().unwrap_or_default(),
                b["path"].as_str().unwrap_or_default(),
            )
        });
        Ok(json!({"files": files}))
    }

    pub async fn read_file(&self, input: &Value) -> Result<Value, AgentError> {
        let input = input::object(input)?;
        let path = input::any_path(input)?;
        let kind = classify_file(&path).kind;
        if kind == Kind::Ignored {
            return Err(input::not_allowed(
                &format!("Path '{path}' is inside an ignored folder."),
                path,
            ));
        }
        let invalid = || {
            AgentError::new(
                Code::InvalidSource,
                "read_file accepts UTF-8 text up to 1 MiB, not binary files.",
            )
            .with_path(&path)
        };
        if path.to_ascii_lowercase().ends_with(".pdf") {
            return Err(invalid());
        }
        let file = self
            .storage
            .read_limited(&path, 1024 * 1024)
            .await
            .map_err(|e| match e {
                StorageError::Io(e) if e.kind() == std::io::ErrorKind::FileTooLarge => invalid(),
                other => other.into(),
            })?;
        let text = std::str::from_utf8(&file.bytes)
            .map_err(|_| invalid())?
            .trim_start_matches('\u{feff}');
        let binary = text
            .bytes()
            .any(|byte| byte.is_ascii_control() && !matches!(byte, b'\t' | b'\r' | b'\n' | 0x0c));
        if binary || text.starts_with("%PDF-") {
            return Err(invalid());
        }
        Ok(json!({"path": path, "content": text, "versionTag": file.tag, "kind": kind.name()}))
    }

    pub async fn get_layout_fields(&self, input: &Value) -> Result<Value, AgentError> {
        let input = input::object(input)?;
        let layout = input
            .get("layout")
            .and_then(Value::as_str)
            .filter(|id| !id.trim().is_empty())
            .ok_or_else(|| AgentError::invalid_input("layout must be a non-empty string."))?;
        let entries = classified(&self.files().await?);
        let Some(entry) = workspace::find(&entries, &Kind::Layout, layout) else {
            return builtin_layout_fields(layout, &entries);
        };
        let source = storage::read_text(&self.storage, &entry.path).await?.text;
        let parsed = crate::layouts::parse(&source);
        let declaration = &parsed["declaration"];
        Ok(json!({
            "layout": layout,
            "fields": declaration["fields"],
            "profile": declaration["profile"],
            "diagnostics": parsed["diagnostics"],
            "source": source
        }))
    }

    pub async fn create_document(&self, input: &Value) -> Result<Value, AgentError> {
        let input = input::object(input)?;
        let path = input::document_path(input)?;
        let base = input::base_version_tag(input)?;
        let template = input::optional_string(
            input,
            "template",
            true,
            "template must be a non-empty string when given.",
        )?;
        let title =
            input::optional_string(input, "title", false, "title must be a string when given.")?;
        let existing = self.read_existing(&path).await?;
        check_base(base, &existing)?;
        let active = self.active_settings().await?;
        let source = match template {
            Some(template) => {
                let copy = self.template_source(template).await?;
                crate::document::record(&add_template_field(&copy, template), &path, &active)
            }
            None => {
                let blank = match title {
                    Some(title) => format!(
                        "---\n{}---\n",
                        frontmatter::to_yaml(&json!({"title": title}), "\n")
                    ),
                    None => String::new(),
                };
                crate::document::record(&blank, &path, &active)
            }
        };
        self.commit_document(&path, base, &existing, &source).await
    }

    /// The workspace defaults a new document records: `wisch.json` values
    /// as written, else the built-in defaults.
    async fn active_settings(&self) -> Result<Value, AgentError> {
        let settings = match storage::read_optional(&self.storage, "wisch.json").await? {
            Some(file) => serde_json::from_str::<Value>(&file.text)
                .ok()
                .filter(Value::is_object),
            None => None,
        }
        .unwrap_or(Value::Null);
        let pick = |key: &str, default: Value| match settings.get(key) {
            Some(Value::Null) | None => default,
            Some(value) => value.clone(),
        };
        let profile = settings.get("profile").cloned().unwrap_or(Value::Null);
        Ok(json!({
            "profile": profile,
            "theme": pick("theme", json!("classic")),
            "layout": pick("layout", json!("plain")),
            "locale": pick("locale", json!(self.browser_locale)),
        }))
    }

    async fn template_source(&self, template: &str) -> Result<String, AgentError> {
        let entries = classified(&self.files().await?);
        let Some(entry) = workspace::find(&entries, &Kind::Template, template) else {
            return Err(AgentError::new(
                Code::NotFound,
                format!("Template '{template}' was not found."),
            )
            .with_path(format!("templates/{template}.md")));
        };
        Ok(storage::read_text(&self.storage, &entry.path).await?.text)
    }

    pub async fn set_field(&self, input: &Value) -> Result<Value, AgentError> {
        let input = input::object(input)?;
        let path = input::document_path(input)?;
        let base = input::base_version_tag(input)?;
        let field = input::string(input, "field")?;
        let value = input
            .get("value")
            .ok_or_else(|| AgentError::invalid_input("value is required."))?;
        let (source, tag) = self.read_for_edit(&path, base).await?;
        let next = set_frontmatter_field(&source, &path, field, value)?;
        self.commit_document(&path, base, &Existing::Found { source, tag }, &next)
            .await
    }

    pub async fn replace_text(&self, input: &Value) -> Result<Value, AgentError> {
        let input = input::object(input)?;
        let path = input::document_path(input)?;
        let base = input::base_version_tag(input)?;
        let find = input::string(input, "find")?;
        let replace = input::string(input, "replace")?;
        let occurrence = input::occurrence(input)?;
        let (source, tag) = self.read_for_edit(&path, base).await?;
        let next = replace_exact_text(&source, find, replace, occurrence)?;
        let mut written = self
            .commit_document(&path, base, &Existing::Found { source, tag }, &next)
            .await?;
        written["replaced"] = json!(1);
        Ok(written)
    }

    pub async fn write_document(&self, input: &Value) -> Result<Value, AgentError> {
        let input = input::object(input)?;
        let path = input::document_path(input)?;
        let base = input::base_version_tag(input)?;
        let content = input::string(input, "content")?;
        let existing = self.read_existing(&path).await?;
        self.commit_document(&path, base, &existing, content).await
    }

    pub async fn write_file(&self, input: &Value) -> Result<Value, AgentError> {
        let input = input::object(input)?;
        let path = input::writable_path(input)?;
        let base = input::base_version_tag(input)?;
        let content = input::string(input, "content")?;
        if path == "wisch.json" {
            check_workspace_settings(content)?;
        }
        let tag = storage::write_text(&self.storage, &path, content, storage::expect(base)).await?;
        Ok(write_result(&path, &tag))
    }

    async fn analyze(&self, input: &Value) -> Result<Analyzed, AgentError> {
        let input = input::object(input)?;
        input::string(input, "path")?;
        let path = input::document_path(input)?;
        analyze_document(
            &self.storage,
            &path,
            &self.browser_locale,
            &self.clock.today(),
        )
        .await
    }

    pub async fn validate(&self, input: &Value) -> Result<Value, AgentError> {
        let analysis = self.analyze(input).await?.analysis;
        Ok(json!({
            "path": analysis.path,
            "diagnostics": analysis.diagnostics,
            "canExport": analysis.can_export,
            "blocking": blocking(&analysis.diagnostics)
        }))
    }

    fn render(&self, analyzed: &Analyzed) -> Result<RenderOutput, AgentError> {
        let renderer = self
            .renderer
            .ok_or_else(|| AgentError::new(Code::NotSupported, "No renderer is configured."))?;
        renderer
            .render(&analyzed.analysis, &self.clock.today())
            .map_err(|message| AgentError::new(Code::RenderFailed, message))
    }

    pub async fn render_preview(&self, input: &Value) -> Result<Preview, AgentError> {
        let analyzed = self.analyze(input).await?;
        let renderer = self
            .renderer
            .ok_or_else(|| AgentError::new(Code::NotSupported, "No renderer is configured."))?;
        renderer
            .render_preview(&analyzed.analysis, &self.clock.today())
            .map_err(|message| AgentError::new(Code::RenderFailed, message))
    }

    pub async fn save_version(&self, input: &Value) -> Result<Value, AgentError> {
        let input = input::object(input)?;
        let path = input::document_path(input)?;
        let base = input::base_version_tag(input)?;
        let name = input::optional_string(
            input,
            "name",
            true,
            "name must be a non-empty string when given.",
        )?;
        let note =
            input::optional_string(input, "note", false, "note must be a string when given.")?
                .map(str::trim)
                .filter(|note| !note.is_empty());
        let (source, tag) = self.read_for_edit(&path, base).await?;
        let default_name;
        let name = match name {
            Some(name) => name.trim(),
            None => {
                let entries = crate::history::list_entries(&self.storage, &path).await?;
                default_name = crate::history::next_version_name(&entries);
                &default_name
            }
        };
        let record = Record {
            name: Some(name),
            note,
            ..Record::new(EntryKind::Named, self.clock.now())
        };
        let (entry, changes) = plan_entry(&self.storage, &path, &source, &record).await?;
        let entry = entry.ok_or_else(|| {
            AgentError::new(Code::Internal, "Named history entry was not recorded.")
        })?;
        self.storage
            .commit(&path, storage::Expected::Tag(&tag), &changes)
            .await?;
        Ok(json!({"path": path, "entry": entry.to_json()}))
    }

    pub async fn prepare_export(&self, input: &Value) -> Result<Export, AgentError> {
        let analyzed = self.analyze(input).await?;
        let analysis = &analyzed.analysis;
        if !analysis.can_export {
            let mut error = AgentError::new(
                Code::Blocked,
                "Document has blocking diagnostics and cannot be exported.",
            );
            error.blocking = Some(Box::new(blocking(&analysis.diagnostics)));
            error.diagnostics = Some(Box::new(analysis.diagnostics.clone()));
            return Err(error);
        }
        let output = self.render(&analyzed)?;
        let record = Record::new(EntryKind::Export, self.clock.now());
        let (_, changes) =
            plan_entry(&self.storage, &analysis.path, &analyzed.source, &record).await?;
        self.storage
            .commit(
                &analysis.path,
                storage::Expected::Tag(&analyzed.tag),
                &changes,
            )
            .await?;
        Ok(Export {
            pdf: output.pdf,
            page_count: output.page_count,
            warnings: output.warnings,
        })
    }
}

/// Classified, non-ignored files.
fn classified(entries: &[Entry]) -> Vec<workspace::Entry> {
    storage::file_paths(entries)
        .iter()
        .map(|path| classify_file(path))
        .filter(|entry| entry.kind != Kind::Ignored)
        .collect()
}

/// A built-in layout's declaration, or `not-found` with a suggestion.
fn builtin_layout_fields(layout: &str, entries: &[workspace::Entry]) -> Result<Value, AgentError> {
    if let Some(source) = crate::layouts::builtin_source(layout) {
        let declaration = &crate::layouts::parse(source)["declaration"];
        return Ok(json!({
            "layout": layout,
            "fields": declaration["fields"],
            "profile": declaration["profile"],
            "diagnostics": [],
            "source": source
        }));
    }
    let mut message = format!("No layout named '{layout}' in this workspace.");
    if let Some(suggestion) = workspace::closest_name(entries, &Kind::Layout, layout) {
        message.push_str(&format!(" Did you mean '{suggestion}'?"));
    }
    Err(AgentError::new(Code::NotFound, message).with_path(format!("layouts/{layout}.typ")))
}

/// `wisch.json` must stay a JSON object, or the whole workspace breaks.
fn check_workspace_settings(content: &str) -> Result<(), AgentError> {
    let invalid =
        |message: String| AgentError::new(Code::InvalidSource, message).with_path("wisch.json");
    match serde_json::from_str::<Value>(content) {
        Ok(Value::Object(_)) => Ok(()),
        Ok(_) => Err(invalid("wisch.json must contain a JSON object.".into())),
        Err(error) => Err(invalid(format!("wisch.json is not valid JSON: {error}"))),
    }
}

fn blocking(diagnostics: &Value) -> Value {
    let list = diagnostics
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    Value::Array(
        list.iter()
            .filter(|d| crate::diagnostics::blocking(d))
            .cloned()
            .collect(),
    )
}
