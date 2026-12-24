//! `wisch init`: ask for the basics and write them to the usual files: a
//! profile in `profiles/`, the workspace defaults in `wisch.json` and the
//! agents guide in `AGENTS.md`.
//!
//! Every question has an option (`--name`, `--address`, `--language`,
//! `--currency`, `--layout`), so scripts never wait for an answer. Without
//! a terminal nothing is asked: missing answers take their defaults, and
//! only the name is required. Existing files are never overwritten.
use super::Context;
use crate::cli::InitArgs;
use crate::failure::{Failure, Result};
use crate::workspace::{self, Workspace};
use filekit::{Expected, Storage};
use futures_lite::future::block_on;
use serde_json::{Map, Value, json};
use std::process::ExitCode;
use wisch_core::agents::{WriteAgentsMd, agents_md_content, write_agents_md};
use wisch_core::workspace::{Kind, WorkspaceIndex};

const BUILT_IN_LAYOUTS: [(&str, &str); 5] = [
    ("plain", "Text only"),
    ("letter", "Letterhead and address block"),
    ("proposal", "Cover page, sections and signatures"),
    ("agreement", "Numbered clauses and signatures"),
    ("invoice", "Items, totals and payment details"),
];

struct Answers {
    name: String,
    address: String,
    language: String,
    currency: String,
    layout: String,
}

/// What happened to one file.
enum Outcome {
    Created,
    Kept,
}

pub fn run(context: &Context, args: InitArgs) -> Result<ExitCode> {
    let workspace = context.open()?;
    let layouts = layout_choices(&workspace);
    let ask = context.terminal.interactive && !context.json;
    let answers = if ask {
        ask_questions(&args, &layouts)?
    } else {
        from_options(&args)?
    };
    check(&answers, &layouts)?;
    let mut written = Vec::new();
    let profile_id = profile_id(&answers.name);
    let profile_path = format!("profiles/{profile_id}.json");
    written.push((
        profile_path.clone(),
        create(&workspace, &profile_path, &profile_json(&answers))?,
    ));
    written.push((
        "wisch.json".to_owned(),
        create(
            &workspace,
            "wisch.json",
            &settings_json(&profile_id, &answers),
        )?,
    ));
    written.push(("AGENTS.md".to_owned(), agents_md(&workspace)?));
    report(context, &written, ask);
    Ok(ExitCode::SUCCESS)
}

/// The built-in layouts and the workspace's own.
fn layout_choices(workspace: &Workspace) -> Vec<(String, String)> {
    let mut choices: Vec<(String, String)> = BUILT_IN_LAYOUTS
        .iter()
        .map(|(id, about)| (id.to_string(), about.to_string()))
        .collect();
    let index = block_on(WorkspaceIndex::load(&workspace.folder));
    for entry in index.files().iter().filter(|e| e.kind == Kind::Layout) {
        if !choices.iter().any(|(id, _)| *id == entry.id) {
            choices.push((entry.id.clone(), format!("From {}", entry.path)));
        }
    }
    choices
}

fn from_options(args: &InitArgs) -> Result<Answers> {
    let name = args
        .name
        .clone()
        .filter(|n| !n.trim().is_empty())
        .ok_or_else(|| {
            Failure::usage("wisch init needs --name when it cannot ask.")
                .hint("For example: wisch init --name \"Daugt GmbH\" --language de-AT")
        })?;
    let language = args
        .language
        .clone()
        .unwrap_or_else(workspace::system_locale);
    Ok(Answers {
        name,
        address: args
            .address
            .clone()
            .unwrap_or_default()
            .replace("\\n", "\n"),
        currency: args
            .currency
            .clone()
            .unwrap_or_else(|| default_currency(&language).into()),
        language,
        layout: args.layout.clone().unwrap_or_else(|| "plain".into()),
    })
}

/// Ask only what the options did not answer.
fn ask_questions(args: &InitArgs, layouts: &[(String, String)]) -> Result<Answers> {
    let cancelled = |_| Failure::cancelled();
    cliclack::intro("Set up Wisch in this folder").map_err(cancelled)?;
    let name = match &args.name {
        Some(name) => name.clone(),
        None => cliclack::input("Your name, or your company's name")
            .placeholder("Daugt GmbH")
            .validate(|text: &String| {
                if text.trim().is_empty() {
                    Err("Please enter a name.")
                } else {
                    Ok(())
                }
            })
            .interact()
            .map_err(cancelled)?,
    };
    let address = match &args.address {
        Some(address) => address.replace("\\n", "\n"),
        None => cliclack::input("Address (Enter starts a new line; Esc, then Enter, finishes)")
            .placeholder("Hauptstrasse 1, 1010 Wien")
            .multiline()
            .required(false)
            .interact()
            .map_err(cancelled)?,
    };
    let language = match &args.language {
        Some(language) => language.clone(),
        None => cliclack::input("Language of your documents")
            .default_input(&workspace::system_locale())
            .validate(|tag: &String| {
                if numbers::valid_locale(tag) {
                    Ok(())
                } else {
                    Err("Use a tag such as en-GB or de-AT.")
                }
            })
            .interact()
            .map_err(cancelled)?,
    };
    let currency = match &args.currency {
        Some(currency) => currency.clone(),
        None => cliclack::input("Currency")
            .default_input(default_currency(&language))
            .validate(|code: &String| {
                if is_currency(code) {
                    Ok(())
                } else {
                    Err("Use a three-letter code such as EUR.")
                }
            })
            .interact::<String>()
            .map_err(cancelled)?
            .to_uppercase(),
    };
    let layout = match &args.layout {
        Some(layout) => layout.clone(),
        None => {
            let mut select = cliclack::select("Layout for new documents");
            for (id, about) in layouts {
                select = select.item(id.clone(), id, about);
            }
            select.interact().map_err(cancelled)?
        }
    };
    Ok(Answers {
        name,
        address,
        language,
        currency,
        layout,
    })
}

