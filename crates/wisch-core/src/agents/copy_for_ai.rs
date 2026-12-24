//! "Copy for AI": the format guide, the document, the layout's field
//! declaration and the selected profile on one clipboard text. Mirrors
//! src/core/agents/copy-for-ai.ts.
use super::FORMAT_GUIDE;
use crate::storage::{self, Storage};
use crate::workspace::{Entry, Kind};
use serde_json::{Value, json};

/// What goes on the clipboard. `layout` and `profile` are (id, value).
pub struct CopyForAi<'a> {
    pub document_path: &'a str,
    pub source: &'a str,
    /// The layout id and its declaration `{fields, profile}`.
    pub layout: Option<(&'a str, &'a Value)>,
    /// The profile id and its facts.
    pub profile: Option<(&'a str, &'a Value)>,
}

/// A code fence longer than any run of backticks in `content`.
pub fn fence_for(content: &str, language: &str) -> String {
    let longest = content.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(3.max(longest + 1));
    let newline = if content.ends_with('\n') { "" } else { "\n" };
    format!("{fence}{language}\n{content}{newline}{fence}")
}

fn has_fields(declaration: &Value) -> bool {
    let non_empty = |key: &str| declaration[key].as_object().is_some_and(|m| !m.is_empty());
    non_empty("fields") || non_empty("profile")
}

/// The clipboard text. Layouts without declarations and missing profiles
/// are left out.
pub fn build_copy_for_ai_text(input: &CopyForAi) -> String {
    let mut parts = vec![FORMAT_GUIDE.trim_end().to_owned()];
    parts.push(
        [
            format!("# Current document: `{}`", input.document_path),
            String::new(),
            "This is the document to work on. Its frontmatter and body are between the fences."
                .into(),
            String::new(),
            fence_for(input.source, "markdown"),
        ]
        .join("\n"),
    );
    if let Some((id, declaration)) = input.layout.filter(|(_, d)| has_fields(d)) {
        let both = json!({"fields": declaration["fields"], "profile": declaration["profile"]});
        let yaml = frontmatter::to_yaml(&both, "\n");
        parts.push(
            [
                format!("## Layout field declaration: `{id}`"),
                String::new(),
                "The selected layout reads these document fields and profile fields:".into(),
                String::new(),
                fence_for(yaml.trim_end(), "yaml"),
            ]
            .join("\n"),
        );
    }
    if let Some((id, data)) = input.profile {
        let facts = serde_json::to_string_pretty(data).unwrap_or_default();
        parts.push(
            [
                format!("## Selected profile: `{id}`"),
                String::new(),
                "These are the profile facts available as `profile.*` placeholders:".into(),
                String::new(),
                fence_for(&facts, "json"),
            ]
            .join("\n"),
        );
    }
    parts.push(
        "## Reply format\n\nWhen you reply with a document, return the complete document source in one ```markdown fenced code block and nothing else. Keep the existing frontmatter fields unless a change needs them."
            .into(),
    );
    format!("{}\n", parts.join("\n\n"))
}

fn json_object(text: &str) -> Option<Value> {
    serde_json::from_str::<Value>(text)
        .ok()
        .filter(Value::is_object)
}

/// Read the selected layout and profile and build the clipboard text.
/// Document frontmatter wins over `wisch.json`; missing files are left out.
pub async fn collect_copy_for_ai_text(
    storage: &impl Storage,
    files: &[Entry],
    document_path: &str,
    source: &str,
) -> String {
    let file_name = document_path.rsplit('/').next().unwrap_or(document_path);
    let data = crate::document::parse(source, file_name)["data"].clone();
    let mut settings = Value::Null;
    if files.iter().any(|f| f.kind == Kind::WorkspaceSettings)
        && let Ok(file) = storage::read_text(storage, "wisch.json").await
    {
        settings = json_object(&file.text).unwrap_or(Value::Null);
    }
    let layout_id = [&data["layout"], &settings["layout"]]
        .into_iter()
        .find_map(Value::as_str)
        .unwrap_or("plain")
        .to_owned();
    let profile_id = if data.get("profile").is_some_and(Value::is_null) {
        None
    } else {
        [&data["profile"], &settings["profile"]]
            .into_iter()
            .find_map(Value::as_str)
            .map(str::to_owned)
    };

    let declaration = match find(files, Kind::Layout, &layout_id) {
        Some(path) => storage::read_text(storage, path)
            .await
            .ok()
            .map(|file| crate::layouts::parse(&file.text)["declaration"].clone()),
        None => None,
    };
    let profile = match profile_id
        .as_deref()
        .and_then(|id| find(files, Kind::Profile, id))
    {
        Some(path) => storage::read_text(storage, path)
            .await
            .ok()
            .and_then(|file| json_object(&file.text)),
        None => None,
    };
    build_copy_for_ai_text(&CopyForAi {
        document_path,
        source,
        layout: declaration.as_ref().map(|d| (layout_id.as_str(), d)),
        profile: profile
            .as_ref()
            .zip(profile_id.as_deref())
            .map(|(data, id)| (id, data)),
    })
}

fn find<'a>(files: &'a [Entry], kind: Kind, id: &str) -> Option<&'a str> {
    files
        .iter()
        .find(|f| f.kind == kind && f.id == id)
        .map(|f| f.path.as_str())
}
