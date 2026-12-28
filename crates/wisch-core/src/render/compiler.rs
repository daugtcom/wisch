//! Typesetting with Typst, only with the `typst` feature.
use super::{BUNDLED, Pdf, Project, RenderError};
use std::collections::BTreeMap;
use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Datetime};
use typst::layout::PagedDocument;
use typst::syntax::{FileId, Source, VirtualPath};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World};

/// Compiles for which an unused cache entry is kept.
const CACHE_AGE: usize = 10;

pub struct Compiler {
    library: LazyHash<Library>,
    fonts: Vec<Font>,
}
struct Document<'a> {
    compiler: &'a Compiler,
    book: LazyHash<FontBook>,
    extra: Vec<Font>,
    files: BTreeMap<FileId, Bytes>,
    today: Option<Datetime>,
}
fn id(path: &str) -> FileId {
    FileId::new(None, VirtualPath::new(path))
}
impl World for Document<'_> {
    fn library(&self) -> &LazyHash<Library> {
        &self.compiler.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        &self.book
    }
    fn main(&self) -> FileId {
        id("main.typ")
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        let bytes = self.file(id)?;
        let text = std::str::from_utf8(&bytes).map_err(|_| FileError::InvalidUtf8)?;
        Ok(Source::new(id, text.to_owned()))
    }
    fn file(&self, id: FileId) -> FileResult<Bytes> {
        self.files
            .get(&id)
            .cloned()
            .ok_or_else(|| FileError::NotFound(id.vpath().as_rooted_path().into()))
    }
    fn font(&self, i: usize) -> Option<Font> {
        let fonts = &self.compiler.fonts;
        if i < fonts.len() {
            fonts.get(i).cloned()
        } else {
            self.extra.get(i - fonts.len()).cloned()
        }
    }
    fn today(&self, _: Option<i64>) -> Option<Datetime> {
        self.today
    }
}
impl Compiler {
    pub fn new(files: &BTreeMap<String, Vec<u8>>) -> Result<Self, RenderError> {
        let mut fonts = Vec::new();
        for name in BUNDLED {
            let font = files
                .get(name)
                .and_then(|b| Font::new(Bytes::new(b.clone()), 0))
                .ok_or_else(|| RenderError::Font(name.into()))?;
            fonts.push(font)
        }
        Ok(Self {
            library: LazyHash::new(Library::builder().build()),
            fonts,
        })
    }
    pub fn compile(&self, project: &Project, day: &str) -> Result<Pdf, RenderError> {
        let doc = self.layout(project, day)?;
        let bytes = typst_pdf::pdf(&doc, &Default::default()).map_err(|errors| {
            RenderError::Pdf(
                errors
                    .iter()
                    .map(|e| e.message.as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
            )
        })?;
        Ok(Pdf {
            bytes,
            pages: doc.pages.len(),
        })
    }

    /// Count all pages, but rasterize only the first few and skip PDF encoding.
    #[cfg(feature = "pages")]
    pub fn preview(
        &self,
        project: &Project,
        day: &str,
    ) -> Result<(usize, Vec<Vec<u8>>), RenderError> {
        let doc = self.layout(project, day)?;
        let images = doc
            .pages
            .iter()
            .take(pages::PREVIEW_MAX_PAGES)
            .map(pages::jpeg)
            .collect::<Result<Vec<_>, _>>()?;
        Ok((doc.pages.len(), images))
    }

    /// Lay out the project into pages.
    fn layout(&self, project: &Project, day: &str) -> Result<PagedDocument, RenderError> {
        let extra: Vec<_> = project
            .fonts
            .iter()
            .flat_map(|b| Font::iter(Bytes::new(b.clone())))
            .collect();
        let book = LazyHash::new(FontBook::from_fonts(self.fonts.iter().chain(&extra)));
        let mut files: BTreeMap<_, _> = project
            .files
            .iter()
            .map(|(k, v)| (id(k), Bytes::new(v.clone())))
            .collect();
        files.insert(
            id("main.typ"),
            Bytes::new(project.main.clone().into_bytes()),
        );
        files.insert(
            id("body.typ"),
            Bytes::new(project.body.clone().into_bytes()),
        );
        let today = day.split_once('-').and_then(|(y, md)| {
            let (m, d) = md.split_once('-')?;
            Datetime::from_ymd(y.parse().ok()?, m.parse().ok()?, d.parse().ok()?)
        });
        let world = Document {
            compiler: self,
            book,
            extra,
            files,
            today,
        };
        let output = typst::compile::<PagedDocument>(&world).output;
        // Typst caches its work for later compiles. Without eviction a long
        // session, which renders after every edit, only ever grows.
        comemo::evict(CACHE_AGE);
        output.map_err(|errors| {
            RenderError::Compile(
                errors
                    .iter()
                    .map(|e| e.message.as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
            )
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pipeline::{self, Input};
    use serde_json::json;
    use std::path::Path;

    /// Compile each built-in layout with `::qr`, rasterise its page and
    /// decode the printed code. This proves the vector drawing really scans,
    /// including umlauts in the encoded text.
    #[test]
    fn qr_codes_decode_from_rendered_pdf_pages() -> Result<(), Box<dyn std::error::Error>> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let mut fonts = BTreeMap::new();
        for name in BUNDLED {
            fonts.insert(
                name.to_owned(),
                std::fs::read(root.join("src/render/fonts").join(name))?,
            );
        }
        let compiler = Compiler::new(&fonts)?;
        let value = "https://example.com/größe?name=Müller";
        let cases: [(&str, &str); 5] = [
            ("plain", ""),
            (
                "letter",
                "date: 2026-12-21\nrecipient:\n  name: Alex Carter\n",
            ),
            ("proposal", "title: Website redesign\n"),
            (
                "agreement",
                "title: Mutual NDA\ncounterparty:\n  name: Alex Carter\n",
            ),
            (
                "invoice",
                "title: Invoice 2026-041\nrecipient:\n  name: City of Vienna\nitems:\n  - { description: Work, quantity: 1, unit_price: 10 }\nsubtotal: 10\ntax: 0\ntotal: 10\n",
            ),
        ];
        for (layout, extra) in cases {
            let source = format!(
                "---\nprofile: daugt\ntheme: classic\nlayout: {layout}\nlocale: en-GB\n{extra}---\n# Scanning\n\n::qr{{value=\"{value}\" label=\"Scan me\"}}\n"
            );
            let mut workspace = BTreeMap::new();
            workspace.insert(
                "profiles/daugt.json".to_owned(),
                br#"{"name":"Daugt GmbH"}"#.to_vec(),
            );
            let files: Vec<String> = workspace.keys().cloned().collect();
            let analysis = pipeline::analyze(&Input {
                workspace: &workspace,
                files: &files,
                path: "doc.md",
                source: &source,
                browser_locale: "en-GB",
                today: "2026-12-21",
            })?;
            assert_eq!(analysis.diagnostics, json!([]), "{layout}");
            let project = pipeline::compose(&analysis);
            let document = compiler.layout(&project, "2026-12-21")?;
            let pixmap = typst_render::render(&document.pages[0], 3.0);
            let (width, height) = (pixmap.width() as usize, pixmap.height() as usize);
            let pixels = pixmap.data();
            let mut prepared =
                rqrr::PreparedImage::prepare_from_greyscale(width, height, |x, y| {
                    pixels[(y * width + x) * 4]
                });
            let grids = prepared.detect_grids();
            assert_eq!(grids.len(), 1, "{layout}: one QR code");
            let (_, decoded) = grids[0]
                .decode()
                .map_err(|error| format!("{layout}: {error}"))?;
            assert_eq!(decoded, value, "{layout}");
        }
        Ok(())
    }
}

/// Page images for previews.
#[cfg(feature = "pages")]
mod pages {
    use super::RenderError;
    use image::{ExtendedColorType, ImageEncoder, codecs::jpeg::JpegEncoder};
    use typst::layout::Page;

    pub const PREVIEW_MAX_PAGES: usize = 6;
    pub const PREVIEW_WIDTH: f32 = 700.0;
    const QUALITY: u8 = 80;

    /// Bound both dimensions, including for custom paper sizes.
    pub fn jpeg(page: &Page) -> Result<Vec<u8>, RenderError> {
        let width_pt = page.frame.width().to_pt() as f32;
        let height_pt = page.frame.height().to_pt() as f32;
        let scale = (PREVIEW_WIDTH / width_pt.max(1.0)).min(1400.0 / height_pt.max(1.0));
        let pixmap = typst_render::render(page, scale);
        // Pixels are premultiplied RGBA; put them on white.
        let rgb: Vec<u8> = pixmap
            .pixels()
            .iter()
            .flat_map(|px| {
                let paper = 255 - px.alpha();
                [px.red(), px.green(), px.blue()].map(|channel| channel.saturating_add(paper))
            })
            .collect();
        let mut out = Vec::new();
        JpegEncoder::new_with_quality(&mut out, QUALITY)
            .write_image(
                &rgb,
                pixmap.width(),
                pixmap.height(),
                ExtendedColorType::Rgb8,
            )
            .map_err(|e| RenderError::Image(e.to_string()))?;
        Ok(out)
    }
}
