//! Drive the same line-delimited stdio connection that an MCP client uses.
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};
use tempfile::TempDir;
use wisch_core::agent_commands::{tool_schemas, version_tool_schemas};

fn all_schemas() -> Vec<Value> {
    let mut schemas = tool_schemas().as_array().unwrap().clone();
    schemas.extend(version_tool_schemas().as_array().unwrap().clone());
    schemas
}

struct Client {
    child: Child,
    lines: Receiver<String>,
    id: usize,
    root: TempDir,
    _state: TempDir,
}

impl Client {
    fn start(read_only: bool, forbid_compiler: bool) -> Self {
        Self::with_worker(read_only, forbid_compiler, "")
    }

    fn with_worker(read_only: bool, forbid_compiler: bool, mode: &str) -> Self {
        let root = tempfile::tempdir().unwrap();
        let state = tempfile::tempdir().unwrap();
        let mut command = Command::new(env!("CARGO_BIN_EXE_wisch"));
        command
            .arg("mcp")
            .env("WISCH_TEST_WORKER", mode)
            .env("WISCH_TEST_MARKER", state.path().join("started"))
            .current_dir(root.path())
            .env("HOME", state.path())
            .env("LOCALAPPDATA", state.path())
            .env("XDG_STATE_HOME", state.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped());
        if read_only {
            command
                .current_dir(state.path())
                .arg("--workspace")
                .arg(root.path())
                .arg("--read-only");
        }
        if forbid_compiler {
            command.env("WISCH_TEST_FORBID_COMPILER", "1");
        }
        let mut child = command.spawn().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (sender, lines) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                if sender.send(line.unwrap()).is_err() {
                    break;
                }
            }
        });
        Self {
            child,
            lines,
            id: 0,
            root,
            _state: state,
        }
    }

    fn send(&mut self, message: Value) {
        writeln!(self.child.stdin.as_mut().unwrap(), "{message}").unwrap();
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        self.send(json!({"jsonrpc":"2.0","id":self.id,"method":method,"params":params}));
        let line = self.lines.recv_timeout(Duration::from_secs(30)).unwrap();
        let response: Value = serde_json::from_str(&line).expect("only JSON on stdout");
        assert_eq!(response["jsonrpc"], "2.0");
        assert_eq!(response["id"], self.id, "{response}");
        response
    }

    fn initialize(&mut self) {
        let reply = self.request(
            "initialize",
            json!({
                "protocolVersion":"2025-11-25","capabilities":{},
                "clientInfo":{"name":"test","version":"1"}
            }),
        );
        assert_eq!(reply["result"]["protocolVersion"], "2025-11-25", "{reply}");
        assert!(reply["result"]["capabilities"]["tools"].is_object());
        self.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}));
    }

    fn call(&mut self, name: &str, args: Value) -> Value {
        let reply = self.request("tools/call", json!({"name":name,"arguments":args}));
        let result = &reply["result"];
        let output = &result["structuredContent"];
        assert_eq!(result["isError"], output["ok"] == false, "{reply}");
        assert_eq!(result["content"][0]["text"], output.to_string());
        result.clone()
    }

    fn ok(&mut self, name: &str, args: Value) -> Value {
        let reply = self.call(name, args);
        assert_eq!(reply["isError"], false, "{reply}");
        reply["structuredContent"]["value"].clone()
    }

    fn close(mut self) {
        drop(self.child.stdin.take());
        let start = Instant::now();
        let status: Result<String, mpsc::RecvTimeoutError> = loop {
            let Some(remaining) = Duration::from_secs(5).checked_sub(start.elapsed()) else {
                let _ = self.child.kill();
                panic!("expected clean EOF within five seconds");
            };
            match self.lines.recv_timeout(remaining) {
                // A final response can race with EOF, especially on Windows.
                Ok(_) => continue,
                Err(status) => break Err(status),
            }
        };
        if !matches!(status, Err(mpsc::RecvTimeoutError::Disconnected)) {
            let _ = self.child.kill();
            panic!("expected clean EOF, got {status:?}");
        }
        assert!(self.child.wait().unwrap().success());
    }
}

