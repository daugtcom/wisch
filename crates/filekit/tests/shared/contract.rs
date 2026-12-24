use super::{Outside, fresh};
use filekit::{Entry, Error, Event, Expected::*, File, Storage};
use futures_lite::future::block_on;

#[test]
fn recursive_listing_has_byte_sizes_and_current_tags() {
    block_on(async {
        let (s, outside) = fresh();
        assert!(s.list().await.unwrap().is_empty());
        let bytes = "Grüße".as_bytes();
        let tag = s.write(".a/sub/file", bytes, Any).await.unwrap();
        let empty = s.write("empty", b"", Any).await.unwrap();
        outside.put("node_modules/x", b"abc").await;
        let other = s.read("node_modules/x").await.unwrap().tag;
        let entries = s.list().await.unwrap();
        assert_eq!(entries.len(), 6);
        for path in [".a", ".a/sub", "node_modules"] {
            assert!(entries.contains(&Entry::Directory { path: path.into() }));
        }
        for (path, size, tag) in [
            (".a/sub/file", bytes.len() as u64, tag),
            ("empty", 0, empty),
            ("node_modules/x", 3, other),
        ] {
            assert!(entries.contains(&Entry::File {
                path: path.into(),
                size,
                tag
            }));
        }
        s.delete("empty", None).await.unwrap();
        assert_eq!(s.list().await.unwrap().len(), 5);
    });
}

#[test]
fn normalized_bytes_are_owned() {
    block_on(async {
        let (s, _outside) = fresh();
        let mut bytes = vec![0, 255, 128];
        let tag = s.write("./a//b/../c/x", &bytes, Any).await.unwrap();
        bytes.fill(1);
        s.read("a/./c/x/").await.unwrap().bytes.fill(2);
        assert_eq!(
            s.read("a/c/x").await.unwrap(),
            File {
                bytes: vec![0, 255, 128],
                tag
            }
        );
        assert!(matches!(s.read("./missing").await, Err(Error::NotFound(p)) if p == "./missing"));
    });
}

#[test]
fn overwrites_and_recreates_never_reuse_tags() {
    block_on(async {
        let (s, _outside) = fresh();
        let mut tags = std::collections::HashSet::new();
        for i in 0..12 {
            if i % 3 == 2 {
                s.delete("x", None).await.unwrap();
            }
            let tag = s.write("x", b"same", Any).await.unwrap();
            assert_eq!(s.read("x").await.unwrap().tag, tag);
            assert!(tags.insert(tag));
        }
    });
}

#[test]
fn conditional_create_and_stale_edits() {
    block_on(async {
        let (s, outside) = fresh();
        let mine = s.write("x", b"mine", Absent).await.unwrap();
        assert!(
            matches!(s.write("x", b"", Absent).await, Err(Error::Conflict {actual:Some(t),..}) if t == mine)
        );
        assert_eq!(s.read("x").await.unwrap().bytes, b"mine");
        outside.put("x", b"theirs").await;
        let theirs = s.read("x").await.unwrap();
        assert_ne!(mine, theirs.tag);
        for error in [
            s.write("./x", b"", Tag(&mine)).await.unwrap_err(),
            s.delete("x", Some(&mine)).await.unwrap_err(),
        ] {
            assert!(
                matches!(error, Error::Conflict { path, actual:Some(t) } if path=="x" && t==theirs.tag)
            );
        }
        assert_eq!(s.read("x").await.unwrap().bytes, b"theirs");
        let merged = s.write("x", b"merged", Tag(&theirs.tag)).await.unwrap();
        s.delete("x", Some(&merged)).await.unwrap();
        assert!(s.list().await.unwrap().is_empty());
    });
}

#[test]
fn outside_deletion_conflicts_without_recreating_parents() {
    block_on(async {
        let (s, outside) = fresh();
        let old = s.write("a/x", b"", Any).await.unwrap();
        outside.remove("a").await;
        assert!(matches!(
            s.write("a/x", b"", Tag(&old)).await,
            Err(Error::Conflict { actual: None, .. })
        ));
        assert!(matches!(
            s.delete("a/x", Some(&old)).await,
            Err(Error::Conflict { actual: None, .. })
        ));
        assert!(matches!(s.delete("a/x", None).await, Err(Error::NotFound(p)) if p=="a/x"));
        assert!(s.list().await.unwrap().is_empty());
    });
}

#[test]
fn invalid_paths_have_no_side_effects() {
    block_on(async {
        let (s, _outside) = fresh();
        for path in [
            "",
            ".",
            "./",
            "a/..",
            "..",
            "../x",
            "a/../../x",
            "/x",
            "//host/x",
            "C:/x",
            "c:x",
            "a\\b",
            "a\0b",
        ] {
            for error in [
                s.write(path, b"x", Any).await.unwrap_err(),
                s.write(path, b"x", Absent).await.unwrap_err(),
                s.read(path).await.unwrap_err(),
                s.delete(path, None).await.unwrap_err(),
                s.mkdir(path).await.unwrap_err(),
                s.delete_directory(path).await.unwrap_err(),
            ] {
                assert!(matches!(error, Error::InvalidPath(p) if p == path));
            }
        }
        assert!(s.list().await.unwrap().is_empty());
    });
}

