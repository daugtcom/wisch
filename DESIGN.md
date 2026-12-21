---
name: Wisch
description: Plain text. Proper paperwork. A calm desk in the daugt.com world where the page is the only light.
colors:
  ground: "#f8f9f5"
  pane: "#f1f4ed"
  raised: "#ffffff"
  sunken: "#e6ebe1"
  ink: "#263a2b"
  muted: "#526253"
  faint: "#627062"
  line: "#d6ddd1"
  line-strong: "#b9c4b3"
  hover: "#e8ede3"
  selected: "#dde6d7"
  selection: "#cbdcc4"
  draft-blue: "#1f3d8c"
  draft-blue-soft: "#e3e8f5"
  field-green: "#3e6b45"
  error: "#b3261e"
  error-soft: "#f9e5e2"
  warning: "#8a5a00"
  desk: "#e1e7dc"
  paper: "#ffffff"
  ground-dark: "#141a16"
  pane-dark: "#19201b"
  raised-dark: "#212a23"
  ink-dark: "#e2e9de"
  muted-dark: "#a9b6a7"
  line-dark: "#2d3830"
  draft-blue-dark: "#93abef"
  field-green-dark: "#9cc69f"
  error-dark: "#f2948a"
  warning-dark: "#e7bb63"
  desk-dark: "#0c110e"
typography:
  display:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "3rem"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.028em"
  headline:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.5rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.0625rem"
    fontWeight: 500
    lineHeight: 1.6
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1
  status:
    fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
  wordmark:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.25rem"
    fontWeight: 560
    lineHeight: 1
    letterSpacing: "-0.02em"
  gloss:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "0.8125rem"
    fontStyle: "italic"
    fontWeight: 400
  display-phone:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "2.125rem"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.028em"
  pane-title:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "0.9375rem"
    fontWeight: 560
    letterSpacing: "-0.01em"
  code:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.84375rem"
    lineHeight: 1.7
rounded:
  xs: "3px"
  sm: "4px"
  row: "5px"
  md: "6px"
  lg: "8px"
  paper: "2px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.ground}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "34px"
  button-secondary:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0 14px"
    height: "34px"
  button-secondary-hover:
    backgroundColor: "{colors.hover}"
  button-small:
    typography: "{typography.status}"
    padding: "0 8px"
    height: "28px"
  tree-row-current:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.ink}"
    rounded: "{rounded.row}"
    padding: "4px 8px"
  menu:
    backgroundColor: "{colors.raised}"
    rounded: "{rounded.lg}"
    padding: "4px"
  statusbar:
    backgroundColor: "{colors.pane}"
    textColor: "{colors.muted}"
    typography: "{typography.status}"
    height: "32px"
  credit:
    textColor: "{colors.faint}"
    typography: "{typography.status}"
---

# Design System: Wisch

## Overview

**Creative North Star: "The Calm Desk"**

Wisch is a desk in the daugt.com world: green-tinted ground, daugt's green ink, hairline rules and a serif voice for anything with a title. The interface is quiet so the paper can be the brightest thing on screen. In light mode the PDF preview is real white paper on a tinted desk; at night the desk darkens and the paper is dimmed to sit in the room, never inverted. The paste box on the start screen is the first sheet on that desk. Nothing else is pure white except raised controls in light mode.

The system is restrained: neutrals tinted from the world plus one accent, Draft Blue, which belongs to focus and agent edits. Colour beyond that carries meaning only: daugt green marks fields and placeholders, red marks errors, amber marks warnings. It must not feel like an IDE, a Word clone, a generic AI app, or a toy; clear text labels win over mystery icons.

The signature is **paper on the desk**, not a badge. The "passt" stamp was rejected on review (2026-12-21) and removed; nothing replaces it as a mark. Instead the brand lives in how paper is staged: the "Wisch." wordmark with its full stop, the letterhead rule and gloss on the start screen ("Austrian, for a piece of paperwork."), the paste box as a sheet with a soft shadow, the ledger-like Recent list, the preview as white paper on a tinted desk with a slim "Preview" header and a sheet skeleton, one authored moment when the first page settles onto the desk, and the quiet "Provided by daugt" credit.

**Key Characteristics:**
- Literata for titles, the wordmark, the start gloss and empty states; Manrope for every control; system mono only in code.
- Flat, tonal layering; shadows only on paper (paste sheet, PDF pages) and popups.
- One accent (Draft Blue), used for focus and agent edits, never decoration.
- Light and dark follow the system setting; paper is white in the light and dimmed in the dark.
- Motion only for state changes, plus the first sheet settling onto the desk.

## Colors

Green-tinted neutrals from daugt.com, one draft blue, and semantic red and amber.

### Primary
- **Draft Blue** (draft-blue; draft-blue-dark in dark mode): keyboard focus rings, the text caret, the paste box's focus border, and agent edits in the editor. Its soft tint (draft-blue-soft) is the focus halo around inputs and the wash behind agent edits.

### Secondary
- **daugt Field Green** (field-green; field-green-dark): field keys in the Fields area, and placeholders once they are highlighted. Never used for actions.

