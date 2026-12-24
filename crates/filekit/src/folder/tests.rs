use super::*;
use futures_lite::future::block_on;
use std::time::{Duration, SystemTime};
use std::{fs, process, thread};
use tempfile::{TempDir, tempdir};

fn open(root: &Path) -> (Folder, TempDir) {
    let state = tempdir().unwrap();
    (Folder::open(root, state.path()).unwrap(), state)
}

#[test]
fn read_budget_is_shared_by_clones_and_reset_per_operation() {
    let root = tempdir().unwrap();
    let (folder, _state) = open(root.path());
    fs::write(root.path().join("a"), b"abcd").unwrap();
    fs::write(root.path().join("b"), b"12345").unwrap();
    let limited = folder.clone().with_read_limits(4, 7);
    assert!(block_on(limited.read("b")).is_err());
    assert!(block_on(limited.read("a")).is_ok());
    assert!(block_on(limited.clone().read("a")).is_err());
    assert!(block_on(folder.read("b")).is_ok());
}

#[test]
fn writer_wait_is_bounded_even_if_lock_path_is_removed() {
    let root = tempdir().unwrap();
    let (s, state) = open(root.path());
    let _guard = s.lock().unwrap();
    let _ = s.state.remove_file("lock");
    let other = Folder::open(root.path(), state.path()).unwrap();
    assert!(matches!(
        other.lock_for(Duration::from_millis(25)),
        Err(Error::LockTimeout)
    ));
}

#[test]
fn reject_state_inside_tree() {
    let root = tempdir().unwrap();
    assert!(Folder::open(root.path(), root.path()).is_err());
}

#[cfg(unix)]
#[test]
fn replacing_the_locked_state_directory_aborts_the_old_writer() {
    let root = tempdir().unwrap();
    let (s, state) = open(root.path());
    let file = root.path().join("x");
    fs::write(&file, b"old").unwrap();
    let result = s.replace("x", b"new", Expected::Any, || {
        let keyed = fs::read_dir(state.path())
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        fs::rename(&keyed, state.path().join("detached")).unwrap();
        fs::create_dir(keyed).unwrap();
    });
    assert!(result.is_err());
    assert_eq!(fs::read(file).unwrap(), b"old");
}

#[cfg(unix)]
#[test]
fn inaccessible_subtree_does_not_emit_deletions() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    block_on(s.write("child/x", b"abc", Expected::Any)).unwrap();
    let mut watch = block_on(s.watch()).unwrap();
    let path = root.path().join("child");
    let mode = fs::metadata(&path).unwrap().permissions();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
    let denied = fs::read_dir(&path).is_err();
    let listing = block_on(s.list());
    let events = block_on(watch.poll());
    fs::set_permissions(&path, mode).unwrap();
    if denied {
        assert!(listing.unwrap().iter().any(|entry| matches!(entry,Entry::Skipped{path,reason:ErrorKind::PermissionDenied} if path==Path::new("child"))));
    }
    assert!(events.unwrap().is_empty());
    assert!(block_on(watch.poll()).unwrap().is_empty());
}

#[test]
fn identical_rewrite_waits_for_the_next_tick() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let first = block_on(s.write("x", b"same", Expected::Any)).unwrap();
    // Hold the floor a fraction of a tick ahead of the writer.
    let floor = s.floor().unwrap();
    floor
        .set_modified(SystemTime::now() + Duration::from_millis(50))
        .unwrap();
    let tick = floor.metadata().unwrap().modified().unwrap();
    drop(floor);
    let second = block_on(s.write("x", b"same", Expected::Tag(&first))).unwrap();
    let modified = fs::metadata(root.path().join("x"))
        .unwrap()
        .modified()
        .unwrap();
    assert_ne!(first, second);
    assert!(modified > tick && modified <= SystemTime::now());
}

