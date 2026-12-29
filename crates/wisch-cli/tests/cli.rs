//! The real `wisch` program in real folders: output, `--json`, exit codes,
//! piped output, a read-only folder and file names with spaces and
//! umlauts. Output is always piped here, as for a script.
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

/// A workspace and a private state folder for one test.
struct Setup {
    root: tempfile::TempDir,
    state: tempfile::TempDir,
}

impl Setup {
    fn new(files: &[(&str, &str)]) -> Self {
        let setup = Self {
            root: tempfile::tempdir().expect("workspace"),
            state: tempfile::tempdir().expect("state"),
        };
        for (path, text) in files {
            setup.write(path, text);
        }
        setup
    }

    fn path(&self, relative: &str) -> PathBuf {
        self.root.path().join(relative)
    }

    fn write(&self, relative: &str, text: &str) {
        let path = self.path(relative);
        fs::create_dir_all(path.parent().expect("parent")).expect("folder");
        fs::write(path, text).expect("write");
    }

    fn read(&self, relative: &str) -> String {
        fs::read_to_string(self.path(relative)).expect("read")
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_wisch"));
        command
            .args(args)
            .current_dir(self.root.path())
            .env("HOME", self.state.path())
            .env("XDG_STATE_HOME", self.state.path())
            .env("LOCALAPPDATA", self.state.path())
            .env("LANG", "en_GB.UTF-8")
            .env_remove("LC_ALL")
            .env_remove("LC_MESSAGES")
            .env_remove("NO_COLOR")
            .env_remove("CLICOLOR_FORCE")
            .stdin(Stdio::null());
        command
    }

    fn run(&self, args: &[&str]) -> Run {
        Run(self.command(args).output().expect("run wisch"))
    }

    fn files(&self) -> Vec<String> {
        let mut found = Vec::new();
        collect(self.root.path(), self.root.path(), &mut found);
        found.sort();
        found
    }
}

fn collect(root: &Path, dir: &Path, found: &mut Vec<String>) {
    for entry in fs::read_dir(dir).expect("list") {
        let path = entry.expect("entry").path();
        if path.is_dir() {
            collect(root, &path, found);
        } else {
            let relative = path.strip_prefix(root).expect("inside");
            found.push(relative.to_string_lossy().replace('\\', "/"));
        }
    }
}

struct Run(Output);

impl Run {
    fn code(&self) -> i32 {
        self.0.status.code().unwrap_or(-1)
    }
    fn stdout(&self) -> String {
        String::from_utf8_lossy(&self.0.stdout).replace("\r\n", "\n")
    }
    fn stderr(&self) -> String {
        String::from_utf8_lossy(&self.0.stderr).replace("\r\n", "\n")
    }
    fn json(&self) -> Value {
        serde_json::from_str(&self.stdout()).expect("JSON on stdout")
    }
    /// No escape codes, no logo and no spinner frames in either stream.
    fn assert_plain(&self) {
        for text in [self.stdout(), self.stderr()] {
            assert!(!text.contains('\u{1b}'), "escape code in {text:?}");
            assert!(!text.contains("████"), "logo in {text:?}");
        }
    }
}

const GOOD: &str = "---\ntitle: Offer\nrecipient:\n  name: Stadt Wien\n  address: Rathaus, 1010 Wien\nprice: 1200\ntotal: =price * 1.2\ncurrency: EUR\ndate: 2026-12-21\n---\nDear Sir or Madam,\n\nwe offer {{ total | money }}.\n";
const BROKEN: &str = "---\ntitle: Offer\ntotal: =nope + 1\ndate: 2026-13-01\n---\nDear {{ recipient.nam }},\n\n![Plan](plan.png)\n";

mod overview {
    use super::*;

    #[test]
    fn wisch_alone_lists_the_commands_without_logo_when_piped() {
        let setup = Setup::new(&[]);
        let run = setup.run(&[]);
        assert_eq!(run.code(), 0);
        let out = run.stdout();
        assert!(out.starts_with(&format!("Wisch {}\n", env!("CARGO_PKG_VERSION"))));
        assert!(out.contains("Plain text. Proper paperwork."));
        assert!(out.contains("provided by daugt"));
        for command in [
            "wisch init",
            "wisch validate <file>",
            "wisch render <file>",
            "wisch fields <layout>",
            "wisch guide",
            "wisch versions <file>",
            "wisch save-version <file>",
            "wisch changelog <file>",
            "wisch restore <file> <version>",
        ] {
            assert!(out.contains(command), "{command}");
        }
        assert!(run.stderr().is_empty());
        run.assert_plain();
    }