#[test]
fn history_failure_does_not_publish_a_document() {
    let mut c = Client::start(false, false);
    c.initialize();
    std::fs::write(c.root.path().join(".wisch"), "not a directory").unwrap();
    let result = c.call(
        "write_document",
        json!({"path":"a.md","baseVersionTag":null,"content":"first"}),
    );
    assert_eq!(result["isError"], true);
    assert!(!c.root.path().join("a.md").exists());
    std::fs::remove_file(c.root.path().join(".wisch")).unwrap();
    c.ok(
        "write_document",
        json!({"path":"a.md","baseVersionTag":null,"content":"first"}),
    );
    let path = c.root.path().join("a.md");
    // A new source forces another history entry instead of deduplication.
    std::fs::write(&path, "outside edit").unwrap();
    let doc = c.ok("read_file", json!({"path":"a.md"}));
    let history = c.root.path().join(".wisch/history");
    let index: Value =
        serde_json::from_slice(&std::fs::read(history.join("index.json")).unwrap()).unwrap();
    let folder = history.join(index["a.md"].as_str().unwrap());
    let manifest = folder.join("entries.json");
    let before = std::fs::read(&manifest).unwrap();
    let original = std::fs::metadata(&path).unwrap().permissions();
    let mut locked = original.clone();
    locked.set_readonly(true);
    std::fs::set_permissions(&path, locked).unwrap();
    let edit = c.call(
        "write_document",
        json!({"path":"a.md","baseVersionTag":doc["versionTag"],"content":"second"}),
    );
    std::fs::set_permissions(&path, original).unwrap();
    assert_eq!(edit["isError"], true);
    assert_eq!(std::fs::read_to_string(path).unwrap(), "outside edit");
    assert_eq!(std::fs::read(manifest).unwrap(), before);
    assert_eq!(std::fs::read_dir(folder).unwrap().count(), 2);
    c.close();
}

#[test]
fn rejects_unknown_keys_before_dispatch() {
    let mut c = Client::start(false, false);
    c.initialize();
    for schema in &all_schemas() {
        let name = schema["name"].as_str().unwrap();
        let result = c.call(name, json!({"unexpected":1}));
        assert_eq!(
            result["structuredContent"]["error"]["code"], "invalid-input",
            "{name}"
        );
        assert!(
            result["structuredContent"]["error"]["message"]
                .as_str()
                .unwrap()
                .contains("unexpected")
        );
    }
    c.close();
}

#[test]
#[cfg(debug_assertions)]
fn preview_describes_image_blocks_and_keeps_renderer_noise_off_stdout() {
    let mut c = Client::with_worker(false, false, "noise");
    c.initialize();
    std::fs::write(c.root.path().join("a.md"), "Hello").unwrap();
    let result = c.call("render_preview", json!({"path":"a.md"}));
    assert!(c._state.path().join("started").exists());
    assert!(result["structuredContent"]["value"].get("pages").is_none());
    assert_eq!(result["content"][1]["type"], "image");
    let list = c.request("tools/list", json!({}));
    let tool = list["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "render_preview")
        .unwrap();
    assert!(
        tool["description"]
            .as_str()
            .unwrap()
            .contains("image blocks")
    );
    assert!(!tool["outputSchema"].to_string().contains("\"pages\""));
    c.close();
}

#[test]
fn binary_and_oversized_text_are_not_returned() {
    let mut c = Client::start(false, false);
    c.initialize();
    for (name, data) in [
        ("a.pdf", b"%PDF-1.7".to_vec()),
        ("bad.md", vec![0xff, 0]),
        ("data.bin", vec![1, 2, 3]),
        ("large.md", vec![b'a'; 1_048_577]),
    ] {
        std::fs::write(c.root.path().join(name), data).unwrap();
        let reply = c.call("read_file", json!({"path":name}));
        assert_eq!(reply["isError"], true, "{name}");
    }
    c.close();
}

#[test]
fn bounded_response_for_highly_escaped_text() {
    let mut c = Client::start(false, false);
    c.initialize();
    std::fs::write(c.root.path().join("large.md"), vec![b'"'; 900_000]).unwrap();
    let reply = c.call("read_file", json!({"path":"large.md"}));
    assert!(reply.to_string().len() < 4 * 1024 * 1024);
    assert_eq!(reply["isError"], true);
    c.close();
}

#[test]
#[cfg(debug_assertions)]
fn cancellation_skips_a_queued_write_and_eof_stops_a_stuck_render() {
    let mut c = Client::with_worker(false, false, "stall");
    c.initialize();
    std::fs::write(c.root.path().join("a.md"), "Hello").unwrap();
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"render_preview","arguments":{"path":"a.md"}}}));
    let start = Instant::now();
    while !c._state.path().join("started").exists() {
        assert!(
            start.elapsed() < Duration::from_secs(5),
            "render did not enter isolated worker"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    c.send(json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"write_document","arguments":{"path":"no.md","baseVersionTag":null,"content":"no"}}}));
    for id in [3, 2] {
        c.send(
            json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":id}}),
        );
    }
    c.send(json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"list_workspace","arguments":{}}}));
    loop {
        let line = c.lines.recv_timeout(Duration::from_secs(5)).unwrap();
        let reply: Value = serde_json::from_str(&line).unwrap();
        if reply["id"] == 4 {
            break;
        }
    }
    assert!(!c.root.path().join("no.md").exists());
    std::fs::remove_file(c._state.path().join("started")).unwrap();
    c.send(json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"render_preview","arguments":{"path":"a.md"}}}));
    let start = Instant::now();
    while !c._state.path().join("started").exists() {
        assert!(start.elapsed() < Duration::from_secs(5));
        std::thread::sleep(Duration::from_millis(10));
    }
    c.close();
}