#[test]
fn directories_are_not_files() {
    block_on(async {
        let (s, _outside) = fresh();
        s.mkdir("dir/sub").await.unwrap();
        s.mkdir("./dir/sub").await.unwrap();
        assert!(matches!(
            s.delete_directory("dir").await,
            Err(Error::DirectoryNotEmpty(p)) if p=="dir"
        ));
        s.delete_directory("dir/sub").await.unwrap();
        s.write("dir/file", b"safe", Any).await.unwrap();
        for path in ["dir", "dir/", "dir/file/child"] {
            for error in [
                s.write(path, b"x", Any).await.unwrap_err(),
                s.read(path).await.unwrap_err(),
                s.delete(path, None).await.unwrap_err(),
            ] {
                assert!(matches!(error, Error::InvalidPath(p) if p == path));
            }
        }
        assert!(matches!(
            s.mkdir("dir/file").await,
            Err(Error::InvalidPath(_))
        ));
        assert!(matches!(
            s.delete_directory("dir/file").await,
            Err(Error::InvalidPath(_))
        ));
        assert_eq!(s.read("dir/file").await.unwrap().bytes, b"safe");
    });
}

#[test]
fn watch_can_outlive_its_original_connection() {
    block_on(async {
        let (s, outside) = fresh();
        let mut watch = s.watch().await.unwrap();
        drop(s);
        outside.put("x", b"x").await;
        assert!(matches!(
            watch.poll().await.unwrap().as_slice(),
            [Event::Created { .. }]
        ));
    });
}

#[test]
fn portable_creation_names() {
    block_on(async {
        let (s, _outside) = fresh();
        for path in [
            "./a/NUL.txt",
            "a/com1",
            "aux ",
            "con.",
            "conin$",
            "LPT².log",
            "a/name.",
            "a/b:c",
            "a/<",
            "a/>",
            "a/|",
            "a/*",
            "a/?",
            "a/\"",
            "a/\n",
            "bad?/x",
        ] {
            assert!(
                matches!(s.write(path,b"x",Any).await,Err(Error::InvalidPath(p)) if p==path),
                "{path}"
            );
            assert!(matches!(s.mkdir(path).await,Err(Error::InvalidPath(p)) if p==path));
        }
        assert!(s.list().await.unwrap().is_empty());
        s.write(".filekit.lock", b"mine", Any).await.unwrap();
        s.write(".filekit-tmp-not-ours", b"mine", Any)
            .await
            .unwrap();
        assert_eq!(s.list().await.unwrap().len(), 2);
    });
}

#[test]
fn each_observed_change_is_reported_once_for_both_writers() {
    block_on(async {
        let (s, outside) = fresh();
        let mut watch = s.watch().await.unwrap();
        drop(s.watch().await.unwrap());
        for external in [false, true] {
            for (i, data) in [b"one".as_slice(), b"second"].into_iter().enumerate() {
                let tag = if external {
                    outside.put("dir/x", data).await;
                    s.read("dir/x").await.unwrap().tag
                } else {
                    s.write("./dir//x", data, Any).await.unwrap()
                };
                let path = "dir/x".into();
                let event = if i == 0 {
                    Event::Created { path, tag }
                } else {
                    Event::Changed { path, tag }
                };
                assert_eq!(watch.poll().await.unwrap(), [event]);
                assert!(watch.poll().await.unwrap().is_empty());
            }
            if external {
                outside.remove("dir/x").await;
            } else {
                s.delete("dir/x", None).await.unwrap();
            }
            assert_eq!(
                watch.poll().await.unwrap(),
                [Event::Deleted {
                    path: "dir/x".into()
                }]
            );
            assert!(watch.poll().await.unwrap().is_empty());
        }
    });
}

#[test]
fn removed_tree_reports_files_only() {
    block_on(async {
        let (s, outside) = fresh();
        for path in ["a/b", "a/c/d", "other"] {
            s.write(path, b"", Any).await.unwrap();
        }
        let mut watch = s.watch().await.unwrap();
        outside.remove("a").await;
        assert_eq!(
            watch.poll().await.unwrap(),
            ["a/b", "a/c/d"].map(|p| Event::Deleted { path: p.into() })
        );
        assert_eq!(s.list().await.unwrap().len(), 1);
    });
}

#[test]
fn rejected_changes_and_directories_are_silent() {
    block_on(async {
        let (s, _outside) = fresh();
        s.write("x", b"", Any).await.unwrap();
        let mut watch = s.watch().await.unwrap();
        s.write("x", b"", Absent).await.unwrap_err();
        s.delete("x", Some("stale")).await.unwrap_err();
        s.write("../x", b"", Any).await.unwrap_err();
        s.mkdir("empty").await.unwrap();
        assert!(watch.poll().await.unwrap().is_empty());
    });
}