#[test]
fn future_floor_does_not_date_writes_in_the_future() {
    let root = tempdir().unwrap();
    let (s, state) = open(root.path());
    let future = SystemTime::now() + Duration::from_secs(3600);
    s.state
        .create("floor")
        .unwrap()
        .into_std()
        .set_modified(future)
        .unwrap();
    let first = block_on(s.write("x", b"same", Expected::Any)).unwrap();
    let modified = || {
        fs::metadata(root.path().join("x"))
            .unwrap()
            .modified()
            .unwrap()
    };
    let time = modified();
    assert!(time <= SystemTime::now());
    let second = block_on(s.write("x", b"same", Expected::Tag(&first))).unwrap();
    assert_ne!(first, second);
    assert!(modified() > time);
    block_on(s.delete("x", None)).unwrap();
    let reopened = Folder::open(root.path(), state.path()).unwrap();
    let third = block_on(reopened.write("x", b"same", Expected::Absent)).unwrap();
    assert_ne!(third, first);
    assert_ne!(third, second);
}

#[test]
fn outside_edit_while_staged_wins_and_temp_is_removed() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let mine = block_on(s.write("x", b"mine", Expected::Any)).unwrap();
    let result = s.replace("x", b"new", Expected::Tag(&mine), || {
        fs::write(root.path().join("x"), b"theirs").unwrap();
    });
    let theirs = block_on(s.read("x")).unwrap();
    assert!(matches!(result, Err(Error::Conflict {actual:Some(t),..}) if t==theirs.tag));
    assert_eq!(theirs.bytes, b"theirs");
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
}

#[test]
fn crash_before_rename() {
    const CHILD: &str = "FILEKIT_CRASH_TEST_ROOT";
    if let Some(path) = std::env::var_os(CHILD) {
        let s = Folder::open(path, std::env::var_os("FILEKIT_TEST_STATE").unwrap()).unwrap();
        s.replace("x", b"new", Expected::Any, || process::exit(42))
            .unwrap();
        panic!("did not reach the crash point");
    }
    let root = tempdir().unwrap();
    let (s, state) = open(root.path());
    let old = block_on(s.write("x", b"old", Expected::Any)).unwrap();
    let mut watch = block_on(s.watch()).unwrap();
    let status = process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "folder::tests::crash_before_rename"])
        .env(CHILD, root.path())
        .env("FILEKIT_TEST_STATE", state.path())
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(42));
    assert_eq!(block_on(s.read("x")).unwrap().bytes, b"old");
    assert!(block_on(watch.poll()).unwrap().is_empty());
    block_on(s.write("x", b"again", Expected::Tag(&old))).unwrap();
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
}

#[test]
fn read_only_is_not_replaced_or_deleted() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let path = root.path().join("x");
    fs::write(&path, b"safe").unwrap();
    let mut mode = fs::metadata(&path).unwrap().permissions();
    mode.set_readonly(true);
    fs::set_permissions(&path, mode).unwrap();
    assert!(block_on(s.write("x", b"lost", Expected::Any)).is_err());
    assert!(block_on(s.delete("x", None)).is_err());
    assert_eq!(fs::read(path).unwrap(), b"safe");
}

#[cfg(unix)]
#[test]
fn metadata_only_change_keeps_tag_and_new_files_follow_umask() {
    use std::os::unix::fs::PermissionsExt;
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let path = root.path().join("x");
    let reference = root.path().join("reference");
    fs::write(&reference, b"").unwrap();
    let original = block_on(s.write("x", b"abc", Expected::Any)).unwrap();
    let mode = fs::metadata(&path).unwrap().permissions().mode();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
    assert_eq!(block_on(s.read("x")).unwrap().tag, original);
    assert_eq!(mode, fs::metadata(reference).unwrap().permissions().mode());
}

#[cfg(unix)]
#[test]
fn extended_attributes_survive_replacement() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let path = root.path().join("x");
    let first = block_on(s.write("x", b"old", Expected::Any)).unwrap();
    let names = [
        "user.test",
        #[cfg(target_os = "macos")]
        "com.apple.metadata:_kMDItemUserTags",
    ];
    for name in names {
        xattr::set(&path, name, b"keep").unwrap();
    }
    block_on(s.write("x", b"new", Expected::Tag(&first))).unwrap();
    for name in names {
        assert_eq!(
            xattr::get(&path, name).unwrap().as_deref(),
            Some(b"keep".as_slice())
        );
    }
}

