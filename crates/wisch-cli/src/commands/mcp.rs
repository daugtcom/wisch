//! One MCP connection owns one open folder. Only rmcp writes to stdout.
use super::Context;
use crate::failure::{Failure, Result};
use crate::{fonts, workspace};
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
use wisch_core::agent_commands::{AgentCommands, tool_schemas};
use wisch_core::render::Compiler;

struct Server {
    tools: Vec<Tool>,
    session: Arc<Mutex<Session>>,
}

struct Session {
    folder: filekit::Folder,
    clock: workspace::SystemClock,
    compiler: Option<Compiler>,
}

pub fn run(context: &Context, read_only: bool) -> Result<ExitCode> {
    let server = Server {
        tools: tools(read_only)?,
        session: Arc::new(Mutex::new(Session {
            folder: context.open()?.folder,
            clock: context.clock.clone(),
            compiler: None,
        })),
    };
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .thread_stack_size(8 * 1024 * 1024)
        .build()
        .map_err(|e| Failure::new(format!("Could not start MCP: {e}")))?;
    runtime.block_on(async {
        let service = match server.serve(rmcp::transport::stdio()).await {
            Ok(service) => service,
            Err(ServerInitializeError::ConnectionClosed(_)) => return Ok(ExitCode::SUCCESS),
            Err(e) => return Err(Failure::new(format!("Could not initialize MCP: {e}"))),
        };
        service
            .waiting()
            .await
            .map_err(|e| Failure::new(format!("MCP stopped: {e}")))?;
        Ok(ExitCode::SUCCESS)
    })
}

fn tools(read_only: bool) -> Result<Vec<Tool>> {
    let mut schemas = tool_schemas();
    let list = schemas
        .as_array_mut()
        .ok_or_else(|| Failure::new("Missing tool schemas."))?;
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
                )
            )
    });
    for schema in list {
        // Older clients require an explicit object type even with anyOf.
        schema["outputSchema"]["type"] = json!("object");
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
    serde_json::from_value(schemas).map_err(|e| Failure::new(format!("Invalid tool schema: {e}")))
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
        _: RequestContext<RoleServer>,
    ) -> std::result::Result<CallToolResponse, ErrorData> {
        if self.get_tool(&request.name).is_none() {
            return Err(ErrorData::invalid_params(
                "Unknown tool or disabled by --read-only.",
                None,
            ));
        }
        // Serialize edits and their history. Folder I/O and Typst are blocking;
        // keep the protocol loop free to handle pings while they run.
        let mut session = self.session.clone().lock_owned().await;
        let result = tokio::task::spawn_blocking(move || {
            let input = Value::Object(request.arguments.unwrap_or_default());
            session.call(&request.name, &input)
        })
        .await
        .map_err(|e| ErrorData::internal_error(e.to_string(), None))?;
        Ok(result.into())
    }
}

impl Session {
    fn call(&mut self, name: &str, input: &Value) -> CallToolResult {
        if matches!(name, "prepare_export" | "render_preview") && self.compiler.is_none() {
            match fonts::compiler() {
                Ok(compiler) => self.compiler = Some(compiler),
                Err(e) => return failure(json!({"code":"render-failed","message":e.message})),
            }
        }
        let commands = AgentCommands {
            storage: self.folder.clone(),
            clock: &self.clock,
            browser_locale: workspace::system_locale(),
            renderer: self
                .compiler
                .as_ref()
                .map(|c| c as &dyn wisch_core::agent_commands::Renderer),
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
        let mut output = block_on(commands.call(name, input));
        if output["ok"] != true {
            return CallToolResult::structured_error(output);
        }
        // Send images once, as MCP image blocks rather than text tokens.
        let mut images = Vec::new();
        if name == "render_preview"
            && let Some(pages) = output["value"]["pages"].as_array_mut()
        {
            for page in pages.drain(..) {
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

fn failure(error: Value) -> CallToolResult {
    CallToolResult::structured_error(json!({"ok":false, "error":error}))
}
