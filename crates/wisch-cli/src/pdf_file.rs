//! Writing a PDF without ever leaving half a file: the bytes go to a
//! temporary file next to the target, are flushed to disk, and only then
//! replace the target in one rename. If anything fails, the temporary file
//! is removed and an existing PDF stays as it was.
use crate::failure::{Failure, Result};
use crate::workspace::shown;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

/// Refuse to replace an existing file unless `force`.
pub fn check_target(target: &Path, force: bool) -> Result<()> {
    if target.exists() && !force {
        return Err(Failure::new(format!("{} already exists.", shown(target)))
            .hint("Use --force to replace it."));
    }
    if target.is_dir() {
        return Err(Failure::usage(format!("{} is a folder.", shown(target)))
            .hint("Give a file name with -o."));
    }
    Ok(())
}

pub fn write(target: &Path, bytes: &[u8]) -> Result<()> {
    let temporary = temporary_path(target);
    let written = write_and_sync(&temporary, bytes).and_then(|()| fs::rename(&temporary, target));
    if let Err(error) = written {
        let _ = fs::remove_file(&temporary);
        return Err(
            Failure::new(format!("Could not write {}: {error}.", shown(target)))
                .hint("Check that the folder exists and can be written."),
        );
    }
    Ok(())
}

fn write_and_sync(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = File::create_new(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// `.offer.pdf.wisch-<pid>.tmp` in the target's folder, so the final rename
/// stays on one file system.
fn temporary_path(target: &Path) -> PathBuf {
    let name = target
        .file_name()
        .map_or_else(|| "output.pdf".into(), |n| n.to_string_lossy().into_owned());
    target.with_file_name(format!(".{name}.wisch-{}.tmp", std::process::id()))
}
