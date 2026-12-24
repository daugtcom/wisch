//! Drive the same line-delimited stdio connection that an MCP client uses.
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};
use tempfile::TempDir;
use wisch_core::agent_commands::tool_schemas;

struct Client {
    child: Child,
    lines: Receiver<String>,
    id: usize,
    root: TempDir,
    _state: TempDir,
}

impl Client {
    fn start(read_only: bool, forbid_compiler: bool) -> Self {
        let root = tempfile::tempdir().unwrap();
        let state = tempfile::tempdir().unwrap();
        let mut command = Command::new(env!("CARGO_BIN_EXE_wisch"));
        command
            .arg("mcp")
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
        let status = self.lines.recv_timeout(Duration::from_secs(5));
        if !matches!(status, Err(mpsc::RecvTimeoutError::Disconnected)) {
            let _ = self.child.kill();
            panic!("expected clean EOF, got {status:?}");
        }
        assert!(self.child.wait().unwrap().success());
    }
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
        Some(12),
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
    assert_eq!(tools.len(), 12);
    for (tool, schema) in tools.iter().zip(tool_schemas().as_array().unwrap()) {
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
    c.ok(
        "save_version",
        json!({"path":"a.md","baseVersionTag":last["versionTag"],"name":"Draft"}),
    );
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
    assert_eq!(tools.len(), 5);
    for name in [
        "write_file",
        "create_document",
        "write_document",
        "set_field",
        "replace_text",
        "save_version",
        "prepare_export",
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
