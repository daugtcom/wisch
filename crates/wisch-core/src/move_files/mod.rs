//! Renaming profiles, themes, layouts and templates, and moving documents
//! (docs/spec/workspace.md, "Identity and references"). Mirrors
//! the retired TypeScript core (`move` is a Rust keyword).
//!
//! Everything is read before anything is written. New files are created
//! only where nothing exists; references and history are updated while the
//! old files still exist; the old files are deleted last, only if they still
//! have the version tag read at the start. Writes are not transactional: if
//! a step fails, earlier steps stay done, so a file can exist twice and some
//! references or history can already be updated, but it is never lost.
mod json_fields;
mod markdown;
mod paths;

pub use markdown::{UrlOccurrence, find_link_occurrences, find_media_occurrences};
pub use paths::{
    Target, basename, dirname, encode_relative_path, is_remote_url, join_relative, relative_path,
    resolve_target, split_url_suffix,
};

use crate::history::{self, rename_document_history};
use crate::storage::{self, Entry as StorageEntry, Error as StorageError, Expected, Storage, Tag};
use crate::workspace::{Kind, classify_file};
use markdown::{Replacement, apply_replacements};
use serde_json::{Value, json};

/// What `rename_entity` renames.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Entity {
    Profile,
    Theme,
    Layout,
    Template,
}

impl Entity {
    pub fn name(self) -> &'static str {
        match self {
            Entity::Profile => "profile",
            Entity::Theme => "theme",
            Entity::Layout => "layout",
            Entity::Template => "template",
        }
    }

    /// The file, or for a theme its folder.
    fn path(self, id: &str) -> String {
        match self {
            Entity::Profile => format!("profiles/{id}.json"),
            Entity::Theme => format!("themes/{id}"),
            Entity::Layout => format!("layouts/{id}.typ"),
            Entity::Template => format!("templates/{id}.md"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, thiserror::Error)]
pub enum MoveError {
    #[error("{0}")]
    InvalidName(String),
    #[error("Invalid path '{0}'.")]
    InvalidPath(String),
    #[error("File '{0}' was not found.")]
    NotFound(String),
    #[error("A file already exists at '{0}'.")]
    TargetExists(String),
    /// The file changed since it was read; nothing more was written.
    #[error("File '{0}' changed in the meantime.")]
    Conflict(String),
    #[error("Workspace access was lost.")]
    PermissionLost,
    #[error("{0}")]
    Internal(String),
}

impl MoveError {
    /// The TypeScript error code.
    pub fn code(&self) -> &'static str {
        match self {
            MoveError::InvalidName(_) => "invalid-name",
            MoveError::InvalidPath(_) => "invalid-path",
            MoveError::NotFound(_) => "not-found",
            MoveError::TargetExists(_) => "target-exists",
            MoveError::Conflict(_) => "conflict",
            MoveError::PermissionLost => "permission-lost",
            MoveError::Internal(_) => "internal",
        }
    }
}

impl From<StorageError> for MoveError {
    fn from(error: StorageError) -> Self {
        match error {
            StorageError::InvalidPath(path) => MoveError::InvalidPath(path),
            StorageError::NotFound(path) => MoveError::NotFound(path),
            StorageError::Conflict { path, .. } => MoveError::Conflict(path),
            StorageError::PermissionLost => MoveError::PermissionLost,
            other => MoveError::Internal(other.to_string()),
        }
    }
}

impl From<history::Error> for MoveError {
    fn from(error: history::Error) -> Self {
        match error {
            history::Error::Storage(error) => error.into(),
            history::Error::Corrupt(message) => MoveError::Internal(message),
        }
    }
}

type Result<T> = std::result::Result<T, MoveError>;

/// Paths created, rewritten or removed, in order, without repeats.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Changed(pub Vec<String>);

