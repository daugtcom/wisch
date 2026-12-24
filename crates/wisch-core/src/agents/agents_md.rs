//! "Set up for agents": the format guide as `AGENTS.md` in a folder
//! workspace. Mirrors src/core/agents/agents-md.ts. A file Wisch wrote is
//! refreshed when the guide changes; a user's own file is never touched.
use super::FORMAT_GUIDE;
use crate::storage::{self, Error as StorageError, Expected, Storage};

pub const AGENTS_MD_PATH: &str = "AGENTS.md";
pub const AGENTS_MD_MARKER: &str =
    "<!-- Wisch agents guide. Managed by Wisch; run Set up for agents to refresh. -->";

#[derive(Clone, Debug, PartialEq)]
pub enum WriteAgentsMd {
    Written,
    Updated,
    Unchanged,
    /// A user-authored `AGENTS.md` exists and was left alone.
    ExistsDifferent,
    Failed(String),
}

/// The file content for `guide`, or the Rust core's guide when `None`.
pub fn agents_md_content(guide: Option<&str>) -> String {
    let guide = guide.unwrap_or(FORMAT_GUIDE);
    format!("{AGENTS_MD_MARKER}\n\n{}\n", guide.trim_end())
}

/// Written by Wisch: the marker, or the guide plus file list of earlier
/// Wisch builds.
fn is_wisch_agents_md(text: &str) -> bool {
    text.starts_with(AGENTS_MD_MARKER) || is_legacy(text)
}

fn is_legacy(text: &str) -> bool {
    const START: &str = "# Wisch format guide\n";
    const INVENTORY: &str =
        "\n\n## This workspace\n\nNames of the workspace files currently present:\n\n";
    if !text.starts_with(START) {
        return false;
    }
    let Some(at) = text.rfind(INVENTORY).filter(|&at| at >= START.len()) else {
        return false;
    };
    let lines: Vec<&str> = text[at + INVENTORY.len()..].split_inclusive('\n').collect();
    let prefixes = ["- Profiles: ", "- Templates: ", "- Layouts: ", "- Themes: "];
    lines.len() == prefixes.len()
        && lines
            .iter()
            .zip(prefixes)
            .all(|(line, prefix)| line.starts_with(prefix) && line.ends_with('\n'))
}

/// Write `AGENTS.md` when absent, update it when Wisch wrote it, and leave
/// a user's file alone. Identical content writes nothing.
pub async fn write_agents_md(storage: &impl Storage, content: &str) -> WriteAgentsMd {
    match storage::read_text(storage, AGENTS_MD_PATH).await {
        Ok(existing) if existing.text == content => WriteAgentsMd::Unchanged,
        Ok(existing) if !is_wisch_agents_md(&existing.text) => WriteAgentsMd::ExistsDifferent,
        Ok(existing) => {
            let written = storage::write_text(
                storage,
                AGENTS_MD_PATH,
                content,
                Expected::Tag(&existing.tag),
            )
            .await;
            settle(
                storage,
                written.map(|_| WriteAgentsMd::Updated),
                content,
                "update",
            )
            .await
        }
        Err(StorageError::NotFound(_)) => {
            let written =
                storage::write_text(storage, AGENTS_MD_PATH, content, Expected::Absent).await;
            settle(
                storage,
                written.map(|_| WriteAgentsMd::Written),
                content,
                "write",
            )
            .await
        }
        Err(_) => WriteAgentsMd::Failed("Wisch could not read AGENTS.md in this folder.".into()),
    }
}

/// After a conflict someone else wrote the file: compare, never overwrite.
async fn settle(
    storage: &impl Storage,
    written: Result<WriteAgentsMd, StorageError>,
    content: &str,
    verb: &str,
) -> WriteAgentsMd {
    let failed = || {
        let target = if verb == "write" { "to" } else { "in" };
        WriteAgentsMd::Failed(format!(
            "Wisch could not {verb} AGENTS.md {target} this folder."
        ))
    };
    match written {
        Ok(result) => result,
        Err(StorageError::Conflict { .. }) => {
            match storage::read_text(storage, AGENTS_MD_PATH).await {
                Ok(after) if after.text == content => WriteAgentsMd::Unchanged,
                Ok(_) => WriteAgentsMd::ExistsDifferent,
                Err(_) => failed(),
            }
        }
        Err(_) => failed(),
    }
}
