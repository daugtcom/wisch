//! History reads and writes for the main thread. The caller owns all file
//! access; see `src/core-wasm/history.ts`.
use crate::history::{self, Entry, RestoreError, Step, Timestamp};
use crate::wasm::plan;
use filekit::Error as StorageError;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

fn parse(input: &str) -> Value {
    serde_json::from_str(input).expect("input is JSON")
}

fn supplied(files: &str) -> BTreeMap<String, Option<String>> {
    parse(files)
        .as_object()
        .into_iter()
        .flatten()
        .map(|(path, text)| (path.clone(), text.as_str().map(str::to_owned)))
        .collect()
}

/// `{need}`, `{value}`, `{error}` or `{corrupt}`; `files` maps paths to
/// their text, or null when they do not exist.
fn step<T>(result: history::Result<Step<T>>, value: impl FnOnce(T) -> Value) -> String {
    match result {
        Ok(Step::Done(done)) => json!({"value": value(done)}),
        Ok(Step::Need(path)) => json!({"need": path}),
        Err(history::Error::Storage(StorageError::NotFound(path))) => {
            json!({"error": {"code": "not-found", "path": path}})
        }
        Err(history::Error::Storage(StorageError::InvalidPath(path))) => {
            json!({"error": {"code": "invalid-path", "path": path}})
        }
        Err(error) => json!({"corrupt": error.to_string()}),
    }
    .to_string()
}

#[wasm_bindgen]
pub fn history_entries(document: &str, files: &str) -> String {
    let result = history::with_files(&supplied(files), async |storage| {
        history::list_entries(storage, document).await
    });
    step(result, |entries| {
        entries.iter().map(Entry::to_json).collect()
    })
}

#[wasm_bindgen]
pub fn history_entry_path(document: &str, id: &str, files: &str) -> String {
    let result = history::with_files(&supplied(files), async |storage| {
        history::entry_location(storage, document, id).await
    });
    step(result, Value::from)
}

#[wasm_bindgen]
pub fn compare_sources(before: &str, after: &str, file: &str) -> String {
    history::compare_sources(before, after, file)
        .to_json()
        .to_string()
}

fn entry_result(result: history::Result<Option<Entry>>) -> Value {
    match result {
        Ok(entry) => json!({"ok": true, "value": entry.map(|entry| entry.to_json())}),
        Err(history::Error::Storage(error)) => plan::storage_error_result(error),
        Err(history::Error::Corrupt(message)) => json!({"corrupt": message}),
    }
}

fn flag_result(result: history::Result<bool>) -> Value {
    match result {
        Ok(value) => json!({"ok": true, "value": value}),
        Err(history::Error::Storage(error)) => plan::storage_error_result(error),
        Err(history::Error::Corrupt(message)) => json!({"corrupt": message}),
    }
}

fn now(options: &Value) -> Timestamp {
    options["now"]
        .as_str()
        .and_then(Timestamp::parse_iso)
        .expect("options.now is an ISO timestamp")
}

/// Record one snapshot. `options` is JSON `{kind, name?, note?, now}`.
#[wasm_bindgen(js_name = recordEntry)]
pub fn record_entry(document: &str, source: &str, options: &str, files: &str) -> String {
    let options = parse(options);
    let kind = history::Kind::from_name(&plan::text(&options["kind"]))
        .expect("options.kind is a history kind");
    let name = options["name"].as_str();
    let note = options["note"].as_str();
    let record = history::Record {
        kind,
        name,
        note,
        now: now(&options),
    };
    plan::run(
        files,
        async |storage| history::record_entry(storage, document, source, &record).await,
        |result, _| entry_result(result),
    )
}

/// Rename a document's history mapping.
#[wasm_bindgen(js_name = renameDocumentHistory)]
pub fn rename_document_history(from: &str, to: &str, files: &str) -> String {
    plan::run(
        files,
        async |storage| history::rename_document_history(storage, from, to).await,
        |result, _| flag_result(result),
    )
}

