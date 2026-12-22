# Editor

Status: settled ([decision](https://github.com/daugtcom/wisch/issues/11)). Visual design follows in Visual direction.

## Start screen

- Four ways to start: **Paste text**, **New from template**, **Open folder** (Chrome and Edge only), **Try an example**.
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

- **Files:** the workspace tree.
- **Fields:** a form built from the layout's field declarations, plus any extra frontmatter fields. Profile, theme and layout pickers sit at the top. "Edit as YAML" switches to the raw frontmatter; both edit the same file.
- **Code editor:** a code editor with syntax highlighting for Markdown, YAML, Liquid and directives. Placeholders, agent edits and problems are highlighted inline.
- **PDF preview:** re-renders after a pause in typing. Clicking text in the PDF jumps to its source line, and scrolling stays in sync.
- **Status bar:** problem count, save state, and "Agent connected".

Live-styled Markdown, where headings look like headings while editing, is a later feature.

## Problems

- Problems are underlined in the editor and the fields form.
- The status bar opens a list of problems; clicking one jumps to it.
- While errors exist, the Download button reads "Fix N problems" and opens the list instead of exporting.

## Saving

Autosave everywhere, about a second after typing stops. There is no save button. History entries follow [History](history.md), not every save.

## Panels

- **History:** compare, restore, mark as sent.
- **Agent activity:** the agent's actions and "Undo agent edit"; see [Agents](agents.md).
- **Conflict view:** both versions side by side when a file changed outside Wisch; see [Workspace](workspace.md).

## Copy

A copy menu next to Download offers:

- **Formatted text:** rich text with placeholders filled, for email, Google Docs or Notion.
- **Markdown:** the raw source, frontmatter included.
- **Copy for AI:** see [Agents](agents.md).

## Brand area

- A separate screen per profile and theme, with forms (logo upload, colors, fonts, address and other fields) and a live sample letter in that theme.
- "Edit as JSON" for power users and agents.
- Layouts open in the code editor with a live preview.

## Phones

Usable, not optimized: tabs for Edit, Fields and Preview; Download works; browser workspace only.
