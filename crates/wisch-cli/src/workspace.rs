//! The workspace folder, the per-user state folder filekit needs, document
//! paths given on the command line, and the clock.
use crate::failure::{Failure, Result};
use filekit::Folder;
use std::path::{Component, Path, PathBuf};
use wisch_core::agent_commands::Clock;
use wisch_core::history::Timestamp;

/// An open workspace.
pub struct Workspace {
    pub root: PathBuf,
    pub folder: Folder,
}

/// Open `--workspace`, or the current folder.
pub fn open(dir: Option<&Path>) -> Result<Workspace> {
    let given = match dir {
        Some(dir) => dir.to_path_buf(),
        None => std::env::current_dir()
            .map_err(|e| Failure::new(format!("Could not read the current folder: {e}.")))?,
    };
    let root = given.canonicalize().map_err(|_| {
        Failure::usage(format!("Could not find the folder {}.", given.display()))
            .hint("Check the path given to --workspace.")
    })?;
    if !root.is_dir() {
        return Err(Failure::usage(format!(
            "{} is not a folder.",
            root.display()
        )));
    }
    let state = state_dir()?;
    let folder = Folder::open(&root, &state).map_err(|error| match error {
        // filekit keeps its state outside the folder it works on.
        filekit::Error::InvalidPath(_) => Failure::usage(format!(
            "{} contains Wisch's own state folder, {}.",
            root.display(),
            state.display()
        ))
        .hint("Run wisch in the folder of your documents, not in your home folder."),
        other => Failure::new(format!("Could not open {}: {other}.", root.display())),
    })?;
    Ok(Workspace { root, folder })
}

/// filekit keeps its locks and version counters outside the workspace, in
/// a private per-user folder that is not synced to the cloud:
///
/// - macOS: `~/Library/Application Support/wisch`
/// - Windows: `%LOCALAPPDATA%\wisch`
/// - Linux and others: `$XDG_STATE_HOME/wisch`, else `~/.local/state/wisch`
pub fn state_dir() -> Result<PathBuf> {
    let base = if cfg!(target_os = "macos") {
        home().map(|h| h.join("Library/Application Support"))
    } else if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| home().map(|h| h.join(".local/state")))
    };
    let dir = base
        .ok_or_else(|| Failure::new("Could not find your home folder to keep Wisch's state in."))?
        .join("wisch");
    std::fs::create_dir_all(&dir)
        .map_err(|e| Failure::new(format!("Could not create {}: {e}.", dir.display())))?;
    Ok(dir)
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
}

/// A document path as the workspace knows it: `bids/offer.md`. A path that
/// exists from the current folder is turned into one inside the workspace;
/// anything else is taken as relative to the workspace.
pub fn document_path(workspace: &Workspace, given: &Path) -> Result<String> {
    if let Ok(full) = given.canonicalize() {
        let inside = full.strip_prefix(&workspace.root).map_err(|_| {
            Failure::usage(format!("{} is not inside the workspace.", given.display())).hint(
                format!(
                    "The workspace is {}. Pick another one with --workspace.",
                    workspace.root.display()
                ),
            )
        })?;
        return Ok(slash_path(inside));
    }
    Ok(slash_path(given))
}

/// Path parts joined with `/`, as storage paths are written.
fn slash_path(path: &Path) -> String {
    let parts: Vec<String> = path
        .components()
        .filter_map(|c| match c {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            Component::ParentDir => Some("..".into()),
            _ => None,
        })
        .collect();
    parts.join("/")
}

/// The system clock and today's date in the user's time zone, read once at
/// start, before any thread exists (the `time` crate needs that on Unix).
///
/// `SOURCE_DATE_EPOCH` (seconds since 1970, UTC) fixes the time instead,
/// the usual way to get the same output on every run.
#[derive(Clone)]
pub struct SystemClock {
    fixed: Option<i64>,
    today: String,
}

impl SystemClock {
    pub fn new() -> Self {
        let fixed = std::env::var("SOURCE_DATE_EPOCH")
            .ok()
            .and_then(|s| s.trim().parse::<i64>().ok());
        let now = match fixed.map(time::OffsetDateTime::from_unix_timestamp) {
            Some(Ok(moment)) => moment,
            _ => time::OffsetDateTime::now_local()
                .unwrap_or_else(|_| time::OffsetDateTime::now_utc()),
        };
        let date = now.date();
        Self {
            fixed,
            today: format!(
                "{:04}-{:02}-{:02}",
                date.year(),
                u8::from(date.month()),
                date.day()
            ),
        }
    }
}

impl Clock for SystemClock {
    fn now(&self) -> Timestamp {
        if let Some(seconds) = self.fixed {
            return Timestamp(seconds.saturating_mul(1000));
        }
        let millis = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as i64);
        Timestamp(millis)
    }

    fn today(&self) -> String {
        self.today.clone()
    }
}

/// The user's language as a BCP 47 tag, from `LC_ALL`, `LC_MESSAGES` or
/// `LANG` (`de_AT.UTF-8` becomes `de-AT`). Used where neither the document
/// nor `wisch.json` names a locale, like the browser's language in the app.
pub fn system_locale() -> String {
    let from_env = ["LC_ALL", "LC_MESSAGES", "LANG"]
        .iter()
        .filter_map(|key| std::env::var(key).ok())
        .find(|value| !value.is_empty());
    let Some(value) = from_env else {
        return "en-GB".into();
    };
    let tag = value
        .split(['.', '@'])
        .next()
        .unwrap_or_default()
        .replace('_', "-");
    if tag.is_empty() || tag == "C" || tag == "POSIX" || !numbers::valid_locale(&tag) {
        return "en-GB".into();
    }
    tag
}

/// A path to show people: relative to the current folder when inside it.
pub fn shown(path: &Path) -> String {
    let current = std::env::current_dir()
        .ok()
        .and_then(|c| c.canonicalize().ok());
    let full = path
        .parent()
        .and_then(|parent| parent.canonicalize().ok())
        .zip(path.file_name())
        .map_or_else(|| path.to_path_buf(), |(parent, name)| parent.join(name));
    let relative = current.as_deref().and_then(|c| full.strip_prefix(c).ok());
    relative.unwrap_or(path).display().to_string()
}
