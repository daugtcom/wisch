use super::{Entry, Error, Expected, File, Result, Storage, Tag, normalize};
use cap_fs_ext::{DirExt, FollowSymlinks, OpenOptionsFollowExt};
use cap_std::fs::{Dir, Metadata, MetadataExt, OpenOptions};
use std::fs::File as Handle;
use std::io::{self, ErrorKind, Read, Write};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

const LOCK: &str = ".filekit.lock";
const TEMP: &str = ".filekit-tmp-";

#[cfg(test)]
mod tests;

#[derive(Clone)]
pub struct Folder {
    root: Arc<Dir>,
}

fn reserved(name: &str) -> bool {
    name.eq_ignore_ascii_case(LOCK) || name.to_ascii_lowercase().starts_with(TEMP)
}

fn path_for(input: &str) -> Result<String> {
    let path = normalize(input)?;
    for part in path.split('/') {
        if reserved(part) {
            return Err(Error::InvalidPath(path));
        }
        // Avoid streams, drive prefixes, and aliases of "." or "..".
        #[cfg(windows)]
        if part.contains(':') || part.ends_with(['.', ' ']) {
            return Err(Error::InvalidPath(path));
        }
    }
    Ok(path)
}

fn tag(meta: &Metadata) -> Tag {
    #[cfg(unix)]
    return format!(
        "{}:{}:{}:{}:{}:{}:{}",
        meta.dev(),
        meta.ino(),
        meta.len(),
        meta.mtime(),
        meta.mtime_nsec(),
        meta.ctime(),
        meta.ctime_nsec()
    );
    #[cfg(windows)]
    return format!(
        "{}:{}:{}",
        meta.len(),
        meta.last_write_time(),
        meta.creation_time()
    );
}

fn linked(meta: &Metadata) -> bool {
    #[cfg(windows)]
    if meta.file_attributes() & 0x400 != 0 {
        // FILE_ATTRIBUTE_REPARSE_POINT, including junctions
        return true;
    }
    meta.is_symlink()
}

fn stat(dir: &Dir, name: &str) -> Result<Option<Metadata>> {
    match dir.symlink_metadata(name) {
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn file_meta(dir: &Dir, name: &str, path: &str) -> Result<Option<Metadata>> {
    let meta = stat(dir, name)?;
    if meta.as_ref().is_some_and(|m| linked(m) || !m.is_file()) {
        return Err(Error::InvalidPath(path.into()));
    }
    Ok(meta)
}

impl Folder {
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        Ok(Self {
            root: Arc::new(Dir::open_ambient_dir(root, cap_std::ambient_authority())?),
        })
    }

    fn lock(&self) -> Result<Handle> {
        file_meta(&self.root, LOCK, LOCK)?;
        let mut options = OpenOptions::new();
        options
            .read(true)
            .write(true)
            .create(true)
            .follow(FollowSymlinks::No);
        let file = match self.root.open_with(LOCK, &options) {
            // On macOS concurrent first opens with O_CREAT | O_NOFOLLOW
            // can report ENOENT to the losers. Open the winner's file.
            Err(e) if e.kind() == ErrorKind::NotFound => {
                self.root.open_with(LOCK, options.create(false))?
            }
            other => other?,
        };
        if cap_fs_ext::MetadataExt::nlink(&file.metadata()?) != 1 {
            return Err(Error::InvalidPath(LOCK.into()));
        }
        let lock = file.into_std();
        lock.lock()?;
        Ok(lock)
    }

    // Resolve one component at a time. Retain the directory handle across
    // the final operation so replacing a parent with a link cannot redirect it.
    fn directory(&self, parts: &str, path: &str, create: bool) -> Result<Dir> {
        let mut dir = self.root.try_clone()?;
        for part in parts.split('/').filter(|s| !s.is_empty()) {
            match stat(&dir, part)? {
                Some(meta) if linked(&meta) || !meta.is_dir() => {
                    return Err(Error::InvalidPath(path.into()));
                }
                Some(_) => (),
                None if create => dir.create_dir(part)?,
                None => return Err(Error::NotFound(path.into())),
            }
            dir = dir.open_dir_nofollow(part)?;
        }
        Ok(dir)
    }

    fn parent<'a>(&self, path: &'a str, create: bool) -> Result<(Dir, &'a str)> {
        let (parts, name) = path.rsplit_once('/').unwrap_or(("", path));
        Ok((self.directory(parts, path, create)?, name))
    }

    fn replace(
        &self,
        path: &str,
        bytes: &[u8],
        expected: Expected<'_>,
        staged: impl FnOnce(),
    ) -> Result<Tag> {
        let lock = self.lock()?;
        let (dir, name) = match self.parent(path, false) {
            Err(Error::NotFound(_)) => {
                expected.check(path, None)?;
                self.parent(path, true)?
            }
            other => other?,
        };
        let old = file_meta(&dir, name, path)?;
        let before = old.as_ref().map(tag);
        expected.check(path, before.as_deref())?;
        let (mut temp, file) = Temporary::create(&dir)?;
        let handle = stage(file, &lock, bytes, old.as_ref())?;
        staged();
        let now = file_meta(&dir, name, path)?.as_ref().map(tag);
        if now != before {
            return Err(Error::Conflict {
                path: path.into(),
                actual: now,
            });
        }
        dir.rename(&temp.name, &dir, name)?;
        temp.committed = true;
        // Rename changes ctime. Use our handle so a subsequent replacement
        // cannot make us return another writer's tag.
        Ok(tag(&handle.metadata()?))
    }
}

