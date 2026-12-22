# Changelog

All notable changes to Wisch are documented here. The format follows Keep a Changelog, and versions follow Semantic Versioning.

## 0.1.0 (2026-12-21)

### Added

- Local-first Markdown and plain-text editor with live PDF preview.
- Typst PDF engine compiled to WebAssembly and run in the browser, with offline support after the first visit.
- Five built-in layouts: plain, letter, proposal, agreement and invoice.
- Three built-in themes: Classic, Modern and Compact.
- Templates managed in Settings: read-only starter templates (Letter and Mutual NDA) that can be copied into `templates/` as ordinary editable, deletable files, new template creation, alongside workspace templates with previews, editing, duplication, rename, delete and direct use. Built-in groups in the Settings sidebar start collapsed.
- Reusable profiles, themes, layouts and templates managed together in Settings, with visible built-in layouts and themes that can be previewed and copied into the workspace.
- Workspace defaults for profile, theme, layout, paper format (A4 or US Letter) and document language in `wisch.json`; the paper format applies to preview and PDF export.
- Version history with compare, whole-version restore and field or text-change restore.
- Mark as sent with an optional note, date and saved PDF.
- AI assistant workflows: Copy for AI, Paste from AI, an AGENTS.md format guide that tells folder-workspace agents to inspect profiles, templates, layouts, themes and wisch.json directly, and a WebMCP bridge with 12 version-checked tools.
- Browser workspace in private storage, local folder workspaces in Chrome and Edge, and an in-memory fallback for private windows.
- Resizable editor and settings panes with remembered sizes.
- Keyboard shortcuts with a live searchable reference (open with `?` or `Mod+/`); `Mod+,` opens Settings and `Mod+Alt+,` opens Preferences.
- Documents can be dragged between folders and back to the workspace root in the Files sidebar. Templates stay visible there; system files (profiles, themes, layouts, wisch.json and AGENTS.md) are hidden by default and can be shown from the workspace menu, with their real editing in Settings.
- Fullscreen preview, floating Document Picture-in-Picture preview where the browser supports it with full-bleed pages and a bottom control bar that reveals while the cursor is in the PiP window or when focused, zoom controls, fit-to-width and fit-to-height toggle, and opening the rendered PDF in a new tab.
- Optional dark PDF preview in Preferences with neutral dark gray paper and light ink; exports stay unchanged.
- Interface languages: English, German, French, Spanish and Italian.
- Separate document language with built-in locales and user-added BCP 47 tags.
- Preferences for appearance, language and local storage, including a request for persistent browser storage.
- About page, Settings page and this changelog.
- SEO and generative-engine metadata: JSON-LD, Open Graph and Twitter cards, sitemap, robots.txt and llms.txt.

### Changed

- Unified brand, themes, layouts, profiles and workspace defaults in one Settings page.
- Localized built-in PDF layouts and page labels for English, German, French, Spanish and Italian.
- Replaced Atkinson Hyperlegible with Inter as the bundled base font, alongside Literata and Manrope.
- Polished the built-in layouts, starter templates and Start screen.
- Removed the full stop from the Wisch wordmark.

### Fixed

- Changing Body or Heading font in a workspace theme now updates the preview and PDF output for all base fonts.
- Duplicating, renaming, moving and deleting documents, templates and folders works consistently from the sidebar.
- Settings editors now highlight JSON syntax.
- Resize handles align with pane edges, and the Fields pane fits its content until resized.
- Phone layouts no longer overflow horizontally, and bottom-bar Preferences is a proper button.
- Theme color changes update the preview reliably.
