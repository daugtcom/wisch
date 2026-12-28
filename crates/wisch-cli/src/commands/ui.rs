//! `wisch ui`: the web app on this computer, working directly on a folder
//! through a storage API that only listens on 127.0.0.1.
mod api;
mod assets;
mod core_api;
mod handoff;
mod identity;
mod server;

use crate::cli::UiArgs;
use crate::commands::Context;
use crate::failure::{Failure, Result};
use crate::terminal::dim;
use crate::workspace::{self, Workspace};
use std::io::{self, Read};
use std::net::{Ipv4Addr, SocketAddr};
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

pub fn run(context: &Context, args: &UiArgs) -> Result<ExitCode> {
    let (workspace, document) = target(context, args.path.as_deref())?;
    let assets = assets::Assets::load(args.assets.as_deref())?;
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| Failure::new(format!("Could not start the server: {e}.")))?;
    runtime.block_on(serve(args, workspace, document, assets))?;
    Ok(ExitCode::SUCCESS)
}

/// The folder to serve and, if `path` names a file, the document in it.
fn target(context: &Context, path: Option<&Path>) -> Result<(Workspace, Option<String>)> {
    if let Some(dir) = path.filter(|p| p.is_dir()) {
        if context.workspace.is_some() {
            return Err(Failure::usage("Name the folder once: here or --workspace."));
        }
        return Ok((workspace::open(Some(dir))?, None));
    }
    let workspace = context.open()?;
    let Some(path) = path else {
        return Ok((workspace, None));
    };
    let document = workspace::document_path(&workspace, path)?;
    if !workspace.root.join(&document).is_file() {
        return Err(Failure::new(format!("Could not find {document}."))
            .hint("Check the path, or pick the folder with --workspace."));
    }
    Ok((workspace, Some(document)))
}

async fn serve(
    args: &UiArgs,
    workspace: Workspace,
    document: Option<String>,
    assets: assets::Assets,
) -> Result<()> {
    let failed = |e: io::Error| Failure::new(format!("Could not start the server: {e}."));
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, args.port)))
        .await
        .map_err(failed)?;
    let port = listener.local_addr().map_err(failed)?.port();
    let keys = server::Keys {
        bootstrap: new_token()?,
        session: new_token()?,
        folder: folder_name(&workspace)?,
    };
    let url = address(port, &keys.bootstrap, document.as_deref());
    let root = workspace.root.display().to_string();
    let handoff = Arc::new(Mutex::new(None));
    let page = if args.no_open {
        None
    } else {
        hand_over(&handoff, port, &url)
    };
    let server = server::Server::new(port, keys, workspace.folder, assets, handoff.clone());
    println!("{url}");
    eprintln!("{}", dim(&format!("Serving {root}"), true));
    eprintln!("{}", dim("Press Ctrl+C to stop.", true));
    let stops_with_input = input_can_end();
    // In this order: connections and Ctrl+C are being handled before the
    // browser opener runs, which may take as long as the browser does.
    tokio::select! {
        biased;
        () = server.accept(listener) => (),
        _ = tokio::signal::ctrl_c() => (),
        () = input_closed(), if stops_with_input => (),
        () = open_in_background(page.clone().unwrap_or_default()), if page.is_some() => (),
    }
    handoff
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    Ok(())
}

/// The folder's identity, or one for this run only where there is none.
fn folder_name(workspace: &Workspace) -> Result<String> {
    let id = workspace.folder.root_id()?;
    match identity::of(&workspace.root, &id) {
        Some(name) => Ok(name),
        None => {
            eprintln!(
                "This file system cannot tell folders apart: unsaved drafts are not kept \
                 for a later run."
            );
            new_token()
        }
    }
}

/// Write the page the browser is opened with, and return its `file:` address.
/// Without one no browser is opened: the token never goes into arguments.
fn hand_over(slot: &server::HandoffSlot, port: u16, url: &str) -> Option<String> {
    let written = workspace::state_dir().and_then(|dir| {
        handoff::Handoff::write(&dir, port, url)
            .map_err(|e| Failure::new(format!("Could not write in {}: {e}.", dir.display())))
    });
    match written {
        Ok(page) => {
            let address = page.url();
            *slot.lock().unwrap_or_else(PoisonError::into_inner) = Some(page);
            Some(address)
        }
        Err(failure) => {
            failure.print();
            None
        }
    }
}

/// Whether the end of standard input says to stop: a terminal, or a pipe from
/// the program that started this one. `/dev/null`, as a desktop entry or a
/// detached start gives, has ended before anything began.
#[cfg(unix)]
fn input_can_end() -> bool {
    use std::io::IsTerminal;
    use std::os::fd::AsFd;
    use std::os::unix::fs::FileTypeExt;
    let input = io::stdin();
    let kind = input
        .as_fd()
        .try_clone_to_owned()
        .and_then(|handle| std::fs::File::from(handle).metadata());
    input.is_terminal()
        || kind.is_ok_and(|meta| meta.file_type().is_fifo() || meta.file_type().is_socket())
}

#[cfg(not(unix))]
fn input_can_end() -> bool {
    true
}

/// Resolves when standard input ends. A plain thread, so that a read that is
/// still waiting never holds up the exit after Ctrl+C.
async fn input_closed() {
    let (send, receive) = oneshot::channel();
    std::thread::spawn(move || {
        let mut buffer = [0; 256];
        let mut input = io::stdin().lock();
        while matches!(input.read(&mut buffer), Ok(n) if n > 0) {}
        let _ = send.send(());
    });
    let _ = receive.await;
}

/// Opens the browser on its own thread and never resolves.
async fn open_in_background(page: String) {
    std::thread::spawn(move || {
        if open_browser(&page).is_err() {
            eprintln!("Could not open a browser. Open the address above yourself.");
        }
    });
    std::future::pending().await
}

fn new_token() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)
        .map_err(|e| Failure::new(format!("Could not create a random token: {e}.")))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// The page to open. The token is in the fragment, which browsers never send,
/// and works once.
fn address(port: u16, token: &str, document: Option<&str>) -> String {
    let query = document.map_or_else(String::new, |doc| {
        let mut query = form_urlencoded::Serializer::for_suffix(String::from("?"), 1);
        query.append_pair("doc", doc);
        query.finish()
    });
    format!("http://127.0.0.1:{port}/edit{query}#token={token}")
}

fn open_browser(url: &str) -> io::Result<()> {
    let mut command = if cfg!(target_os = "macos") {
        Command::new("open")
    } else if cfg!(windows) {
        let mut command = Command::new("rundll32");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else {
        Command::new("xdg-open")
    };
    // A browser started by the opener must not get the Ctrl+C meant for wisch.
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let status = command
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| io::Error::other("the browser did not open"))
}
