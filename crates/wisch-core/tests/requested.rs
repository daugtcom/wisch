use std::collections::BTreeMap;
use wisch_core::pipeline::{self, Input};
use wisch_core::requested::Requested;

/// Analyse, supplying asked-for files until nothing is missing, as the
/// browser does. Returns the paths read and whether export is allowed.
fn run(disk: &[(&str, &str)], source: &str) -> (Vec<String>, bool) {
    let paths: Vec<String> = disk.iter().map(|(path, _)| (*path).to_owned()).collect();
    let mut supplied = BTreeMap::new();
    loop {
        let workspace = Requested::new(supplied.clone());
        let analysis = pipeline::analyze(&Input {
            workspace: &workspace,
            files: &paths,
            path: "offer.md",
            source,
            browser_locale: "en-GB",
            today: "2026-12-24",
        })
        .expect("a document path");
        let missing = workspace.missing();
        if missing.is_empty() {
            return (workspace.read_paths(), analysis.can_export);
        }
        for path in missing {
            let found = disk.iter().find(|(name, _)| *name == path);
            supplied.insert(path, found.map(|(_, text)| text.as_bytes().to_vec()));
        }
    }
}

#[test]
fn only_referenced_files_are_read_whatever_their_name() {
    let disk = [
        ("wisch.json", r#"{"profile":"acme"}"#),
        ("profiles/acme.json", r#"{"name":"Acme"}"#),
        (".assets/plan", "image"),
        ("media/huge.png", "never read"),
        ("other.md", "never read"),
    ];
    let (read, can_export) = run(&disk, "![plan](.assets/plan)\n");
    assert_eq!(read, [".assets/plan", "profiles/acme.json", "wisch.json"]);
    assert!(can_export);
}

#[test]
fn a_file_that_does_not_exist_is_reported_once_the_caller_looked() {
    let (read, can_export) = run(&[], "![gone](gone.png)\n");
    assert_eq!(read, ["gone.png", "wisch.json"]);
    assert!(!can_export);
}
