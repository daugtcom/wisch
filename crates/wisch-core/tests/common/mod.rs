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

/// A storage that logs writes and can fail a chosen write, to test what is
/// left behind when something goes wrong halfway.
pub struct Spy<S> {
    pub inner: S,
    /// Every write: path and the expectation it was made with.
    pub writes: std::cell::RefCell<Vec<(String, String)>>,
    /// Fail the write with this 0-based number, without writing.
    pub fail_write: std::cell::Cell<Option<usize>>,
}

impl<S> Spy<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            writes: Default::default(),
            fail_write: Default::default(),
        }
    }

    pub fn written_paths(&self) -> Vec<String> {
        self.writes
            .borrow()
            .iter()
            .map(|(p, _)| p.clone())
            .collect()
    }
}

impl<S: Storage> Storage for Spy<S> {
    async fn list(&self) -> filekit::Result<Vec<Entry>> {
        self.inner.list().await
    }
    async fn read(&self, path: &str) -> filekit::Result<filekit::File> {
        self.inner.read(path).await
    }
    async fn write(
        &self,
        path: &str,
        bytes: &[u8],
        expected: Expected<'_>,
    ) -> filekit::Result<filekit::Tag> {
        let number = self.writes.borrow().len();
        let expectation = match expected {
            Expected::Any => "any".to_owned(),
            Expected::Absent => "absent".to_owned(),
            Expected::Tag(tag) => tag.to_owned(),
        };
        self.writes
            .borrow_mut()
            .push((path.to_owned(), expectation));
        if self.fail_write.get() == Some(number) {
            return Err(filekit::Error::Io(std::io::Error::other(
                "injected failure",
            )));
        }
        self.inner.write(path, bytes, expected).await
    }
    async fn delete(&self, path: &str, expected: Option<&str>) -> filekit::Result<()> {
        self.inner.delete(path, expected).await
    }
    async fn mkdir(&self, path: &str) -> filekit::Result<()> {
        self.inner.mkdir(path).await
    }
    async fn delete_directory(&self, path: &str) -> filekit::Result<()> {
        self.inner.delete_directory(path).await
    }
}

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..4 {
            out.push(if i <= chunk.len() {
                BASE64[(n >> (18 - 6 * i) & 63) as usize] as char
            } else {
                '='
            });
        }
    }
    out
}

pub fn base64_decode(text: &str) -> Vec<u8> {
    let values: Vec<u32> = text
        .bytes()
        .filter_map(|c| BASE64.iter().position(|b| *b == c))
        .map(|v| v as u32)
        .collect();
    let mut out = Vec::new();
    for chunk in values.chunks(4) {
        let n = chunk
            .iter()
            .enumerate()
            .fold(0, |n, (i, v)| n | v << (18 - 6 * i));
        out.extend(n.to_be_bytes()[1..chunk.len()].iter());
    }
    out
}
