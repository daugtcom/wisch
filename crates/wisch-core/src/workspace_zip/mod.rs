//! Download and upload a workspace as a ZIP that matches the folder 1:1
//! (docs/spec/workspace.md). Mirrors the retired TypeScript core
mod archive;

pub use archive::ArchiveError;

use crate::storage::{Entry, Error as StorageError, Expected, Storage};
use archive::Item;

/// Folders never exported or imported, at any depth.
const EXCLUDED: [&str; 2] = ["node_modules", ".git"];

fn is_excluded(path: &str) -> bool {
    path.split('/').any(|segment| EXCLUDED.contains(&segment))
}

#[derive(Debug, thiserror::Error)]
pub enum ExportError {
    #[error(transparent)]
    Storage(#[from] StorageError),
    #[error(transparent)]
    Archive(#[from] ArchiveError),
}

/// Every file with its exact path and bytes, including `.wisch/` and other
/// dot-folders, without `node_modules/` and `.git/`.
pub async fn export_workspace_zip(storage: &impl Storage) -> Result<Vec<u8>, ExportError> {
    let mut items = Vec::new();
    for entry in storage.list().await? {
        let Entry::File { path, .. } = entry else {
            continue;
        };
        if is_excluded(&path) {
            continue;
        }
        let file = storage.read(&path).await?;
        items.push(Item {
            name: path,
            bytes: file.bytes,
        });
    }
    Ok(archive::write(&items)?)
}

/// What to do with a file that already exists.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum OnExisting {
    /// Leave it and report a conflict.
    #[default]
    Skip,
    Overwrite,
    /// Write the archive's file as `<name> (imported).<ext>`.
    KeepBoth,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Imported {
    /// Paths written.
    pub written: Vec<String>,
    /// Archive paths skipped because a file exists or could not be written.
    pub conflicts: Vec<String>,
    /// Archive paths refused as unsafe: absolute, `..`, backslashes, or in
    /// `.git/` or `node_modules/`.
    pub rejected: Vec<String>,
}

/// Unpack an archive into the workspace. Folder entries and `__MACOSX/`
/// are ignored. Returns an error only when the archive cannot be read.
pub async fn import_workspace_zip(
    storage: &impl Storage,
    zip: &[u8],
    on_existing: OnExisting,
) -> Result<Imported, ArchiveError> {
    let mut items = archive::read(zip)?;
    // Like unzipping into a JavaScript object: a repeated name keeps its
    // first position and its last content.
    deduplicate(&mut items);
    let mut result = Imported::default();
    for item in items {
        if item.name.ends_with('/') || item.name.starts_with("__MACOSX/") {
            continue;
        }
        let Some(path) = crate::paths::normalize(&item.name).filter(|p| !is_excluded(p)) else {
            result.rejected.push(item.name);
            continue;
        };
        match import_one(storage, &path, &item.bytes, on_existing).await {
            Some(written) => result.written.push(written),
            None => result.conflicts.push(path),
        }
    }
    Ok(result)
}

fn deduplicate(items: &mut Vec<Item>) {
    let mut unique: Vec<Item> = Vec::new();
    for item in items.drain(..) {
        match unique.iter_mut().find(|u| u.name == item.name) {
            Some(existing) => existing.bytes = item.bytes,
            None => unique.push(item),
        }
    }
    *items = unique;
}

/// The path written, or `None` for a conflict.
async fn import_one(
    storage: &impl Storage,
    path: &str,
    bytes: &[u8],
    on_existing: OnExisting,
) -> Option<String> {
    match on_existing {
        OnExisting::Overwrite => storage
            .write(path, bytes, Expected::Any)
            .await
            .ok()
            .map(|_| path.to_owned()),
        OnExisting::Skip => storage
            .write(path, bytes, Expected::Absent)
            .await
            .ok()
            .map(|_| path.to_owned()),
        OnExisting::KeepBoth => {
            if storage.read(path).await.is_err() {
                return storage
                    .write(path, bytes, Expected::Absent)
                    .await
                    .ok()
                    .map(|_| path.to_owned());
            }
            for attempt in 1..=100 {
                let candidate = keep_both_path(path, attempt);
                match storage.write(&candidate, bytes, Expected::Absent).await {
                    Ok(_) => return Some(candidate),
                    Err(StorageError::Conflict { .. }) => continue,
                    Err(_) => return None,
                }
            }
            None
        }
    }
}

/// `docs/a.md` → `docs/a (imported).md`, `docs/a (imported 2).md`, …
fn keep_both_path(path: &str, attempt: u32) -> String {
    let (folder, file) = match path.rfind('/') {
        Some(slash) => (&path[..=slash], &path[slash + 1..]),
        None => ("", path),
    };
    let (stem, extension) = match file.rfind('.') {
        Some(dot) => file.split_at(dot),
        None => (file, ""),
    };
    let suffix = if attempt == 1 {
        " (imported)".to_owned()
    } else {
        format!(" (imported {attempt})")
    };
    format!("{folder}{stem}{suffix}{extension}")
}
