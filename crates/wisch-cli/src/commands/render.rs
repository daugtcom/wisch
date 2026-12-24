//! `wisch render <file>`: check the document, then create its PDF with the
//! same fonts and Typst version as the web app. Blocking problems stop the
//! export. With `--watch` it renders again after every change and keeps the
//! last good PDF while the document has a problem.
use super::Context;
use crate::cli::RenderArgs;
use crate::failure::{Failure, Result};
use crate::terminal::dim;
use crate::workspace::{self, Workspace};
use crate::{fonts, pdf_file, problems};
use filekit::{Event, Storage};
use futures_lite::future::block_on;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant};
use wisch_core::agent_commands::{Analyzed, Clock, Renderer, analyze_document};
use wisch_core::history::{Kind, Record, record_entry};
use wisch_core::render::Compiler;

/// How often `--watch` looks for changes.
const WATCH_INTERVAL: Duration = Duration::from_millis(400);

struct Job<'a> {
    context: &'a Context,
    workspace: Workspace,
    document: String,
    target: PathBuf,
    /// Built on the first render that passed its checks.
    compiler: Option<Compiler>,
}

pub fn run(context: &Context, args: &RenderArgs) -> Result<ExitCode> {
    let workspace = context.open()?;
    let document = workspace::document_path(&workspace, &args.file)?;
    let target = target_path(&workspace, &document, args.output.as_deref())?;
    pdf_file::check_target(&target, args.force)?;
    let mut job = Job {
        context,
        workspace,
        document,
        target,
        compiler: None,
    };
    let first = job.render_once();
    if !args.watch {
        return first.map(|()| ExitCode::SUCCESS);
    }
    if let Err(failure) = &first {
        failure.print();
    }
    job.watch()
}

/// `-o` from the current folder, or the document's path with `.pdf`.
fn target_path(workspace: &Workspace, document: &str, output: Option<&Path>) -> Result<PathBuf> {
    if let Some(output) = output {
        let current = std::env::current_dir().map_err(|e| Failure::new(e.to_string()))?;
        return Ok(current.join(output));
    }
    let Some(stem) = document.strip_suffix(".md") else {
        return Err(
            Failure::usage("Documents end in .md.").hint("Give the path of a Markdown document.")
        );
    };
    Ok(workspace.root.join(format!("{stem}.pdf")))
}

impl Job<'_> {
    fn render_once(&mut self) -> Result<()> {
        let started = Instant::now();
        let terminal = &self.context.terminal;
        let today = self.context.clock.today();
        let locale = workspace::system_locale();
        let analyzed = block_on(analyze_document(
            &self.workspace.folder,
            &self.document,
            &locale,
            &today,
        ))?;
        self.stop_on_problems(&analyzed)?;
        if self.compiler.is_none() {
            let spinner = terminal.spinner("Loading fonts");
            let compiler = fonts::compiler();
            if let Some(spinner) = spinner {
                spinner.clear();
            }
            self.compiler = Some(compiler?);
        }
        let Some(compiler) = &self.compiler else {
            return Err(Failure::new("The compiler could not be loaded."));
        };
        let spinner = terminal.spinner("Rendering");
        let output = compiler.render(&analyzed.analysis, &today);
        if let Some(spinner) = spinner {
            spinner.clear();
        }
        let output =
            output.map_err(|e| Failure::new(format!("Typst could not create the PDF: {e}")))?;
        pdf_file::write(&self.target, &output.pdf)?;
        self.record_export(&analyzed);
        self.report(output.page_count, started);
        Ok(())
    }

    /// Blocking problems are listed on stderr and nothing is written.
    fn stop_on_problems(&self, analyzed: &Analyzed) -> Result<()> {
        let analysis = &analyzed.analysis;
        let found =
            problems::from_diagnostics(&analysis.diagnostics, &self.document, &analyzed.source);
        if !found.is_empty() {
            eprint!("{}", problems::render(&found, true));
        }
        if analysis.can_export {
            return Ok(());
        }
        Err(Failure::new(format!(
            "{} has problems that block the PDF.",
            self.document
        ))
        .hint("Fix the errors above, then render again."))
    }

    /// The web app keeps an export entry in the history. A folder Wisch may
    /// not write to still gets its PDF, with a note.
    fn record_export(&self, analyzed: &Analyzed) {
        let record = Record::new(Kind::Export, self.context.clock.now());
        let recorded = block_on(record_entry(
            &self.workspace.folder,
            &self.document,
            &analyzed.source,
            &record,
        ));
        if let Err(error) = recorded {
            eprintln!(
                "{} The history could not be updated: {error}.",
                dim("note:", true)
            );
        }
    }

    fn report(&self, pages: usize, started: Instant) {
        if self.context.json {
            let value = json!({"path": self.target.display().to_string(), "pageCount": pages});
            self.context.print_json(&Ok(value));
            return;
        }
        println!("{}", workspace::shown(&self.target));
        if self.context.terminal.stderr_decorated {
            let elapsed = started.elapsed();
            let took = if elapsed.as_secs() == 0 {
                format!("{} ms", elapsed.as_millis())
            } else {
                format!("{:.1} s", elapsed.as_secs_f32())
            };
            let page_word = if pages == 1 { "page" } else { "pages" };
            eprintln!("{}", dim(&format!("{pages} {page_word} in {took}"), true));
        }
    }

    /// Poll the workspace and render again after each change, until stopped
    /// with Ctrl+C.
    fn watch(&mut self) -> Result<ExitCode> {
        let mut watch = block_on(self.workspace.folder.watch())?;
        if self.context.terminal.stderr_decorated {
            eprintln!(
                "{}",
                dim("Watching for changes. Press Ctrl+C to stop.", true)
            );
        }
        loop {
            std::thread::sleep(WATCH_INTERVAL);
            let events = block_on(watch.poll())?;
            let changed = events.iter().any(|event| self.matters(event));
            if changed && let Err(failure) = self.render_once() {
                failure.print();
            }
        }
    }

    /// Wisch's own history and the PDF itself do not trigger a render.
    fn matters(&self, event: &Event) -> bool {
        let path = match event {
            Event::Created { path, .. } | Event::Changed { path, .. } | Event::Deleted { path } => {
                path
            }
        };
        let own_pdf = self.workspace.root.join(path) == self.target;
        let temporary = path
            .rsplit('/')
            .next()
            .is_some_and(|name| name.ends_with(".tmp") && name.starts_with('.'));
        !path.starts_with(".wisch/") && !own_pdf && !temporary
    }
}
