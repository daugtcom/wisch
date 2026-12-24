//! Counterparts of src/core/workspace-zip/workspace-zip.test.ts. Archives
//! built by fflate in the TypeScript tests are built by our own writer
//! here; tests/interop checks archives across both cores.
mod common;

use common::{block_on, file_paths, memory, text};
use filekit::{Expected, Memory, Storage};
use wisch_core::workspace_zip::*;

fn export(storage: &Memory) -> Vec<u8> {
    block_on(export_workspace_zip(storage)).expect("export")
}

fn import(storage: &Memory, zip: &[u8], on_existing: OnExisting) -> Imported {
    block_on(import_workspace_zip(storage, zip, on_existing)).expect("import")
}

/// An archive with exactly these names, like fflate's `zipSync` in the
/// TypeScript tests.
fn make_zip(files: &[(&str, &str)]) -> Vec<u8> {
    raw_zip(files)
}

/// A stored ZIP with names as given, for paths no workspace can hold.
fn raw_zip(files: &[(&str, &str)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut directory = Vec::new();
    for (name, content) in files {
        let offset = out.len() as u32;
        let crc = crc32(content.as_bytes());
        let mut shared = Vec::new();
        for v in [20u16, 0, 0, 0, 33] {
            shared.extend_from_slice(&v.to_le_bytes());
        }
        for v in [crc, content.len() as u32, content.len() as u32] {
            shared.extend_from_slice(&v.to_le_bytes());
        }
        shared.extend_from_slice(&(name.len() as u16).to_le_bytes());
        shared.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&shared);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(content.as_bytes());
        directory.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        directory.extend_from_slice(&20u16.to_le_bytes());
        directory.extend_from_slice(&shared);
        // Comment length, disk, internal and external attributes.
        directory.extend_from_slice(&[0; 10]);
        directory.extend_from_slice(&offset.to_le_bytes());
        directory.extend_from_slice(name.as_bytes());
    }
    let directory_offset = out.len() as u32;
    let count = files.len() as u16;
    out.extend_from_slice(&directory);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&(directory.len() as u32).to_le_bytes());
    out.extend_from_slice(&directory_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &byte in bytes {
        crc ^= byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

#[test]
fn round_trips_a_workspace_with_nested_folders_binary_files_and_wisch_files() {
    let source = memory(&[
        ("wisch.json", "{}"),
        ("docs/spec.md", "# Spec"),
        (".wisch/history/2026-12-20.json", "{\"event\": \"create\"}"),
        (".wisch/history/2026-12-21.json", "{\"event\": \"edit\"}"),
        (".config/settings", "value"),
        ("README.md", "# Readme"),
    ]);
    let binary = [1u8, 2, 3, 4, 5, 6, 7, 8, 0, 255];
    block_on(source.write("docs/figures/diagram.png", &binary, Expected::Any)).expect("write");
    let target = memory(&[]);
    let result = import(&target, &export(&source), OnExisting::Skip);
    for path in [
        "wisch.json",
        "docs/spec.md",
        ".wisch/history/2026-12-20.json",
        ".wisch/history/2026-12-21.json",
        "docs/figures/diagram.png",
        "README.md",
    ] {
        assert!(result.written.contains(&path.to_owned()), "{path}");
    }
    for (path, expected) in [
        ("wisch.json", "{}"),
        ("docs/spec.md", "# Spec"),
        (".config/settings", "value"),
        ("README.md", "# Readme"),
    ] {
        assert_eq!(block_on(text(&target, path)), expected);
    }
    assert_eq!(
        block_on(target.read("docs/figures/diagram.png"))
            .expect("read")
            .bytes,
        binary
    );
}

#[test]
fn excludes_node_modules_and_git_files_and_directories() {
    let source = memory(&[
        ("node_modules/pkg/index.js", "pkg"),
        ("node_modules/other/file.txt", "other"),
        (".git/config", "config"),
        (".git/HEAD", "ref"),
        ("src/app.md", "# App"),
    ]);
    let target = memory(&[]);
    let result = import(&target, &export(&source), OnExisting::Skip);
    assert!(result.written.contains(&"src/app.md".to_owned()));
    assert_eq!(block_on(file_paths(&target)), ["src/app.md"]);
}

#[test]
fn reports_conflicts_by_default_and_skips_existing_files() {
    let source = memory(&[("readme.md", "# Readme"), ("config.json", "{}")]);
    let target = memory(&[("readme.md", "# Target version")]);
    let result = import(&target, &export(&source), OnExisting::Skip);
    assert!(result.conflicts.contains(&"readme.md".to_owned()));
    assert!(result.written.contains(&"config.json".to_owned()));
    assert_eq!(block_on(text(&target, "readme.md")), "# Target version");
}

#[test]
fn honors_on_existing_overwrite() {
    let source = memory(&[("readme.md", "# Readme")]);
    let target = memory(&[("readme.md", "# Target version")]);
    let result = import(&target, &export(&source), OnExisting::Overwrite);
    assert!(result.conflicts.is_empty());
    assert_eq!(block_on(text(&target, "readme.md")), "# Readme");
}

#[test]
fn honors_on_existing_keep_both() {
    let source = memory(&[("readme.md", "# Readme")]);
    let target = memory(&[("readme.md", "# Target version")]);
    let result = import(&target, &export(&source), OnExisting::KeepBoth);
    assert!(result.conflicts.is_empty());
    assert_eq!(block_on(text(&target, "readme.md")), "# Target version");
    assert_eq!(block_on(text(&target, "readme (imported).md")), "# Readme");
}

#[test]
fn rejects_unsafe_zip_paths_and_never_writes_them() {
    let zip = make_zip(&[
        ("safe.md", "# safe"),
        ("../evil.md", "evil"),
        ("/abs.md", "abs"),
        ("dir\\file.txt", "backslash"),
    ]);
    let target = memory(&[]);
    let result = import(&target, &zip, OnExisting::Skip);
    assert!(result.written.contains(&"safe.md".to_owned()));
    for path in ["../evil.md", "/abs.md", "dir\\file.txt"] {
        assert!(result.rejected.contains(&path.to_owned()), "{path}");
    }
    assert_eq!(block_on(file_paths(&target)), ["safe.md"]);
}

#[test]
fn returns_an_error_result_for_malformed_zip_bytes() {
    let target = memory(&[]);
    assert!(
        block_on(import_workspace_zip(
            &target,
            &[0, 1, 2, 3, 4, 5, 6, 7],
            OnExisting::Skip
        ))
        .is_err()
    );
}

#[test]
fn never_overwrites_an_earlier_keep_both_import() {
    let target = memory(&[("a.md", "original")]);
    import(
        &target,
        &make_zip(&[("a.md", "first")]),
        OnExisting::KeepBoth,
    );
    let second = import(
        &target,
        &make_zip(&[("a.md", "second")]),
        OnExisting::KeepBoth,
    );
    assert_eq!(second.written, ["a (imported 2).md"]);
    let texts: Vec<String> = ["a.md", "a (imported).md", "a (imported 2).md"]
        .iter()
        .map(|p| block_on(text(&target, p)))
        .collect();
    assert_eq!(texts, ["original", "first", "second"]);
}

#[test]
fn refuses_git_metadata_and_node_modules_at_any_depth_on_import() {
    let zip = make_zip(&[
        (".git/hooks/post-checkout", "#!/bin/sh"),
        ("sub/.git/config", "x"),
        ("a/node_modules/x.js", "x"),
        ("ok.md", "fine"),
    ]);
    let target = memory(&[]);
    let result = import(&target, &zip, OnExisting::Skip);
    assert_eq!(result.written, ["ok.md"]);
    let mut rejected = result.rejected.clone();
    rejected.sort();
    assert_eq!(
        rejected,
        [
            ".git/hooks/post-checkout",
            "a/node_modules/x.js",
            "sub/.git/config"
        ]
    );
}
