# Theme JSON

Status: implementation of [Profiles, themes and layouts](profiles-themes-layouts.md). A theme lives in `themes/<id>/theme.json`; asset paths are relative to that folder and nothing is fetched from the internet.

```json
{
  "name": "Daugt",
  "logo": "logo.svg",
  "colors": {
    "text": "#1f2937",
    "accent": "#165949",
    "muted": "#6b7280"
  },
  "fonts": {
    "body": "Atkinson Hyperlegible",
    "heading": "fonts/Heading.otf"
  },
  "sizes": {
    "body": 11,
    "small": 9,
    "h1": 24,
    "h2": 16,
    "h3": 13
  },
  "spacing": {
    "paragraph": 3,
    "margin": { "top": 22, "right": 22, "bottom": 22, "left": 22 }
  }
}
```

| Field | Type | Default | Notes |
|---|---|---|---|
| `name` | string | required | Non-empty label. |
| `logo` | string | none | Path relative to the theme folder. |
| `colors.text`, `colors.accent`, `colors.muted` | `#rrggbb` | `#1a1a1a`, `#165949`, `#6b7280` | |
| `fonts.body`, `fonts.heading` | string | `Atkinson Hyperlegible` | A built-in font name or a font file path relative to the theme folder. The built-in font is `Atkinson Hyperlegible`. |
| `sizes.body`, `sizes.small`, `sizes.h1`, `sizes.h2`, `sizes.h3` | number (pt) | `11`, `9`, `24`, `16`, `13` | Positive. |
| `spacing.paragraph` | number (mm) | `3` | Zero or more. |
| `spacing.margin.top/right/bottom/left` | number (mm) | `22` | Zero or more. |

All fields except `name` are optional and missing ones use their defaults. Paths must stay inside the theme folder: absolute paths, backslashes and `..` escapes are invalid.

Parsing never throws. Every invalid field produces an error diagnostic with `severity`, `code`, `message` and `path` (such as `colors.accent` or `spacing.margin.left`), and that field falls back to its default. A missing or invalid `name` falls back to `Untitled`. Missing media or fonts still block export as described in [Workspace](workspace.md).

## Rendering

`themeToTypst(theme)` turns a parsed theme into a Typst preamble that sets the page margins, body text font, size and colour, paragraph spacing, heading font and sizes, and defines `wisch-theme` with `accent`, `muted` and `logo` (a path or `none`) for layouts. All values are string-escaped. Theme font files are passed to the renderer as bytes and loaded for the compile, offline; the bundled `Atkinson Hyperlegible` stays available as the default.
