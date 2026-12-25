use super::{
    Entry, Error, Expected, File, Result, Storage, Tag, check_creation, is_temporary, normalize,
};
use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, Metadata, MetadataExt, OpenOptions};
use std::fs::File as Handle;
use std::io::{self, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

mod state;
#[cfg(test)]
mod tests;
mod write;

#[derive(Clone)]
pub struct Folder {
    root: Arc<Dir>,
    location: PathBuf,
    state: Arc<Dir>,
    state_location: PathBuf,
    // Only the private clone in commit shares a guard across replacements.
    writer: Option<Arc<Handle>>,
    read_limit: usize,
    remaining: Option<Arc<AtomicUsize>>,
}

fn tag(meta: &Metadata) -> Tag {
    let id = cap_fs_ext::MetadataExt::ino(meta);
    #[cfg(unix)]
    let nanos = i128::from(meta.mtime()) * 1_000_000_000 + i128::from(meta.mtime_nsec());
    #[cfg(windows)]
    let nanos = u128::from(meta.last_write_time()) * 100;
    format!("{id}:{}:{nanos}", meta.len())
}

fn stat(dir: &Dir, name: &str) -> io::Result<Option<Metadata>> {
    match dir.symlink_metadata(name) {
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn file_meta(dir: &Dir, name: &str, input: &str) -> Result<Option<Metadata>> {
    let meta = stat(dir, name)?;
    if meta.as_ref().is_some_and(|m| !m.is_file()) {
        return Err(Error::InvalidPath(input.into()));
    }
    Ok(meta)
}

fn ensure_directory(dir: &Dir, name: &str) -> io::Result<()> {
    match dir.create_dir(name) {
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(()),
        result => result,
    }
}

fn open_file(dir: &Dir, name: &str) -> io::Result<cap_std::fs::File> {
    let mut options = OpenOptions::new();
    options.read(true).follow(FollowSymlinks::No);
    dir.open_with(name, &options)
}

fn writable(meta: &Metadata) -> Result<()> {
    if meta.permissions().readonly() {
        return Err(Error::PermissionDenied);
    }
    Ok(())
}

// The namespace change already succeeded. A sync failure cannot undo it.
fn sync_parent(_dir: &Dir) {
    #[cfg(unix)]
    if let Ok(handle) = _dir.open(".") {
        let _ = handle.sync_all();
    }
}

/// What the file system says to tell a folder from any other.
pub struct RootId {
    /// The device, or on Windows the volume's serial number.
    pub volume: u64,
    /// The inode, or on Windows the file index.
    pub file: u64,
    /// When the folder was created, since 1970, if recorded.
    pub created: Option<Duration>,
}

impl Folder {
    /// The identity of the open folder itself, not of whatever its path names.
    pub fn root_id(&self) -> Result<RootId> {
        let meta = self.root.dir_metadata()?;
        let created = meta
            .created()
            .ok()
            .and_then(|time| time.into_std().duration_since(std::time::UNIX_EPOCH).ok());
        Ok(RootId {
            volume: cap_fs_ext::MetadataExt::dev(&meta),
            file: cap_fs_ext::MetadataExt::ino(&meta),
            created,
        })
    }

    /// Limit a single operation, including reads through cloned handles.
    pub fn with_read_limits(mut self, per_file: usize, total: usize) -> Self {
        self.read_limit = per_file;
        self.remaining = Some(Arc::new(AtomicUsize::new(total)));
        self
    }

    // Keep an open parent through the final operation. Replacing a path
    // component with a link cannot redirect these handle-relative operations.
    fn directory(&self, parts: &str, input: &str, create: bool) -> Result<Dir> {
        let mut dir = self.root.try_clone()?;
        for part in parts.split('/').filter(|p| !p.is_empty()) {
            if create && stat(&dir, part)?.is_none() {
                ensure_directory(&dir, part)?;
            }
            match stat(&dir, part)? {
                Some(meta) if meta.is_dir() => dir = dir.open_dir_nofollow(part)?,
                Some(_) => return Err(Error::InvalidPath(input.into())),
                None => return Err(Error::NotFound(input.into())),
            }
        }
        Ok(dir)
    }

    fn parent<'a>(&self, path: &'a str, input: &str, create: bool) -> Result<(Dir, &'a str)> {
        let (parts, name) = path.rsplit_once('/').unwrap_or(("", path));
        Ok((self.directory(parts, input, create)?, name))
    }

    fn read_once(&self, path: &str, input: &str, limit: usize) -> Result<File> {
        let (dir, name) = self.parent(path, input, false)?;
        if file_meta(&dir, name, input)?.is_none() {
            return Err(Error::NotFound(input.into()));
        }
        let file = open_file(&dir, name)?;
        let meta = file.metadata()?;
        super::check_size(meta.len(), limit)?;
        let before = tag(&meta);
        let mut bytes = Vec::new();
        file.take((limit as u64).saturating_add(1))
            .read_to_end(&mut bytes)?;
        super::check_size(bytes.len() as u64, limit)?;
        let actual = file_meta(&dir, name, input)?.as_ref().map(tag);
        if actual.as_ref() != Some(&before) {
            return Err(Error::Conflict {
                path: path.into(),
                actual,
            });
        }
        Ok(File { bytes, tag: before })
    }
}

fn walk(dir: &Dir, prefix: &str, entries: &mut Vec<Entry>) -> io::Result<()> {
    for item in dir.entries()? {
        let name = match item {
            Ok(entry) => entry.file_name(),
            Err(error) => {
                entries.push(Entry::Skipped {
                    path: prefix.into(),
                    reason: error.kind(),
                });
                continue;
            }
        };
        let result = match name.to_str() {
            Some(name) if is_temporary(name) => continue,
            Some(name) if normalize(&format!("{prefix}{name}")).is_ok() => {
                visit(dir, prefix, name, entries)
            }
            _ => Err(ErrorKind::InvalidData.into()),
        };
        if let Err(error) = result
            && error.kind() != ErrorKind::NotFound
        {
            entries.push(Entry::Skipped {
                path: Path::new(prefix).join(name),
                reason: error.kind(),
            });
        }
    }
    Ok(())
}

fn visit(dir: &Dir, prefix: &str, name: &str, entries: &mut Vec<Entry>) -> io::Result<()> {
    let Some(meta) = stat(dir, name)? else {
        return Ok(());
    };
    let path = format!("{prefix}{name}");
    // Rust classifies Windows name-surrogate reparse points (including
    // junctions) as links. Cloud placeholders remain files or directories.
    if meta.is_file() {
        entries.push(Entry::File {
            path,
            size: meta.len(),
            tag: tag(&meta),
        });
    } else if meta.is_dir() {
        walk(&dir.open_dir_nofollow(name)?, &format!("{path}/"), entries)?;
        entries.push(Entry::Directory { path });
    }
    Ok(())
}

fn retry_read(mut read: impl FnMut() -> Result<File>) -> Result<File> {
    match read() {
        Err(Error::Conflict { .. }) => read(),
        Err(Error::Io(e)) if e.kind() == ErrorKind::NotFound => read(),
        result => result,
    }
}

impl Storage for Folder {
    async fn list(&self) -> Result<Vec<Entry>> {
        self.check_root()?;
        let mut entries = Vec::new();
        let result = walk(&self.root, "", &mut entries);
        self.check_root()?;
        result.map_err(|e| match e.kind() {
            ErrorKind::PermissionDenied | ErrorKind::NotFound => Error::PermissionLost,
            _ => e.into(),
        })?;
        Ok(entries)
    }

    async fn read(&self, input: &str) -> Result<File> {
        self.read_limited(input, usize::MAX).await
    }

    async fn read_limited(&self, input: &str, limit: usize) -> Result<File> {
        self.check_root()?;
        let path = normalize(input)?;
        let mut limit = limit.min(self.read_limit);
        if let Some(remaining) = &self.remaining {
            limit = limit.min(remaining.load(Ordering::Relaxed));
        }
        let file = retry_read(|| self.read_once(&path, input, limit))?;
        if let Some(remaining) = &self.remaining {
            remaining
                .try_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
                    n.checked_sub(file.bytes.len())
                })
                .map_err(|_| io::Error::new(ErrorKind::FileTooLarge, "read budget exhausted"))?;
        }
        Ok(file)
    }

    async fn commit(
        &self,
        path: &str,
        expected: Expected<'_>,
        changes: &[super::Change],
    ) -> Result<Option<Tag>> {
        let mut locked = self.clone();
        locked.writer = Some(self.lock()?);
        super::batch::apply(&locked, path, expected, changes).await
    }

    async fn write(&self, input: &str, bytes: &[u8], expected: Expected<'_>) -> Result<Tag> {
        self.replace(input, bytes, expected, || {})
    }

    async fn delete(&self, input: &str, expected: Option<&str>) -> Result<()> {
        let path = normalize(input)?;
        let _guard = self.lock()?;
        let (dir, name) = match self.parent(&path, input, false) {
            Err(Error::NotFound(_)) if expected.is_some() => {
                return Err(Error::Conflict { path, actual: None });
            }
            other => other?,
        };
        let meta = file_meta(&dir, name, input)?;
        if let Some(tag_expected) = expected {
            Expected::Tag(tag_expected).check(&path, meta.as_ref().map(tag).as_deref())?;
        }
        writable(&meta.ok_or_else(|| Error::NotFound(input.into()))?)?;
        dir.remove_file(name)?;
        sync_parent(&dir);
        Ok(())
    }

    async fn mkdir(&self, input: &str) -> Result<()> {
        let path = normalize(input)?;
        check_creation(input, &path)?;
        let _guard = self.lock()?;
        self.directory(&path, input, true)?;
        Ok(())
    }

    async fn delete_directory(&self, input: &str) -> Result<()> {
        let path = normalize(input)?;
        let _guard = self.lock()?;
        let (dir, name) = self.parent(&path, input, false)?;
        let meta = stat(&dir, name)?.ok_or_else(|| Error::NotFound(input.into()))?;
        if !meta.is_dir() {
            return Err(Error::InvalidPath(input.into()));
        }
        match dir.remove_dir(name) {
            Err(e) if e.kind() == ErrorKind::DirectoryNotEmpty => {
                return Err(Error::DirectoryNotEmpty(input.into()));
            }
            result => result?,
        }
        sync_parent(&dir);
        Ok(())
    }
}