#[cfg(unix)]
#[test]
fn unreadable_names_do_not_hide_siblings() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    for name in ["ok", "bad\\name"] {
        fs::write(root.path().join(name), b"").unwrap();
    }
    // APFS rejects invalid UTF-8 before the name can reach a directory.
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::ffi::OsStrExt;
        fs::write(
            root.path().join(std::ffi::OsStr::from_bytes(b"bad\xff")),
            b"",
        )
        .unwrap();
    }
    let entries = block_on(s.list()).unwrap();
    assert_eq!(
        entries
            .iter()
            .filter(|e| matches!(
                e,
                Entry::Skipped {
                    reason: ErrorKind::InvalidData,
                    ..
                }
            ))
            .count(),
        1 + usize::from(cfg!(target_os = "linux"))
    );
    assert!(
        entries
            .iter()
            .any(|e| matches!(e,Entry::File{path,..} if path=="ok"))
    );
}

#[cfg(unix)]
#[test]
fn nonportable_existing_name_remains_readable() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    fs::write(root.path().join("aux.txt"), b"old").unwrap();
    assert_eq!(block_on(s.read("aux.txt")).unwrap().bytes, b"old");
}

#[test]
fn directory_created_by_competing_writer_is_accepted() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    fs::create_dir(root.path().join("child")).unwrap();
    ensure_directory(&s.root, "child").unwrap();
}

#[test]
fn retry_a_concurrent_read_only_once() {
    let mut calls = 0;
    let result = retry_read(|| {
        calls += 1;
        Err(Error::Conflict {
            path: "x".into(),
            actual: None,
        })
    });
    assert!(matches!(result, Err(Error::Conflict { .. })));
    assert_eq!(calls, 2);
}

#[cfg(unix)]
#[test]
fn staged_file_substitution_is_not_installed() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let path = root.path().join("x");
    fs::write(&path, b"old").unwrap();
    let result = s.replace("x", b"new", Expected::Any, || {
        let staged = fs::read_dir(root.path())
            .unwrap()
            .flatten()
            .find(|e| is_temporary(e.file_name().to_str().unwrap()))
            .unwrap()
            .path();
        fs::remove_file(&staged).unwrap();
        std::os::unix::fs::symlink("/missing", &staged).unwrap();
    });
    assert!(result.is_err());
    assert_eq!(fs::read(path).unwrap(), b"old");
}

#[test]
fn staged_replacement_cannot_overwrite_a_newly_readonly_file() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let path = root.path().join("x");
    fs::write(&path, b"old").unwrap();
    let result = s.replace("x", b"new", Expected::Any, || {
        let mut mode = fs::metadata(&path).unwrap().permissions();
        mode.set_readonly(true);
        fs::set_permissions(&path, mode).unwrap();
    });
    assert!(matches!(result, Err(Error::PermissionDenied)));
    assert_eq!(fs::read(path).unwrap(), b"old");
}

#[test]
fn unrelated_temp_lookalike_is_not_removed() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let name = ".filekit-tmp-12345678901234567890123456789012";
    fs::write(root.path().join(name), b"safe").unwrap();
    s.state
        .write("pending", format!("wrong-id\n{name}"))
        .unwrap();
    block_on(s.mkdir("dir")).unwrap();
    assert_eq!(fs::read(root.path().join(name)).unwrap(), b"safe");
}

#[cfg(unix)]
#[test]
fn deleted_root_is_not_an_empty_listing() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    root.close().unwrap();
    assert!(matches!(block_on(s.list()), Err(Error::PermissionLost)));
}