#[test]
fn fast_start_without_compiler_and_clean_eof() {
    // macOS checks the newly linked, unstripped debug executable on first
    // launch. Keep that cost out of the debug test; time release builds cold.
    #[cfg(all(target_os = "macos", debug_assertions))]
    assert!(
        Command::new(env!("CARGO_BIN_EXE_wisch"))
            .arg("--version")
            .output()
            .unwrap()
            .status
            .success()
    );
    let start = Instant::now();
    let mut client = Client::start(false, true);
    client.initialize();
    assert!(
        start.elapsed() < Duration::from_secs(1),
        "{:?}",
        start.elapsed()
    );
    assert_eq!(client.ok("list_workspace", json!({}))["files"], json!([]));
    std::fs::write(client.root.path().join("a.md"), "Hello").unwrap();
    let failed = client.call("render_preview", json!({"path":"a.md"}));
    assert_eq!(
        failed["structuredContent"]["error"]["code"],
        "render-failed"
    );
    assert!(client.request("ping", json!({}))["result"].is_object());
    client.close();
}

#[test]
fn current_protocol_can_list_without_initialize() {
    let mut client = Client::start(false, true);
    let reply = client.request(
        "tools/list",
        json!({"_meta":{
            "io.modelcontextprotocol/protocolVersion":"2026-07-28",
            "io.modelcontextprotocol/clientInfo":{"name":"test","version":"1"},
            "io.modelcontextprotocol/clientCapabilities":{}
        }}),
    );
    assert_eq!(
        reply["result"]["tools"].as_array().map(Vec::len),
        Some(16),
        "{reply}"
    );
    client.close();
}

