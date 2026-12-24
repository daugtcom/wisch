# wisch

The command line tool: set up a folder, check documents and create their
PDFs, offline, with the same core, fonts and Typst version as the web app.

```sh
wisch                         # overview
wisch init                    # profile, wisch.json and AGENTS.md
wisch validate bids/offer.md  # problems with file, line and a fix
wisch render bids/offer.md    # bids/offer.pdf; -o, --force, --watch
wisch fields invoice          # the fields a layout reads
wisch guide                   # the format guide for documents
```

`--workspace <dir>` picks the folder (the current one by default) and
`--json` prints results in the shape the agent tools use.

## For scripts

- Results go to stdout, everything else to stderr.
- Exit codes: 0 success, 1 a problem in a document or a failed operation,
  2 wrong usage.
- Without a terminal, or with `NO_COLOR`, there is no logo, colour or
  spinner, and nothing is asked: `wisch init` takes `--name`, `--address`,
  `--language`, `--currency` and `--layout`, and only the name is required.
- `SOURCE_DATE_EPOCH` fixes the date, for the same PDF on every run.

## Files it writes

- `init` creates `profiles/<name>.json`, `wisch.json` and `AGENTS.md`, and
  never overwrites an existing file.
- `render` writes the PDF through a temporary file and a rename, so a
  failed render leaves no half-written PDF and keeps an existing one. An
  existing PDF is only replaced with `--force`. It also records an export
  entry in the history, as the web app does.
- filekit's locks and version counters live in a per-user folder:
  `~/Library/Application Support/wisch` on macOS, `%LOCALAPPDATA%\wisch` on
  Windows, `$XDG_STATE_HOME/wisch` or `~/.local/state/wisch` elsewhere.

## Tests

`cargo test -p wisch-cli` runs the real program in temporary folders. It
also renders the sample documents into `target/cli-samples`;
`node scripts/compare-pdfs.mjs target/cli-samples` then compares their text
with the web app's.
