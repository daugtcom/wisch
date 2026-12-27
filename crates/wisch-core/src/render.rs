use std::collections::BTreeMap;

#[cfg(feature = "typst")]
mod compiler;
#[cfg(feature = "typst")]
pub use compiler::Compiler;

pub const BUNDLED: [&str; 6] = [
    "Inter-Regular.ttf",
    "Inter-Bold.ttf",
    "Literata-Regular.ttf",
    "Literata-Bold.ttf",
    "Manrope-Regular.ttf",
    "Manrope-Bold.ttf",
];

#[derive(Debug, thiserror::Error)]
pub enum RenderError {
    #[error("Invalid font: {0}")]
    Font(String),
    #[error("{0}")]
    Compile(String),
    #[error("Could not write PDF: {0}")]
    Pdf(String),
    #[cfg(feature = "pages")]
    #[error("Could not make a page image: {0}")]
    Image(String),
}
#[derive(Default)]
pub struct Project {
    pub main: String,
    pub body: String,
    pub files: BTreeMap<String, Vec<u8>>,
    pub fonts: Vec<Vec<u8>>,
}
pub struct Pdf {
    pub bytes: Vec<u8>,
    pub pages: usize,
}
