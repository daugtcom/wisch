use super::{
    Dir, Error, Expected, Folder, Handle, Metadata, OpenOptions, Result, Tag, check_creation,
    file_meta, normalize, stat, sync_parent, tag, writable,
};
use crate::{TEMP, is_temporary};
use cap_fs_ext::MetadataExt;
use std::io::{self, ErrorKind, Write};
use std::time::{SystemTime, UNIX_EPOCH};

impl Folder {
    pub(super) fn replace(
        &self,
        input: &str,
        bytes: &[u8],
        expected: Expected<'_>,
        staged: impl FnOnce(),
    ) -> Result<Tag> {
        let path = normalize(input)?;
        check_creation(input, &path)?;
        let _guard = self.lock()?;
        let (dir, name) = match self.parent(&path, input, false) {
            Err(Error::NotFound(_)) => {
                expected.check(&path, None)?;
                self.parent(&path, input, true)?
            }
            other => other?,
        };
        let old = file_meta(&dir, name, input)?;
        let before = old.as_ref().map(tag);
        expected.check(&path, before.as_deref())?;
        if let Some(meta) = &old {
            writable(meta)?;
        }
        let (mut temp, file) = Temporary::create(&dir, &self.state, &path, old.is_some())?;
        stage(file, bytes, old.as_ref(), &dir, name, &self.floor()?)?;
        let new_tag = temp.tag()?;
        staged();
        self.check_writer()?;
        if temp.tag()? != new_tag {
            return Err(io::Error::other("temporary file changed while staging").into());
        }
        let current = file_meta(&dir, name, input)?;
        let actual = current.as_ref().map(tag);
        if actual != before {
            return Err(Error::Conflict { path, actual });
        }
        if let Some(meta) = &current {
            writable(meta)?;
        }
        dir.rename(&temp.name, &dir, name)?;
        temp.committed = true;
        sync_parent(&dir);
        Ok(new_tag)
    }

    // Only the recorded directory, generated name and file id authorize
    // recovery. Never sweep a user directory for temp-looking filenames.
    pub(super) fn recover(&self) -> Result<()> {
        let record = match self.state.read_to_string("pending") {
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            other => other?,
        };
        if let Some((id, path)) = record.split_once('\n') {
            let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
            if is_temporary(name)
                && (parent.is_empty() || normalize(parent).as_deref().ok() == Some(parent))
                && let Ok(dir) = self.directory(parent, parent, false)
                && let Some(meta) = stat(&dir, name)?
                && meta.is_file()
                && meta.nlink() == 1
                && meta.ino().to_string() == id
            {
                dir.remove_file(name)?;
                sync_parent(&dir);
            }
        }
        self.state.remove_file("pending")?;
        Ok(())
    }
}

struct Temporary<'a> {
    dir: &'a Dir,
    state: &'a Dir,
    name: String,
    id: u64,
    committed: bool,
}

impl Drop for Temporary<'_> {
    fn drop(&mut self) {
        if !self.committed && self.tag().is_ok() && self.dir.remove_file(&self.name).is_err() {
            return;
        }
        let _ = self.state.remove_file("pending");
    }
}

impl<'a> Temporary<'a> {
    fn tag(&self) -> Result<Tag> {
        let meta = self.dir.symlink_metadata(&self.name)?;
        if !meta.is_file() || meta.ino() != self.id || meta.nlink() != 1 {
            return Err(io::Error::other("temporary file was replaced").into());
        }
        Ok(tag(&meta))
    }

    fn create(dir: &'a Dir, state: &'a Dir, path: &str, replacing: bool) -> Result<(Self, Handle)> {
        let mut options = OpenOptions::new();
        options.read(true).write(true).create_new(true);
        if replacing {
            #[cfg(unix)]
            {
                use cap_std::fs::OpenOptionsExt;
                options.mode(0o600);
            }
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let name = format!("{TEMP}{:032x}", now.as_nanos());
        let file = dir.open_with(&name, &options)?;
        let temp = Self {
            dir,
            state,
            name,
            id: file.metadata()?.ino(),
            committed: false,
        };
        let prefix = path
            .rsplit_once('/')
            .map_or(String::new(), |(p, _)| format!("{p}/"));
        let mut pending = OpenOptions::new();
        pending.write(true).create_new(true);
        let mut record = state.open_with("pending", &pending)?;
        write!(record, "{}\n{prefix}{}", temp.id, temp.name)?;
        record.sync_all()?;
        sync_parent(state);
        Ok((temp, file.into_std()))
    }
}

fn stage(
    mut file: Handle,
    bytes: &[u8],
    old: Option<&Metadata>,
    dir: &Dir,
    name: &str,
    floor: &Handle,
) -> Result<()> {
    file.write_all(bytes)?;
    file.flush()?;
    if let Some(meta) = old {
        copy_metadata(dir, name, meta, &file)?;
    }
    super::state::stamp(&file, floor)?;
    file.sync_all()?;
    Ok(())
}

#[cfg(unix)]
fn copy_metadata(dir: &Dir, name: &str, meta: &Metadata, file: &Handle) -> Result<()> {
    use cap_std::fs::MetadataExt;
    use std::os::unix::fs::PermissionsExt;
    use xattr::FileExt;
    let source = super::open_file(dir, name)?.into_std();
    file.set_permissions(std::fs::Permissions::from_mode(meta.mode() & 0o777))?;
    let names = match source.list_xattr() {
        Err(e) if e.kind() == ErrorKind::Unsupported => return Ok(()),
        result => result?,
    };
    for key in names {
        // Never transfer privileges or filesystem-managed compression data.
        #[cfg(target_os = "linux")]
        if !key.as_encoded_bytes().starts_with(b"user.") {
            continue;
        }
        #[cfg(target_os = "macos")]
        if matches!(
            key.to_str(),
            Some("com.apple.decmpfs" | "com.apple.macl" | "com.apple.provenance")
        ) {
            continue;
        }
        if let Some(value) = source.get_xattr(&key)? {
            file.set_xattr(&key, &value)?;
        }
    }
    Ok(())
}

#[cfg(windows)]
fn copy_metadata(_: &Dir, _: &str, _: &Metadata, _: &Handle) -> Result<()> {
    Ok(())
}