#[test]
fn all_tools_and_recovery_from_bad_calls() {
    let mut c = Client::start(false, false);
    c.initialize();
    let list = c.request("tools/list", json!({}));
    let tools = list["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 16);
    for (tool, schema) in tools.iter().zip(all_schemas().iter()) {
        assert_eq!(tool["name"], schema["name"]);
        assert_eq!(tool["inputSchema"], schema["inputSchema"]);
        assert_eq!(tool["outputSchema"]["type"], "object");
    }
    let bad = c.request("tools/call", json!({"name":"mark_as_sent","arguments":{}}));
    assert!(bad["error"].is_object());
    for (args, code) in [
        (json!({"path":42}), "invalid-input"),
        (json!({"path":"../a.md"}), "invalid-path"),
    ] {
        assert_eq!(
            c.call("read_file", args)["structuredContent"]["error"]["code"],
            code
        );
    }
    c.ok(
        "write_file",
        json!({"path":"wisch.json","baseVersionTag":null,"content":"{}"}),
    );
    c.ok("get_layout_fields", json!({"layout":"invoice"}));
    let doc = json!({"path":"a.md"});
    let first = c.ok(
        "create_document",
        json!({"path":"a.md","baseVersionTag":null,"title":"Test"}),
    );
    let edit = json!({"path":"a.md","baseVersionTag":first["versionTag"],"field":"title","value":"Letter"});
    let second = c.ok("set_field", edit.clone());
    let stale = c.call("set_field", edit);
    let error = &stale["structuredContent"]["error"];
    assert_eq!(error["code"], "stale");
    assert_eq!(error["currentVersionTag"], second["versionTag"]);
    let third = c.ok(
        "write_document",
        json!({"path":"a.md","baseVersionTag":second["versionTag"],"content":"Hello\n"}),
    );
    let last = c.ok(
        "replace_text",
        json!({"path":"a.md","baseVersionTag":third["versionTag"],"find":"Hello","replace":"Bye"}),
    );
    assert_eq!(c.ok("read_file", doc.clone())["content"], "Bye\n");
    assert_eq!(
        c.ok("list_workspace", json!({}))["files"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let v1 = c.ok(
        "save_version",
        json!({"path":"a.md","baseVersionTag":last["versionTag"],"note":"First draft"}),
    );
    assert_eq!(v1["entry"]["name"], "v1");
    assert_eq!(v1["entry"]["note"], "First draft");
    let listed = c.ok("list_versions", json!({"path":"a.md"}));
    assert_eq!(listed["suggestedName"], "v2");
    assert_eq!(listed["versions"].as_array().unwrap().len(), 1);
    let second = c.ok(
        "write_document",
        json!({"path":"a.md","baseVersionTag":last["versionTag"],"content":"---\ntitle: Offer\n---\nHello again\n"}),
    );
    let v2 = c.ok(
        "save_version",
        json!({"path":"a.md","baseVersionTag":second["versionTag"],"name":"v2","note":"Second draft"}),
    );
    assert_eq!(v2["entry"]["name"], "v2");
    let changelog = c.ok("get_changelog", json!({"path":"a.md"}));
    let markdown = changelog["markdown"].as_str().unwrap();
    assert!(markdown.contains("## v1 ("), "{markdown}");
    assert!(markdown.contains("Note: First draft"), "{markdown}");
    assert!(markdown.contains("## v2 ("), "{markdown}");
    assert!(markdown.contains("Note: Second draft"), "{markdown}");
    assert!(markdown.contains("`title` added"), "{markdown}");
    assert!(markdown.contains("Text: +"), "{markdown}");
    let compared = c.ok("compare_versions", json!({"path":"a.md","from":"v1"}));
    assert_eq!(compared["to"], "current");
    assert!(
        compared["fields"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["path"] == "title")
    );
    let restored = c.ok(
        "restore_version",
        json!({"path":"a.md","baseVersionTag":second["versionTag"],"version":"v1"}),
    );
    assert!(
        restored["entry"]["name"]
            .as_str()
            .unwrap()
            .starts_with("Restored from")
    );
    assert_eq!(c.ok("read_file", doc.clone())["content"], "Bye\n");
    assert_eq!(c.ok("validate", doc.clone())["canExport"], true);
    let preview = c.call("render_preview", doc.clone());
    assert_eq!(preview["content"][1]["mimeType"], "image/jpeg", "{preview}");
    assert!(
        preview["content"][1]["data"]
            .as_str()
            .unwrap()
            .starts_with("/9j/")
    );
    assert!(
        !preview["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("/9j/")
    );
    let export = c.ok("prepare_export", doc);
    assert_eq!(export["pageCount"], 1);
    assert!(export["pdf"].as_str().unwrap().contains("wisch render"));
    assert!(!export.to_string().contains("JVBER"));
    c.close();
}

#[test]
fn read_only_hides_and_refuses_every_write_including_history() {
    let mut c = Client::start(true, false);
    std::fs::write(c.root.path().join("a.md"), "Hello").unwrap();
    c.initialize();
    let list = c.request("tools/list", json!({}));
    let tools = list["result"]["tools"].as_array().unwrap();
    assert_eq!(tools.len(), 8);
    for name in [
        "write_file",
        "create_document",
        "write_document",
        "set_field",
        "replace_text",
        "save_version",
        "prepare_export",
        "restore_version",
    ] {
        assert!(!tools.iter().any(|t| t["name"] == name));
        let reply = c.request(
            "tools/call",
            json!({"name":name,"arguments":{"path":"a.md"}}),
        );
        assert!(reply["error"].is_object(), "{reply}");
    }
    assert_eq!(
        c.ok("read_file", json!({"path":"a.md"}))["content"],
        "Hello"
    );
    assert!(!c.root.path().join(".wisch").exists());
    c.close();
}
