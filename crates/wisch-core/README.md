# wisch-core

The Rust core of Wisch: read a document, check it and create its PDF, and
work with a whole workspace: its files, history, templates, ZIP transfer and
the agent tools. It has no file system, network, clock or environment access
of its own, so the same code serves the command line tool, the MCP server
and, through WebAssembly, the web app. Files come through the filekit
`Storage` trait (a folder, memory, later browser storage) and the time
through the caller.

The TypeScript core in `src/core` is the reference. Modules mirror it:

| Rust | TypeScript |
|---|---|
| `document/` | `frontmatter/parse.ts`, `validate.ts`, `record.ts` |
| `diagnostics.rs` | `diagnostics/` |
| `settings.rs` | `settings/resolve.ts` |
| `formulas/` | `formulas/` |
| `placeholders/` | `placeholders/` (MiniJinja instead of Liquid) |
| `markdown/` | `markdown/` (`markdown` crate plus our directives) |
| `theme/` | `theme/` |
| `layouts/` | `layouts/` (the `.typ` files are shared) |
| `assets.rs` | `assets/resolve.ts` |
| `workspace/` | `workspace/index.ts`: `classifyFile`, suggestions, the live index |
| `pipeline.rs` | `analyzeSource` in `agent-commands/analyze.ts`, `pipeline/index.ts` |
| `render.rs` | the Typst worker (Typst 0.14.2, in memory) |
| `wasm.rs` | the browser interface: `new Engine(fonts)`, `check`, `render` |
| `storage.rs` | `readText` and `writeText` in `storage/provider.ts`, over filekit |
| `history/` | `history/` (with a port of jsdiff's `diffWordsWithSpace`) |
| `sync/` | `sync/`: outside changes, conflicts, recovery drafts |
| `move_files/` | `move/` (`move` is a Rust keyword) |
| `templates.rs` | `templates/` |
| `workspace_zip/` | `workspace-zip/` (its own small ZIP reader and writer) |
| `agents/` | `agents/`, with a format guide for MiniJinja |
| `agent_commands/` | `agent-commands/` |
| `collation.rs` | `localeCompare`, used for sorting |

The shared crates `frontmatter` (YAML edits that keep comments and layout) and
`numbers` (exact decimals, number, money and date formats) contain no Wisch
rules.

## Tests

```sh
cargo test --workspace --all-features   # includes the reference replay
node scripts/compare-pdfs.mjs           # PDF text of the samples, after the tests
node scripts/compare-engines.mjs        # both engines on fixtures/core/compare-cases.json
npx vitest run --config scripts/interop.config.mjs   # history across cores, after the tests
node scripts/wasm-size.mjs              # browser download size
node scripts/wasm-check.mjs             # the browser engine survives deep input, after wasm-size
```

`compare-engines.mjs` runs the same cases through the TypeScript core and
the Rust core (`examples/compare.rs`) and prints which agree. A case that is
meant to differ says why in `differs`; any other difference fails. Add a
case whenever a bug is found in either engine.

`npx vitest run --config scripts/fixtures.config.mjs` records every call to
the reference functions made by the TypeScript tests into
`fixtures/core/calls.jsonl`, and renders the sample documents (the spec
examples and the longer ones in `scripts/samples/`) into
`fixtures/core/samples.json`. `tests/reference.rs` replays every call; the
`frontmatter` crate replays the YAML edit calls, and
`tests/reference_workspace.rs` the calls of the workspace, history, move,
template and agent parts (pure functions; the ones that use storage are
covered by the ported tests). `tests/pdf.rs` runs the samples through the
whole pipeline, compares `main.typ`, `body.typ`, settings and problems, and
writes the PDFs that `compare-pdfs.mjs` checks. The same run records the
agent tool schemas into `fixtures/core/agent-schemas.json`.

`scripts/interop.test.mjs` lets the TypeScript core write a real folder with
history and a ZIP into `fixtures/core/interop/`; `tests/interop.rs` reads
them with filekit's `Folder`, goes on writing, and writes its own into
`target/interop/`, which the second TypeScript test reads and extends.

## In the web app (experimental)

The editor can use this engine instead of the TypeScript path. It is a first
slice of issue 79 and off by default:

```sh
WISCH_RUST_ENGINE=1 npm run dev        # or npm run build
WISCH_RUST_ENGINE=1 npm run test:e2e -- rust-engine
node scripts/check-asset-sizes.mjs     # after a flagged build
```

The build needs what `scripts/wasm-build.mjs` names; a normal build needs no
Rust and contains no Rust engine. In such a build, choose the engine in the
browser console with `localStorage.setItem('wisch:engine', 'rust')` and
reload. Changes to Rust code need a restart of the dev server.

With it, the preview, Download PDF, Open PDF, Mark as sent and the problems
list come from this engine. The TypeScript checker still runs: its blocking
problems also block export while the two disagree. Agent tools, including the
PDF they prepare, and the settings previews still use TypeScript.

`Engine.run` asks for the workspace files it reads and is called again with
them, so no other file is read or copied. The production build splits the
module into parts and the service worker caches them only once used, so
offline use needs one visit with the engine selected.

## Templates

Placeholders use [MiniJinja](https://docs.rs/minijinja) 3.1 without loaders,
includes, imports or macros. Fuel bounds the work and memory, and the output
is limited to 1 000 000 bytes. Most documents only use `{{ field }}`, which
is unchanged. Differences from the Liquid syntax used before:

| Liquid | MiniJinja |
|---|---|
| `{{ total \| money: "USD" }}` | `{{ total \| money("USD") }}` |
| `{{ n \| number: 1, 3 }}` | `{{ n \| number(1, 3) }}` |
| `{{ name \| upcase }}`, `downcase` | `upper`, `lower` |
| `{% unless x %}` | `{% if not x %}` |
| `{% elsif %}` | `{% elif %}` |
| `{% assign x = 1 %}` | `{% set x = 1 %}` |
| `forloop.index`, `forloop.last` | `loop.index`, `loop.last` |
| `{% for i in (1..3) %}` | `{% for i in range(1, 4) %}` |
| `items.size`, `items.first`, `items.last` | `items \| length`, `\| first`, `\| last` |
| `a contains b` | `b in a` |
| `x == empty`, `x == blank`, `nil` | `not x`, `none` |
| `{% capture %}`, `{% case %}`, `{% comment %}`, `{% echo %}` | `{% set x = … %}`, `{% if %}`/`{% elif %}`, `{## … ##}`, `{{ … }}` |

Every tag is checked before rendering, so old forms get a problem that names
the new form wherever they are used, also in conditions. Only code inside
tags counts: plain text, string literals and raw blocks are never checked.
`items.size` is only an old form when `items` is a list; a field that is
really called `size` stays a field. Comments are `{## … ##}`, because `{#id}`
labels headings. Filters: `upper`, `lower`, `trim`, `length`, `join`, `first`,
`last`, `default`, `money`, `number`, `date`. Block `{% set x %}…{% endset %}`
and `{% filter %}` blocks are rejected with a message: captured output would
hide placeholder problems.

What a placeholder prints:

- A blank or unknown field gives a blocking problem and prints `⟨name⟩`, also
  when a filter or operator follows, as in `{{ note | upper }}` or
  `{{ qty * price }}`. Each field the expression reads directly is checked,
  not filter arguments and not the condition of an inline `if`.
- `default(…)` covers blank and missing fields, like Liquid's `default`: it
  also replaces none and empty text. When the first name of the path is
  unknown, as in a typo, the default is used and a warning stays.
- Booleans print as `true` and `false`. Printing a list or an object is a
  blocking problem; print one item or field, or use `join`.
- Conditions follow MiniJinja: `0`, empty text, empty lists and none are
  false. In Liquid only `false` and none were, so this is an accepted
  difference: `{% if discount %}` with `discount: 0` now leaves the sentence
  out. `{% if discount != none %}` shows it for any value that is set.

Arithmetic works on whole numbers. A decimal from frontmatter, such as
`19.99`, is not used for arithmetic in templates; the problem points to
formulas, which stay the exact way to calculate.

A tag alone on its line disappears with that line; an inline tag keeps the
line break that follows it, as before.

## Numbers

Formula results are stored like the TypeScript core stores them: as 64-bit
floating point numbers, computed exactly first with 64 significant digits.
Results with up to 15 significant digits print unchanged, and `=10 / 3`
prints `3.3333333333333335`, not 64 digits.

Decimal values typed in frontmatter keep the digits as written: `0.10` prints
`0.10` and `150.00` prints `150.00`, and money formatting uses the exact
value.

## Workspaces, history and agent tools

Everything that touches files is `async` and generic over
`filekit::Storage`, so it runs on a `Folder` in the command line tool, on
`Memory` in tests, and later on browser storage. The futures need no
runtime of their own; `futures_lite::future::block_on` is enough for a
folder. Nothing reads a clock: history takes a `history::Timestamp`
(milliseconds since 1970, like a JavaScript `Date`), and the agent tools
take a `Clock` with `now()` and the user's local `today()`.

For the command line tool and the MCP server, the agent tools are the
entry point:

```rust
use wisch_core::agent_commands::{AgentCommands, Clock, TOOL_NAMES, tool_schemas};

let commands = AgentCommands {
    storage: folder,              // any filekit::Storage
    clock: &clock,                // impl Clock
    renderer: Some(&compiler),    // render::Compiler, or None
    browser_locale: "en-GB".into(),
};
let schemas = tool_schemas();     // MCP tool list: name, description, input and output schema
let result = commands.call("set_field", &input).await;  // {ok, value} or {ok: false, error}
```

`call` takes the tool name and JSON input exactly as the TypeScript tools
do and returns the same JSON; the PDF and page images are base64 strings.
Each tool is also a method (`commands.validate(&input)`, …), and
`render_preview` and `prepare_export` return the bytes directly.
`tool_schemas()` is `schemas.json`, generated from
`src/core/agent-commands/schemas.ts` and checked against the recording.
There is no tool for "Mark as sent": it is a human action.

The other modules, for the app and the command line:

| Module | Main functions |
|---|---|
| `workspace` | `classify_file`, `WorkspaceIndex::load`, `apply(events)`, `resolve` |
| `history` | `record_entry`, `list_entries`, `read_entry`, `rename_document_history`, `prune_entries`, `compare_sources`, `compare_entries`, `latest_sent_entry`, `restore_entry`, `restore_field`, `restore_text_changes` |
| `sync` | `DocumentTracker` (`open`, `edit`, `apply(events)`, `save`, `resolve_conflict`), `recover_after_reconnect` |
| `move_files` | `rename_entity`, `move_document` |
| `templates` | `create_from_template`, `duplicate_document`, `save_as_template` |
| `workspace_zip` | `export_workspace_zip`, `import_workspace_zip` |
| `agents` | `FORMAT_GUIDE`, `collect_copy_for_ai_text`, `extract_markdown_from_ai_answer`, `write_agents_md` |

filekit watches by polling. The workspace index and the document tracker
therefore do not subscribe: the caller polls its `Watch` (after a file
system notice, after saving, on a timer) and passes the events to `apply`.

### Not losing data

- Every write states the version tag it expects. An agent edit based on an
  old tag, a save after an outside change, a move or rename of a file that
  changed meanwhile: each writes nothing and reports the conflict or
  `stale`.
- History writes an entry's file before the manifest that lists it, and the
  manifest before the index. If a step fails, at worst an unlisted file is
  left behind; the next record of the document links it again.
- Agent edits publish the history first, then the document, for both new
  and existing documents. The folder checks the captured source tag under
  the same writer lock as the history changes, including `save_version`
  and `prepare_export`. A failed write rolls back earlier changes by tag
  (`tests/agent_commands.rs` fails every write in turn).
- Moves and renames create the new files first and delete the old ones only
  if unchanged, so a failure leaves a file twice, never not at all.
- Restoring records the current text before overwriting it.

### Recovering an interrupted agent edit

The document rename is the commit point. If Wisch stops before it, the old
document (or its absence) is authoritative. History may contain an extra
snapshot; it is not proof that the edit landed. Reopen the folder and read
the document again before retrying. For an interrupted creation, compare
the proposed text with the `created` snapshot and retry with a null base
only if the document is still absent. To recover the proposed text manually,
look up the path in `.wisch/history/index.json`, then the entry's `file`
in that folder's `entries.json`. Copy the `.md` snapshot to a new path for
review. If the index was not linked yet, inspect the history folders
directly, including unlisted `.md` files. A later record can relink an
unindexed manifest. Do not delete history to resolve a conflict.

These are separate atomic renames, not a transaction across a crash.
Readers and editors that do not use filekit's lock can see intermediate
states. If rollback itself fails, the error names the file that could not
be restored. Preserve the folder and follow the same recovery procedure.

## Intended differences from the TypeScript core

1. Template syntax, as in the table above. The 13 recorded cases are listed
   with reasons in `tests/differences.json`. The loop limit is fuel instead of
   exactly 10 000 iterations; at least 10 000 iterations with a few
   placeholders each work.
2. Templates as described under "What a placeholder prints": conditions,
   `default(…)`, lists and objects, and blank fields behind filters.
3. Decimal frontmatter values print as written (`0.10`, `150.00`); the
   TypeScript core prints JavaScript numbers (`0.1`, `150`). Numbers with
   leading zeros stay text: `zip: 01234` prints `01234`, where TypeScript
   prints `1234`.
4. A text directive needs a label: `:name[label]`. Without one it stays
   text, as typed. Both cores keep `10:30` and `a:b`; for `:name{x=1}`
   the TypeScript core drops the text and warns about an unknown directive.
5. A block directive after a list marker (`- ::pagebreak`) stays text.
6. Directive attributes decode numeric character references and `&amp;`,
   `&lt;`, `&gt;`, `&quot;`, `&apos;` and `&nbsp;`, not every HTML entity.
7. YAML syntax errors come from a different YAML library. The common
   messages (duplicate keys, missing quote, unclosed `[` or `{`) are worded as
   before; others use the new library's wording and may name another line.
8. The detail of an invalid `wisch.json` comes from `serde_json`.
9. A missing profile, theme or layout always gets the closest existing name
   as a suggestion, as the app's workspace index does.
10. Money and numbers: a negative amount that rounds to zero prints without
    a minus sign (`0,00 €`, not `-0,00 €`). Text such as `0x10` is not a
    number. A date and time without an offset, such as `2026-12-31T00:30`,
    prints the day as written; TypeScript reads it in the machine's time
    zone, which can give the day before.
11. Chains such as `a + b + c` may have up to 256 terms.
12. Markdown nested more than 100 levels deep (quotes, lists, containers),
    or with more than 400 open emphasis markers or brackets, gets the
    blocking problem `nesting-too-deep` and the body is shown as plain text.
    The code is new; the editor's list of problem codes does not know it yet.
13. Currency symbols come from ICU4X data: `JP¥` where Intl writes `JPY` in
    French, Spanish and Italian, and `€` where Intl writes `EUR` in de-CH.

In the workspace, history and agent parts (all 1 615 recorded calls of
their pure functions replay without a difference):

14. The workspace index and the document tracker take watch events through
   `apply` instead of subscribing; dropping them replaces `dispose`.
15. Sorting follows `localeCompare` exactly for ASCII and Latin letters with
    accents; other scripts sort by code point, close to ICU but not exact.
16. History times are read as ISO 8601 (`2026-12-19`,
    `2026-12-19T09:30:00.000Z`, `…+01:00`). A time without an offset counts
    as UTC; `Date.parse` takes it as local time. Wisch always writes UTC.
17. A broken `index.json` or `entries.json` is a `history::Error::Corrupt`
    (an `internal` error for agents) instead of a thrown error. Invalid JSON
    is worded by `serde_json`.
18. Restoring takes the time as a parameter and edits a restored list item
    or removed field in place, keeping comments; TypeScript rewrites the
    whole frontmatter there.
19. The top-level `template` field is found through the YAML syntax tree,
    so a quoted key or a comment under the value is handled too; TypeScript
    reads the indentation of lines. Both leave nested keys alone and take
    every line of the value.
20. A tracked document that did not exist when it was opened is only
    created if still missing when saved or kept; TypeScript writes it
    unconditionally. A save that finds the file deleted reports a deletion
    conflict. Paths are normalized when the tracker opens.
21. The key-value recovery store only reads `wisch:recovery:` keys; there
    is no `localStorage` fallback, the caller passes the store.
22. ZIP archives use a fixed 1980-01-01 time, so the same files give the
    same archive; fflate uses the current time. The reader checks every
    CRC and size and rejects ZIP64, encryption and other compression
    methods.
23. `normalize` also rejects filekit's temporary names
    (`.filekit-tmp-` and 32 hex digits) and, on Windows, names Windows
    cannot store.
24. Agent tools: `render_preview` includes up to six JPEG page images with
    the `pages` feature (enabled by the CLI, off for the browser build).
    Typst warnings are not passed on yet.
    PDF and page bytes in `call` results are base64. An unknown tool name is
    `invalid-input`. Folder-only storage failures (permission denied for
    one entry, lock timeout, I/O) are `internal` with the message. A
    non-integer `occurrence` is refused before an empty `find` is.
25. Copy for AI and `AGENTS.md` carry the MiniJinja format guide.
26. A document without `currency` uses its profile's `currency`, for
    `money` and for layouts, so the currency `wisch init` asks for applies.
    The TypeScript core reads only the document's.

## Known gaps

Small differences that are not fixed yet, with what people see:

- In a GFM table, a row that starts with `$` (`$5 | ok`) ends the table; the
  row is printed as a paragraph after it, with its `|`.
- `{%- if x -%}` with whitespace control trims all surrounding whitespace,
  as Jinja does; Liquid kept the indentation of the next line.
- YAML edits refuse what would lose comments or anchors: replacing a mapping
  that contains a comment with a single value, turning a value into a
  mapping, or changing an anchored value. The edit fails and the source stays
  unchanged; the TypeScript core makes the edit and drops the comment.

## TypeScript tests without a Rust counterpart

All other test cases of the ported parts are covered by the recorded calls or
by the Rust tests in `tests/`.

- `diagnostics.test.ts`, the three `DIAGNOSTIC_CODES` tests: the code registry
  is editor metadata. The blocking rule itself is replayed through every
  recorded `isBlocking` and `canExport` call.
- `pipeline.test.ts`, "counts PDF pages from the page tree": Typst reports the
  page count directly.
- `theme/parse.test.ts`, "exposes a complete zod schema" and "keeps the
  built-in fonts constant": TypeScript-only schema objects and constants.
- `pipeline.test.ts`, two `typstValue` calls with a JavaScript `Date` and
  `NaN`: neither can come from YAML or JSON input.
- `layouts/builtin/builtin.test.ts` and `pipeline.test.ts` compile layouts
  with every built-in theme through typst.ts. Rust compiles the eight sample
  documents, which cover every built-in layout with the default theme.
- `workspace/index.test.ts`, "stops updating after dispose": the Rust index
  changes only when the caller applies events, and dropping it is the
  dispose.
- `sync/recovery.storage.test.ts`, "uses globalThis.localStorage when no
  storage is injected": there is no global storage in Rust.
- `storage/memory.test.ts` and `storage/contract.ts` test the TypeScript
  providers; filekit has its own contract tests for `Memory` and `Folder`.

The 205 other test cases of the workspace, sync, history, move, templates,
workspace ZIP, agents and agent command tests have Rust counterparts with
the same names in `tests/`, plus Rust-only tests for the differences above,
for stale edits through every tool and for failures between a document
write and its history entry.
