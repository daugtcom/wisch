---
name: Wisch
description: Plain text. Proper paperwork. A calm desk in the daugt.com world, with one blue stamp.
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
  stamp-blue: "#1f3d8c"
  stamp-blue-soft: "#e3e8f5"
  field-green: "#3e6b45"
  error: "#b3261e"
  error-soft: "#f9e5e2"
  warning: "#8a5a00"
  desk: "#e4e9df"
  paper: "#ffffff"
  ground-dark: "#141a16"
  pane-dark: "#19201b"
  raised-dark: "#212a23"
  ink-dark: "#e2e9de"
  muted-dark: "#a9b6a7"
  line-dark: "#2d3830"
  stamp-blue-dark: "#93abef"
  field-green-dark: "#9cc69f"
  error-dark: "#f2948a"
  warning-dark: "#e7bb63"
  desk-dark: "#0e1310"
typography:
  display:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "2.75rem"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-0.025em"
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
  display-phone:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "2rem"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-0.025em"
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
  stamp:
    textColor: "{colors.stamp-blue}"
    rounded: "{rounded.xs}"
    padding: "2px 7px 3px"
---

# Design System: Wisch

## Overview

**Creative North Star: "The Calm Desk"**

Wisch is a desk in the daugt.com world: green-tinted ground, daugt's green ink, hairline rules and a serif voice for anything with a title. The interface is quiet so the paper can be the brightest thing on screen. In both light and dark mode the PDF preview is real white paper on a tinted desk; nothing else in the app is pure white except raised controls in light mode.

The system is restrained: neutrals tinted from the world plus one accent, Amtsstempel blue, which belongs to the stamp, focus and agent edits. Colour beyond that carries meaning only: daugt green marks fields and placeholders, red marks errors, amber marks warnings. It must not feel like an IDE, a Word clone, a generic AI app, or a toy; clear text labels win over mystery icons.

The one signature is the "passt" stamp: a double-ruled, slightly rotated blue mark that is pressed once into the status bar when a document has no problems, and onto the page on export.

**Key Characteristics:**
- Literata for titles and empty states, Manrope for every control, system mono only in code.
- Flat, tonal layering; shadows only on paper and popups.
- One accent (stamp blue), used for focus, agent edits and the stamp, never decoration.
- Light and dark follow the system setting; paper stays white.
- Motion only for state changes, plus the stamp press.

## Colors

Green-tinted neutrals from daugt.com, one office-stamp blue, and semantic red and amber.

### Primary
- **Amtsstempel Blue** (stamp-blue; stamp-blue-dark in dark mode): the stamp, keyboard focus rings, the text caret, the paste box's focus border, and (later) agent edits. Its soft tint (stamp-blue-soft) is only the focus halo around the paste box.

### Secondary
- **daugt Field Green** (field-green; field-green-dark): field keys in the Fields area, and placeholders once they are highlighted. Never used for actions.

### Neutral
- **Morning Ground** (ground): the app background and the editor surface.
- **Pane Wash** (pane): the second neutral layer for the files pane, status bar and the paste box footer.
- **Raised White** (raised): secondary buttons, menus and the paste box in light mode.
- **Sunken** (sunken): inline code chips.
- **daugt Ink** (ink): text, and the fill of primary buttons.
- **Muted Ink** (muted) and **Faint Ink** (faint): secondary text and metadata; faint is the floor for readable text (4.5:1 on ground).
- **Hairline** (line) and **Strong Hairline** (line-strong): pane dividers and control borders.
- **Desk** (desk): the preview pane's background behind white paper.
- **Error Red** (error, error-soft) and **Warning Amber** (warning): problems only.

### Named Rules
**The One Blue Rule.** Stamp blue means focus, agent edits or "passt". It never decorates, never fills a button and never marks a link.

**The Paper Stays White Rule.** The preview paper is #ffffff in both modes; dark mode darkens the desk, never the page.

**The Meaning-Only Colour Rule.** Red appears only for errors, amber only for warnings, green only for fields and placeholders.

## Typography

**Display Font:** Literata (with Georgia, serif), self-hosted variable woff2 (opsz, wght).
**Body Font:** Manrope (with ui-sans-serif, system-ui), self-hosted variable woff2 (wght).
**Mono Font:** system monospace stack, only for the code editor, the paste box and inline code.

**Character:** A bookish serif names things; a clear grotesque operates them. The pairing is daugt.com's.

### Hierarchy
- **Display** (500, 2.75rem; 2rem on phones; 1.1): the start screen headline only.
- **Headline** (500, 1.5rem, 1.2): section titles such as "Recent", and notices.
- **Title** (500, 1.0625rem): the document title in the top bar; pane titles such as "Fields" at 0.9375rem (560).
- **Wordmark** (560, 1.25rem; 1.5rem on the start screen): "Wisch" in Literata, top left on every screen.
- **Body** (400, 0.875rem, 1.5): controls and lists; the start screen lead runs at 1rem/1.7 with a 34rem measure.
- **Label** (600, 0.8125rem): buttons, tabs, field keys, file tree.
- **Status** (500, 0.75rem): the status bar.

