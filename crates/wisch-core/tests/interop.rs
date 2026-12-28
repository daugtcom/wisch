//! History and workspace ZIPs across both cores, with real files in folders
//! (filekit's `Folder`). The TypeScript side was recorded into the frozen
//! fixtures/core/interop files before that core was retired.
mod common;

use common::{base64_decode, base64_encode, block_on};
use filekit::{Entry as FileEntry, Expected, Folder, Memory, Storage};
use serde_json::{Map, Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use wisch_core::history::*;
use wisch_core::workspace_zip::{OnExisting, export_workspace_zip, import_workspace_zip};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn at(iso: &str) -> Timestamp {
    Timestamp::parse_iso(iso).expect("time")
}

fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).expect("create");
    for entry in fs::read_dir(from).expect("read dir") {
        let entry = entry.expect("entry");
        let target = to.join(entry.file_name());
        if entry.file_type().expect("type").is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).expect("copy");
        }
    }
}

/// A folder workspace with its own filekit state directory.
struct Workspace {
    folder: Folder,
    _state: tempfile::TempDir,
}

fn open(path: &Path) -> Workspace {
    let state = tempfile::tempdir().expect("state dir");
    Workspace {
        folder: Folder::open(path, state.path()).expect("open folder"),
        _state: state,
    }
}

/// What the other core must read back: entries, sources, a comparison of
/// the oldest and newest entry, and every file.
async fn describe(storage: &impl Storage, documents: &[&str]) -> Value {
    let mut described = Map::new();
    for path in documents {
        let entries = list_entries(storage, path).await.expect("list");
        let mut sources = Map::new();
        for entry in &entries {
            sources.insert(
                entry.id.clone(),
                json!(read_entry(storage, path, &entry.id).await.expect("read")),
            );
        }
        let (oldest, newest) = (&entries[entries.len() - 1].id, &entries[0].id);
        let compared = compare_entries(storage, path, oldest, Target::Entry(newest))
            .await
            .expect("compare");
        let list: Vec<Value> = entries.iter().map(Entry::to_json).collect();
        described.insert(
            (*path).to_owned(),
            json!({"entries": list, "sources": sources, "compare": {"from": oldest, "to": newest, "result": compared.to_json()}}),
        );
    }
    let mut files = Map::new();
    for entry in storage.list().await.expect("list") {
        if let FileEntry::File { path, .. } = entry {
            let bytes = storage.read(&path).await.expect("read").bytes;
            files.insert(path, json!(base64_encode(&bytes)));
        }
    }
    json!({"documents": described, "files": files})
}

fn documents(expected: &Value) -> Vec<String> {
    expected["documents"]
        .as_object()
        .expect("documents")
        .keys()
        .cloned()
        .collect()
}

#[test]
fn reads_history_written_by_typescript() {
    let source = root().join("fixtures/core/interop/typescript");
    let expected: Value = serde_json::from_str(
        &fs::read_to_string(root().join("fixtures/core/interop/typescript-expected.json"))
            .expect("expected"),
    )
    .expect("JSON");
    let copy = tempfile::tempdir().expect("copy");
    copy_dir(&source, copy.path());
    let workspace = open(copy.path());
    let paths = documents(&expected);
    let names: Vec<&str> = paths.iter().map(String::as_str).collect();
    let actual = block_on(describe(&workspace.folder, &names));
    assert_eq!(actual["documents"], expected["documents"]);
    assert_eq!(actual["files"], expected["files"]);

    // Rust goes on writing the history TypeScript started.
    for path in &names {
        let record = Record {
            name: Some("From Rust"),
            ..Record::new(Kind::Named, at("2030-01-01T09:00:00.000Z"))
        };
        let entry = block_on(record_entry(
            &workspace.folder,
            path,
            "Rust added this\n",
            &record,
        ))
        .expect("record")
        .expect("entry");
        let listed = block_on(list_entries(&workspace.folder, path)).expect("list");
        assert_eq!(listed[0].id, entry.id);
        assert_eq!(
            listed.len(),
            expected["documents"][*path]["entries"]
                .as_array()
                .map_or(0, Vec::len)
                + 1
        );
    }
    // The index keeps its sort order and format.
    let index = fs::read_to_string(copy.path().join(".wisch/history/index.json")).expect("index");
    let original = fs::read_to_string(source.join(".wisch/history/index.json")).expect("index");
    assert_eq!(index, original);
}

#[test]
fn reads_a_zip_written_by_typescript() {
    let zip = fs::read(root().join("fixtures/core/interop/typescript.zip")).expect("zip");
    let expected: Value = serde_json::from_str(
        &fs::read_to_string(root().join("fixtures/core/interop/typescript-expected.json"))
            .expect("expected"),
    )
    .expect("JSON");
    let target = Memory::default();
    let imported = block_on(import_workspace_zip(&target, &zip, OnExisting::Skip)).expect("import");
    assert!(imported.rejected.is_empty() && imported.conflicts.is_empty());
    for (path, base64) in expected["files"].as_object().expect("files") {
        let bytes = block_on(target.read(path)).expect("read").bytes;
        assert_eq!(
            bytes,
            base64_decode(base64.as_str().unwrap_or_default()),
            "{path}"
        );
    }
}