    #[test]
    fn help_and_version_go_to_stdout_with_exit_code_0() {
        let setup = Setup::new(&[]);
        let help = setup.run(&["--help"]);
        assert_eq!(help.code(), 0);
        assert!(help.stdout().contains("Usage: wisch"));
        let version = setup.run(&["--version"]);
        assert_eq!(
            (version.code(), version.stdout().trim()),
            (0, format!("wisch {}", env!("CARGO_PKG_VERSION")).as_str())
        );
    }

    #[test]
    fn wrong_usage_exits_with_2_and_nothing_on_stdout() {
        let setup = Setup::new(&[]);
        for args in [
            &["frobnicate"][..],
            &["validate"],
            &["render", "a.md", "--nope"],
        ] {
            let run = setup.run(args);
            assert_eq!(run.code(), 2, "{args:?}");
            assert!(run.stdout().is_empty(), "{args:?}");
            assert!(!run.stderr().is_empty());
        }
        let missing = setup.run(&["--workspace", "no/such/folder", "validate", "a.md"]);
        assert_eq!(missing.code(), 2);
    }

    #[test]
    fn overview_and_help_have_no_em_dashes_or_middle_dots() {
        let setup = Setup::new(&[]);
        let mut outputs = vec![
            setup.run(&[]).stdout(),
            setup.run(&["--help"]).stdout(),
            setup.run(&["--version"]).stdout(),
        ];
        for command in ["init", "validate", "render", "fields", "guide", "ui", "mcp"] {
            outputs.push(setup.run(&[command, "--help"]).stdout());
        }
        for text in outputs {
            for forbidden in ['\u{2014}', '\u{00b7}', '\u{2022}'] {
                assert!(!text.contains(forbidden), "found {forbidden:?} in {text:?}");
            }
        }
    }

    #[test]
    fn no_color_keeps_everything_plain() {
        let setup = Setup::new(&[("a.md", BROKEN)]);
        let run = Run(setup
            .command(&["validate", "a.md"])
            .env("NO_COLOR", "1")
            .output()
            .expect("run"));
        assert_eq!(run.code(), 1);
        run.assert_plain();
    }
}

mod init {
    use super::*;

    #[test]
    fn never_asks_without_a_terminal_and_needs_a_name() {
        let setup = Setup::new(&[]);
        let run = setup.run(&["init"]);
        assert_eq!(run.code(), 2);
        assert!(run.stderr().contains("--name"));
        assert!(setup.files().is_empty());
    }

    #[test]
    fn writes_profile_settings_and_agents_guide_from_options() {
        let setup = Setup::new(&[]);
        let run = setup.run(&[
            "init",
            "--name",
            "Jürgen Groß",
            "--address",
            "Hauptstraße 1\\n1010 Wien",
            "--language",
            "de-AT",
            "--layout",
            "letter",
        ]);
        assert_eq!(run.code(), 0, "{}", run.stderr());
        assert_eq!(
            run.stdout(),
            "created  profiles/juergen-gross.json\ncreated  wisch.json\ncreated  AGENTS.md\n"
        );
        let profile: Value =
            serde_json::from_str(&setup.read("profiles/juergen-gross.json")).expect("JSON");
        assert_eq!(
            profile,
            json!({"name": "Jürgen Groß", "address": "Hauptstraße 1\n1010 Wien", "currency": "EUR"})
        );
        let settings: Value = serde_json::from_str(&setup.read("wisch.json")).expect("JSON");
        assert_eq!(
            settings,
            json!({"profile": "juergen-gross", "layout": "letter", "locale": "de-AT"})
        );
        assert!(
            setup
                .read("AGENTS.md")
                .starts_with("<!-- Wisch agents guide.")
        );
        run.assert_plain();
    }

