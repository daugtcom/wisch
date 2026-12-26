//! Puts the web app of `wisch ui` into the program. `WISCH_UI_DIST` names the
//! folder `mise run build:ui` wrote (`dist-ui/client`); without it the program
//! carries no web app. Files are stored gzipped and sent that way.
use flate2::{Compression, write::GzEncoder};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Files of the hosted website that the local UI never asks for.
const HOSTED_ONLY: [&str; 6] = [
    "_headers",
    "_redirects",
    "llms.txt",
    "og",
    "robots.txt",
    "sitemap.xml",
];

fn main() -> io::Result<()> {
    println!("cargo:rerun-if-env-changed=WISCH_UI_DIST");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").ok_or_else(missing)?);
    let manifest = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").ok_or_else(missing)?);
    let mut files = Vec::new();
    if let Some(dist) = std::env::var_os("WISCH_UI_DIST").filter(|v| !v.is_empty()) {
        // A relative path is relative to the repository, not to this crate.
        let dist = manifest.join("../..").join(dist);
        if !dist.join("_shell.html").is_file() {
            return Err(io::Error::other(format!(
                "WISCH_UI_DIST has no _shell.html: {}. Run `mise run build:ui` first.",
                dist.display()
            )));
        }
        println!("cargo:rerun-if-changed={}", dist.display());
        collect(&dist, "", &mut files)?;
    }
    files.sort();
    let mut table = String::from("pub static EMBEDDED: &[(&str, &[u8])] = &[\n");
    for (index, (name, path)) in files.iter().enumerate() {
        let target = out.join(format!("asset-{index}.gz"));
        let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
        encoder.write_all(&fs::read(path)?)?;
        fs::write(&target, encoder.finish()?)?;
        table.push_str(&format!("    ({name:?}, include_bytes!({target:?})),\n"));
    }
    table.push_str("];\n");
    fs::write(out.join("ui_assets.rs"), table)
}

fn missing() -> io::Error {
    io::Error::other("cargo did not set the build folders")
}

fn collect(dir: &Path, prefix: &str, files: &mut Vec<(String, PathBuf)>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if prefix.is_empty() && HOSTED_ONLY.contains(&name.as_str()) {
            continue;
        }
        let name = format!("{prefix}{name}");
        if entry.file_type()?.is_dir() {
            collect(&entry.path(), &format!("{name}/"), files)?;
        } else {
            files.push((name, entry.path()));
        }
    }
    Ok(())
}
