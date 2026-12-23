use super::*;
use futures_lite::future::block_on;
use std::{fs, process, thread};
use tempfile::tempdir;

#[test]
fn identical_rewrite_with_a_frozen_clock() {
    let root = tempdir().unwrap();
    let s = Folder::open(root.path()).unwrap();
    // Put the high-water mark ahead of now. Both writes must use the
    // resolution fallback, regardless of how slowly the test runs.
    let future = SystemTime::now() + Duration::from_secs(3600);
    s.lock().unwrap().set_modified(future).unwrap();
    let first = block_on(s.write("x", b"same", Expected::Any)).unwrap();
    let modified = || {
        fs::metadata(root.path().join("x"))
            .unwrap()
            .modified()
            .unwrap()
    };
    let time = modified();
    assert!(time > future);
    let second = block_on(s.write("x", b"same", Expected::Tag(&first))).unwrap();
    assert_ne!(first, second);
    assert!(modified() > time);
    block_on(s.delete("x", None)).unwrap();
    let reopened = Folder::open(root.path()).unwrap();
    let third = block_on(reopened.write("x", b"same", Expected::Absent)).unwrap();
    assert_ne!(third, first);
    assert_ne!(third, second);
}

#[test]
fn outside_edit_while_staged_wins_and_temp_is_removed() {
    let root = tempdir().unwrap();
    let s = Folder::open(root.path()).unwrap();
    let mine = block_on(s.write("x", b"mine", Expected::Any)).unwrap();
    let result = s.replace("x", b"new", Expected::Tag(&mine), || {
        fs::write(root.path().join("x"), b"theirs").unwrap();
    });
    let theirs = block_on(s.read("x")).unwrap();
    assert!(matches!(result, Err(Error::Conflict {actual:Some(t),..}) if t==theirs.tag));
    assert_eq!(theirs.bytes, b"theirs");
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
}

#[test]
fn crash_before_rename() {
    const CHILD: &str = "FILEKIT_CRASH_TEST_ROOT";
    if let Some(path) = std::env::var_os(CHILD) {
        let s = Folder::open(path).unwrap();
        s.replace("x", b"new", Expected::Any, || process::exit(42))
            .unwrap();
        panic!("did not reach the crash point");
    }
    let root = tempdir().unwrap();
    let s = Folder::open(root.path()).unwrap();
    let old = block_on(s.write("x", b"old", Expected::Any)).unwrap();
    let mut watch = block_on(s.watch()).unwrap();
    let status = process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "folder::tests::crash_before_rename"])
        .env(CHILD, root.path())
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(42));
    assert_eq!(block_on(s.read("x")).unwrap().bytes, b"old");
    assert!(block_on(watch.poll()).unwrap().is_empty());
    block_on(s.write("x", b"again", Expected::Tag(&old))).unwrap();
}

#[test]
fn one_concurrent_create_wins() {
    let root = tempdir().unwrap();
    let barrier = std::sync::Barrier::new(8);
    thread::scope(|scope| {
        let mut writers = Vec::new();
        for _ in 0..8 {
            writers.push(scope.spawn(|| {
                let s = Folder::open(root.path()).unwrap();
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
    let s = Folder::open(root.path()).unwrap();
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
