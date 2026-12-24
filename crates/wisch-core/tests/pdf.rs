use serde_json::Value;
use std::{collections::BTreeMap, fs, path::Path};
use wisch_core::render::{BUNDLED, Compiler, Project};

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
        let name = sample["path"].as_str().ok_or("missing path")?;
        let project = Project {
            main: sample["main"].as_str().ok_or("missing main")?.into(),
            body: sample["body"].as_str().ok_or("missing body")?.into(),
            ..Default::default()
        };
        let start = std::time::Instant::now();
        let pdf = compiler.compile(&project, "2026-12-21")?;
        println!("{name}: {:?}", start.elapsed());
        assert_eq!(
            pdf.pages,
            sample["pages"].as_array().ok_or("missing pages")?.len()
        );
        fs::write(dir.join(name).with_extension("pdf"), pdf.bytes)?;
    }
    Ok(())
}
