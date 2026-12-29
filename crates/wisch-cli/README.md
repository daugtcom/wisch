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
wisch ui bids/offer.md        # edit in the browser, on this computer
wisch save-version bids/offer.md --note "First offer"
wisch versions bids/offer.md  # saved versions and the next vN
wisch changelog bids/offer.md # generated changelog from diffs and notes
wisch diff bids/offer.md v1   # compare a version with another or current
wisch restore bids/offer.md v1 # restore a document from a saved version
wisch mcp --read-only         # serve this folder to an MCP client
```

`save-version` uses the next simple name (`v1`, `v2`, ...) unless `--name`
gives a custom name; `--note` is optional. The changelog is generated locally
from the diffs between saved versions and any notes, with no AI call.

`--workspace <dir>` picks the folder (the current one by default) and
`--json` prints results in the shape the agent tools use.

## In the browser

`wisch ui [file or folder]` serves the web app and the folder on
`127.0.0.1`, prints the address and opens it (`--no-open` only prints it,
`--port` fixes the port). The page works on the files directly, in Chromium,
Firefox and WebKit, and shows changes by other programs within about a
second. It stops with Ctrl+C or when its input ends, so give it an open
input when you start it in the background.

The address works once: the page trades its token for one that only that tab
holds, and reloading the tab keeps working. A second tab or browser needs a
new run. The browser is opened on a page in the state folder that only you can
read and that forwards to the address, so that the token is not in the process
list, where other users could take it first. The page is removed once used. If
the browser cannot read it, as some sandboxed Linux browsers cannot, open the
printed address yourself; do not pass it as a command line argument on a
shared computer. Programs running as you are not kept out: they can read your
files anyway.

Unsaved drafts and recent documents are kept per folder.
Files over 64 MiB do not open. When input is `/dev/null`, as from a desktop
entry, only Ctrl+C or ending the process stops it; `wisch ui &` in a shell
needs `</dev/null`, or the shell suspends it.

The web app is put into the program at build time: `mise run build:wisch`
builds it and `target/release/wisch`. A program built with plain `cargo`
has no web app; for development, `mise run build:ui` and
`wisch ui --assets dist-ui/client`.

### Not yet

To settle before a release:

- Each run uses a new port, and the browser keeps preferences and unsaved
  drafts per port. A draft is offered again only with the same `--port`.
- Outside changes are found by walking the whole folder once a second, and
  are shown without waiting for the writer to finish.
- The content security policy still allows inline scripts.
- A `WISCH_UI` variable in the environment makes `npm run build` write to
  `dist-ui` without the service worker.
- On Windows, a start without any input stops at once. Windows and Linux
  desktops and real Safari are untried.
- On FAT and exFAT, a folder deleted and recreated at the same path may be
  taken for the old one, and offered its drafts.
- Snap and Flatpak browsers may not read the forwarding page, and macOS opens
  it with whatever handles `.html` files. Check this on real desktops.

## Connect an assistant

Put `wisch` on your PATH, or replace it after `--` with the full path to
the executable. Pick the command for your client, replacing `/path/to/docs`
with the absolute path to the folder containing your documents:

```sh
claude mcp add --transport stdio wisch -- wisch mcp --workspace /path/to/docs
codex mcp add wisch -- wisch mcp --workspace /path/to/docs
opencode mcp add wisch -- wisch mcp --workspace /path/to/docs
```

Check with `claude mcp get wisch`, `codex mcp list` or `opencode mcp list`.
Try asking: “Use Wisch to list this folder and check `bids/offer.md`.”
The client starts Wisch over stdio. The folder is fixed until the client
restarts the server; without `--workspace` it is the process's working
directory, which can differ from the folder you have open.
Even `--read-only` needs the [per-user state directory](#files-it-writes)
to be writable and outside the workspace. It holds local filekit locks and
version counters. Use the same state directory for all writers.

Append `--read-only` to offer just `list_workspace`, `read_file`,
`get_layout_fields`, `validate`, `render_preview`, `list_versions`,
`get_changelog` and `compare_versions`. Otherwise all
[twelve agent tools](../../docs/spec/agent-commands.md) plus
`list_versions`, `get_changelog`, `compare_versions` and `restore_version`
are available. `save_version` takes an optional `name` (defaults to the next
simple number) and `note`. An edit using an outdated version returns `stale`:
read the file again before retrying. Sending and payment status are not part
of Wisch.

`render_preview` returns the page count and warnings as JSON. To see the
first six pages you need a client that displays MCP image blocks (JPEG).
`prepare_export` checks and compiles the document and records
an export in history, so it requires write access. It returns instructions
instead of PDF bytes. To save the file, run `wisch render bids/offer.md`
in the workspace. Each preview or export starts a separate compiler
process. Compiler output cannot appear on the MCP connection.

### Limits and interrupted work

- Requests are limited to 1 MiB per JSON line. Extra argument names are
  rejected. A field path and the value inserted there may nest 64 levels
  in total. `read_file` accepts UTF-8 text up to 1 MiB and rejects PDFs,
  invalid UTF-8 and ASCII control bytes other than tab, CR, LF and form feed.
- The server limits folder reads to 16 MiB per file and 48 MiB per tool
  call, including assets and history. Tool results are limited to 4 MiB,
  counting the JSON text fallback and images. For larger results use the
  local CLI or read the files directly.
- The serialized render project, including encoded assets, may occupy
  32 MiB. The compiler worker has 30 seconds; cancellation or disconnect
  stops it. These are not hard memory limits. Directory listing, analysis
  and project composition happen before the worker timeout. Typst can
  allocate memory and lay out all pages even for a six-page preview.
- Cancelling a queued operation skips it. A file operation already underway
  can finish. On disconnect the server allows up to two seconds for runtime
  shutdown. Read the file again before retrying a disconnected write.
  [Recovery after a crash](../wisch-core/README.md#recovering-an-interrupted-agent-edit)
  explains how to check for an extra history snapshot.

### Desktop apps

In Claude Desktop, use **Settings → Developer → Edit Config** and merge
this entry into `claude_desktop_config.json`, then restart the app:

```json
{
  "mcpServers": {
    "wisch": {
      "command": "/absolute/path/to/wisch",
      "args": ["mcp", "--workspace", "/path/to/docs", "--read-only"]
    }
  }
}
```

For ChatGPT workspaces with [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels),
configure the tunnel client to launch the same stdio command and arguments.
Choose **Tunnel** when [connecting the app](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt).
`wisch mcp` itself does not expose an HTTP endpoint.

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
- `save-version` records a kept named history entry (with optional note) in
  `.wisch/history/`; `restore` restores the document and records a new named
  `Restored from ...` entry without deleting older history.
- filekit's locks and version counters live in a per-user folder:
  `~/Library/Application Support/wisch` on macOS, `%LOCALAPPDATA%\wisch` on
  Windows, `$XDG_STATE_HOME/wisch` or `~/.local/state/wisch` elsewhere.

## Tests

`cargo test -p wisch-cli` runs the real program in temporary folders. It
also renders the sample documents into `target/cli-samples`;
`node scripts/compare-pdfs.mjs target/cli-samples` then compares their text
with the web app's.

## Distribution

The `wisch` binary can be distributed in three ways. None of these are
published yet: see the manual release checklist in `packaging/README.md`
(npm scope + trusted publishing, GitHub Release assets, Homebrew tap, and
a winget PR are still pending).

### npm `npx` (Node.js required only for npx)

```sh
npx -y wisch@<version> mcp --workspace /path/to/docs

