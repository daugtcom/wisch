use filekit::{Memory, Storage};
use futures_lite::future::block_on;

mod memory {
    use super::*;
    use filekit::Error;

    fn fresh() -> (Memory, Memory) {
        let storage = Memory::default();
        (storage.clone(), storage)
    }

    impl Outside for Memory {
        async fn put(&self, path: &str, data: &[u8]) {
            self.write(path, data, filekit::Expected::Any)
                .await
                .unwrap();
        }
        async fn remove(&self, path: &str) {
            let prefix = format!("{path}/");
            let mut entries = self.list().await.unwrap();
            // Memory lists parents before their children.
            entries.reverse();
            for entry in entries {
                match entry {
                    filekit::Entry::File { path: key, .. }
                        if key == path || key.starts_with(&prefix) =>
                    {
                        self.delete(&key, None).await.unwrap()
                    }
                    filekit::Entry::Directory { path: key }
                        if key == path || key.starts_with(&prefix) =>
                    {
                        self.delete_directory(&key).await.unwrap()
                    }
                    _ => (),
                }
            }
        }
    }

    #[test]
    fn revocation_ends_watch_and_denies_all_operations() {
        block_on(async {
            let (s, other) = fresh();
            other.put("x", b"x").await;
            let mut w = s.watch().await.unwrap();
            other.revoke_access();
            assert!(matches!(w.poll().await, Err(Error::PermissionLost)));
            assert!(w.poll().await.unwrap().is_empty());
            assert!(matches!(s.watch().await, Err(Error::PermissionLost)));
            assert!(matches!(s.list().await, Err(Error::PermissionLost)));
            assert!(matches!(s.read("x").await, Err(Error::PermissionLost)));
            assert!(matches!(
                s.write("x", b"", filekit::Expected::Any).await,
                Err(Error::PermissionLost)
            ));
            assert!(matches!(
                s.delete("x", None).await,
                Err(Error::PermissionLost)
            ));
            assert!(matches!(s.mkdir("a").await, Err(Error::PermissionLost)));
            assert!(matches!(
                s.delete_directory("a").await,
                Err(Error::PermissionLost)
            ));
        });
    }

    mod contract {
        include!("shared/contract.rs");
    }
}

trait Outside {
    async fn put(&self, path: &str, data: &[u8]);
    async fn remove(&self, path: &str);
}

#[cfg(feature = "folder")]
mod folder {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn fresh() -> (filekit::Folder, (TempDir, TempDir)) {
        let root = tempfile::tempdir().unwrap();
        let state = tempfile::tempdir().unwrap();
        (
            filekit::Folder::open(root.path(), state.path()).unwrap(),
            (root, state),
        )
    }
    impl Outside for (TempDir, TempDir) {
        async fn put(&self, path: &str, data: &[u8]) {
            let target = self.0.path().join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, data).unwrap();
        }
        async fn remove(&self, path: &str) {
            let target = self.0.path().join(path);
            if target.is_dir() {
                fs::remove_dir_all(target).unwrap();
            } else {
                fs::remove_file(target).unwrap();
            }
        }
    }
    mod contract {
        include!("shared/contract.rs");
    }
}
