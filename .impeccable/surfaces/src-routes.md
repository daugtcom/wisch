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
States that matter: first visit (empty recents), typesetter downloading (first render), rendering, render error, saved / saving / changed outside Wisch, problems (shown only when present), folder permission lost.
Constraints: structure per docs/spec/editor.md; look per docs/spec/visual.md; Base UI primitives, plain CSS; nothing fetched remotely; phone = tabs Edit / Fields / Preview, browser workspace only.

## Direction contract

THESIS: A calm desk, not an IDE. The start screen is the paste box itself, not a launcher of tiles; the main screen is three quiet panes where the only white is the paper. Refuses the default dark IDE chrome with tab strips and the AI-app hero.

OWN-WORLD: daugt.com's world: green-tinted ground #f8f9f5 and ink #263a2b, a second neutral layer for panes, hairline #d6ddd1 rules, 6px radii, Literata for titles, the wordmark and empty states, Manrope for every control, system mono in the editor. One accent: draft blue for focus and agent edits. Red only for errors, amber only for warnings, daugt green for fields. Dark mode is the same world at night: deep green-black ground, the desk darkens and the paper is dimmed (never inverted) so it sits in the room; "Provided by daugt" sits quietly in the start footer and status bar.

STORY: The visitor understands that text goes in and proper paperwork comes out, locally; believes it because the first PDF page appears seconds after pasting; does: paste, read the preview, download.

FIRST VIEWPORT: Start: letterhead header with the "Wisch." wordmark left and the gloss "Austrian, for a piece of paperwork." right over a hairline; a two-line Literata headline "Plain text. Proper paperwork." with one line of plain explanation; directly below, a wide paste sheet with "Create document" as the primary button; one row of secondary starts (New from template, Open folder where supported, Try an example); then "Recent" as a ledger-like ruled list; a footer with "Provided by daugt" and "Local. No account.". Main: thin top bar ("Wisch." wordmark to start, document title in Literata, actions right), files | fields over editor | preview desk with white pages under a slim "Preview" header, status bar at the bottom with save state left and agent state + credit right.

FORM: Code-led Operate shell inside the pinned daugt world; signature move: paper on the desk — the "Wisch." wordmark with its full stop, the paste box as the first sheet, the preview pages staged on a tinted desk (dimmed in dark mode) settling onto it once on first render, the ledger-like Recent list and the quiet daugt credit. No stamp or badge. seed: none (direction pinned by docs/spec/visual.md)

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- Fields form, problems list and the real render pipeline arrive in their own tickets; the shell holds their places.
