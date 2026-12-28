//! Check a stored document with the render pipeline. Mirrors
//! `analyzeDocument` in the retired TypeScript core
//!
//! The pipeline reads workspace files synchronously, but storage is async
//! and may be slow (a folder, later the browser). Reading every file up
//! front would load all media of a large workspace, so the pipeline runs on
//! the files loaded so far, reports which ones it asked for, those are
//! read, and it runs again until it asks for nothing new. That takes three
//! or four runs: settings and profile, then theme and layout, then media
//! and fonts.
use super::error::{AgentError, Code};
use crate::assets::{ReadError, Workspace};
use crate::pipeline::{self, Analysis};
use crate::storage::{self, Error as StorageError, Storage};
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

/// A safety stop; each run must ask for at least one new file to go on.
const MAX_RUNS: usize = 32;

/// Files read from storage so far, and those the last run asked for.
#[derive(Default)]
struct Loaded {
    files: BTreeMap<String, Result<Vec<u8>, ReadError>>,
    asked: RefCell<BTreeSet<String>>,
}

impl Workspace for Loaded {
    fn read(&self, path: &str) -> Result<Vec<u8>, ReadError> {
        match self.files.get(path) {
            Some(result) => result.clone(),
            None => {
                self.asked.borrow_mut().insert(path.to_owned());
                Err(ReadError::NotFound)
            }
        }
    }
}

/// The document's source and version tag, and its analysis.
pub struct Analyzed {
    pub source: String,
    pub tag: String,
    pub analysis: Analysis,
}

/// Read and check the document at `path`.
pub async fn analyze_document(
    storage: &impl Storage,
    path: &str,
    browser_locale: &str,
    today: &str,
) -> Result<Analyzed, AgentError> {
    let file = storage::read_text(storage, path).await?;
    let analysis = analyze_text(storage, path, &file.text, browser_locale, today).await?;
    Ok(Analyzed {
        source: file.text,
        tag: file.tag,
        analysis,
    })
}

/// Check `source` as if it were the document at `path`, for unsaved editor
/// text. The workspace files still come from `storage`.
pub async fn analyze_source(
    storage: &impl Storage,
    path: &str,
    source: &str,
    browser_locale: &str,
    today: &str,
) -> Result<Analysis, AgentError> {
    analyze_text(storage, path, source, browser_locale, today).await
}

async fn analyze_text(
    storage: &impl Storage,
    path: &str,
    source: &str,
    browser_locale: &str,
    today: &str,
) -> Result<Analysis, AgentError> {
    let paths: Vec<String> = storage::file_paths(&storage.list().await?)
        .into_iter()
        .filter(|p| !crate::workspace::is_ignored(p))
        .collect();
    let mut loaded = Loaded::default();
    for _ in 0..MAX_RUNS {
        let input = pipeline::Input {
            workspace: &loaded,
            files: &paths,
            path,
            source,
            browser_locale,
            today,
        };
        let analysis = pipeline::analyze(&input)
            .map_err(|e| AgentError::new(Code::InvalidPath, e.to_string()))?;
        let asked = loaded.asked.take();
        if asked.is_empty() {
            return Ok(analysis);
        }
        for wanted in asked {
            let result = read_for_pipeline(storage, &wanted).await?;
            loaded.files.insert(wanted, result);
        }
    }
    Err(AgentError::new(
        Code::Internal,
        "Checking the document read too many files.",
    ))
}

/// A file for the pipeline. Lost access stops the command, like in the
/// TypeScript core; other failures become problems in the analysis.
async fn read_for_pipeline(
    storage: &impl Storage,
    path: &str,
) -> Result<Result<Vec<u8>, ReadError>, AgentError> {
    match storage.read(path).await {
        Ok(file) => Ok(Ok(file.bytes)),
        Err(StorageError::NotFound(_)) => Ok(Err(ReadError::NotFound)),
        Err(StorageError::InvalidPath(_)) => Ok(Err(ReadError::InvalidPath)),
        Err(StorageError::Conflict { .. }) => Ok(Err(ReadError::Conflict)),
        Err(StorageError::PermissionLost) => Err(StorageError::PermissionLost.into()),
        Err(_) => Ok(Err(ReadError::AccessLost)),
    }
}
