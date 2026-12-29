//! One MCP connection owns one open folder. Only rmcp writes to stdout.
pub(super) mod worker;
use super::Context;
use crate::failure::{Failure, Result};
use crate::workspace;
use futures_lite::future::block_on;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::{RequestContext, ServerInitializeError};
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde_json::{Value, json};
use std::process::ExitCode;
use std::sync::Arc;
use tokio::sync::Mutex;
use tokio_util::{io::InspectReader, sync::CancellationToken};
use wisch_core::agent_commands::{AgentCommands, tool_schemas, version_tool_schemas};

const MAX_RESULT: usize = 4 * 1024 * 1024;
const MAX_INPUT: usize = 1024 * 1024;

struct Server {
    tools: Vec<Tool>,
    session: Arc<Mutex<Session>>,
    shutdown: CancellationToken,
}

struct Session {
    folder: filekit::Folder,
    clock: workspace::SystemClock,
}

pub fn run(context: &Context, read_only: bool) -> Result<ExitCode> {
    let shutdown = CancellationToken::new();
    let server = Server {
        shutdown: shutdown.clone(),
        tools: tools(read_only)?,
        session: Arc::new(Mutex::new(Session {
            folder: context.open()?.folder,
            clock: context.clock.clone(),
        })),
    };
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .thread_stack_size(8 * 1024 * 1024)
        .build()
        .map_err(|e| Failure::new(format!("Could not start MCP: {e}")))?;
    let result = runtime.block_on(async {
        let (input, output) = rmcp::transport::stdio();
        let eof = shutdown.clone();
        let input = InspectReader::new(input, move |bytes| {
            if bytes.is_empty() { eof.cancel(); }
        });
        let transport = rmcp::transport::async_rw::AsyncRwTransport::new_server(input, output)
            .with_max_line_length(MAX_INPUT);
        let service = match server.serve(transport).await {
            Ok(service) => service,
            Err(ServerInitializeError::ConnectionClosed(_)) => return Ok(ExitCode::SUCCESS),
            Err(e) => return Err(Failure::new(format!("Could not initialize MCP: {e}"))),
        };
        tokio::select! {
            _ = shutdown.cancelled() => (),
            result = service.waiting() => { result.map_err(|e| Failure::new(format!("MCP stopped: {e}")))?; }
        }
        Ok(ExitCode::SUCCESS)
    });
    shutdown.cancel();
    runtime.shutdown_timeout(std::time::Duration::from_secs(2));
    result
}

fn tools(read_only: bool) -> Result<Vec<Tool>> {
    let mut list = tool_schemas()
        .as_array()
        .cloned()
        .ok_or_else(|| Failure::new("Missing tool schemas."))?;
    list.extend(
        version_tool_schemas()
            .as_array()
            .cloned()
            .ok_or_else(|| Failure::new("Missing version tool schemas."))?,
    );
    list.retain(|schema| {
        !read_only
            || matches!(
                schema["name"].as_str(),
                Some(
                    "list_workspace"
                        | "read_file"
                        | "get_layout_fields"
                        | "validate"
                        | "render_preview"
                        | "list_versions"
                        | "get_changelog"
                        | "compare_versions"
                )
            )
    });
    for schema in &mut list {
        // Older clients require an explicit object type even with anyOf.
        schema["outputSchema"]["type"] = json!("object");
        if schema["name"] == "render_preview" {
            schema["description"] = json!(
                "Return pageCount and warnings. Up to six page previews follow as JPEG image blocks."
            );
            let value = &mut schema["outputSchema"]["anyOf"][0]["properties"]["value"];
            if let Some(fields) = value["properties"].as_object_mut() {
                fields.shift_remove("pages");
            }
            if let Some(required) = value["required"].as_array_mut() {
                required.retain(|name| name != "pages");
            }
        }
        if schema["name"] == "validate" {
            schema["description"] = json!(format!(
                "{} Finish by checking the document and opening it for review when available.",
                schema["description"].as_str().unwrap_or_default()
            ));
        }
        if schema["name"] == "prepare_export" {
            schema["description"] = json!(
                "Check and compile the PDF, record an export and return instructions for saving it with wisch render."
            );
            schema["outputSchema"]["anyOf"][0]["properties"]["value"]["properties"]["pdf"] =
                json!({"type":"string","description":"How to save the PDF locally."});
        }
    }
    serde_json::from_value(Value::Array(list))
        .map_err(|e| Failure::new(format!("Invalid tool schema: {e}")))
}