fn entries_json(entries: &[Entry]) -> Vec<Value> {
    entries.iter().map(Entry::to_json).collect()
}

/// Prune automatic entries. `options` is JSON `{now}`.
#[wasm_bindgen(js_name = pruneEntries)]
pub fn prune_entries(document: &str, options: &str, files: &str) -> String {
    let options = parse(options);
    let now = now(&options);
    plan::run(
        files,
        async |storage| history::prune_entries(storage, document, now).await,
        |result, _| match result {
            Ok(pruned) => json!({
                "ok": true,
                "value": {
                    "kept": entries_json(&pruned.kept),
                    "removed": entries_json(&pruned.removed),
                },
            }),
            Err(history::Error::Storage(error)) => plan::storage_error_result(error),
            Err(history::Error::Corrupt(message)) => json!({"corrupt": message}),
        },
    )
}

fn restore_result(result: Result<history::Restored, RestoreError>) -> Value {
    match result {
        Ok(restored) => json!({
            "ok": true,
            "value": {
                "source": restored.source,
                "entry": restored.entry.to_json(),
            },
        }),
        Err(RestoreError::Stale { path, current }) => json!({
            "ok": false,
            "error": {"code": "stale", "path": path, "currentVersionTag": current},
        }),
        Err(RestoreError::InvalidInput(message)) => {
            json!({"ok": false, "error": {"code": "invalid-input", "message": message}})
        }
        Err(RestoreError::InvalidSource(message)) => {
            json!({"ok": false, "error": {"code": "invalid-source", "message": message}})
        }
        Err(RestoreError::NotFound(message)) => {
            json!({"ok": false, "error": {"code": "not-found", "message": message}})
        }
        Err(RestoreError::History(history::Error::Storage(error))) => {
            plan::storage_error_result(error)
        }
        Err(RestoreError::History(history::Error::Corrupt(message))) => {
            json!({"corrupt": message})
        }
    }
}

fn restore_options(options: &str) -> (Option<String>, Timestamp) {
    let options = parse(options);
    let expected = options["expected"].as_str().map(str::to_owned);
    (expected, now(&options))
}

/// Restore a whole document. `options` is JSON `{expected, now}`.
#[wasm_bindgen(js_name = restoreEntry)]
pub fn restore_entry(document: &str, entry_id: &str, options: &str, files: &str) -> String {
    let (expected, now) = restore_options(options);
    plan::run(
        files,
        async |storage| {
            history::restore_entry(storage, document, entry_id, expected.as_deref(), now).await
        },
        |result, _| restore_result(result),
    )
}

/// Restore one frontmatter field. `options` is JSON `{field, expected, now}`.
#[wasm_bindgen(js_name = restoreField)]
pub fn restore_field(document: &str, entry_id: &str, options: &str, files: &str) -> String {
    let options_value = parse(options);
    let field = plan::text(&options_value["field"]);
    let expected = options_value["expected"].as_str().map(str::to_owned);
    let now = now(&options_value);
    plan::run(
        files,
        async |storage| {
            history::restore_field(
                storage,
                document,
                entry_id,
                &field,
                expected.as_deref(),
                now,
            )
            .await
        },
        |result, _| restore_result(result),
    )
}

/// Restore selected text changes. `options` is JSON
/// `{selected, expected, now}`.
#[wasm_bindgen(js_name = restoreTextChanges)]
pub fn restore_text_changes(document: &str, entry_id: &str, options: &str, files: &str) -> String {
    let options_value = parse(options);
    let selected: Vec<usize> = options_value["selected"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(Value::as_u64)
        .map(|index| index as usize)
        .collect();
    let expected = options_value["expected"].as_str().map(str::to_owned);
    let now = now(&options_value);
    plan::run(
        files,
        async |storage| {
            history::restore_text_changes(
                storage,
                document,
                entry_id,
                &selected,
                expected.as_deref(),
                now,
            )
            .await
        },
        |result, _| restore_result(result),
    )
}
