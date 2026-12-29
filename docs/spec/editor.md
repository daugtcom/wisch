# Editor

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/11)). Visual design follows in Visual direction.

## Start screen

- Four ways to start: **Paste text**, **New from template**, **Open local folder** (Chrome and Edge only), **Try an example**.
- A list of recent workspaces and documents.
- Returning users land in their last document; the start screen is one click away.

## Main screen

```text
┌──────────┬──────────────────────┬──────────────────┐
│ Files    │ Fields               │ PDF preview      │
│          │ Code editor          │                  │
├──────────┴──────────────────────┴──────────────────┤
│ Problems · Saved · Agent connected                 │
└────────────────────────────────────────────────────┘
```

- **Files:** documents, templates, folders and other workspace files. System files (profiles, themes, layouts, `wisch.json` and `AGENTS.md`) are hidden by default; the workspace menu's "Show system files" checkbox reveals them as plain files. Documents and templates can be dragged into folders or onto empty sidebar space to move them back to the workspace root.
- **Fields:** a form built from the layout's field declarations, plus any extra frontmatter fields. Profile, theme and layout pickers sit at the top. "Edit as YAML" switches to the raw frontmatter; both edit the same file.
- **Code editor:** a code editor with syntax highlighting for Markdown, YAML, MiniJinja and directives. Placeholders, agent edits and problems are highlighted inline.
- **PDF preview:** re-renders after a pause in typing. Clicking text in the PDF jumps to its source line, and scrolling stays in sync. Zoom cycles between fit-to-width, fit-to-height and manual zoom, and can be shown fullscreen or in a Document Picture-in-Picture window where supported.
- **Status bar:** problem count, save state, and "Agent connected".

Live-styled Markdown, where headings look like headings while editing, is a later feature.

## Problems

- Problems are underlined in the editor and the fields form.
- The status bar opens a list of problems; clicking one jumps to it.
- While errors exist, the Download button reads "Fix N problems" and opens the list instead of exporting.

## Saving

Autosave everywhere, about a second after typing stops. There is no save button. History entries follow [History](history.md), not every save.

## Panels

- **History:** save numbered or named versions with an optional note, compare, restore, and generate a changelog.
- **Agent activity:** the agent's actions and "Undo agent edit"; see [Agents](agents.md).
- **Conflict view:** both versions side by side when a file changed outside Wisch; see [Workspace](workspace.md).

## Copy

A copy menu next to Download offers:

- **Formatted text:** rich text with placeholders filled, for email, Google Docs or Notion.
- **Markdown:** the raw source, frontmatter included.
- **Copy for AI:** see [Agents](agents.md).

## Settings and Preferences

Two places, split by where a choice is stored:

- **Settings** (`/settings?ws=…`) hold everything stored in the workspace. One screen with a sidebar: **Workspace › Defaults**, then **Profiles**, **Themes**, **Layouts** and **Templates**. Open it from the workspace menu in Files ("Settings…"), the Settings link at the foot of the Files sidebar, or Preferences. `tab=defaults|profiles|themes|layouts|templates`, `id` and `builtin` deep-link to a section and item; without a tab it opens Defaults. The old `/brand` path redirects here with its search intact.
  - **Defaults:** default profile, theme, layout, paper format (A4 or US Letter) and document language in `wisch.json`, edited inline with an explicit "Save defaults". Saving keeps keys Wisch does not edit and refuses to overwrite a file that changed outside Wisch. The preview shows a new document with the unsaved choices.
  - **Profiles and themes:** forms (logo upload, colors, fonts, address and other fields) and a live sample letter. Built-in themes are listed read-only and can be copied into the workspace. "Edit as JSON" for power users and agents.
  - **Layouts:** built-in layouts are listed read-only with a live preview and can be copied into the workspace; workspace layouts open in the code editor with a live preview.
  - **Templates:** starter templates are listed read-only with previews; workspace templates are ordinary files in `templates/` that can be opened, previewed, used for a new document, edited in the editor, renamed, duplicated or deleted. "Add starter templates" copies the starters into `templates/`, and "New" creates a template file directly. Built-in themes, layouts and starters are collapsed in the sidebar by default.
- **Preferences** (the side sheet) hold choices for this browser only: appearance, an optional dark PDF preview that applies in dark appearance, interface language and storage. Exported PDFs are never tinted. It links to Settings for everything stored in the workspace.

## Phones

Usable, not optimized: tabs for Edit, Fields and Preview; Download works; browser workspace only.