### Neutral
- **Morning Ground** (ground): the app background and the editor surface.
- **Pane Wash** (pane): the second neutral layer for the files pane, status bar and the paste box footer.
- **Raised White** (raised): secondary buttons, menus and the paste box in light mode.
- **Sunken** (sunken): inline code chips and the skeleton's quiet rules.
- **daugt Ink** (ink): text, and the fill of primary buttons.
- **Muted Ink** (muted) and **Faint Ink** (faint): secondary text and metadata; faint is the floor for readable text (4.5:1 on ground).
- **Hairline** (line) and **Strong Hairline** (line-strong): pane dividers, ledger rules and control borders.
- **Desk** (desk; desk-dark at night): the preview pane's background behind the paper.
- **Error Red** (error, error-soft) and **Warning Amber** (warning, warning-soft): problems only.

### Named Rules
**The One Blue Rule.** Draft blue means focus or agent edits. It never decorates, never fills a button and never marks a link.

**The Paper Follows the Room Rule.** Preview paper is #ffffff in the DOM and in the exported PDF in both modes. In light mode it sits white on the desk; in dark mode it is rendered dimmed with `brightness(0.84) contrast(1.03) sepia(0.04)` so it belongs to the night without inverting or losing text contrast.

**The Meaning-Only Colour Rule.** Red appears only for errors, amber only for warnings, green only for fields and placeholders.

## Typography

**Display Font:** Literata (with Georgia, serif), self-hosted variable woff2 (opsz, wght).
**Body Font:** Manrope (with ui-sans-serif, system-ui), self-hosted variable woff2 (wght).
**Mono Font:** system monospace stack, only for the code editor, the paste box and inline code.

**Character:** A bookish serif names things; a clear grotesque operates them. The pairing is daugt.com's. The wordmark carries a full stop: "Wisch." The start header adds a one-line gloss in Literata italic.

### Hierarchy
- **Display** (500, 3rem; 2.125rem on phones; 1.08): the start screen headline only, set on two explicit lines: "Plain text." / "Proper paperwork."
- **Headline** (500, 1.5rem, 1.2): section titles such as "Recent", and notices.
- **Title** (500, 1.0625rem): the document title in the top bar; pane titles such as "Fields" and "Preview" at 0.9375rem (560).
- **Wordmark** (560, 1.25rem; 1.5rem on the start screen): "Wisch." in Literata, top left on every screen.
- **Gloss** (400 italic, 0.8125rem, muted): "Austrian, for a piece of paperwork." at the right of the start header.
- **Body** (400, 0.875rem, 1.5): controls and lists; the start lead runs at 1.0625rem/1.68 with a 35rem measure.
- **Label** (600, 0.8125rem): buttons, tabs, field keys, file tree.
- **Status** (500, 0.75rem): the status bar and the credit.

### Named Rules
**The Serif Names, Sans Operates Rule.** Literata for headlines, document and pane titles, the wordmark, the gloss and empty-state sentences; Manrope for anything you click, type into or scan.

**The Mono Is Code Rule.** Monospace appears only where the user reads or writes source text.

## Layout

Desktop main screen: a 52px top bar ("Wisch." wordmark linking to the start screen, hairline divider, document title, actions right), then three panes in a grid (files 248px | fields over editor, min 340px | preview, min 380px, slightly wider), then a 32px status bar. Panes are separated by 1px hairlines, not gaps. The Fields area takes its content height up to 38vh above the editor. The preview pane has a slim header row ("Preview" at left, page count at right) over the scrollable desk; pages are at most 720px wide with 28/32/48px padding and a 24px gap.

Start screen: a single centred column, max 760px wide (as on daugt.com). An 88px letterhead header holds the wordmark left and the gloss right over a bottom hairline; the main area has 60px top padding and a 3rem two-line headline; the footer is a hairline rule pairing "Provided by daugt" with "Local. No account.". Spacing steps are 4, 8, 16, 24 and 48px.

At 760px and below the main screen becomes tabs (Edit / Fields / Preview) under the top bar; files move into a left sheet opened from a "Files" button; the Download label shortens to "Download"; the preview header is hidden because the active tab already names it. At 520px and below the status bar hides the agent state so save state and credit fit.

## Elevation & Depth

Flat by default, with tonal layering (ground, pane, raised, desk). Shadows exist only where something physically sits on the desk.

### Shadow Vocabulary
- **Paper** (`0 0 0 1px rgb(38 58 43 / 0.04), 0 1px 2px rgb(38 58 43 / 0.10), 0 10px 26px -8px rgb(38 58 43 / 0.16)`; deeper black in dark mode): PDF pages and the sheet skeleton on the desk.
- **Sheet** (`0 1px 2px rgb(38 58 43 / 0.05), 0 10px 24px -16px rgb(38 58 43 / 0.18)`): the paste box, the first sheet on the desk.
- **Popup** (`0 2px 4px rgb(38 58 43 / 0.08), 0 10px 28px rgb(38 58 43 / 0.14)`): menus and the phone files sheet.

