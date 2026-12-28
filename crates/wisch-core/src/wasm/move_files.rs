//! Moving documents and renaming entities for the main thread. The caller
//! supplies the workspace listing and the files read; see
//! `src/core-wasm/move.ts`.
use crate::move_files::{self, Entity, MoveError, MoveOptions};
use crate::wasm::plan;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

fn parse(input: &str) -> Value {
    serde_json::from_str(input).expect("input is JSON")
}

fn error_json(error: &MoveError) -> Value {
    let code = error.code();
    match error {
        MoveError::InvalidName(message) | MoveError::Internal(message) => {
            json!({"ok": false, "error": {"code": code, "message": message}})
        }
        MoveError::InvalidPath(path)
        | MoveError::NotFound(path)
        | MoveError::TargetExists(path)
        | MoveError::Conflict(path) => {
            json!({"ok": false, "error": {"code": code, "path": path}})
        }
        MoveError::PermissionLost => json!({"ok": false, "error": {"code": code}}),
    }
}

fn rename_result(result: Result<move_files::Renamed, MoveError>) -> Value {
    match result {
        Ok(renamed) => json!({
            "ok": true,
            "value": {
                "changed": renamed.changed,
                "diagnostics": [],
            },
        }),
        Err(error) => error_json(&error),
    }
}

fn move_result(result: Result<move_files::Moved, MoveError>) -> Value {
    match result {
        Ok(moved) => {
            let mut value = json!({
                "changed": moved.changed,
                "diagnostics": moved.diagnostics,
            });
            if let Some(media) = moved.movable_media {
                value["movableMedia"] = json!(media);
            }
            json!({"ok": true, "value": value})
        }
        Err(error) => error_json(&error),
    }
}

fn entity(kind: &str) -> Option<Entity> {
    match kind {
        "profile" => Some(Entity::Profile),
        "theme" => Some(Entity::Theme),
        "layout" => Some(Entity::Layout),
        "template" => Some(Entity::Template),
        _ => None,
    }
}

/// Rename a profile, theme, layout or template and, with `updateReferences`,
/// update frontmatter and `wisch.json` values that name it.
#[wasm_bindgen(js_name = renameEntity)]
pub fn rename_entity(
    kind: &str,
    old_name: &str,
    new_name: &str,
    update_references: bool,
    entries: &str,
    files: &str,
) -> String {
    let Some(entity) = entity(kind) else {
        return json!({
            "ok": false,
            "error": {"code": "invalid-name", "message": format!("Invalid entity '{kind}'.")},
        })
        .to_string();
    };
    plan::run_with_entries(
        files,
        entries,
        async |storage| {
            move_files::rename_entity(storage, entity, old_name, new_name, update_references).await
        },
        |result, _| rename_result(result),
    )
}

/// Move a document. `options` is JSON
/// `{expectedVersionTag, moveOwnMedia, updateReferences}`.
#[wasm_bindgen(js_name = moveDocument)]
pub fn move_document(from: &str, to: &str, options: &str, entries: &str, files: &str) -> String {
    let options = parse(options);
    let options = MoveOptions {
        expected_version_tag: options["expectedVersionTag"].as_str().map(str::to_owned),
        move_own_media: options["moveOwnMedia"].as_bool().unwrap_or(true),
        update_references: options["updateReferences"].as_bool().unwrap_or(true),
    };
    plan::run_with_entries(
        files,
        entries,
        async |storage| move_files::move_document(storage, from, to, &options).await,
        |result, _| move_result(result),
    )
}