struct Temporary<'a> {
    dir: &'a Dir,
    name: String,
    committed: bool,
}

impl Drop for Temporary<'_> {
    fn drop(&mut self) {
        if !self.committed {
            let _ = self.dir.remove_file(&self.name);
        }
    }
}

impl<'a> Temporary<'a> {
    fn create(dir: &'a Dir) -> Result<(Self, Handle)> {
        let mut options = OpenOptions::new();
        options.read(true).write(true).create_new(true);
        #[cfg(unix)]
        {
            use cap_std::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut count = 0u64;
        loop {
            let name = format!("{TEMP}{}-{count}", std::process::id());
            match dir.open_with(&name, &options) {
                Ok(file) => {
                    return Ok((
                        Self {
                            dir,
                            name,
                            committed: false,
                        },
                        file.into_std(),
                    ));
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => count += 1,
                Err(e) => return Err(e.into()),
            }
        }
    }
}

fn stage(
    mut file: Handle,
    lock: &Handle,
    bytes: &[u8],
    old: Option<&Metadata>,
) -> Result<cap_std::fs::File> {
    file.write_all(bytes)?;
    file.flush()?;
    #[cfg(unix)]
    if let Some(meta) = old {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(meta.mode() & 0o777))?;
    }
    let previous = old
        .map(|meta| meta.modified())
        .transpose()?
        .map(|time| time.into_std());
    stamp(&file, lock, previous)?;
    file.sync_all()?;
    Ok(cap_std::fs::File::from_std(file))
}

// Keep a persistent high-water mark even after deletion, inode reuse or a
// clock rollback. Probe the actual filesystem resolution, not the wall clock.
fn stamp(file: &Handle, lock: &Handle, previous: Option<SystemTime>) -> Result<()> {
    let last = lock.metadata()?.modified()?;
    let base = last.max(SystemTime::now());
    for nanos in [
        0,
        100,
        1_000,
        1_000_000,
        10_000_000,
        1_000_000_000,
        2_000_000_000,
    ] {
        let Some(next) = base.checked_add(Duration::from_nanos(nanos)) else {
            break;
        };
        file.set_modified(next)?;
        let actual = file.metadata()?.modified()?;
        if actual > last && Some(actual) != previous {
            lock.set_modified(actual)?;
            if lock.metadata()?.modified()? >= actual {
                lock.sync_all()?;
                return Ok(());
            }
        }
    }
    Err(io::Error::other("filesystem cannot advance the file timestamp").into())
}

fn walk(dir: &Dir, prefix: &str, entries: &mut Vec<Entry>) -> Result<()> {
    for item in dir.entries()? {
        let name = item?
            .file_name()
            .into_string()
            .map_err(|_| io::Error::new(ErrorKind::InvalidData, "non-UTF-8 filename"))?;
        if reserved(&name) {
            continue;
        }
        let path = path_for(&format!("{prefix}{name}"))?;
        let Some(meta) = stat(dir, &name)? else {
            continue;
        };
        if linked(&meta) {
            continue;
        }
        if meta.is_file() {
            entries.push(Entry::File {
                path,
                size: meta.len(),
                tag: tag(&meta),
            });
        } else if meta.is_dir() {
            let child = match dir.open_dir_nofollow(&name) {
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                result => result?,
            };
            walk(&child, &format!("{path}/"), entries)?;
            entries.push(Entry::Directory { path });
        }
    }
    Ok(())
}

impl Storage for Folder {
    async fn list(&self) -> Result<Vec<Entry>> {
        let mut entries = Vec::new();
        walk(&self.root, "", &mut entries)?;
        Ok(entries)
    }

