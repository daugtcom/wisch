---
version: 1
slug: "src-routes"
primary_target: "src/routes"
related_targets: ["src/app"]
---

# App shell (start screen and main screen)

Mode: Operate. The visitor came to turn text into a PDF and keep working on it.

Audience: founders, developers and private individuals preparing letters, proposals, agreements and tender responses, often with an assistant open in the next tab.
Job: get from pasted text to a typeset PDF fast; on return, continue the last document without hunting for it.
Content: the user's own documents; the bundled example letter; the workspace tree.
States that matter: first visit (empty recents), typesetter downloading (first render), rendering, render error, saved / saving / changed outside Wisch, no problems (stamp), problems, folder permission lost.
Constraints: structure per docs/spec/editor.md; look per docs/spec/visual.md; Base UI primitives, plain CSS; nothing fetched remotely; phone = tabs Edit / Fields / Preview, browser workspace only.

## Direction contract

THESIS: A calm desk, not an IDE. The start screen is the paste box itself, not a launcher of tiles; the main screen is three quiet panes where the only white is the paper. Refuses the default dark IDE chrome with tab strips and the AI-app hero.

OWN-WORLD: daugt.com's world: green-tinted ground #f8f9f5 and ink #263a2b, a second neutral layer for panes, hairline #d6ddd1 rules, 6px radii, Literata for titles and empty states, Manrope for every control, system mono in the editor. One accent: Amtsstempel blue for focus, agent edits and the stamp. Red only for errors, amber only for warnings, daugt green for fields. Dark mode is the same world at night: deep green-black ground, the paper stays white.

STORY: The visitor understands that text goes in and proper paperwork comes out, locally; believes it because the first PDF page appears seconds after pasting; does: paste, read the preview, download.

FIRST VIEWPORT: Start: wordmark top left; a Literata headline "Plain text. Proper paperwork." with one line of plain explanation; directly below, a wide paste textarea with "Create document" as the primary button; one row of secondary starts (New from template, Open folder where supported, Try an example); then "Recent" as a ruled list. Main: thin top bar (wordmark to start, document title in Literata, Download PDF at right), files | fields over editor | preview on tinted ground with white pages, status bar at the bottom.

FORM: Code-led Operate shell inside the pinned daugt world; signature move: the "passt" stamp in Amtsstempel blue, pressed once (short scale-and-settle) into the status bar when a document has no problems. seed: none (direction pinned by docs/spec/visual.md)

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- Where the stamp sits on the exported page belongs to the export ticket.
- Fields form, CodeMirror editor, problems list and the real render pipeline arrive in their own tickets; the shell holds their places.