fn record(
    storage: &impl Storage,
    path: &str,
    source: &str,
    kind: Kind,
    iso: &str,
    name: Option<&str>,
    note: Option<&str>,
) {
    let options = Record {
        kind,
        name,
        note,
        now: at(iso),
    };
    block_on(record_entry(storage, path, source, &options)).expect("record");
}

/// The same kind of workspace as the frozen TypeScript fixtures, written by
/// Rust into target/interop/ with real folder storage.
#[test]
fn writes_history_and_a_zip_to_a_folder() {
    let target = root().join("target/interop");
    let folder = target.join("rust");
    let _ = fs::remove_dir_all(&folder);
    fs::create_dir_all(&folder).expect("create");
    let workspace = open(&folder);
    let storage = &workspace.folder;
    let write = |path: &str, text: &str| {
        block_on(storage.write(path, text.as_bytes(), Expected::Any)).expect("write");
    };

    let offer = "Angebote/2027 Ärger & Co/offer.md";
    let v1 = "---\ntitle: Offer\nrecipient:\n  name: Ärger & Co\nitems:\n  - { description: Work, quantity: 2 }\n---\nDear team,\n\nfirst draft\n";
    let v2 = v1
        .replace("quantity: 2", "quantity: 3")
        .replace("first draft", "second draft, now longer");
    let v3 = format!("\u{feff}{}Grüße 😀\r\n", v2.replace('\n', "\r\n"));
    write(offer, &v3);
    record(
        storage,
        offer,
        v1,
        Kind::Created,
        "2027-01-01T09:00:00.000Z",
        None,
        None,
    );
    record(
        storage,
        offer,
        v1,
        Kind::Idle,
        "2027-01-01T09:10:00.000Z",
        None,
        None,
    );
    record(
        storage,
        offer,
        &v2,
        Kind::AgentEdit,
        "2027-01-02T10:00:00.000Z",
        None,
        None,
    );
    record(
        storage,
        offer,
        &v2,
        Kind::Named,
        "2027-01-03T08:00:00.000Z",
        Some("Für Frau Öztürk"),
        None,
    );
    record(
        storage,
        offer,
        &v2,
        Kind::Named,
        "2027-01-03T08:00:00.000Z",
        Some("Same second"),
        None,
    );
    record(
        storage,
        offer,
        &v3,
        Kind::Sent,
        "2027-01-04T12:30:00.000Z",
        None,
        Some("Sent to Ärger & Co"),
    );

    write("notes.md", "plain\n");
    record(
        storage,
        "notes.md",
        "",
        Kind::Created,
        "2026-06-01T09:00:00.000Z",
        None,
        None,
    );
    record(
        storage,
        "notes.md",
        "plain\n",
        Kind::Export,
        "2026-06-02T09:00:00.000Z",
        None,
        None,
    );

    write("moved/here.md", "# Moved\n");
    record(
        storage,
        "before/there.md",
        "# Before\n",
        Kind::Created,
        "2026-05-01T09:00:00.000Z",
        None,
        None,
    );
    record(
        storage,
        "before/there.md",
        "# Moved\n",
        Kind::Named,
        "2026-05-02T09:00:00.000Z",
        Some("Before moving"),
        None,
    );
    assert!(
        block_on(rename_document_history(
            storage,
            "before/there.md",
            "moved/here.md"
        ))
        .expect("rename")
    );

    write("pruned.md", "week 3\n");
    for (i, iso) in [
        "2024-01-01T10:00:00.000Z",
        "2024-01-02T10:00:00.000Z",
        "2024-01-10T10:00:00.000Z",
    ]
    .iter()
    .enumerate()
    {
        record(
            storage,
            "pruned.md",
            &format!("week {}\n", i + 1),
            Kind::Idle,
            iso,
            None,
            None,
        );
    }
    let pruned = block_on(prune_entries(
        storage,
        "pruned.md",
        at("2026-12-21T12:00:00.000Z"),
    ))
    .expect("prune");
    assert_eq!(pruned.removed.len(), 1);

    let described = block_on(describe(
        storage,
        &[offer, "notes.md", "moved/here.md", "pruned.md"],
    ));
    let text = serde_json::to_string_pretty(&described).expect("JSON");
    fs::write(target.join("rust-expected.json"), format!("{text}\n")).expect("write expected");
    let zip = block_on(export_workspace_zip(storage)).expect("export");
    fs::write(target.join("rust.zip"), zip).expect("write zip");
}