    async fn read(&self, input: &str) -> Result<File> {
        let path = path_for(input)?;
        let (dir, name) = self.parent(&path, false)?;
        file_meta(&dir, name, &path)?.ok_or_else(|| Error::NotFound(path.clone()))?;
        let mut options = OpenOptions::new();
        options.read(true).follow(FollowSymlinks::No);
        let mut handle = dir.open_with(name, &options)?;
        let before = tag(&handle.metadata()?);
        let mut bytes = Vec::new();
        handle.read_to_end(&mut bytes)?;
        let after = tag(&handle.metadata()?);
        if after != before {
            return Err(Error::Conflict {
                path,
                actual: Some(after),
            });
        }
        Ok(File { bytes, tag: after })
    }

    async fn write(&self, input: &str, bytes: &[u8], expected: Expected<'_>) -> Result<Tag> {
        self.replace(&path_for(input)?, bytes, expected, || {})
    }

    async fn delete(&self, input: &str, expected: Option<&str>) -> Result<()> {
        let path = path_for(input)?;
        let _lock = self.lock()?;
        let (dir, name) = match self.parent(&path, false) {
            Err(Error::NotFound(_)) if expected.is_some() => {
                return Err(Error::Conflict { path, actual: None });
            }
            other => other?,
        };
        let actual = file_meta(&dir, name, &path)?.as_ref().map(tag);
        if let Some(tag) = expected {
            Expected::Tag(tag).check(&path, actual.as_deref())?;
        }
        if actual.is_none() {
            return Err(Error::NotFound(path));
        }
        dir.remove_file(name)?;
        Ok(())
    }

    async fn mkdir(&self, input: &str) -> Result<()> {
        let path = path_for(input)?;
        let _lock = self.lock()?;
        self.directory(&path, &path, true)?;
        Ok(())
    }

    async fn delete_directory(&self, input: &str) -> Result<()> {
        let path = path_for(input)?;
        let _lock = self.lock()?;
        let (dir, name) = self.parent(&path, false)?;
        let meta = stat(&dir, name)?.ok_or_else(|| Error::NotFound(path.clone()))?;
        if linked(&meta) || !meta.is_dir() {
            return Err(Error::InvalidPath(path));
        }
        match dir.remove_dir(name) {
            Err(e) if e.kind() == ErrorKind::DirectoryNotEmpty => {
                Err(Error::DirectoryNotEmpty(input.into()))
            }
            result => Ok(result?),
        }
    }
}