#[cfg(windows)]
#[test]
fn junction_is_not_traversed() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let outside = tempdir().unwrap();
    fs::write(outside.path().join("secret"), b"safe").unwrap();
    assert!(
        process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(root.path().join("j"))
            .arg(outside.path())
            .status()
            .unwrap()
            .success()
    );
    assert!(block_on(s.read("j/secret")).is_err());
    assert!(block_on(s.list()).unwrap().is_empty());
}

#[cfg(unix)]
#[test]
fn root_replaced_ends_watch() {
    let root = tempdir().unwrap();
    let path = root.path().join("root");
    fs::create_dir(&path).unwrap();
    let (s, _state) = open(&path);
    block_on(s.write("x", b"x", Expected::Any)).unwrap();
    let mut watch = block_on(s.watch()).unwrap();
    fs::rename(&path, root.path().join("old")).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(matches!(block_on(watch.poll()), Err(Error::PermissionLost)));
    assert!(matches!(block_on(s.read("x")), Err(Error::PermissionLost)));
}

#[cfg(target_os = "macos")]
#[test]
fn finder_lock_is_respected() {
    let root = tempdir().unwrap();
    let (s, _state) = open(root.path());
    let path = root.path().join("x");
    fs::write(&path, b"safe").unwrap();
    let flags = |f: &str| {
        assert!(
            process::Command::new("chflags")
                .arg(f)
                .arg(&path)
                .status()
                .unwrap()
                .success()
        )
    };
    flags("uchg");
    let write = block_on(s.write("x", b"lost", Expected::Any));
    let delete = block_on(s.delete("x", None));
    flags("nouchg");
    assert!(write.is_err() && delete.is_err());
    assert!(!matches!(write, Err(Error::PermissionLost)));
}

#[test]
fn file_denial_is_not_root_loss() {
    assert!(!matches!(
        Error::from(io::Error::from(ErrorKind::PermissionDenied)),
        Error::PermissionLost
    ));
}

#[test]
fn one_concurrent_create_wins() {
    let root = tempdir().unwrap();
    let state = tempdir().unwrap();
    let barrier = std::sync::Barrier::new(8);
    thread::scope(|scope| {
        let mut writers = Vec::new();
        for _ in 0..8 {
            writers.push(scope.spawn(|| {
                let s = Folder::open(root.path(), state.path()).unwrap();
                barrier.wait();
                block_on(s.write("x", b"x", Expected::Absent))
            }));
        }
        let mut wins = 0;
        for writer in writers {
            match writer.join().unwrap() {
                Ok(_) => wins += 1,
                Err(Error::Conflict {
                    actual: Some(_), ..
                }) => (),
                other => panic!("unexpected write result {other:?}"),
            }
        }
        assert_eq!(wins, 1);
    });
}

#[test]
fn links_are_neither_listed_nor_followed() {
    #[cfg(unix)]
    use std::os::unix::fs::{symlink as symlink_file, symlink as symlink_dir};
    #[cfg(windows)]
    use std::os::windows::fs::{symlink_dir, symlink_file};
    let root = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let secret = outside.path().join("secret");
    fs::write(&secret, b"safe").unwrap();
    symlink_file(&secret, root.path().join("leaf")).unwrap();
    symlink_dir(outside.path(), root.path().join("parent")).unwrap();
    let (s, _state) = open(root.path());
    block_on(async {
        for path in ["leaf", "parent/secret", "parent/sub/x"] {
            assert!(matches!(s.read(path).await, Err(Error::InvalidPath(_))));
            assert!(matches!(
                s.write(path, b"", Expected::Any).await,
                Err(Error::InvalidPath(_))
            ));
            assert!(matches!(
                s.delete(path, None).await,
                Err(Error::InvalidPath(_))
            ));
            assert!(matches!(s.mkdir(path).await, Err(Error::InvalidPath(_))));
        }
        assert!(s.list().await.unwrap().is_empty());
        assert_eq!(fs::read(secret).unwrap(), b"safe");
        assert!(!outside.path().join("sub").exists());
    });
}