### Named Rules
**The Only Paper Floats Rule.** Panels, buttons and lists never cast shadows; the paste sheet, PDF pages and popups do.

## Shapes

Gently rounded: 6px for buttons, 5px for file tree rows, 8px for the paste box and menus, 4px for menu items, 3px for inline code chips, 2px for paper corners. Recent rows are square ledger lines, not cards. Borders are 1px hairlines; there is no heavier rule.

## Components

### Buttons
- **Shape:** gently rounded (6px), 34px tall, Manrope 600 at 0.8125rem.
- **Primary:** daugt ink fill with ground-coloured text; one per view (Create document, Download PDF).
- **Secondary:** raised white with a strong hairline border; hover shifts to the hover tint.
- **Quiet:** transparent, for top-bar utilities such as Files and the small "+ New" button in the files pane (28px tall, 0.75rem).
- **Focus / Disabled:** 2px draft-blue outline with 2px offset; disabled at 45% opacity.

### Inputs / Fields
- **Paste box:** raised sheet, 8px radius, sheet shadow, label inside the box, mono text, a pane-wash footer with the hint and the primary action. Focus moves the border to draft blue with a soft blue halo over the sheet shadow.
- **Code editor:** borderless on the ground colour, mono 0.84375rem/1.7; focus shows a half-strength blue inset hairline and a blue caret.
- **Fields list:** key in field green (600), value in ink; blank values read "blank" in faint ink.

### Navigation
- **Top bar:** "Wisch." in Literata linking to the start screen (hover eases to muted ink), a hairline divider, the document title, actions right.
- **File tree:** 30px rows with a drawn 16px file icon; the open document has the selected tint and 650 weight; non-document files are listed in muted ink and are not links.
- **Workspace menu:** Base UI menu with a radio group marking the current workspace with a check, then Open folder and Start screen.
- **Phone tabs:** equal-width tabs with a 2px ink indicator that slides between them.

### Start screen
- **Letterhead header:** wordmark left, gloss right, 1px hairline underneath.
- **Lead and paste sheet:** two-line display headline, one plain paragraph, then the paste box as paper.
- **Starts row:** New from template, Open folder (where supported), Try an example as secondary buttons.
- **Recent:** Literata heading; empty state is one italic line; items are ledger rows separated by hairlines that tint on hover.
- **Footer:** hairline rule, "Provided by daugt" left, "Local. No account." right.

### Preview
- **Header:** "Preview" in Literata and the page count in tabular small type, on the desk colour with a hairline below.
- **Paper:** canvases at most 720px wide, 2px corners, paper shadow and hairline ring, 24px gap between pages. In dark mode the canvases and skeleton are filtered by `--paper-filter` (`brightness(0.84) contrast(1.03) sepia(0.04)`) and the preview carries `data-paper="dim"`; in light mode `data-paper="paper"` and no filter.
- **Starting:** a sheet skeleton of quiet rules (title bar, four text bars) breathes gently next to the italic note "Preparing the typesetter. The first time takes a few seconds."
- **Settling:** when the first render becomes ready, the pages enter once with `sheet-settle` (360ms, 8px rise and fade, exponential ease-out). Later renders update in place; stale pages dim to 45%.
- **Error:** an error-soft card above the stale paper.

### Notices and empty states
Workspace and document notices are centred columns with Literata titles and muted body text. "No document open" carries a drawn sheet mark (a turned-corner page with three lines) in strong hairline colour.

### Status bar
Save state at left ("Saved", "Saving…", "Changed outside Wisch, not saved" in red); problems appear beside it only when there are any, as a dot and "N problem(s)" in amber or red. At right: the agent state with a hollow ring, a 1px hairline divider, and the credit. The bar is 32px, pane wash, 0.75rem Manrope.

### Credit
"Provided by daugt" in faint ink, with "daugt" set in Literata 520 as a lowercase wordmark. It links to https://daugt.com and appears in the start footer (at 0.8125rem) and at the right of the status bar (at 0.75rem), persisting on every editor view. Hover eases both parts to ink and underlines the wordmark.

## Do's and Don'ts

### Do:
- **Do** keep draft blue for focus and agent edits only.
- **Do** set titles, the wordmark, the gloss and empty states in Literata and every control in Manrope.
- **Do** stage the paper: paste box as the first sheet, preview pages on the tinted desk with their shadows, dimmed in dark mode.
- **Do** use text labels on actions ("Download PDF", "New from template", "+ New"); icons accompany labels.
- **Do** keep transitions at 150–220ms on the shared ease-out for state changes; the first sheet settling (360ms) is the one authored entrance.
- **Do** keep the credit quiet and persistent: start footer and status bar.

### Don't:
- **Don't** add dark IDE chrome, tab strips or panels everywhere.
- **Don't** add ribbons or formatting toolbars.
- **Don't** use purple gradients, sparkles or glowing chat bubbles.
- **Don't** use mascots, emoji or bouncy motion.
- **Don't** replace the removed "passt" stamp with another badge, stamp, or gimmick.
- **Don't** load fonts or anything else from a remote host; fonts ship with the app.
