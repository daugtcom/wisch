//! Helpers shared by the workspace, history and agent command tests.
#![allow(dead_code)]
use filekit::{Entry, Expected, Memory, Storage};
use wisch_core::history::Timestamp;

pub use futures_lite::future::block_on;

/// An in-memory workspace with these text files.
pub fn memory(files: &[(&str, &str)]) -> Memory {
    let storage = Memory::default();
    block_on(async {
        for (path, text) in files {
            storage
                .write(path, text.as_bytes(), Expected::Any)
                .await
                .expect("write a test file");
        }
    });
    storage
}

pub fn at(iso: &str) -> Timestamp {
    Timestamp::parse_iso(iso).expect("a valid test time")
}

pub fn plus_seconds(time: Timestamp, seconds: i64) -> Timestamp {
    Timestamp(time.0 + seconds * 1000)
}

pub async fn text(storage: &impl Storage, path: &str) -> String {
    let file = storage.read(path).await.expect("read a test file");
    String::from_utf8(file.bytes).expect("UTF-8 test file")
}

pub async fn tag(storage: &impl Storage, path: &str) -> String {
    storage.read(path).await.expect("read a test file").tag
}

/// Every file path, sorted.
pub async fn file_paths(storage: &impl Storage) -> Vec<String> {
    let mut paths: Vec<String> = storage
        .list()
        .await
        .expect("list the test files")
        .into_iter()
        .filter_map(|entry| match entry {
            Entry::File { path, .. } => Some(path),
            _ => None,
        })
        .collect();
    paths.sort();
    paths
}
