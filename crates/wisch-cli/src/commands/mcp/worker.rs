//! Typst has no interrupt hook. Compile an in-memory project in a disposable
//! process, without giving it a workspace or the client's stdout.
use crate::failure::{Failure, Result};
use crate::fonts;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::process::{ExitCode, Stdio};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;
use wisch_core::agent_commands::{Preview, RenderOutput, Renderer};
use wisch_core::pipeline::{Analysis, compose};
use wisch_core::render::Project;

const PROJECT_LIMIT: usize = 32 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Serialize, Deserialize)]
struct Job {
    today: String,
    preview: bool,
    main: String,
    body: String,
    files: BTreeMap<String, String>,
    fonts: Vec<String>,
}

type Reply = std::result::Result<(usize, Vec<String>), String>;

fn decode(data: String) -> std::result::Result<Vec<u8>, String> {
    STANDARD.decode(data).map_err(|e| e.to_string())
}

impl Job {
    fn compile(self) -> Reply {
        let project = Project {
            main: self.main,
            body: self.body,
            files: self
                .files
                .into_iter()
                .map(|(name, data)| Ok((name, decode(data)?)))
                .collect::<std::result::Result<_, String>>()?,
            fonts: self
                .fonts
                .into_iter()
                .map(decode)
                .collect::<std::result::Result<_, _>>()?,
        };
        let compiler = fonts::compiler().map_err(|e| e.message)?;
        if self.preview {
            let (count, pages) = compiler
                .preview(&project, &self.today)
                .map_err(|e| e.to_string())?;
            Ok((
                count,
                pages.iter().map(|page| STANDARD.encode(page)).collect(),
            ))
        } else {
            let pdf = compiler
                .compile(&project, &self.today)
                .map_err(|e| e.to_string())?;
            Ok((pdf.pages, Vec::new()))
        }
    }
}

/// Private child entry point. Its stdout goes to the null device, so even
/// a dependency calling println! cannot inject a protocol message.
pub fn run() -> Result<ExitCode> {
    let input = std::io::stdin().lock().take(PROJECT_LIMIT as u64);
    let job: Job = serde_json::from_reader(input).map_err(|e| Failure::new(e.to_string()))?;
    #[cfg(debug_assertions)]
    if let Some(marker) = std::env::var_os("WISCH_TEST_MARKER") {
        let _ = std::fs::File::create_new(marker);
        match std::env::var("WISCH_TEST_WORKER").as_deref() {
            Ok("noise") => println!("Warning: sweep gradients are not supported."),
            Ok("stall") => std::thread::sleep(TIMEOUT),
            _ => (),
        }
    }
    let reply = job.compile();
    let bytes = serde_json::to_vec(&reply).map_err(|e| Failure::new(e.to_string()))?;
    std::io::stderr()
        .lock()
        .write_all(&bytes)
        .map_err(|e| Failure::new(e.to_string()))?;
    Ok(ExitCode::SUCCESS)
}

async fn exchange(input: Vec<u8>) -> std::io::Result<Vec<u8>> {
    let mut child = Command::new(std::env::current_exe()?)
        .arg("mcp-render-worker")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| std::io::Error::other("Missing worker input"))?;
    stdin.write_all(&input).await?;
    drop(stdin);
    let mut output = Vec::new();
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| std::io::Error::other("Missing worker output"))?;
    stderr
        .take(super::MAX_RESULT as u64 + 1)
        .read_to_end(&mut output)
        .await?;
    if output.len() > super::MAX_RESULT {
        return Err(std::io::Error::other("Render result exceeds 4 MiB."));
    }
    if !child.wait().await?.success() {
        return Err(std::io::Error::other(
            "The render worker stopped unexpectedly.",
        ));
    }
    Ok(output)
}

pub struct Worker(pub CancellationToken);

impl Worker {
    fn execute(&self, analysis: &Analysis, today: &str, preview: bool) -> Reply {
        let project = compose(analysis);
        let job = Job {
            today: today.into(),
            preview,
            main: project.main,
            body: project.body,
            files: project
                .files
                .into_iter()
                .map(|(name, data)| (name, STANDARD.encode(data)))
                .collect(),
            fonts: project
                .fonts
                .into_iter()
                .map(|data| STANDARD.encode(data))
                .collect(),
        };
        let bytes = serde_json::to_vec(&job).map_err(|e| e.to_string())?;
        if bytes.len() > PROJECT_LIMIT {
            return Err("Render project exceeds 32 MiB.".into());
        }
        let output = tokio::runtime::Handle::current().block_on(async {
            tokio::select! {
                biased;
                _ = self.0.cancelled() => Err("Render cancelled.".to_owned()),
                _ = tokio::time::sleep(TIMEOUT) => Err("Render exceeded 30 seconds.".to_owned()),
                result = exchange(bytes) => result.map_err(|e|e.to_string()),
            }
        })?;
        serde_json::from_slice::<Reply>(&output)
            .map_err(|_| "Invalid render worker response.".to_owned())?
    }
}

impl Renderer for Worker {
    fn render(
        &self,
        analysis: &Analysis,
        today: &str,
    ) -> std::result::Result<RenderOutput, String> {
        // MCP checks exportability but never transfers the PDF out of the worker.
        let (page_count, _) = self.execute(analysis, today, false)?;
        Ok(RenderOutput {
            page_count,
            pdf: Vec::new(),
            pages: Vec::new(),
            warnings: Vec::new(),
        })
    }

    fn render_preview(
        &self,
        analysis: &Analysis,
        today: &str,
    ) -> std::result::Result<Preview, String> {
        let (page_count, pages) = self.execute(analysis, today, true)?;
        Ok(Preview {
            page_count,
            pages: pages
                .into_iter()
                .map(decode)
                .collect::<std::result::Result<_, _>>()?,
            warnings: Vec::new(),
        })
    }
}
