# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Founders and developers in small organizations, plus private individuals. They prepare tender responses, proposals, agreements, letters and the occasional invoice, by hand or by handing the writing to an assistant (ChatGPT, Claude, a coding agent). The motivating case is responding to a tender: reusing a previous bid for a new client without rebuilding the setup or cleaning up formatting in Word.

## Product Purpose

Wisch turns plain text into properly typeset PDFs, consistently. A person or their assistant writes Markdown; Wisch supplies the reusable setup (profile, theme, layout, templates), predictable edits and rendering, simple explicit rules and exact source history.

Success: the second document of a kind needs no re-setup and no Word cleanup, switching assistants loses nothing, and the user can see exactly what changed since the version they sent.

## Positioning

Use any assistant. Keep your setup, your files and every draft. Wisch is not another AI chat: the assistant decides what to write, Wisch makes the result consistent, reviewable and exportable. Documents are plain files in a folder the user owns, processed locally in the browser, with no account.

## Operating Context

- A browser tab next to an assistant; agents act in the tab through WebMCP or work directly on the files in a folder workspace.
- Folder workspaces often live in Git and are edited by coding agents and other editors at the same time.
- Documents are written in German and English; the interface is English first.
- Users archive the PDFs they send themselves; Wisch keeps the source history.

## Capabilities and Constraints

Settled in `docs/spec/`: Markdown with YAML frontmatter, Liquid placeholders, formulas, directives and references; templates (copied wording), profiles (facts), themes (look) and layouts (Typst page structure); browser and local-folder workspaces with the same file tree; source history; agent tools over WebMCP plus Copy for AI; local Typst rendering in a worker.

Constraints: no backend and no account for local use; nothing fetched from the internet while rendering; folder workspaces only in desktop Chrome and Edge; the Typst compiler is a ~7–11 MB compressed download on first use.

Out of scope for v1: cloud sync, hosted services, invoicing workflows, DOCX, signing, visual PDF comparison.

## Brand Commitments

- Part of daugt; planned at `wisch.daugt.com`. Name: Wisch, from the Austrian "a Wisch", a piece of paperwork.
- Taglines: "Plain text. Proper paperwork." (English, primary) and "Jeder Wisch ein Meisterwerk." (German).
- Follow daugt.com's style: minimal and calm. The user welcomes serif type where it fits.

## Evidence on Hand

None yet: no users, testimonials, usage numbers or case studies. Do not invent any. Real material for demos: the example letter, proposal, agreement and invoice in `docs/spec/`.

## Product Principles

1. The assistant writes; Wisch is predictable. Every operation does exactly what it says or refuses.
2. Files stay readable and useful outside Wisch.
3. Never silently change, substitute or lose anything: no invented dates, no swapped profiles, no overwritten edits.
4. Fast to first PDF: paste, download, done; the setup pays off on the second document.
5. Local use is free and unlimited.
