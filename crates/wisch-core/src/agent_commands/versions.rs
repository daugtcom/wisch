//! The saved-version tools: list, changelog, compare and restore. They are
//! available to the CLI and the MCP server on top of the shared history core;
//! saving a version itself is the `save_version` agent tool.
use super::{AgentCommands, AgentError, Code, input};
use crate::history::{self, RestoreError, Target};
use crate::storage::{self, Storage};
use serde_json::{Map, Value, json};

/// `{name, description, inputSchema, outputSchema}` for the extra MCP
/// version tools. Kept separate from the 12 shared agent tools so WebMCP
/// keeps its settled tool set.
pub fn version_tool_schemas() -> Value {
    serde_json::from_str(include_str!("version_schemas.json")).unwrap_or(Value::Null)
}

impl<S: Storage> AgentCommands<'_, S> {
    async fn require_document(&self, path: &str) -> Result<(), AgentError> {
        storage::read_text(&self.storage, path).await?;
        Ok(())
    }

    /// `{path}` -> newest-first saved versions and the next suggested name.
    pub async fn list_versions(&self, input_value: &Value) -> Result<Value, AgentError> {
        let input = input::object(input_value)?;
        let path = input::document_path(input)?;
        self.require_document(&path).await?;
        let entries = history::list_entries(&self.storage, &path).await?;
        let versions: Vec<Value> = entries
            .iter()
            .filter(|entry| history::is_version(entry))
            .map(history::Entry::to_json)
            .collect();
        Ok(json!({
            "path": path,
            "suggestedName": history::next_version_name(&entries),
            "versions": versions,
        }))
    }

    /// `{path}` -> the generated Markdown changelog and its versions.
    pub async fn changelog(&self, input_value: &Value) -> Result<Value, AgentError> {
        let input = input::object(input_value)?;
        let path = input::document_path(input)?;
        self.require_document(&path).await?;
        let versions = history::changelog(&self.storage, &path).await?;
        let markdown = history::changelog_markdown(&path, &versions);
        let versions: Vec<Value> = versions
            .iter()
            .map(history::ChangelogEntry::to_json)
            .collect();
        Ok(json!({"path": path, "markdown": markdown, "versions": versions}))
    }

    /// `{path, from, to?}` -> compare two saved versions or a version with
    /// the current document. `from` and `to` are ids or names; `to` defaults
    /// to `"current"`.
    pub async fn compare_versions(&self, input_value: &Value) -> Result<Value, AgentError> {
        let input = input::object(input_value)?;
        let path = input::document_path(input)?;
        self.require_document(&path).await?;
        let from_selector = input::string(input, "from")?.trim();
        if from_selector.is_empty() {
            return Err(AgentError::invalid_input(
                "from must be a version id or name.",
            ));
        }
        let to_selector = match input.get("to") {
            None | Some(Value::Null) => "current",
            Some(Value::String(value)) if value.trim().is_empty() => {
                return Err(AgentError::invalid_input(
                    "to must be a version id, name or \"current\".",
                ));
            }
            Some(Value::String(value)) => value.trim(),
            Some(_) => {
                return Err(AgentError::invalid_input(
                    "to must be a version id, name or \"current\".",
                ));
            }
        };
        let entries = history::list_entries(&self.storage, &path).await?;
        let from = resolve_version(&entries, from_selector)?;
        let (to_json, compared) = if to_selector == "current" {
            let current = storage::read_text(&self.storage, &path).await?.text;
            let compared =
                history::compare_entries(&self.storage, &path, &from.id, Target::Current(&current))
                    .await?;
            (json!("current"), compared)
        } else {
            let to = resolve_version(&entries, to_selector)?;
            let compared =
                history::compare_entries(&self.storage, &path, &from.id, Target::Entry(&to.id))
                    .await?;
            (to.to_json(), compared)
        };
        let mut object = match compared.to_json() {
            Value::Object(object) => object,
            _ => Map::new(),
        };
        object.insert("path".into(), json!(path));
        object.insert("from".into(), from.to_json());
        object.insert("to".into(), to_json);
        Ok(Value::Object(object))
    }

    /// `{path, baseVersionTag, version}` -> restore a document from a saved
    /// version. Restoring records a new named version and never deletes
    /// history.
    pub async fn restore_version(&self, input_value: &Value) -> Result<Value, AgentError> {
        let input = input::object(input_value)?;
        let path = input::document_path(input)?;
        let base = input::base_version_tag(input)?;
        let selector = input::string(input, "version")?.trim();
        if selector.is_empty() {
            return Err(AgentError::invalid_input(
                "version must be a saved version id or name.",
            ));
        }
        let entries = history::list_entries(&self.storage, &path).await?;
        let version = resolve_version(&entries, selector)?;
        let restored =
            history::restore_entry(&self.storage, &path, &version.id, base, self.clock.now())
                .await
                .map_err(|error| restore_error(error, &path))?;
        let tag = storage::read_text(&self.storage, &path).await?.tag;
        Ok(json!({
            "path": path,
            "versionTag": tag,
            "entry": restored.entry.to_json(),
        }))
    }
}

fn resolve_version<'a>(
    entries: &'a [history::Entry],
    selector: &str,
) -> Result<&'a history::Entry, AgentError> {
    history::find_version(entries, selector).ok_or_else(|| {
        let names: Vec<String> = entries
            .iter()
            .filter(|entry| history::is_version(entry))
            .filter_map(|entry| entry.name.clone())
            .collect();
        let message = if names.is_empty() {
            format!("No saved version named '{selector}'. Save one with save_version first.")
        } else {
            format!(
                "No saved version named '{selector}'. Saved versions: {}.",
                names.join(", ")
            )
        };
        AgentError::new(Code::NotFound, message)
    })
}

fn restore_error(error: RestoreError, path: &str) -> AgentError {
    match error {
        RestoreError::Stale { current, .. } => AgentError::stale(current).with_path(path),
        RestoreError::InvalidInput(message) => AgentError::invalid_input(message).with_path(path),
        RestoreError::InvalidSource(message) => {
            AgentError::new(Code::InvalidSource, message).with_path(path)
        }
        RestoreError::NotFound(message) => AgentError::new(Code::NotFound, message).with_path(path),
        RestoreError::History(error) => error.into(),
    }
}
