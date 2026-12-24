use super::{Dir, Error, Folder, FollowSymlinks, Handle, OpenOptions, Result};
use cap_fs_ext::{DirExt, MetadataExt, OpenOptionsFollowExt};
use std::fs::TryLockError;
use std::io::{self, ErrorKind};
use std::path::Path;
use std::sync::Arc;
use std::thread::sleep;
use std::time::{Duration, Instant, SystemTime};

fn identity(dir: &Dir) -> io::Result<String> {
    let meta = dir.dir_metadata()?;
    Ok(format!("filekit-{:x}-{:x}", meta.dev(), meta.ino()))
}

fn open_root(path: &Path) -> Result<Dir> {
    Dir::open_ambient_dir(path, cap_std::ambient_authority()).map_err(|e| match e.kind() {
        ErrorKind::PermissionDenied | ErrorKind::NotFound | ErrorKind::NotADirectory => {
            Error::PermissionLost
        }
        _ => e.into(),
    })
}

impl Folder {
    /// Both directories must exist. Use the same private local state directory
    /// for all processes accessing this folder.
    pub fn open(root: impl AsRef<Path>, state: impl AsRef<Path>) -> Result<Self> {
        let location = std::path::absolute(root)?;
        let root = open_root(&location)?;
        let state_path = state.as_ref().canonicalize()?;
        if state_path.starts_with(location.canonicalize()?) {
            return Err(Error::InvalidPath(state.as_ref().display().to_string()));
        }
        let base = Dir::open_ambient_dir(&state_path, cap_std::ambient_authority())?;
        let key = identity(&root)?;
        super::ensure_directory(&base, &key)?;
        let state = base.open_dir_nofollow(&key)?;
        Ok(Self {
            root: Arc::new(root),
            location,
            state: Arc::new(state),
            state_location: state_path.join(key),
            writer: None,
            read_limit: usize::MAX,
            remaining: None,
        })
    }

    pub(super) fn check_root(&self) -> Result<()> {
        let current = open_root(&self.location)?;
        if identity(&current)? != identity(&self.root)? {
            return Err(Error::PermissionLost);
        }
        Ok(())
    }

    pub(super) fn check_writer(&self) -> Result<()> {
        self.check_root()?;
        let current = Dir::open_ambient_dir(&self.state_location, cap_std::ambient_authority())?;
        if identity(&current)? != identity(&self.state)? {
            return Err(io::Error::other("writer state directory was replaced").into());
        }
        Ok(())
    }

    pub(super) fn lock(&self) -> Result<Arc<Handle>> {
        if let Some(guard) = &self.writer {
            self.check_writer()?;
            return Ok(guard.clone());
        }
        self.lock_for(Duration::from_secs(3)).map(Arc::new)
    }

    pub(super) fn lock_for(&self, timeout: Duration) -> Result<Handle> {
        self.check_root()?;
        // Lock the directory itself on Unix: no lock file to unlink and no
        // macOS ENOENT race between concurrent O_CREAT | O_NOFOLLOW opens.
        #[cfg(unix)]
        let handle = self.state.open(".")?.into_std();
        #[cfg(windows)]
        let handle = {
            // Share reads and writes, but prevent deletion or replacement.
            use cap_std::fs::OpenOptionsExt;
            let mut options = OpenOptions::new();
            options
                .read(true)
                .write(true)
                .create(true)
                .share_mode(3)
                .follow(FollowSymlinks::No);
            self.state.open_with("lock", &options)?.into_std()
        };
        let start = Instant::now();
        loop {
            match handle.try_lock() {
                Ok(()) => break,
                Err(TryLockError::Error(e)) => return Err(e.into()),
                Err(TryLockError::WouldBlock) if start.elapsed() >= timeout => {
                    return Err(Error::LockTimeout);
                }
                Err(TryLockError::WouldBlock) => sleep(Duration::from_millis(10)),
            }
        }
        self.check_writer()?;
        self.recover()?;
        Ok(handle)
    }

    pub(super) fn floor(&self) -> Result<Handle> {
        let mut options = OpenOptions::new();
        options
            .read(true)
            .write(true)
            .create(true)
            .follow(FollowSymlinks::No);
        let file = self.state.open_with("floor", &options)?;
        if file.metadata()?.nlink() != 1 {
            return Err(Error::PermissionDenied);
        }
        Ok(file.into_std())
    }
}

// Wait for a real clock tick rather than dating files in the future.
// Ignore a stale future floor after clock rollback instead of waiting forever.
pub(super) fn stamp(file: &Handle, floor: &Handle) -> Result<()> {
    let last = floor.metadata()?.modified()?;
    let ahead = last.duration_since(SystemTime::now()).unwrap_or_default() > Duration::from_secs(2);
    let start = Instant::now();
    loop {
        let now = SystemTime::now();
        file.set_modified(now)?;
        let actual = file.metadata()?.modified()?;
        if actual <= now && (ahead || actual > last) {
            floor.set_modified(actual)?;
            floor.sync_all()?;
            return Ok(());
        }
        if start.elapsed() > Duration::from_secs(4) {
            return Err(io::Error::other("filesystem clock did not advance").into());
        }
        sleep(Duration::from_millis(2));
    }
}