    #[test]
    fn never_overwrites_a_users_files() {
        let mine = "My own agent instructions.\n";
        let settings = "{\"theme\": \"modern\"}\n";
        let setup = Setup::new(&[
            ("AGENTS.md", mine),
            ("wisch.json", settings),
            ("profiles/ann.json", "{\"name\":\"Old\"}"),
        ]);
        let run = setup.run(&["init", "--name", "Ann"]);
        assert_eq!(run.code(), 0);
        assert_eq!(
            run.stdout(),
            "kept     profiles/ann.json  (it already exists)\nkept     wisch.json  (it already exists)\nkept     AGENTS.md  (it already exists)\n"
        );
        assert_eq!(setup.read("AGENTS.md"), mine);
        assert_eq!(setup.read("wisch.json"), settings);
        assert_eq!(setup.read("profiles/ann.json"), "{\"name\":\"Old\"}");
    }

    #[test]
    fn checks_option_answers_and_reports_json() {
        let setup = Setup::new(&[("layouts/tender.typ", "// layout\n")]);
        for (option, value) in [
            ("--language", "nonsense!"),
            ("--currency", "EURO"),
            ("--layout", "fancy"),
        ] {
            let run = setup.run(&["init", "--name", "Ann", option, value]);
            assert_eq!(run.code(), 2, "{option}");
            assert!(
                setup.files() == ["layouts/tender.typ"],
                "{option} wrote files"
            );
        }
        let run = setup.run(&["init", "--name", "Ann", "--layout", "tender", "--json"]);
        assert_eq!(run.code(), 0);
        assert_eq!(
            run.json()["value"]["files"][1],
            json!({"path": "wisch.json", "created": true})
        );
    }
}

mod validate {
    use super::*;

    #[test]
    fn lists_file_line_problem_and_fix_and_exits_with_1() {
        let setup = Setup::new(&[("bids/offer.md", BROKEN)]);
        let run = setup.run(&["validate", "bids/offer.md"]);
        assert_eq!(run.code(), 1);
        let out = run.stdout();
        assert!(
            out.contains("bids/offer.md:3  error    Unknown field \"nope\"."),
            "{out}"
        );
        assert!(
            out.contains("bids/offer.md:6  error    Unknown placeholder \"recipient.nam\"."),
            "{out}"
        );
        assert!(
            out.contains("Fix: Add the field to the frontmatter, or fix its name."),
            "{out}"
        );
        assert!(
            out.contains("Fix: Put the file next to the document, or fix the path."),
            "{out}"
        );
        assert!(
            out.trim_end()
                .ends_with("The PDF cannot be created until they are fixed."),
            "{out}"
        );
        assert!(run.stderr().is_empty());
        run.assert_plain();
    }

    #[test]
    fn a_good_document_has_no_problems() {
        let setup = Setup::new(&[("offer.md", GOOD)]);
        let run = setup.run(&["validate", "offer.md"]);
        assert_eq!(
            (run.code(), run.stdout().as_str()),
            (0, "offer.md: No problems.\n")
        );
    }

    #[test]
    fn json_returns_the_agent_tool_shape() {
        let setup = Setup::new(&[("offer.md", GOOD), ("broken.md", BROKEN)]);
        let good = setup.run(&["validate", "offer.md", "--json"]);
        assert_eq!(good.code(), 0);
        let value = good.json();
        assert_eq!(value["ok"], true);
        assert_eq!(value["value"]["path"], "offer.md");
        assert_eq!(value["value"]["canExport"], true);
        for key in ["diagnostics", "blocking"] {
            assert!(value["value"][key].is_array());
        }
        let broken = setup.run(&["validate", "broken.md", "--json"]);
        assert_eq!(broken.code(), 1);
        assert_eq!(broken.json()["value"]["canExport"], false);
        let missing = setup.run(&["validate", "missing.md", "--json"]);
        assert_eq!(missing.code(), 1);
        assert_eq!(missing.json()["error"]["code"], "not-found");
    }

    #[test]
    fn missing_files_and_paths_outside_the_workspace() {
        let setup = Setup::new(&[]);
        let missing = setup.run(&["validate", "missing.md"]);
        assert_eq!(missing.code(), 1);
        assert!(missing.stdout().is_empty());
        assert!(missing.stderr().contains("Could not find missing.md."));
        let outside = setup.run(&["validate", "../outside.md"]);
        assert_eq!(outside.code(), 2);
        let not_markdown = setup.run(&["validate", "notes.txt"]);
        assert_eq!(not_markdown.code(), 2);
    }

