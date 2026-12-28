//! JSON encoding for the planned writes of the main-thread module.
use crate::planned::{Action, Expect, PlanRun, Planned, Tags};
use crate::storage::Error as StorageError;
use filekit::{Entry, File};
use serde_json::{Value, json};
use std::collections::BTreeMap;

fn parse(input: &str) -> Value {
    serde_json::from_str(input).expect("input is JSON")
}

/// Standard base64, so bytes that are not UTF-8 can cross the JSON boundary.
const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(BASE64[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn base64_value(byte: u8) -> Option<u32> {
    match byte {
        b'A'..=b'Z' => Some((byte - b'A') as u32),
        b'a'..=b'z' => Some((byte - b'a' + 26) as u32),
        b'0'..=b'9' => Some((byte - b'0' + 52) as u32),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let bytes = text.as_bytes();
    if !bytes.len().is_multiple_of(4) {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    let chunks = bytes.len() / 4;
    for (index, chunk) in bytes.chunks(4).enumerate() {
        let pad = chunk.iter().rev().take_while(|&&byte| byte == b'=').count();
        if pad > 2 || (pad > 0 && index + 1 != chunks) {
            return None;
        }
        let mut n = 0u32;
        for (i, &byte) in chunk[..4 - pad].iter().enumerate() {
            n |= base64_value(byte)? << (18 - 6 * i);
        }
        for i in 0..3 - pad {
            out.push((n >> (16 - 8 * i)) as u8);
        }
    }
    Some(out)
}

fn supplied_file(value: &Value) -> Option<File> {
    let object = value.as_object()?;
    let tag = object.get("tag")?.as_str()?.to_owned();
    let bytes = if let Some(text) = object.get("text").and_then(Value::as_str) {
        text.as_bytes().to_vec()
    } else {
        base64_decode(object.get("base64")?.as_str()?)?
    };
    Some(File { bytes, tag })
}

/// The caller's supplied files: `{"path": {"text": "...", "tag": "..."}}` or
/// `{"path": {"base64": "...", "tag": "..."}}`, with `null` for a file that
/// does not exist.
pub fn files(input: &str) -> BTreeMap<String, Option<File>> {
    parse(input)
        .as_object()
        .into_iter()
        .flatten()
        .map(|(path, file)| (path.clone(), supplied_file(file)))
        .collect()
}

/// The workspace listing, in the shape of `StorageEntry`.
pub fn entries(input: &str) -> Vec<Entry> {
    let value = parse(input);
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let path = entry["path"].as_str()?.to_owned();
            match entry["kind"].as_str() {
                Some("directory") => Some(Entry::Directory { path }),
                _ => Some(Entry::File {
                    path,
                    size: entry["size"].as_u64().unwrap_or(0),
                    tag: text(&entry["versionTag"]),
                }),
            }
        })
        .collect()
}

pub fn expect_json(expect: &Expect) -> Value {
    match expect {
        Expect::Any => json!({"kind": "any"}),
        Expect::Absent => json!({"kind": "absent"}),
        Expect::Tag(tag) => json!({"kind": "tag", "tag": tag}),
        Expect::Action(index) => json!({"kind": "action", "index": index}),
    }
}

pub fn action_json(action: &Action) -> Value {
    match action {
        Action::Write {
            path,
            bytes,
            expect,
        } => {
            let mut object = json!({
                "kind": "write",
                "path": path,
                "expect": expect_json(expect),
            });
            match std::str::from_utf8(bytes) {
                Ok(text) => object["text"] = json!(text),
                Err(_) => object["base64"] = json!(base64_encode(bytes)),
            }
            object
        }
        Action::Delete {
            path,
            expect,
            ignore_not_found,
        } => json!({
            "kind": "delete",
            "path": path,
            "expect": expect_json(expect),
            "ignoreNotFound": ignore_not_found,
        }),
    }
}

/// Runs an operation against supplied `files` and `entries`. Returns `{need}`
/// when a read was not supplied, otherwise `{actions, result}`.
pub fn run_with_entries<T>(
    files_json: &str,
    entries_json: &str,
    operation: impl AsyncFnOnce(&Planned) -> T,
    encode: impl FnOnce(T, &Tags) -> Value,
) -> String {
    let supplied = files(files_json);
    let planned = Planned::new(&supplied, entries(entries_json));
    let PlanRun {
        missing,
        value,
        actions,
        tags,
    } = planned.run(operation);
    if let Some(path) = missing {
        return json!({"need": path}).to_string();
    }
    let result = encode(value, &tags);
    // A plan that failed must have no effects, even when the operation
    // recorded actions before it failed.
    let failed =
        result.get("corrupt").is_some() || matches!(result.get("ok"), Some(Value::Bool(false)));
    let actions: Vec<Value> = if failed {
        Vec::new()
    } else {
        actions.iter().map(action_json).collect()
    };
    json!({
        "actions": actions,
        "result": result,
    })
    .to_string()
}

/// Runs an operation against supplied `files`. Returns `{need}` when a read
/// was not supplied, otherwise `{actions, result}`.
pub fn run<T>(
    files_json: &str,
    operation: impl AsyncFnOnce(&Planned) -> T,
    encode: impl FnOnce(T, &Tags) -> Value,
) -> String {
    run_with_entries(files_json, "[]", operation, encode)
}

/// A storage error in the shape of the web app's `StorageError`, or a
/// message to throw for an error the provider contract has no code for.
pub fn storage_error_result(error: StorageError) -> Value {
    match error {
        StorageError::InvalidPath(path) => {
            json!({"ok": false, "error": {"code": "invalid-path", "path": path}})
        }
        StorageError::NotFound(path) => {
            json!({"ok": false, "error": {"code": "not-found", "path": path}})
        }
        StorageError::Conflict { path, actual } => json!({
            "ok": false,
            "error": {"code": "conflict", "path": path, "actualVersionTag": actual},
        }),
        StorageError::PermissionLost => json!({"ok": false, "error": {"code": "permission-lost"}}),
        other => json!({"corrupt": other.to_string()}),
    }
}

pub fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}
