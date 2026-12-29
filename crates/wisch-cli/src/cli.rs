//! The command line: commands, arguments and their help texts.
use clap::{Args, Parser, Subcommand};
use std::path::PathBuf;

#[derive(Parser, Debug)]
#[command(
    name = "wisch",
    version,
    about = "Check Markdown documents and create their PDFs.",
    disable_help_subcommand = false,
    after_help = "Run `wisch` alone for an overview."
)]
pub struct Cli {
    /// The workspace folder. Defaults to the current folder.
    #[arg(long, global = true, value_name = "DIR")]
    pub workspace: Option<PathBuf>,

    /// Print the result as JSON, in the shape the agent tools use.
    #[arg(long, global = true)]
    pub json: bool,

    #[command(subcommand)]
    pub command: Option<Command>,
}

#[derive(Subcommand, Debug)]
pub enum Command {
    /// Set up this folder: your details, language, currency and layout.
    Init(InitArgs),
    /// List the problems in a document and how to fix them.
    Validate {
        /// The document, such as bids/offer.md.
        file: PathBuf,
    },
    /// Create the PDF of a document.
    Render(RenderArgs),
    /// Show the fields a layout reads.
    Fields {
        /// A layout name, such as invoice.
        layout: String,
    },
    /// Print the format guide for writing documents and templates.
    Guide,
    /// Open this folder in your web browser, served from this computer.
    Ui(UiArgs),
    /// List the saved versions of a document.
    Versions {
        /// The document, such as bids/offer.md.
        file: PathBuf,
    },
    /// Save a version of a document with a name and optional note.
    SaveVersion(SaveVersionArgs),
    /// Print the generated changelog of a document's saved versions.
    Changelog {
        /// The document, such as bids/offer.md.
        file: PathBuf,
    },
    /// Compare a saved version with another version or the current document.
    Diff(DiffArgs),
    /// Restore a document from a saved version.
    Restore(RestoreArgs),
    /// Serve this folder to an MCP client over standard input and output.
    Mcp {
        /// Offer only tools that leave documents and history untouched.
        #[arg(long)]
        read_only: bool,
    },
    #[command(hide = true)]
    McpRenderWorker,
}

#[derive(Args, Debug)]
pub struct SaveVersionArgs {
    /// The document, such as bids/offer.md.
    pub file: PathBuf,
    /// Name for the version. Defaults to the next simple name (v1, v2, ...).
    #[arg(long)]
    pub name: Option<String>,
    /// Note describing what changed in this version.
    #[arg(long)]
    pub note: Option<String>,
}

#[derive(Args, Debug)]
pub struct DiffArgs {
    /// The document, such as bids/offer.md.
    pub file: PathBuf,
    /// Saved version id or name to compare from.
    pub from: String,
    /// Saved version id or name to compare with, or "current".
    pub to: Option<String>,
}

#[derive(Args, Debug)]
pub struct RestoreArgs {
    /// The document, such as bids/offer.md.
    pub file: PathBuf,
    /// Saved version id or name to restore.
    pub version: String,
}

#[derive(Args, Debug, Default)]
pub struct InitArgs {
    /// Your name or your company's name.
    #[arg(long)]
    pub name: Option<String>,
    /// Your postal address. Use \n for line breaks.
    #[arg(long)]
    pub address: Option<String>,
    /// The language of your documents, such as en-GB or de-AT.
    #[arg(long, value_name = "TAG")]
    pub language: Option<String>,
    /// Your usual currency, such as EUR.
    #[arg(long, value_name = "CODE")]
    pub currency: Option<String>,
    /// The layout new documents use, such as letter.
    #[arg(long)]
    pub layout: Option<String>,
}

#[derive(Args, Debug)]
pub struct UiArgs {
    /// A document to open, or the folder to work in. Defaults to the workspace.
    pub path: Option<PathBuf>,
    /// Only print the address; do not open a browser.
    #[arg(long)]
    pub no_open: bool,
    /// The port on 127.0.0.1. Defaults to a free one.
    #[arg(long, default_value_t = 0)]
    pub port: u16,
    /// Development only: serve the web app from this `npm run build:ui` folder.
    #[arg(long, value_name = "DIR", hide = true)]
    pub assets: Option<PathBuf>,
}

#[derive(Args, Debug)]
pub struct RenderArgs {
    /// The document, such as bids/offer.md.
    pub file: PathBuf,
    /// Where to write the PDF. Defaults to the document's name with .pdf.
    #[arg(short, long, value_name = "PDF")]
    pub output: Option<PathBuf>,
    /// Replace an existing PDF.
    #[arg(long)]
    pub force: bool,
    /// Render again whenever a file in the workspace changes.
    #[arg(long)]
    pub watch: bool,
}
