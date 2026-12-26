//! The files of the web app, held in memory and found by exact name only, so
//! no request can reach a file that was not loaded.
use crate::failure::{Failure, Result};
use std::borrow::Cow;
use std::collections::HashMap;
use std::path::Path;

include!(concat!(env!("OUT_DIR"), "/ui_assets.rs"));

const SHELL: &str = "_shell.html";

pub struct Asset {
    pub bytes: Cow<'static, [u8]>,
    pub gzipped: bool,
    pub content_type: &'static str,
}

pub struct Assets(HashMap<String, Asset>);

impl Assets {
    /// The embedded web app, or for development the one in `dir`.
    pub fn load(dir: Option<&Path>) -> Result<Self> {
        let mut files = HashMap::new();
        match dir {
            Some(dir) => read(dir, "", &mut files)
                .map_err(|e| Failure::new(format!("Could not read {}: {e}.", dir.display())))?,
            None => {
                files.extend(EMBEDDED.iter().map(|&(name, bytes)| {
                    (name.to_owned(), asset(name, Cow::Borrowed(bytes), true))
                }))
            }
        }
        if !files.contains_key(SHELL) {
            return Err(
                Failure::new("This build of wisch does not include the web app.").hint(
                    "Development: run `mise run build:ui`, then pass --assets dist-ui/client.",
                ),
            );
        }
        Ok(Self(files))
    }

    /// The file for a request path. Paths without a file extension are pages
    /// of the app and get its shell.
    pub fn get(&self, path: &str) -> Option<&Asset> {
        let name = path.trim_start_matches('/');
        self.0.get(name).or_else(|| {
            let last = name.rsplit('/').next().unwrap_or_default();
            (!name.starts_with("assets/") && !last.contains('.'))
                .then(|| self.0.get(SHELL))
                .flatten()
        })
    }
}

fn read(dir: &Path, prefix: &str, files: &mut HashMap<String, Asset>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let name = format!("{prefix}{name}");
        let kind = entry.file_type()?;
        if kind.is_dir() {
            read(&entry.path(), &format!("{name}/"), files)?;
        } else if kind.is_file() {
            let bytes = Cow::Owned(std::fs::read(entry.path())?);
            let file = asset(&name, bytes, false);
            files.insert(name, file);
        }
    }
    Ok(())
}

fn asset(name: &str, bytes: Cow<'static, [u8]>, gzipped: bool) -> Asset {
    Asset {
        bytes,
        gzipped,
        content_type: content_type(name),
    }
}

fn content_type(name: &str) -> &'static str {
    // The engine is split into `name.wasm.part0` and so on.
    if name.contains(".wasm") {
        return "application/wasm";
    }
    match name.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript",
        "css" => "text/css",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}