impl ServerHandler for Server {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("wisch", env!("CARGO_PKG_VERSION")))
            .with_instructions("Use workspace-relative paths. Finish by running validate and show the user the document path for review in Wisch. Only a person can mark it as sent.")
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> std::result::Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(self.tools.clone()))
    }

    fn get_tool(&self, name: &str) -> Option<Tool> {
        self.tools.iter().find(|tool| tool.name == name).cloned()
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> std::result::Result<CallToolResponse, ErrorData> {
        let Some(tool) = self.get_tool(&request.name) else {
            return Err(ErrorData::invalid_params(
                "Unknown tool or disabled by --read-only.",
                None,
            ));
        };
        let arguments = request.arguments.unwrap_or_default();
        if let Some(key) = arguments
            .keys()
            .find(|k| tool.input_schema["properties"].get(*k).is_none())
        {
            return Ok(failure(
                json!({"code":"invalid-input","message":format!("Unknown argument: {:.100}",key)}),
            )
            .into());
        }
        // Serialize edits and their history. Folder I/O and Typst are blocking;
        // keep the protocol loop free to handle pings while they run.
        let cancelled = || ErrorData::internal_error("Request cancelled.", None);
        let session = tokio::select! {
            biased;
            _ = context.ct.cancelled() => return Err(cancelled()),
            _ = self.shutdown.cancelled() => return Err(cancelled()),
            guard = self.session.clone().lock_owned() => guard,
        };
        let worker = worker::Worker(self.shutdown.child_token());
        let _stop = worker.0.clone().drop_guard();
        let token = context.ct.clone();
        let work = tokio::task::spawn_blocking(move || {
            if token.is_cancelled() || worker.0.is_cancelled() {
                return Err(cancelled());
            }
            let result = session.call(&request.name, &Value::Object(arguments), &worker);
            Ok(bounded(result))
        });
        let result = tokio::select! {
            _ = context.ct.cancelled() => return Err(cancelled()),
            result = work => result.map_err(|e| ErrorData::internal_error(e.to_string(), None))??,
        };
        Ok(result.into())
    }
}

impl Session {
    fn call(&self, name: &str, input: &Value, worker: &worker::Worker) -> CallToolResult {
        let commands = AgentCommands {
            storage: self
                .folder
                .clone()
                .with_read_limits(16 * 1024 * 1024, 48 * 1024 * 1024),
            clock: &self.clock,
            browser_locale: workspace::system_locale(),
            renderer: Some(worker),
        };
        // Use the byte-returning method so even a large PDF never becomes base64.
        if name == "prepare_export" {
            return match block_on(commands.prepare_export(input)) {
                Ok(export) => CallToolResult::structured(json!({"ok":true, "value":{
                    "pageCount":export.page_count, "warnings":export.warnings,
                    "pdf":"No file saved. Run `wisch render <path>` in the workspace to save the PDF.",
                    "path":input["path"]
                }})),
                Err(e) => failure(e.to_json()),
            };
        }
        let version_result = match name {
            "list_versions" => Some(block_on(commands.list_versions(input))),
            "get_changelog" => Some(block_on(commands.changelog(input))),
            "compare_versions" => Some(block_on(commands.compare_versions(input))),
            "restore_version" => Some(block_on(commands.restore_version(input))),
            _ => None,
        };
        if let Some(result) = version_result {
            return match result {
                Ok(value) => CallToolResult::structured(json!({"ok": true, "value": value})),
                Err(error) => failure(error.to_json()),
            };
        }
        let mut output = block_on(commands.call(name, input));
        if output["ok"] != true {
            return CallToolResult::structured_error(output);
        }
        // Send images once, as MCP image blocks rather than text tokens.
        let mut images = Vec::new();
        if name == "render_preview"
            && let Some(value) = output["value"].as_object_mut()
            && let Some(Value::Array(pages)) = value.shift_remove("pages")
        {
            for page in pages {
                if let Value::String(data) = page {
                    images.push(ContentBlock::image(data, "image/jpeg"));
                }
            }
        }
        let mut result = CallToolResult::structured(output);
        result.content.extend(images);
        result
    }
}

fn bounded(result: CallToolResult) -> CallToolResult {
    // Include both the structured result and its escaped text fallback.
    let mut buffer = vec![0; MAX_RESULT];
    if serde_json::to_writer(buffer.as_mut_slice(), &result).is_err() {
        return failure(
            json!({"code":"internal","message":"Tool response exceeds 4 MiB. Narrow the request or use the local CLI."}),
        );
    }
    result
}

fn failure(error: Value) -> CallToolResult {
    CallToolResult::structured_error(json!({"ok":false, "error":error}))
}
