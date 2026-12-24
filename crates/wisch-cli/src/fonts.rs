//! The web app's fonts are part of the program, so rendering works offline
//! and gives the same PDF. Parsing them and building the Typst compiler
//! takes time, so only `render` does it, and only after the document passed
//! its checks.
use crate::failure::{Failure, Result};
use std::collections::BTreeMap;
use wisch_core::render::{BUNDLED, Compiler};

const FONTS: [&[u8]; 6] = [
    include_bytes!("../../../src/render/fonts/Inter-Regular.ttf"),
    include_bytes!("../../../src/render/fonts/Inter-Bold.ttf"),
    include_bytes!("../../../src/render/fonts/Literata-Regular.ttf"),
    include_bytes!("../../../src/render/fonts/Literata-Bold.ttf"),
    include_bytes!("../../../src/render/fonts/Manrope-Regular.ttf"),
    include_bytes!("../../../src/render/fonts/Manrope-Bold.ttf"),
];

/// Tests set this to prove that a command never builds the compiler.
const FORBID: &str = "WISCH_TEST_FORBID_COMPILER";

pub fn compiler() -> Result<Compiler> {
    if std::env::var_os(FORBID).is_some() {
        return Err(Failure::new(
            "The compiler was loaded although this command does not render.",
        ));
    }
    let files: BTreeMap<String, Vec<u8>> = BUNDLED
        .iter()
        .zip(FONTS)
        .map(|(name, bytes)| ((*name).to_owned(), bytes.to_vec()))
        .collect();
    Compiler::new(&files).map_err(|e| Failure::new(format!("Could not load the fonts: {e}.")))
}