# Or install a specific version and use locally
npm i wisch@<version>
npx wisch@<version> init --name "My practice" --language en-GB --currency EUR
```

The npm starter package `wisch@<version>` is a pure JavaScript starter with
optional dependencies for the native binary per platform. On installation,
npm picks only the matching optional dependency. The native packages are
scoped as `@daugt/wisch-<platform>` (`@daugt/wisch-darwin-arm64`,
`@daugt/wisch-linux-arm64`, `@daugt/wisch-linux-x64`,
`@daugt/wisch-windows-x64`); the `@daugt` npm
scope and the `wisch` starter name must be verified and owned before
publication.

Unsupported platforms get a clear error instead of a crash.

### Homebrew (macOS / Linux)

The formula source is prepared at `packaging/homebrew/wisch.rb`
(`url`/`sha256` are placeholders). It is **not** installable until a
versioned formula/tap exists and a maintainer has opened the tap PR after
the first release:

```sh
# Future command once the tap is published
brew install daugt/tap/wisch
```

### winget (Windows)

Manifests are prepared under `packaging/winget/` (`version`, `installer`,
`locale`). They are **not** installable until the release zip is uploaded
and the manifests are accepted into `microsoft/winget-pkgs` (a maintainer
submits the PR). Afterward:

```sh
winget install --id daugt.wisch
```

### Direct download

Direct-download archives (`wisch-<platform>-<version>.tar.gz` on macOS/Linux,
`wisch-windows-x64-<version>.zip` on Windows) are attached to the GitHub
Release once CI has archived them and a release has been tagged by hand —
see <https://github.com/daugtcom/wisch/releases>. Node.js is only needed for
`npm i`/`npx`; unpacked binaries need no Node.js.

### MCP smoke check, 2026-12-24

On Apple silicon, the first launch of a fresh release binary took 714 ms
from process creation to the `initialize` reply (protocol `2025-11-25`,
`WISCH_TEST_FORBID_COMPILER=1`). Ten more launches had a median of 6.6 ms.
This includes macOS's first-launch check; the disk cache was not flushed.
The child-process tests also cover the `2026-07-28` protocol without
`initialize`.

Claude Code 2.1.352, Codex CLI 0.177.4 and OpenCode 2.5.1 each called
`list_workspace` on a read-only release server and returned `sample.md`.
Codex used `mcpServer/tool/call` through its app server. For Claude Code
and OpenCode, a local scripted model endpoint requested the tool and
checked that the client sent the file name back. This checks transport and
tool execution, not a hosted model's tool selection or image display.