impl Changed {
    fn add(&mut self, path: &str) {
        if !self.0.iter().any(|p| p == path) {
            self.0.push(path.to_owned());
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Renamed {
    pub changed: Vec<String>,
}

/// Rename a profile, theme, layout or template. With `update_references`,
/// document and template frontmatter and `wisch.json` values that name it
/// change too; only those values' bytes change.
pub async fn rename_entity(
    storage: &impl Storage,
    entity: Entity,
    old_name: &str,
    new_name: &str,
    update_references: bool,
) -> Result<Renamed> {
    for name in [old_name, new_name] {
        if !is_valid_name(entity, name) {
            return Err(MoveError::InvalidName(format!(
                "Invalid {} name '{name}'.",
                entity.name()
            )));
        }
    }
    let entries = storage.list().await?;
    let sources = entity_files(entity, old_name, &entries);
    if sources.is_empty() {
        let missing = match entity {
            Entity::Theme => format!("themes/{old_name}/theme.json"),
            _ => entity.path(old_name),
        };
        return Err(MoveError::NotFound(missing));
    }
    let target_root = entity.path(new_name);
    if target_taken(&entries, entity, &target_root) {
        return Err(MoveError::TargetExists(target_root));
    }
    let moves = read_moves(storage, &sources, |from| {
        renamed_path(entity, old_name, new_name, from)
    })
    .await?;
    let mut changed = Changed::default();
    copy_new(storage, &moves, &mut changed).await?;
    if update_references {
        let moved: Vec<&str> = moves.iter().map(|m| m.from.as_str()).collect();
        update_frontmatter(
            storage,
            entity,
            old_name,
            new_name,
            &entries,
            &moved,
            &mut changed,
        )
        .await?;
        if entity != Entity::Template {
            update_workspace_settings(storage, entity, old_name, new_name, &mut changed).await?;
        }
    }
    // Old files are deleted last, once every reference points at the copies.
    delete_old(storage, &moves).await?;
    Ok(Renamed { changed: changed.0 })
}

/// Not empty, no `\`, NUL, leading `/` or `.`, no empty, `.` or `..`
/// segments. Only template ids may contain `/`.
fn is_valid_name(entity: Entity, name: &str) -> bool {
    if name.is_empty() || name.contains(['\\', '\0']) || name.starts_with(['/', '.']) {
        return false;
    }
    if name.split('/').any(|s| s.is_empty() || s.starts_with('.')) {
        return false;
    }
    entity == Entity::Template || !name.contains('/')
}

/// The files that make up an entity: one file, or every file of a theme.
fn entity_files(entity: Entity, id: &str, entries: &[StorageEntry]) -> Vec<String> {
    let files = storage::file_paths(entries);
    if entity == Entity::Theme {
        let prefix = format!("themes/{id}/");
        let mut paths: Vec<String> = files
            .into_iter()
            .filter(|p| p.starts_with(&prefix))
            .collect();
        crate::collation::sort(&mut paths);
        return paths;
    }
    let path = entity.path(id);
    files.into_iter().filter(|p| *p == path).collect()
}

fn renamed_path(entity: Entity, old_name: &str, new_name: &str, old_path: &str) -> String {
    match entity {
        Entity::Theme => {
            let inside = &old_path[format!("themes/{old_name}/").len()..];
            format!("themes/{new_name}/{inside}")
        }
        _ => entity.path(new_name),
    }
}

/// Whether anything exists at or below the target, or a file sits where a
/// parent folder of the target would be. An empty theme folder is fine.
fn target_taken(entries: &[StorageEntry], entity: Entity, target: &str) -> bool {
    entries.iter().any(|entry| {
        let (path, is_file) = match entry {
            StorageEntry::File { path, .. } => (path, true),
            StorageEntry::Directory { path } => (path, false),
            StorageEntry::Skipped { .. } => return false,
        };
        if path.starts_with(&format!("{target}/")) {
            return true;
        }
        if is_file && target.starts_with(&format!("{path}/")) {
            return true;
        }
        if entity == Entity::Theme {
            return is_file && path == target;
        }
        path == target
    })
}

/// A file to copy to a new path, with the tag it had when read.
struct Move {
    from: String,
    to: String,
    bytes: Vec<u8>,
    tag: Tag,
}

async fn read_moves(
    storage: &impl Storage,
    sources: &[String],
    target: impl Fn(&str) -> String,
) -> Result<Vec<Move>> {
    let mut moves = Vec::new();
    for from in sources {
        let file = storage.read(from).await?;
        moves.push(Move {
            from: from.clone(),
            to: target(from),
            bytes: file.bytes,
            tag: file.tag,
        });
    }
    Ok(moves)
}

/// Create every target first; callers update references, then delete the old
/// files last if they are unchanged.
async fn copy_new(storage: &impl Storage, moves: &[Move], changed: &mut Changed) -> Result<()> {
    for item in moves {
        create(storage, &item.to, &item.bytes).await?;
        changed.add(&item.from);
        changed.add(&item.to);
    }
    Ok(())
}

/// Delete the old files of a completed move, last, if still unchanged.
async fn delete_old(storage: &impl Storage, moves: &[Move]) -> Result<()> {
    for item in moves {
        storage.delete(&item.from, Some(&item.tag)).await?;
    }
    Ok(())
}

/// Write only where nothing exists yet.
async fn create(storage: &impl Storage, path: &str, bytes: &[u8]) -> Result<Tag> {
    match storage.write(path, bytes, Expected::Absent).await {
        Err(StorageError::Conflict { .. }) => Err(MoveError::TargetExists(path.to_owned())),
        other => Ok(other?),
    }
}

/// Point documents and templates that name `old_name` at `new_name`.
async fn update_frontmatter(
    storage: &impl Storage,
    entity: Entity,
    old_name: &str,
    new_name: &str,
    entries: &[StorageEntry],
    moved: &[&str],
    changed: &mut Changed,
) -> Result<()> {
    for path in storage::file_paths(entries) {
        let kind = classify_file(&path).kind;
        if moved.contains(&path.as_str()) || !matches!(kind, Kind::Document | Kind::Template) {
            continue;
        }
        let file = match storage::read_text_keeping_bom(storage, &path).await {
            Ok(file) => file,
            Err(StorageError::NotFound(_)) => continue,
            Err(error) => return Err(error.into()),
        };
        let parsed = crate::document::parse(&file.text, &path);
        if parsed["data"][entity.name()] != old_name {
            continue;
        }
        // A frontmatter the edit cannot handle is left as it is.
        let Ok(next) =
            frontmatter::set(&file.text, &[json!(entity.name())], Some(&json!(new_name)))
        else {
            continue;
        };
        if next == file.text {
            continue;
        }
        storage::write_text(storage, &path, &next, Expected::Tag(&file.tag)).await?;
        changed.add(&path);
    }
    Ok(())
}

async fn update_workspace_settings(
    storage: &impl Storage,
    entity: Entity,
    old_name: &str,
    new_name: &str,
    changed: &mut Changed,
) -> Result<()> {
    let Some(file) = storage::read_optional(storage, "wisch.json").await? else {
        return Ok(());
    };
    if let Some(next) =
        json_fields::replace_string_field(&file.text, entity.name(), old_name, new_name)
    {
        storage::write_text(storage, "wisch.json", &next, Expected::Tag(&file.tag)).await?;
        changed.add("wisch.json");
    }
    Ok(())
}

/// How to move a document.
#[derive(Clone, Debug)]
pub struct MoveOptions {
    /// Refuse if the document changed since the user confirmed the move.
    pub expected_version_tag: Option<Tag>,
    /// Move media only this document uses along with it.
    pub move_own_media: bool,
    /// Rewrite links to the document in other documents.
    pub update_references: bool,
}

impl Default for MoveOptions {
    fn default() -> Self {
        Self {
            expected_version_tag: None,
            move_own_media: true,
            update_references: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Moved {
    pub changed: Vec<String>,
    /// `missing-media` problems for images that point nowhere.
    pub diagnostics: Vec<Value>,
    /// Media only this document uses, left in place because
    /// `move_own_media` was off.
    pub movable_media: Option<Vec<String>>,
}

/// Another Markdown file, read once for media use and link updates.
struct OtherMarkdown {
    path: String,
    kind: Kind,
    source: String,
    body_offset: usize,
    tag: Tag,
}

impl OtherMarkdown {
    fn body(&self) -> &str {
        &self.source[self.body_offset..]
    }
}

/// An image in the moved document that points at an existing file.
struct MediaReference {
    url: String,
    start: usize,
    end: usize,
    target: Target,
}

/// Move a document, keep its history, rewrite its relative image paths and
/// update links to it in other documents.
pub async fn move_document(
    storage: &impl Storage,
    from: &str,
    to: &str,
    options: &MoveOptions,
) -> Result<Moved> {
    let from = storage::normalize(from)?;
    let to = storage::normalize(to)?;
    let entries = storage.list().await?;
    let files = storage::file_paths(&entries);
    let to_taken = entries.iter().any(|e| match e {
        StorageEntry::File { path, .. } | StorageEntry::Directory { path } => {
            *path == to || path.starts_with(&format!("{to}/"))
        }
        StorageEntry::Skipped { .. } => false,
    });
    if from == to || to_taken {
        return Err(MoveError::TargetExists(to));
    }
    let original = storage.read(&from).await?;
    if options
        .expected_version_tag
        .as_ref()
        .is_some_and(|tag| *tag != original.tag)
    {
        return Err(MoveError::Conflict(from));
    }
    let source = utf8(original.bytes.clone())?;
    let parsed = crate::document::parse(&source, &from);
    let body = parsed["body"].as_str().unwrap_or_default();
    let body_offset = source.len() - body.len();
    let line_offset = parsed["bodyStartLine"].as_u64().unwrap_or(1) as usize - 1;

    let others = read_other_markdown(storage, &files, &from).await?;
    let elsewhere = media_used_elsewhere(&others);
    let (media, diagnostics) = media_references(body, &from, &files, line_offset);
    let own: Vec<String> = own_media(&media, &elsewhere, &from);

    let mut media_moves = Vec::new();
    let mut final_paths: Vec<(String, String)> = Vec::new();
    let movable_media = if options.move_own_media {
        plan_media_moves(&own, &from, &to, &files, &mut media_moves, &mut final_paths)?;
        None
    } else {
        Some(own)
    };

    let new_body = rewrite_media(body, &media, &final_paths, &to);
    let new_source = format!("{}{new_body}", &source[..body_offset]);
    let prepared = read_media(storage, &media_moves).await?;

    let mut changed = Changed::default();
    changed.add(&from);
    changed.add(&to);
    // Without folder or media changes the bytes stay exactly as they were.
    let bytes = if dirname(&from) == dirname(&to) && !options.move_own_media {
        original.bytes.clone()
    } else {
        new_source.into_bytes()
    };
    // Create every new file first, then update links and history while the
    // old files still exist, and delete the old files last. A failure partway
    // leaves duplicates and some references already updated, never a link or
    // history path whose file is already gone.
    create(storage, &to, &bytes).await?;
    for item in &prepared {
        create(storage, &item.to, &item.bytes).await?;
        changed.add(&item.from);
        changed.add(&item.to);
    }
    if options.update_references {
        update_links(storage, &others, &from, &to, &mut changed).await?;
    }
    rename_document_history(storage, &from, &to).await?;
    storage.delete(&from, Some(&original.tag)).await?;
    for item in &prepared {
        storage.delete(&item.from, Some(&item.tag)).await?;
    }
    Ok(Moved {
        changed: changed.0,
        diagnostics,
        movable_media,
    })
}

/// Read each media file to move, with its tag, before anything is written.
async fn read_media(storage: &impl Storage, moves: &[(String, String)]) -> Result<Vec<Move>> {
    let mut prepared = Vec::new();
    for (from, to) in moves {
        let file = storage.read(from).await?;
        prepared.push(Move {
            from: from.clone(),
            to: to.clone(),
            bytes: file.bytes,
            tag: file.tag,
        });
    }
    Ok(prepared)
}

fn utf8(bytes: Vec<u8>) -> Result<String> {
    String::from_utf8(bytes).map_err(|_| MoveError::Internal("The file is not valid UTF-8.".into()))
}

async fn read_other_markdown(
    storage: &impl Storage,
    files: &[String],
    skip: &str,
) -> Result<Vec<OtherMarkdown>> {
    let mut others = Vec::new();
    for path in files {
        let kind = classify_file(path).kind;
        if path == skip || !matches!(kind, Kind::Document | Kind::Template) {
            continue;
        }
        let file = match storage.read(path).await {
            Ok(file) => file,
            Err(StorageError::NotFound(_)) => continue,
            Err(error) => return Err(error.into()),
        };
        let source = utf8(file.bytes)?;
        let body_len = crate::document::parse(&source, path)["body"]
            .as_str()
            .unwrap_or_default()
            .len();
        others.push(OtherMarkdown {
            path: path.clone(),
            kind,
            body_offset: source.len() - body_len,
            source,
            tag: file.tag,
        });
    }
    Ok(others)
}

fn media_used_elsewhere(others: &[OtherMarkdown]) -> Vec<String> {
    let mut used = Vec::new();
    for other in others {
        for occurrence in find_media_occurrences(other.body()) {
            if let Some(target) = resolve_target(&other.path, &occurrence.url) {
                used.push(target.workspace_path);
            }
        }
    }
    used
}

/// Images that point at existing files, and a problem for each missing one.
/// Remote, absolute and escaping URLs are left alone.
fn media_references(
    body: &str,
    document: &str,
    files: &[String],
    line_offset: usize,
) -> (Vec<MediaReference>, Vec<Value>) {
    let mut references = Vec::new();
    let mut diagnostics = Vec::new();
    for occurrence in find_media_occurrences(body) {
        let Some(target) = resolve_target(document, &occurrence.url) else {
            continue;
        };
        if !files.contains(&target.workspace_path) {
            let message = format!(
                "Media \"{}\" is missing (looked for \"{}\").",
                occurrence.url, target.workspace_path
            );
            diagnostics.push(json!({
                "severity": "error",
                "code": "missing-media",
                "message": message,
                "source": "media",
                "location": {"line": occurrence.line + line_offset}
            }));
            continue;
        }
        references.push(MediaReference {
            url: occurrence.url,
            start: occurrence.start,
            end: occurrence.end,
            target,
        });
    }
    (references, diagnostics)
}

fn own_media(media: &[MediaReference], elsewhere: &[String], document: &str) -> Vec<String> {
    let mut own: Vec<String> = Vec::new();
    for reference in media {
        let path = &reference.target.workspace_path;
        if elsewhere.contains(path) || path == document || own.contains(path) {
            continue;
        }
        own.push(path.clone());
    }
    own
}

/// Keep each image at the same place relative to the document.
fn plan_media_moves(
    own: &[String],
    from: &str,
    to: &str,
    files: &[String],
    moves: &mut Vec<(String, String)>,
    final_paths: &mut Vec<(String, String)>,
) -> Result<()> {
    for media in own {
        let relative = relative_path(dirname(from), media);
        let candidate = join_relative(dirname(to), &relative)
            .or_else(|| join_relative(dirname(to), basename(media)))
            .ok_or_else(|| MoveError::InvalidPath(media.clone()))?;
        if candidate == *media {
            final_paths.push((media.clone(), media.clone()));
            continue;
        }
        if files.contains(&candidate) || moves.iter().any(|(_, t)| *t == candidate) {
            return Err(MoveError::TargetExists(candidate));
        }
        moves.push((media.clone(), candidate.clone()));
        final_paths.push((media.clone(), candidate));
    }
    Ok(())
}

fn rewrite_media(
    body: &str,
    media: &[MediaReference],
    final_paths: &[(String, String)],
    to: &str,
) -> String {
    let mut replacements = Vec::new();
    for reference in media {
        let target = &reference.target.workspace_path;
        let final_path = final_paths
            .iter()
            .find(|(m, _)| m == target)
            .map_or(target, |(_, f)| f);
        let relative = relative_path(dirname(to), final_path);
        let url =
            encode_relative_path(&relative, reference.target.encoded) + &reference.target.suffix;
        if url != reference.url {
            replacements.push(Replacement {
                start: reference.start,
                end: reference.end,
                text: url,
            });
        }
    }
    apply_replacements(body, replacements)
}

/// Rewrite Markdown links to `from` in other documents, if unchanged.
async fn update_links(
    storage: &impl Storage,
    others: &[OtherMarkdown],
    from: &str,
    to: &str,
    changed: &mut Changed,
) -> Result<()> {
    for other in others.iter().filter(|o| o.kind == Kind::Document) {
        let mut replacements = Vec::new();
        for occurrence in find_link_occurrences(other.body()) {
            let Some(target) = resolve_target(&other.path, &occurrence.url) else {
                continue;
            };
            if target.workspace_path != from {
                continue;
            }
            let relative = relative_path(dirname(&other.path), to);
            let url = encode_relative_path(&relative, target.encoded) + &target.suffix;
            if url != occurrence.url {
                replacements.push(Replacement {
                    start: other.body_offset + occurrence.start,
                    end: other.body_offset + occurrence.end,
                    text: url,
                });
            }
        }
        if replacements.is_empty() {
            continue;
        }
        let updated = apply_replacements(&other.source, replacements);
        if updated == other.source {
            continue;
        }
        storage::write_text(storage, &other.path, &updated, Expected::Tag(&other.tag)).await?;
        changed.add(&other.path);
    }
    Ok(())
}
