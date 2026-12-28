//! The agent tools for the main thread. The caller owns all file access and
//! runs the planned writes; rendering stays in JavaScript because this module
//! has no Typst engine. See `src/core-wasm/agent-commands.ts`.
use crate::agent_commands::{self, AgentCommands, Clock};
use crate::history::Timestamp;
use crate::planned::Tags;
use crate::storage::Storage;
use crate::wasm::plan;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

fn parse(input: &str) -> Value {
    serde_json::from_str(input).expect("input is JSON")
}

struct WasmClock {
    now: Timestamp,
    today: String,
}

impl Clock for WasmClock {
    fn now(&self) -> Timestamp {
        self.now
    }

    fn today(&self) -> String {
        self.today.clone()
    }
}

/// `{name, description, inputSchema, outputSchema}` for every tool.
#[wasm_bindgen(js_name = agentToolSchemas)]
pub fn tool_schemas() -> String {
    agent_commands::tool_schemas().to_string()
}

/// Replace the synthetic tag a planned write returned with a reference the
/// caller resolves after running the actions.
fn encode_agent_result(mut result: Value, tags: &Tags) -> Value {
    if result["ok"] == true
        && let Some(tag) = result["value"]["versionTag"].as_str()
    {
        result["value"]["versionTag"] = plan::expect_json(&tags.expr(tag));
    }
    result
}

/// Run one of the twelve tools against supplied `entries` and `files`.
/// `options` is JSON `{browserLocale, now, today}`, where `now` is an ISO
/// timestamp and `today` a local `YYYY-MM-DD` date. Returns `{need}` or
/// `{actions, result}`; `render_preview` and `prepare_export` need the
/// renderer and are orchestrated by the JavaScript facade instead.
#[wasm_bindgen(js_name = agentCommand)]
pub fn agent_command(name: &str, input: &str, options: &str, entries: &str, files: &str) -> String {
    let input = parse(input);
    let options = parse(options);
    let name = name.to_owned();
    let browser_locale = options["browserLocale"].as_str().unwrap_or("en").to_owned();
    let clock = WasmClock {
        now: options["now"]
            .as_str()
            .and_then(Timestamp::parse_iso)
            .unwrap_or(Timestamp(0)),
        today: options["today"].as_str().unwrap_or_default().to_owned(),
    };
    // `write_file` checks the expected version tag in storage without
    // reading first; the planned storage has to know the file to report the
    // current tag on a mismatch.
    let target = if name == "write_file" {
        input
            .as_object()
            .and_then(|map| agent_commands::input::writable_path(map).ok())
    } else {
        None
    };
    plan::run_with_entries(
        files,
        entries,
        async move |storage| {
            if let Some(path) = target.as_deref() {
                let _ = Storage::read(storage, path).await;
            }
            let commands = AgentCommands {
                storage,
                clock: &clock,
                renderer: None,
                browser_locale,
            };
            commands.call(&name, &input).await
        },
        encode_agent_result,
    )
}

/// Validate and normalize a document path, as `normalizeDocumentPath` does.
/// The input is a JSON value (normally a string).
#[wasm_bindgen(js_name = agentDocumentPath)]
pub fn document_path(input: &str) -> String {
    let value = parse(input);
    match agent_commands::input::document_path_value(&value) {
        Ok(path) => json!({"ok": true, "value": path}).to_string(),
        Err(error) => json!({"ok": false, "error": error.to_json()}).to_string(),
    }
}

fn analysis_value(
    path: &str,
    source: &str,
    version_tag: Option<&str>,
    analysis: &crate::pipeline::Analysis,
) -> Value {
    let data = crate::document::parse(source, path)["data"].clone();
    let profile_id = analysis.settings["profile"].as_str();
    let profile = analysis
        .profile
        .as_ref()
        .zip(profile_id)
        .map(|(data, id)| json!({"id": id, "data": data}));
    let blocking: Vec<Value> = analysis
        .diagnostics
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter(|d| crate::diagnostics::blocking(d))
        .cloned()
        .collect();
    json!({
        "path": path,
        "source": source,
        "versionTag": version_tag,
        "data": data,
        "computed": analysis.computed,
        "body": analysis.body,
        "bodyStartLine": analysis.body_start,
        "markdown": analysis.markdown,
        "typst": analysis.typst,
        "lineMap": analysis.line_map,
        "settings": analysis.settings,
        "profile": profile,
        "theme": {
            "id": analysis.theme_id,
            "theme": analysis.theme,
            "source": Value::Null,
        },
        "layout": {
            "id": analysis.settings["layout"],
            "source": analysis.layout_source,
            "declaration": analysis.declaration,
        },
        "assets": analysis.assets.to_json(),
        "diagnostics": analysis.diagnostics,
        "canExport": analysis.can_export,
        "blocking": blocking,
    })
}

/// Check a stored document (`options.source` absent) or unsaved source
/// (`options.source` present). `options` is JSON
/// `{path, source?, versionTag?, browserLocale, today}`. Returns `{need}` or
/// `{actions, result}` where `result` is `{ok, value}` or `{ok: false, error}`.
#[wasm_bindgen(js_name = agentAnalyze)]
pub fn agent_analyze(options: &str, entries: &str, files: &str) -> String {
    let options = parse(options);
    let path = match agent_commands::input::document_path_value(
        options.get("path").unwrap_or(&Value::Null),
    ) {
        Ok(path) => path,
        Err(error) => {
            return json!({
                "actions": [],
                "result": {"ok": false, "error": error.to_json()},
            })
            .to_string();
        }
    };
    let browser_locale = options["browserLocale"].as_str().unwrap_or("en").to_owned();
    let today = options["today"].as_str().unwrap_or_default().to_owned();
    let version_tag = options["versionTag"].as_str().map(str::to_owned);
    if let Some(source) = options["source"].as_str().map(str::to_owned) {
        let path_for_op = path.clone();
        let source_for_op = source.clone();
        let locale_for_op = browser_locale.clone();
        let today_for_op = today.clone();
        plan::run_with_entries(
            files,
            entries,
            async move |storage| {
                agent_commands::analyze_source(
                    storage,
                    &path_for_op,
                    &source_for_op,
                    &locale_for_op,
                    &today_for_op,
                )
                .await
            },
            move |result, _| match result {
                Ok(analysis) => json!({
                    "ok": true,
                    "value": analysis_value(&path, &source, version_tag.as_deref(), &analysis),
                }),
                Err(error) => json!({"ok": false, "error": error.to_json()}),
            },
        )
    } else {
        plan::run_with_entries(
            files,
            entries,
            async move |storage| {
                agent_commands::analyze_document(storage, &path, &browser_locale, &today).await
            },
            |result, _| match result {
                Ok(analyzed) => json!({
                    "ok": true,
                    "value": analysis_value(
                        &analyzed.analysis.path,
                        &analyzed.source,
                        Some(&analyzed.tag),
                        &analyzed.analysis,
                    ),
                }),
                Err(error) => json!({"ok": false, "error": error.to_json()}),
            },
        )
    }
}