### Named Rules
**The Serif Names, Sans Operates Rule.** Literata for headlines, document and pane titles, and empty-state sentences; Manrope for anything you click, type into or scan.

**The Mono Is Code Rule.** Monospace appears only where the user reads or writes source text.

## Layout

Desktop main screen: a 52px top bar (wordmark, document title, actions), then three panes in a grid (files 248px | fields over editor, min 340px | preview, min 380px, slightly wider), then a 32px status bar. Panes are separated by 1px hairlines, not gaps. The Fields area takes its content height up to 38vh above the editor.

Start screen: a single centred column, max 760px wide (as on daugt.com), 88px header, generous vertical rhythm (36px after the lead, 64px before "Recent").

At 760px and below the main screen becomes tabs (Edit / Fields / Preview) under the top bar; files move into a left sheet opened from a "Files" button; the Download label shortens to "Download". Spacing steps are 4, 8, 16, 24 and 48px.

## Elevation & Depth

Flat by default, with tonal layering (ground, pane, raised). Shadows exist only where something physically sits above the desk.

### Shadow Vocabulary
- **Paper** (`0 1px 2px rgb(38 58 43 / 0.12), 0 4px 14px rgb(38 58 43 / 0.08)`; deeper black in dark mode): PDF pages on the desk.
- **Popup** (`0 2px 4px rgb(38 58 43 / 0.08), 0 10px 28px rgb(38 58 43 / 0.14)`): menus and the phone files sheet.

### Named Rules
**The Only Paper Floats Rule.** Panels, buttons and lists never cast shadows; pages and popups do.

## Shapes

Gently rounded: 6px for buttons and recent rows, 5px for file tree rows, 8px for the paste box and menus, 4px for menu items, 3px for the stamp and inline code chips. Borders are 1px hairlines; the only heavier line is the stamp's 1.5px rule with a 1px outer rule.

## Components

### Buttons
- **Shape:** gently rounded (6px), 34px tall, Manrope 600 at 0.8125rem.
- **Primary:** daugt ink fill with ground-coloured text; one per view (Create document, Download PDF).
- **Secondary:** raised white with a strong hairline border; hover shifts to the hover tint.
- **Quiet:** transparent, for top-bar utilities such as Files.
- **Focus / Disabled:** 2px stamp-blue outline with 2px offset; disabled at 45% opacity.

### Inputs / Fields
- **Paste box:** raised surface, 8px radius, label inside the box, mono text, a pane-wash footer with the hint and the primary action. Focus moves the border to stamp blue with a soft blue halo.
- **Code editor:** borderless on the ground colour, mono 0.84375rem/1.7; focus shows a half-strength blue inset hairline and a blue caret.
- **Fields list:** key in field green (600), value in ink; blank values read "blank" in faint ink.

### Navigation
- **Top bar:** Literata wordmark linking to the start screen, a hairline divider, the document title, actions right.
- **File tree:** 30px rows with a drawn 16px file icon; the open document has the selected tint and 650 weight; non-document files are listed in muted ink and are not links.
- **Workspace menu:** Base UI menu with a radio group marking the current workspace with a check, then Open folder and Start screen.
- **Phone tabs:** equal-width tabs with a 2px ink indicator that slides between them.

### Status bar
Problems at left (the stamp, or a dot and "N problems" in red or amber), save state next ("Saved", "Saving…", "Changed outside Wisch, not saved" in red), agent state at right with a hollow ring.

### The Stamp
"passt" in Manrope 800, 0.8125rem, stamp blue, inside a 1.5px rule plus a 1px outer rule, rotated -4deg at 92% opacity. It enters with one press: from 1.7× scale and transparent to rest in 280ms on an exponential ease-out. Reduced motion skips the press.

## Do's and Don'ts

### Do:
- **Do** keep stamp blue for focus, agent edits and the stamp.
- **Do** set titles and empty states in Literata and every control in Manrope.
- **Do** keep the PDF paper white on the tinted desk in both modes.
- **Do** use text labels on actions ("Download PDF", "New from template"); icons accompany labels.
- **Do** keep transitions at 150–220ms on the shared ease-out, for state changes only.

### Don't:
- **Don't** add dark IDE chrome, tab strips or panels everywhere.
- **Don't** add ribbons or formatting toolbars.
- **Don't** use purple gradients, sparkles or glowing chat bubbles.
- **Don't** use mascots, emoji or bouncy motion.
- **Don't** load fonts or anything else from a remote host; fonts ship with the app.
