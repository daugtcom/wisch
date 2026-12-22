# Theme JSON

Status: implementation of [Profiles, themes and layouts](profiles-themes-layouts.md). A theme lives in `themes/<id>/theme.json`; asset paths are relative to that folder and nothing is fetched from the internet. The themes shipped with Wisch (`classic`, `modern`, `compact`) are listed in [Built-in themes](builtin-themes.md).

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
    "body": "Barlow",
    "heading": "Literata",
    "files": ["fonts/Barlow-Regular.otf", "fonts/Barlow-Bold.otf"]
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
| `fonts.body`, `fonts.heading` | string | `Inter` | Font family names selected by Typst. The bundled base families are `Inter`, `Literata` and `Manrope`; any other name needs font files. |
| `fonts.files` | string[] | none | Optional `.ttf` or `.otf` font files relative to the theme folder. Typst cannot load `.woff` or `.woff2`. |
| `sizes.body`, `sizes.small`, `sizes.h1`, `sizes.h2`, `sizes.h3` | number (pt) | `11`, `9`, `24`, `16`, `13` | Positive. |
| `spacing.paragraph` | number (mm) | `3` | Zero or more. |
| `spacing.margin.top/right/bottom/left` | number (mm) | `22` | Zero or more. |

All fields except `name` are optional and missing ones use their defaults. Paths must stay inside the theme folder: absolute paths, backslashes and `..` escapes are invalid. Font file entries that are not relative `.ttf` or `.otf` paths are dropped with an `invalid-font-file` diagnostic.

Parsing never throws. Every invalid field produces an error diagnostic with `severity`, `code`, `message` and `path` (such as `colors.accent`, `fonts.files[0]` or `spacing.margin.left`), and that field falls back to its default. A missing or invalid `name` falls back to `Untitled`. Missing media or fonts still block export as described in [Workspace](workspace.md).

Family names in `fonts.body` and `fonts.heading` are not validated against the built-in families when parsing: whether a family is available can only be checked after the theme's font files are loaded. The render pipeline checks that each family is built-in or provided by a loaded font file. Names of families Wisch no longer bundles, such as `Atkinson Hyperlegible` in older themes, stay valid and render with the `Inter` fallback until the theme provides their font files.

## Rendering

`themeToTypst(theme)` turns a parsed theme into a Typst preamble that sets the page margins, body text font, size and colour, paragraph spacing, heading font and sizes, and defines `wisch-theme` with `accent`, `muted` and `logo` (a path or `none`) for layouts. `font:` always receives the theme's family names, never file paths. All values are string-escaped. The Typst worker always loads the bundled base families (`BUNDLED_FONT_FILES` in `src/core/theme/builtin.ts`) from same-origin assets, so built-in and workspace themes can use `Inter`, `Literata` and `Manrope` in preview and export, offline. `Inter` is loaded first and is the fallback family. Theme font files are passed to the renderer as bytes and loaded next to them for the compile.
