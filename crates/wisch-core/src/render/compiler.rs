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
                "title: Invoice 2026-041\nnumber: \"2026-041\"\ndate: 2026-12-21\nservice_date: 2026-12-15\ndue_date: 2027-01-04\nrecipient:\n  name: City of Vienna\n  address: Rathaus, 1010 Wien\nitems:\n  - { description: Work, quantity: 1, unit_price: 10, vat_rate: 20 }\n",
            ),
        ];
        for (layout, extra) in cases {
            let source = format!(
                "---\nprofile: daugt\ntheme: classic\nlayout: {layout}\nlocale: en-GB\n{extra}---\n# Scanning\n\n::qr{{value=\"{value}\" label=\"Scan me\"}}\n"
            );
            let mut workspace = BTreeMap::new();
            workspace.insert(
                "profiles/daugt.json".to_owned(),
                r#"{"name":"Daugt GmbH","address":"Hauptstraße 1\n1010 Wien","vat_id":"ATU12345678"}"#
                    .as_bytes()
                    .to_vec(),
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
            let decoded = decode_qr_codes(&compiler, &project, "2026-12-21")?;
            assert_eq!(decoded, vec![value.to_owned()], "{layout}");
        }
        Ok(())
    }

    /// Decode every QR code on every page of a composed project.
    fn decode_qr_codes(
        compiler: &Compiler,
        project: &Project,
        day: &str,
    ) -> Result<Vec<String>, String> {
        let document = compiler
            .layout(project, day)
            .map_err(|error| error.to_string())?;
        let mut decoded = Vec::new();
        for page in &document.pages {
            let pixmap = typst_render::render(page, 3.0);
            let (width, height) = (pixmap.width() as usize, pixmap.height() as usize);
            let pixels = pixmap.data();
            let mut prepared =
                rqrr::PreparedImage::prepare_from_greyscale(width, height, |x, y| {
                    pixels[(y * width + x) * 4]
                });
            for grid in prepared.detect_grids() {
                let (_, text) = grid.decode().map_err(|error| error.to_string())?;
                decoded.push(text);
            }
        }
        Ok(decoded)
    }

    fn analyze_payment(source: &str, profile: &str) -> Result<pipeline::Analysis, String> {
        let mut workspace = BTreeMap::new();
        workspace.insert(
            "profiles/daugt.json".to_owned(),
            profile.as_bytes().to_vec(),
        );
        workspace.insert("doc.md".to_owned(), source.as_bytes().to_vec());
        let files: Vec<String> = workspace.keys().cloned().collect();
        let analysis = pipeline::analyze(&Input {
            workspace: &workspace,
            files: &files,
            path: "doc.md",
            source,
            browser_locale: "en-GB",
            today: "2026-12-21",
        })
        .map_err(|error| error.to_string())?;
        assert!(analysis.can_export, "{}", analysis.diagnostics);
        Ok(analysis)
    }

    /// The decoded EPC payload of an exported invoice matches the account,
    /// amount and reference printed beside the code exactly. Explicit
    /// directives override the amount and reference, and a directive in an
    /// invoice body replaces the automatic code instead of adding a second.
    #[test]
    fn payment_qr_codes_decode_and_match_the_printed_fields()
    -> Result<(), Box<dyn std::error::Error>> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let mut fonts = BTreeMap::new();
        for name in BUNDLED {
            fonts.insert(
                name.to_owned(),
                std::fs::read(root.join("src/render/fonts").join(name))?,
            );
        }
        let compiler = Compiler::new(&fonts)?;
        let profile = r#"{"name":"Daugt GmbH","address":"Hauptstraße 1\n1010 Wien","vat_id":"ATU12345678","iban":"AT61 1904 3002 3457 3201","bic":"GIBAATWWXXX"}"#;
        let invoice = "---\nprofile: daugt\nlayout: invoice\nlocale: en-GB\ntitle: Invoice\nnumber: \"2026-014\"\ndate: 2026-12-21\nservice_date: 2026-12-15\ndue_date: 2027-01-04\ncurrency: EUR\nrecipient:\n  name: Orchard & Co.\n  address: 1 Orchard Lane, Bristol\nitems:\n  - { description: Website redesign, quantity: 24, unit_price: 150, vat_rate: 20 }\n  - { description: Hosting setup, quantity: 1, unit_price: 99.5, vat_rate: 20 }\npayment_terms: Payment due within 14 days.\n---\nInvoice body.\n";

        // Automatic code from the invoice layout.
        let analysis = analyze_payment(invoice, profile)?;
        let project = pipeline::compose(&analysis);
        let decoded = decode_qr_codes(&compiler, &project, "2026-12-21")?;
        assert_eq!(decoded.len(), 1, "one automatic code");
        let payload = &decoded[0];
        let expected = "BCD\n002\n1\nSCT\nGIBAATWWXXX\nDaugt GmbH\nAT611904300234573201\nEUR4439.40\n\n\n2026-014";
        assert_eq!(payload, expected);
        let lines: Vec<&str> = payload.split('\n').collect();
        for printed in [
            format!("(\"Account holder\", \"{}\",)", lines[5]),
            format!("(\"IBAN\", \"{}\",)", lines[6]),
            "(\"Amount\", \"4,439.40 EUR\",)".to_owned(),
            format!("(\"Reference\", \"{}\",)", lines[10]),
        ] {
            assert!(
                project.main.contains(&printed),
                "printed text {printed} missing from main.typ"
            );
        }
        assert!(payload.contains("EUR4439.40"));
        assert!(lines[10] == "2026-014");

        // Explicit directive with amount and reference overrides in a plain doc.
        let plain = "---\nprofile: daugt\nlayout: plain\nlocale: en-GB\ntotal: 120\nnumber: \"2026-014\"\n---\n::payment-qr{amount=\"123.45\" reference=\"Deposit Müller\"}\n";
        let analysis = analyze_payment(plain, profile)?;
        let project = pipeline::compose(&analysis);
        let decoded = decode_qr_codes(&compiler, &project, "2026-12-21")?;
        assert_eq!(decoded.len(), 1, "one explicit code");
        let lines: Vec<&str> = decoded[0].split('\n').collect();
        assert_eq!(
            &lines[..7],
            &[
                "BCD",
                "002",
                "1",
                "SCT",
                "GIBAATWWXXX",
                "Daugt GmbH",
                "AT611904300234573201"
            ]
        );
        assert_eq!(lines[7], "EUR123.45");
        assert_eq!(lines[10], "Deposit Müller");
        for printed in [
            "(\"Account holder\", \"Daugt GmbH\",)",
            "(\"IBAN\", \"AT611904300234573201\",)",
            "(\"Amount\", \"123.45 EUR\",)",
            "(\"Reference\", \"Deposit Müller\",)",
        ] {
            assert!(project.body.contains(printed), "{printed} missing");
        }

        // An explicit directive in an invoice body suppresses the automatic one.
        let explicit_invoice = invoice.replace(
            "Invoice body.\n",
            "::payment-qr{amount=\"100\" reference=\"Deposit\"}\n",
        );
        let analysis = analyze_payment(&explicit_invoice, profile)?;
        assert!(analysis.computed.get("payment_qr_code").is_none());
        let project = pipeline::compose(&analysis);
        assert!(!project.main.contains("\"payment_qr_code\": ("));
        let decoded = decode_qr_codes(&compiler, &project, "2026-12-21")?;
        assert_eq!(decoded.len(), 1, "no second automatic code");
        let lines: Vec<&str> = decoded[0].split('\n').collect();
        assert_eq!(lines[7], "EUR100.00");
        assert_eq!(lines[10], "Deposit");

        // The document option turns the automatic code off entirely.
        let off = invoice.replace("payment_terms:", "payment_qr: false\npayment_terms:");
        let analysis = analyze_payment(&off, profile)?;
        let project = pipeline::compose(&analysis);
        assert_eq!(
            decode_qr_codes(&compiler, &project, "2026-12-21")?.len(),
            0,
            "payment_qr: false prints no code"
        );
        Ok(())
    }

    fn frame_text(frame: &typst::layout::Frame, texts: &mut Vec<String>) {
        for (_, item) in frame.items() {
            match item {
                typst::layout::FrameItem::Text(text) => texts.push(text.text.to_string()),
                typst::layout::FrameItem::Group(group) => frame_text(&group.frame, texts),
                _ => {}
            }
        }
    }

    /// A fractional unit price keeps every decimal it has in the table, so
    /// the printed unit price times the quantity matches the printed amount
    /// (3 × 0.335 = 1.005, rounded to 1.01).
    #[test]
    fn printed_unit_prices_keep_their_precision() -> Result<(), Box<dyn std::error::Error>> {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let mut fonts = BTreeMap::new();
        for name in BUNDLED {
            fonts.insert(
                name.to_owned(),
                std::fs::read(root.join("src/render/fonts").join(name))?,
            );
        }
        let compiler = Compiler::new(&fonts)?;
        let source = "---\nprofile: daugt\nlayout: invoice\nlocale: en-GB\ntitle: Invoice\nnumber: \"2026-020\"\ndate: 2026-12-21\nservice_date: 2026-12-15\ndue_date: 2027-01-04\ncurrency: EUR\nrecipient:\n  name: Orchard & Co.\n  address: 1 Orchard Lane, Bristol\nitems:\n  - { description: Fine work, quantity: 3, unit_price: 0.335, vat_rate: 20 }\n  - { description: Half day, quantity: 2, unit_price: 99.5, vat_rate: 20 }\n---\nBody.\n";
        let mut workspace = BTreeMap::new();
        workspace.insert(
            "profiles/daugt.json".to_owned(),
            r#"{"name":"Daugt","address":"Hauptstraße 1\n1010 Wien","vat_id":"ATU12345678"}"#
                .as_bytes()
                .to_vec(),
        );
        workspace.insert("invoice.md".to_owned(), source.as_bytes().to_vec());
        let files: Vec<String> = workspace.keys().cloned().collect();
        let analysis = pipeline::analyze(&Input {
            workspace: &workspace,
            files: &files,
            path: "invoice.md",
            source,
            browser_locale: "en-GB",
            today: "2026-12-21",
        })?;
        assert!(analysis.can_export, "{:?}", analysis.diagnostics);
        let project = pipeline::compose(&analysis);
        let document = compiler
            .layout(&project, "2026-12-21")
            .map_err(|error| error.to_string())?;
        let mut texts = Vec::new();
        for page in &document.pages {
            frame_text(&page.frame, &mut texts);
        }
        let joined = texts.join(" | ");
        assert!(joined.contains("0.335 EUR"), "{joined}");
        assert!(!joined.contains("0.34 EUR"), "{joined}");
        assert!(joined.contains("1.01 EUR"), "{joined}");
        assert!(joined.contains("99.50 EUR"), "{joined}");
        assert!(joined.contains("199.00 EUR"), "{joined}");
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
