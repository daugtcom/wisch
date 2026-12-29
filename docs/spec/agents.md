# Agents

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/9)). WebMCP availability: [research](https://github.com/daugtcom/wisch/issues/6).

The assistant decides what to write. Wisch carries out its tool calls predictably and keeps the user in control.

## Access

- An agent connected to a Wisch tab through WebMCP sees that tab's whole workspace: documents, templates, profiles, themes, layouts, layout field declarations and diagnostics.
- It sees nothing from other tabs or workspaces.
- Wisch shows "Agent connected" and a live list of the agent's actions.

## Tools

| Tool | Does |
|---|---|
| `list_workspace` | List files with their kind (document, template, profile, theme, layout, asset). |
| `read_file` | Read a file with its version tag. |
| `get_layout_fields` | Read a layout's field declarations. |
| `create_document` | Create a blank document or one from a template. |
| `set_field` | Set one frontmatter value. |
| `replace_text` | Replace exact text with new text. |
| `write_document` | Replace a whole document. |
| `write_file` | Write a profile, theme, layout or template. |
| `validate` | Return a document's diagnostics. |
| `render_preview` | Return page count, layout warnings and small page images. |
| `save_version` | Create a named history entry. |
| `prepare_export` | Render the PDF and offer it for download. |

## Edits

- Every edit carries the version tag it was based on. Wisch rejects a stale edit instead of merging it over the user's changes.
- Edits apply directly and are highlighted in the editor. This includes profiles, themes, layouts and templates.
- Before an agent edits a document, Wisch creates a "Before agent edit" history entry.
- "Undo agent edit" works for every file during the session.

## Export

- The agent prepares the PDF; the user clicks Download, because browsers require a user gesture for downloads.
- In a folder workspace, the agent may save the PDF next to the document.
- Wisch does not track sending or payment status; bookkeeping owns that. Agents save document versions through `save_version`.

## Without WebMCP

- "Copy for AI" puts the format guide, the current document and its fields on the clipboard. The user pastes the assistant's answer back into Wisch.
- "Set up for agents" writes an `AGENTS.md` with the static format guide into a folder workspace, only when the user clicks it. The guide tells coding agents to inspect `wisch.json`, `profiles/`, `templates/`, `layouts/` and `themes/` directly instead of listing files, so it stays valid as the workspace changes. Wisch marks the file as managed and refreshes it when the guide changes; a user-authored `AGENTS.md` is never overwritten.