fn is_currency(code: &str) -> bool {
    code.len() == 3 && code.chars().all(|c| c.is_ascii_alphabetic())
}

/// Check option answers the way the prompts check typed ones.
fn check(answers: &Answers, layouts: &[(String, String)]) -> Result<()> {
    if !numbers::valid_locale(&answers.language) {
        return Err(
            Failure::usage(format!("{} is not a language tag.", answers.language))
                .hint("Use a tag such as en-GB or de-AT."),
        );
    }
    if !is_currency(&answers.currency) {
        return Err(
            Failure::usage(format!("{} is not a currency code.", answers.currency))
                .hint("Use a three-letter code such as EUR."),
        );
    }
    if !layouts.iter().any(|(id, _)| *id == answers.layout) {
        let names: Vec<&str> = layouts.iter().map(|(id, _)| id.as_str()).collect();
        return Err(
            Failure::usage(format!("There is no layout named {}.", answers.layout))
                .hint(format!("Pick one of: {}.", names.join(", "))),
        );
    }
    Ok(())
}

/// The currency most people with this language and region use.
fn default_currency(language: &str) -> &'static str {
    let region = language
        .rsplit(['-', '_'])
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    match region.as_str() {
        "CH" | "LI" => "CHF",
        "GB" => "GBP",
        "US" => "USD",
        "CA" => "CAD",
        "AU" => "AUD",
        "NZ" => "NZD",
        "JP" => "JPY",
        "SE" => "SEK",
        "NO" => "NOK",
        "DK" => "DKK",
        "PL" => "PLN",
        "CZ" => "CZK",
        "HU" => "HUF",
        _ => "EUR",
    }
}

/// `Daugt GmbH` → `daugt-gmbh`, `Jürgen Groß` → `juergen-gross`.
fn profile_id(name: &str) -> String {
    let mut id = String::new();
    for c in name.to_lowercase().chars() {
        match c {
            'a'..='z' | '0'..='9' => id.push(c),
            'ä' => id.push_str("ae"),
            'ö' => id.push_str("oe"),
            'ü' => id.push_str("ue"),
            'ß' => id.push_str("ss"),
            _ if !id.ends_with('-') => id.push('-'),
            _ => {}
        }
    }
    let id = id.trim_matches('-');
    if id.is_empty() {
        "me".into()
    } else {
        id.chars()
            .take(40)
            .collect::<String>()
            .trim_end_matches('-')
            .to_owned()
    }
}

fn profile_json(answers: &Answers) -> String {
    let mut profile = Map::new();
    profile.insert("name".into(), json!(answers.name.trim()));
    let address = answers.address.trim();
    if !address.is_empty() {
        profile.insert("address".into(), json!(address));
    }
    profile.insert("currency".into(), json!(answers.currency.to_uppercase()));
    pretty(&Value::Object(profile))
}

fn settings_json(profile_id: &str, answers: &Answers) -> String {
    pretty(&json!({"profile": profile_id, "layout": answers.layout, "locale": answers.language}))
}

fn pretty(value: &Value) -> String {
    format!(
        "{}\n",
        serde_json::to_string_pretty(value).unwrap_or_default()
    )
}

/// Write a new file; an existing one is kept as it is.
fn create(workspace: &Workspace, path: &str, text: &str) -> Result<Outcome> {
    match block_on(
        workspace
            .folder
            .write(path, text.as_bytes(), Expected::Absent),
    ) {
        Ok(_) => Ok(Outcome::Created),
        Err(filekit::Error::Conflict { .. }) => Ok(Outcome::Kept),
        Err(error) => Err(Failure::new(format!("Could not write {path}: {error}."))
            .hint("Check that the folder can be written.")),
    }
}

/// A user's own `AGENTS.md` is never touched; one Wisch wrote is refreshed.
fn agents_md(workspace: &Workspace) -> Result<Outcome> {
    match block_on(write_agents_md(&workspace.folder, &agents_md_content(None))) {
        WriteAgentsMd::Written | WriteAgentsMd::Updated => Ok(Outcome::Created),
        WriteAgentsMd::Unchanged | WriteAgentsMd::ExistsDifferent => Ok(Outcome::Kept),
        WriteAgentsMd::Failed(message) => Err(Failure::new(message)),
    }
}

fn report(context: &Context, written: &[(String, Outcome)], asked: bool) {
    if context.json {
        let files: Vec<Value> = written
            .iter()
            .map(|(path, outcome)| json!({"path": path, "created": matches!(outcome, Outcome::Created)}))
            .collect();
        context.print_json(&Ok(json!({"files": files})));
        return;
    }
    // In front of a person the results sit inside the prompt frame; piped,
    // they are plain lines for scripts.
    let framed = asked && context.terminal.stdout_decorated;
    let bar = if framed {
        format!("{}  ", crate::terminal::dim("|", false))
    } else {
        String::new()
    };
    for (path, outcome) in written {
        match outcome {
            Outcome::Created => println!("{bar}created  {path}"),
            Outcome::Kept => println!("{bar}kept     {path}  (it already exists)"),
        }
    }
    if asked {
        if framed {
            println!("{}", crate::terminal::dim("|", false));
        }
        let _ = cliclack::outro("Done. Write a document, then run wisch validate <file>.");
    }
}