    #[test]
    fn accepts_paths_from_another_folder_and_with_spaces_and_umlauts() {
        let setup = Setup::new(&[("Angebote 2026/Angebot Müller.md", GOOD)]);
        let run = setup.run(&["validate", "Angebote 2026/Angebot Müller.md"]);
        assert_eq!(
            run.stdout(),
            "Angebote 2026/Angebot Müller.md: No problems.\n"
        );
        let elsewhere = tempfile::tempdir().expect("dir");
        let workspace = setup.root.path().to_string_lossy().into_owned();
        let run = Run(setup
            .command(&[
                "--workspace",
                &workspace,
                "validate",
                "Angebote 2026/Angebot Müller.md",
            ])
            .current_dir(elsewhere.path())
            .output()
            .expect("run"));
        assert_eq!(run.code(), 0, "{}", run.stderr());
    }
}

mod render {
    use super::*;

    fn is_pdf(path: &Path) -> bool {
        fs::read(path).is_ok_and(|bytes| bytes.starts_with(b"%PDF-"))
    }

    #[test]
    fn writes_the_pdf_next_to_the_document_and_prints_its_path() {
        let setup = Setup::new(&[("Angebote/Angebot Müller.md", GOOD)]);
        let run = setup.run(&["render", "Angebote/Angebot Müller.md"]);
        assert_eq!(run.code(), 0, "{}", run.stderr());
        assert_eq!(
            run.stdout(),
            format!("Angebote{}Angebot Müller.pdf\n", std::path::MAIN_SEPARATOR)
        );
        assert!(is_pdf(&setup.path("Angebote/Angebot Müller.pdf")));
        run.assert_plain();
        // The export is in the history, as in the web app.
        assert!(
            setup
                .files()
                .iter()
                .any(|f| f.starts_with(".wisch/history/") && f.ends_with("-export.md"))
        );
    }

    #[test]
    fn replaces_an_existing_pdf_only_with_force() {
        let setup = Setup::new(&[("offer.md", GOOD), ("offer.pdf", "my old pdf")]);
        let refused = setup.run(&["render", "offer.md"]);
        assert_eq!(refused.code(), 1);
        assert!(refused.stderr().contains("Use --force"));
        assert_eq!(setup.read("offer.pdf"), "my old pdf");
        let forced = setup.run(&["render", "offer.md", "--force"]);
        assert_eq!(forced.code(), 0);
        assert!(is_pdf(&setup.path("offer.pdf")));
    }

    #[test]
    fn blocking_problems_stop_the_export_and_leave_no_file() {
        let setup = Setup::new(&[("broken.md", BROKEN), ("broken.pdf", "last good pdf")]);
        let run = setup.run(&["render", "broken.md", "--force"]);
        assert_eq!(run.code(), 1);
        assert!(run.stdout().is_empty());
        assert!(run.stderr().contains("Unknown placeholder"));
        assert!(
            run.stderr()
                .contains("broken.md has problems that block the PDF.")
        );
        assert_eq!(setup.read("broken.pdf"), "last good pdf");
        assert_eq!(setup.files(), ["broken.md", "broken.pdf"]);
    }

    #[test]
    fn output_option_and_a_missing_folder() {
        let setup = Setup::new(&[("offer.md", GOOD)]);
        let run = setup.run(&["render", "offer.md", "-o", "out file.pdf"]);
        assert_eq!(run.code(), 0);
        assert!(is_pdf(&setup.path("out file.pdf")));
        let missing = setup.run(&["render", "offer.md", "-o", "no/such/folder/x.pdf"]);
        assert_eq!(missing.code(), 1);
        assert!(!setup.files().iter().any(|f| f.contains(".tmp")));
    }

    #[test]
    fn json_reports_path_and_pages() {
        let setup = Setup::new(&[("offer.md", GOOD)]);
        let run = setup.run(&["render", "offer.md", "--json"]);
        assert_eq!(run.code(), 0);
        let value = run.json();
        assert_eq!(value["value"]["pageCount"], 1);
        assert!(
            value["value"]["path"]
                .as_str()
                .is_some_and(|p| p.ends_with("offer.pdf"))
        );
    }

