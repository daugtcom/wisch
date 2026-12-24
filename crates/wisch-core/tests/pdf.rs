//! The sample documents through the whole pipeline: the generated Typst and
//! problems must match the TypeScript core, and the PDFs its page count.
//! scripts/compare-pdfs.mjs then compares the PDF text.
use serde_json::Value;
use std::{collections::BTreeMap, fs, path::Path};
use wisch_core::pipeline::{self, Input};
use wisch_core::render::{BUNDLED, Compiler};

#[test]
fn sample_pdfs() -> Result<(), Box<dyn std::error::Error>> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut fonts = BTreeMap::new();
    for name in BUNDLED {
        fonts.insert(
            name.to_owned(),
            fs::read(root.join("src/render/fonts").join(name))?,
        );
    }
    let compiler = Compiler::new(&fonts)?;
    let samples: Vec<Value> =
        serde_json::from_str(include_str!("../../../fixtures/core/samples.json"))?;
    let dir = root.join("target/samples");
    fs::create_dir_all(&dir)?;
    for sample in samples {
        let path = sample["path"].as_str().ok_or("missing path")?;
        let source = sample["source"].as_str().ok_or("missing source")?;
        let mut workspace = BTreeMap::new();
        workspace.insert(
            "profiles/daugt.json".to_owned(),
            serde_json::to_vec(&sample["profile"])?,
        );
        workspace.insert(path.to_owned(), source.as_bytes().to_vec());
        let files: Vec<String> = workspace.keys().cloned().collect();
        let start = std::time::Instant::now();
        let input = Input {
            workspace: &workspace,
            files: &files,
            path,
            source,
            browser_locale: "en-GB",
            today: "2026-12-21",
        };
        let analysis = pipeline::analyze(&input)?;
        let checked = start.elapsed();
        let project = pipeline::compose(&analysis);
        assert_eq!(analysis.settings, sample["settings"], "{path} settings");
        assert_eq!(
            analysis.diagnostics, sample["diagnostics"],
            "{path} problems"
        );
        assert_eq!(
            project.main,
            sample["main"].as_str().unwrap_or_default(),
            "{path} main.typ"
        );
        assert_eq!(
            project.body,
            sample["body"].as_str().unwrap_or_default(),
            "{path} body.typ"
        );
        let pdf = compiler.compile(&project, "2026-12-21")?;
        println!(
            "{path}: check {checked:?}, check and render {:?}",
            start.elapsed()
        );
        assert_eq!(
            pdf.pages,
            sample["pages"].as_array().ok_or("missing pages")?.len()
        );
        fs::write(dir.join(path).with_extension("pdf"), pdf.bytes)?;
    }
    Ok(())
}
