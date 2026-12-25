//! The storage API: one operation of `filekit::Storage` per path, with the
//! arguments in the query and file contents as the plain body. A refused
//! operation answers 422 with `{"error": {"code": …}}`, as the web app's
//! storage providers report it.
use super::server::{Answer, reply, status};
use filekit::{Entry, Error, Expected, Folder, Storage};
use futures_lite::future::block_on;
use hyper::StatusCode;
use hyper::body::Bytes;
use hyper::header::HeaderValue;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::ErrorKind;

/// The largest file the UI reads or writes.
pub const MAX_FILE: usize = 64 * 1024 * 1024;

const TAG: &str = "x-wisch-tag";

/// Folder operations block, so they run beside the server's thread. One that
/// has started also finishes when the server stops.
pub async fn answer(folder: Folder, path: &str, query: &str, body: Bytes) -> Answer {
    let operation = path.trim_start_matches("/api/").to_owned();
    let arguments: HashMap<String, String> = form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect();
    let task =
        tokio::task::spawn_blocking(move || block_on(run(&folder, &operation, &arguments, &body)));
    task.await
        .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR))
}

async fn run(
    folder: &Folder,
    operation: &str,
    arguments: &HashMap<String, String>,
    body: &[u8],
) -> Answer {
    let path = arguments.get("path").map_or("", String::as_str);
    let tag = arguments.get("tag").map(String::as_str);
    let result = match operation {
        "list" => folder.list().await.map(listing),
        "read" => return read(folder, path).await,
        "write" => {
            let expected = match tag {
                Some(tag) => Expected::Tag(tag),
                None if arguments.contains_key("absent") => Expected::Absent,
                None => Expected::Any,
            };
            folder
                .write(path, body, expected)
                .await
                .map(|tag| json!({ "tag": tag }))
        }
        "delete" => folder.delete(path, tag).await.map(|()| json!({})),
        "mkdir" => folder.mkdir(path).await.map(|()| json!({})),
        "rmdir" => folder.delete_directory(path).await.map(|()| json!({})),
        _ => return status(StatusCode::NOT_FOUND),
    };
    match result {
        Ok(value) => json_reply(StatusCode::OK, &value),
        Err(error) => refused(&error),
    }
}

async fn read(folder: &Folder, path: &str) -> Answer {
    let file = match folder.read_limited(path, MAX_FILE).await {
        Ok(file) => file,
        Err(Error::Io(error)) if error.kind() == ErrorKind::FileTooLarge => {
            return too_large(path);
        }
        Err(error) => return refused(&error),
    };
    let Ok(tag) = HeaderValue::from_str(&file.tag) else {
        return status(StatusCode::INTERNAL_SERVER_ERROR);
    };
    let mut answer = reply(
        StatusCode::OK,
        "application/octet-stream",
        file.bytes.into(),
    );
    answer.headers_mut().insert(TAG, tag);
    answer
}

pub fn too_large(path: &str) -> Answer {
    let message = format!(
        "{path} is larger than {} MiB, the most `wisch ui` opens or saves.",
        MAX_FILE / (1024 * 1024)
    );
    json_reply(
        StatusCode::PAYLOAD_TOO_LARGE,
        &json!({ "message": message }),
    )
}

/// Files and folders, and apart from them what could not be looked at.
fn listing(entries: Vec<Entry>) -> Value {
    let mut listed = Vec::new();
    let mut skipped = Vec::new();
    for entry in entries {
        match entry {
            Entry::File { path, size, tag } => {
                listed.push(json!({"kind": "file", "path": path, "size": size, "versionTag": tag}));
            }
            Entry::Directory { path } => listed.push(json!({"kind": "directory", "path": path})),
            Entry::Skipped { path, .. } => skipped.push(json!(path.to_string_lossy())),
        }
    }
    json!({ "entries": listed, "skipped": skipped })
}

fn refused(error: &Error) -> Answer {
    let value = match error {
        Error::InvalidPath(path) => json!({"code": "invalid-path", "path": path}),
        Error::NotFound(path) => json!({"code": "not-found", "path": path}),
        Error::Conflict { path, actual } => {
            json!({"code": "conflict", "path": path, "actualVersionTag": actual})
        }
        Error::DirectoryNotEmpty(path) => {
            json!({"code": "conflict", "path": path, "actualVersionTag": null})
        }
        Error::PermissionLost => json!({"code": "permission-lost"}),
        Error::PermissionDenied | Error::LockTimeout | Error::Io(_) => {
            return json_reply(
                StatusCode::INTERNAL_SERVER_ERROR,
                &json!({"message": error.to_string()}),
            );
        }
    };
    json_reply(StatusCode::UNPROCESSABLE_ENTITY, &json!({ "error": value }))
}

fn json_reply(status: StatusCode, value: &Value) -> Answer {
    reply(status, "application/json", value.to_string().into())
}