    /// Rendering needs no network: a workspace theme with a logo and its
    /// own font file, and a workspace layout that shows the logo.
    #[test]
    fn renders_workspace_themes_fonts_logos_and_layouts_offline() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let font = fs::read(root.join("src/render/fonts/Literata-Bold.ttf")).expect("font");
        let theme = r#"{"name": "Brand", "logo": "logo.svg", "fonts": {"heading": "Literata", "files": ["fonts/Brand.ttf"]}}"#;
        let logo = r##"<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#263a2b"/></svg>"##;
        let layout = "// ---\n// fields:\n//   title: { type: string, required: true }\n// ---\n#if wisch-theme.logo != none { image(wisch-theme.logo, width: 1cm) }\n= #doc.title\n#include \"body.typ\"\n";
        let doc =
            "---\ntitle: Memo\ntheme: brand\nlayout: memo\nprofile: null\n---\nOffline text.\n";
        let setup = Setup::new(&[
            ("themes/brand/theme.json", theme),
            ("themes/brand/logo.svg", logo),
            ("layouts/memo.typ", layout),
            ("memo.md", doc),
        ]);
        fs::create_dir_all(setup.path("themes/brand/fonts")).expect("fonts");
        fs::write(setup.path("themes/brand/fonts/Brand.ttf"), font).expect("font");
        let run = setup.run(&["render", "memo.md"]);
        assert_eq!(run.code(), 0, "{}", run.stderr());
        let pdf = fs::read(setup.path("memo.pdf")).expect("pdf");
        assert!(pdf.starts_with(b"%PDF-"));
        // The logo is embedded as an image, the font file as a font.
        let text = String::from_utf8_lossy(&pdf);
        assert!(
            text.contains("/Image") || text.contains("/XObject"),
            "no logo in the PDF"
        );
        assert!(text.contains("Literata"), "no theme font in the PDF");
    }

    #[test]
    fn commands_that_do_not_render_never_load_the_compiler() {
        let setup = Setup::new(&[("offer.md", GOOD), ("broken.md", BROKEN)]);
        let forbid = |args: &[&str]| {
            Run(setup
                .command(args)
                .env("WISCH_TEST_FORBID_COMPILER", "1")
                .output()
                .expect("run"))
        };
        for args in [
            &[][..],
            &["validate", "offer.md"],
            &["fields", "invoice"],
            &["guide"],
            &["init", "--name", "Ann"],
        ] {
            let run = forbid(args);
            assert_eq!(run.code(), 0, "{args:?}: {}", run.stderr());
        }
        // A blocked render stops before loading it, too.
        let blocked = forbid(&["render", "broken.md"]);
        assert!(!blocked.stderr().contains("compiler was loaded"));
        // The hook works: a real render needs the compiler.
        let render = forbid(&["render", "offer.md"]);
        assert_eq!(render.code(), 1);
        assert!(render.stderr().contains("compiler was loaded"));
    }

    #[test]
    fn watch_renders_again_and_keeps_the_last_good_pdf() {
        let setup = Setup::new(&[("offer.md", GOOD)]);
        let mut child = setup
            .command(&["render", "offer.md", "--watch"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn");
        let pdf = setup.path("offer.pdf");
        let wait_for = |check: &dyn Fn() -> bool| {
            for _ in 0..100 {
                if check() {
                    return true;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            false
        };
        assert!(wait_for(&|| is_pdf(&pdf)), "first render");
        let first = fs::read(&pdf).expect("pdf");
        setup.write("offer.md", BROKEN);
        std::thread::sleep(std::time::Duration::from_millis(1500));
        assert_eq!(
            fs::read(&pdf).expect("pdf"),
            first,
            "a broken document keeps the last good PDF"
        );
        setup.write(
            "offer.md",
            &GOOD.replace(
                "Dear Sir or Madam",
                "Dear colleagues, this is a longer greeting",
            ),
        );
        assert!(
            wait_for(&|| fs::read(&pdf).is_ok_and(|b| b != first && b.starts_with(b"%PDF-"))),
            "render after the fix"
        );
        let _ = child.kill();
        let _ = child.wait();
    }

    #[cfg(unix)]
    #[test]
    fn a_read_only_folder_still_validates_and_renders_elsewhere() {
        use std::os::unix::fs::PermissionsExt;
        let setup = Setup::new(&[("offer.md", GOOD)]);
        let out = tempfile::tempdir().expect("out");
        let target = out.path().join("offer.pdf");
        let set_mode = |mode| {
            fs::set_permissions(setup.root.path(), fs::Permissions::from_mode(mode)).expect("chmod")
        };
        set_mode(0o555);
        let validate = setup.run(&["validate", "offer.md"]);
        let render = setup.run(&["render", "offer.md", "-o", &target.to_string_lossy()]);
        let init = setup.run(&["init", "--name", "Ann"]);
        set_mode(0o755);
        assert_eq!(validate.code(), 0, "{}", validate.stderr());
        assert_eq!(render.code(), 0, "{}", render.stderr());
        assert!(render.stderr().contains("The history could not be updated"));
        assert!(is_pdf(&target));
        assert_eq!(init.code(), 1);
        assert!(init.stderr().contains("Could not write"));
        assert_eq!(setup.files(), ["offer.md"]);
    }
}

mod fields_and_guide {
    use super::*;

    #[test]
    fn shows_a_layouts_fields() {
        let layout = "// ---\n// fields:\n//   title: { type: string, required: true, label: Title }\n//   items:\n//     type: list\n//     of:\n//       quantity: number\n// profile:\n//   name: { type: string, required: true }\n// ---\n";
        let setup = Setup::new(&[("layouts/tender.typ", layout)]);
        let run = setup.run(&["fields", "tender"]);
        assert_eq!(run.code(), 0, "{}", run.stderr());
        let out = run.stdout();
        assert!(out.starts_with("Document fields\n"), "{out}");
        assert!(
            out.contains("  title        string, required   Title\n"),
            "{out}"
        );
        assert!(out.contains("    quantity   number\n"), "{out}");
        assert!(
            out.contains("Profile fields\n  name         string, required\n"),
            "{out}"
        );
        let json = setup.run(&["fields", "tender", "--json"]).json();
        assert_eq!(json["value"]["fields"]["title"]["required"], true);
        let missing = setup.run(&["fields", "tendr"]);
        assert_eq!(missing.code(), 1);
        assert!(
            missing.stderr().contains("Did you mean 'tender'?"),
            "{}",
            missing.stderr()
        );
    }

    #[test]
    fn prints_the_format_guide() {
        let setup = Setup::new(&[]);
        let run = setup.run(&["guide"]);
        assert_eq!(run.code(), 0);
        // Run::stdout normalises line endings, so normalise the embedded guide too.
        assert_eq!(
            run.stdout(),
            wisch_core::agents::FORMAT_GUIDE.replace("\r\n", "\n")
        );
    }
}

/// The sample documents of the PDF comparison, rendered by the program.
/// scripts/compare-pdfs.mjs target/cli-samples then checks their text.
#[test]
fn renders_the_sample_documents_like_the_web_app() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let samples: Vec<Value> = serde_json::from_str(
        &fs::read_to_string(root.join("fixtures/core/samples.json")).expect("samples"),
    )
    .expect("JSON");
    let out = root.join("target/cli-samples");
    fs::create_dir_all(&out).expect("out");
    for sample in samples {
        let path = sample["path"].as_str().expect("path");
        let profile = serde_json::to_string(&sample["profile"]).expect("profile");
        let setup = Setup::new(&[
            ("profiles/daugt.json", &profile),
            (path, sample["source"].as_str().expect("source")),
        ]);
        let target = out.join(path.replace(".md", ".pdf"));
        let target_text = target.to_string_lossy();
        let mut command = setup.command(&["render", path, "--force", "--json", "-o", &target_text]);
        // The samples were recorded on 2026-12-21.
        let run = Run(command
            .env("SOURCE_DATE_EPOCH", "1797854400")
            .output()
            .expect("run"));
        assert_eq!(run.code(), 0, "{path}: {}", run.stderr());
        let pages = sample["pages"].as_array().map_or(0, Vec::len);
        assert_eq!(run.json()["value"]["pageCount"], pages, "{path}");
    }
}

mod versions {
    use super::*;

    const SOURCE: &str = "---\ntitle: Offer\nterm_months: 12\n---\nHello world.\n";
    const EDITED: &str = "---\ntitle: Offer\nterm_months: 24\n---\nHello again.\n";

    #[test]
    fn saves_numbered_versions_with_notes_and_prints_changelog_and_diff() {
        let setup = Setup::new(&[("offer.md", SOURCE)]);

        let empty = setup.run(&["versions", "offer.md"]);
        assert_eq!(empty.code(), 0, "{}", empty.stderr());
        assert!(empty.stdout().contains("No versions saved yet."));
        assert!(empty.stdout().contains("Next version: v1"));

        let first = setup.run(&["save-version", "offer.md", "--note", "First offer"]);
        assert_eq!(first.code(), 0, "{}", first.stderr());
        assert!(
            first.stdout().contains("Saved version v1"),
            "{}",
            first.stdout()
        );
        assert!(first.stdout().contains("Note: First offer"));

        setup.write("offer.md", EDITED);
        let second = setup.run(&[
            "save-version",
            "offer.md",
            "--name",
            "v2",
            "--note",
            "Longer term",
        ]);
        assert_eq!(second.code(), 0, "{}", second.stderr());
        assert!(second.stdout().contains("Saved version v2"));

        let list = setup.run(&["versions", "offer.md"]);
        assert_eq!(list.code(), 0, "{}", list.stderr());
        let out = list.stdout();
        assert!(out.contains("v1"), "{out}");
        assert!(out.contains("First offer"), "{out}");
        assert!(out.contains("v2"), "{out}");
        assert!(out.contains("Longer term"), "{out}");
        assert!(out.contains("Next version: v3"), "{out}");

        let json = setup.run(&["versions", "offer.md", "--json"]).json();
        assert_eq!(json["ok"], true);
        assert_eq!(json["value"]["suggestedName"], "v3");
        assert_eq!(json["value"]["versions"].as_array().unwrap().len(), 2);

        let changelog = setup.run(&["changelog", "offer.md"]);
        assert_eq!(changelog.code(), 0, "{}", changelog.stderr());
        let text = changelog.stdout();
        assert!(text.contains("# Changelog: offer.md"), "{text}");
        assert!(text.contains("## v1 ("), "{text}");
        assert!(text.contains("Note: First offer"), "{text}");
        assert!(text.contains("Initial version."), "{text}");
        assert!(text.contains("## v2 ("), "{text}");
        assert!(text.contains("Note: Longer term"), "{text}");
        assert!(text.contains("`term_months`: 12 -> 24"), "{text}");
        assert!(text.contains("Text: +"), "{text}");

        let diff = setup.run(&["diff", "offer.md", "v1", "v2"]);
        assert_eq!(diff.code(), 0, "{}", diff.stderr());
        assert!(diff.stdout().contains("term_months"), "{}", diff.stdout());
        assert!(diff.stdout().contains("12 -> 24"), "{}", diff.stdout());

        let current = setup.run(&["diff", "offer.md", "v1"]);
        assert_eq!(current.code(), 0, "{}", current.stderr());
        assert!(
            current.stdout().contains("v1 -> current"),
            "{}",
            current.stdout()
        );

        let restored = setup.run(&["restore", "offer.md", "v1"]);
        assert_eq!(restored.code(), 0, "{}", restored.stderr());
        assert!(
            restored.stdout().contains("Restored from v1"),
            "{}",
            restored.stdout()
        );
        assert_eq!(setup.read("offer.md"), SOURCE);

        let after = setup.run(&["versions", "offer.md", "--json"]).json();
        let versions = after["value"]["versions"].as_array().unwrap();
        assert_eq!(versions.len(), 3);
        assert!(
            versions[0]["name"]
                .as_str()
                .unwrap()
                .starts_with("Restored from")
        );
        assert_eq!(after["value"]["suggestedName"], "v4");
    }

    #[test]
    fn unknown_versions_fail_clearly_and_json_reports_errors() {
        let setup = Setup::new(&[("offer.md", SOURCE)]);
        let missing = setup.run(&["diff", "offer.md", "v1"]);
        assert_eq!(missing.code(), 1);
        assert!(
            missing.stderr().contains("No saved version named 'v1'"),
            "{}",
            missing.stderr()
        );

        let saved = setup.run(&["save-version", "offer.md", "--json"]).json();
        assert_eq!(saved["ok"], true);
        assert_eq!(saved["value"]["entry"]["name"], "v1");
        assert_eq!(saved["value"]["entry"]["kind"], "named");

        let bad = setup.run(&["save-version", "offer.md", "--name", "   "]);
        assert_eq!(bad.code(), 2);
        assert!(!bad.stderr().is_empty());
    }
}
