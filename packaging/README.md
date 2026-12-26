# Packaging

Sources for distributing wisch via npm (`npx`) and direct downloads.

## Directory layout

```
packaging/
  npm/                   # npm starter + native binary packages
    wisch/               # starter source (package.json, bin/wisch.js, README.md)
      test/              # starter exit-code / signal tests (starter.test.mjs)
    LICENSE              # shared MIT licence (copied into every package)
    stage-packages.js    # stages versioned npm packages from built binaries
    collect-notices.mjs  # collects Rust dependency and font licence texts
    dist/                # gitignored; staged tarballs live here during build
  homebrew/
    wisch.rb             # formula source (URL/SHA256 placeholders until first release)
  winget/
    daugt.wisch.version.yaml
    daugt.wisch.installer.yaml
    daugt.wisch.locale.en-US.yaml
  smoke/
    mcp-smoke.mjs        # MCP initialize / tools-list smoke test
    ui-smoke.mjs         # `wisch ui` serves the embedded web app
  verify-local.sh        # local end-to-end verification (stage, install, run)
```

## Naming scheme

One scheme is used by the workflow, the Homebrew formula, the winget
manifests and all docs:

| Platform | npm package | Release asset |
|---|---|---|
| macOS Apple Silicon | `@daugt/wisch-darwin-arm64` | `wisch-darwin-arm64-<version>.tar.gz` |
| macOS Intel | `@daugt/wisch-darwin-x64` | `wisch-darwin-x64-<version>.tar.gz` |
| Linux ARM64 | `@daugt/wisch-linux-arm64` | `wisch-linux-arm64-<version>.tar.gz` |
| Linux x86_64 | `@daugt/wisch-linux-x64` | `wisch-linux-x64-<version>.tar.gz` |
| Windows x64 | `@daugt/wisch-windows-x64` | `wisch-windows-x64-<version>.zip` |

Release assets are named `wisch-<platform>-<version>.<tar.gz|zip>` and are
attached to the GitHub Release. Each asset also gets a line in
`SHA256SUMS` in the same release.

The npm packages are scoped under `@daugt`. **Scope ownership must be
verified before publication**: the `@daugt` scope has to be created/owned by
the publishing npm account, and the `wisch` starter name on the npm registry
must be checked and reserved. Nothing has been published yet and no name is
claimed to be available.

## npm starter

`packaging/npm/wisch/` is the `wisch` npm package. It is pure JavaScript
with `optionalDependencies` per platform (the `@daugt/wisch-<platform>`
packages above) with `os`/`cpu` fields so npm installs only the matching
one. Native packages deliberately have no `bin` entry, so only the starter
creates `node_modules/.bin/wisch`. `bin/wisch.js` resolves the installed
optional dependency via `createRequire`, spawns `bin/wisch` (or `wisch.exe`)
with `stdio: 'inherit'`, forwards SIGINT/SIGTERM/SIGQUIT to the child and exits
with the child's exit code, or `128 + signum` when the child dies from a signal.
Spawn failures get a short error instead of a Node stack trace. Unsupported
platforms get a clear error and exit code 1.

Linux packages declare `libc: ['glibc']` and are built on Ubuntu 22.04 for
broader compatibility. Alpine/musl is not supported.

Intended usage once published:

```sh
npx -y wisch@0.1.0 mcp --workspace /path/to/docs
npx -y wisch@0.1.0 init --name "My practice" --language en-GB
npx -y wisch@0.1.0 render bids/offer.md
```

Node.js is only needed for `npm i` / `npx`; once the native binary is on
`PATH`, no further Node.js interaction is needed.

## Staging script

`packaging/npm/stage-packages.js` reads native binaries from
`target/<triplet>/release/wisch(.exe)` (with a host `target/release`
fallback only for the host triplet), writes `bin/` + `package.json` +
`README.md` + `LICENSE` + `notices/` into a temp directory, then `npm pack`s
each into the output directory. Run `npm ci` and
`node packaging/collect-notices.mjs` first to generate `target/notices` from
Cargo metadata, the web app's npm packages and the bundled font OFL texts:

```sh
node packaging/npm/stage-packages.js --version 0.1.0 --out dist
```

It uses Node `fs` APIs only (no shelling out to `cp`/`chmod`, works on
Windows), and it never deletes the output directory: only its own
`staged/` scratch area is cleared, so release archives written next to the
tarballs survive a re-run. A platform with no local binary is skipped with
a warning — build it first, with the web app of `wisch ui` embedded:

```sh
mise run build:ui
WISCH_UI_DIST=dist-ui/client mise exec -- cargo build --locked --release --target <triplet> -p wisch-cli
```

Without `WISCH_UI_DIST` the binary builds, but `wisch ui` has no web app.
For the host alone, `mise run build:wisch` does both steps.

Binaries are **not committed**; CI builds them from source on matching
runners and stages the packages there.

## CI workflow

`.github/workflows/build.yml` takes its toolchain versions from `mise.toml`:

- `web-ui` job builds the web app of `wisch ui` once (`mise run build:ui`).
- `build` job builds **five** targets, each natively (macOS arm64 on
  macos-latest, x64 on macos-15-intel; Linux x64 on ubuntu-22.04, arm64 on
  ubuntu-22.04-arm; Windows x64 on windows-latest) with that web app
  embedded, runs the unit, CLI, UI and MCP tests for each, collects licence notices, archives each binary with those notices as
  `wisch-<platform>-<version>.tar.gz|zip` plus standard `hash  name`
  SHA-256 lines, stages the npm packages and uploads `dist/` as artifacts.
- `assemble` job collects the five direct-download archives, the six npm
  tarballs (five native packages plus the starter) and one combined
  `SHA256SUMS` into the `wisch-release` artifact, then verifies every
  checksum. It does not create a GitHub Release or publish anything.
- `smoke` job, on all five platforms, downloads that assembled artifact, verifies its checksums,
  runs the starter tests, picks the starter and native tarballs for the
  runner, installs them **outside the repository** in the runner temp
  directory, runs `wisch --version`, `init`, `validate`, `render`, the MCP
  initialize/tools-list smoke test and the `wisch ui` smoke test, and writes download size + cold start
  to the job summary.

## Homebrew

`packaging/homebrew/wisch.rb` installs the raw binary. URLs and SHA-256
checksums are **placeholders** until the first release. Maintainers update
them per release: set `url` to the GitHub release asset URL and `sha256`
to the checksum of that asset.

The formula is **not installable yet** — no versioned formula or tap
exists. The future command once a maintainer has created the tap (e.g.
`daugt/homebrew-tap`) and opened the PR is:

```sh
brew install daugt/tap/wisch
```

Do not claim `brew install wisch` or `brew install wisch@0.1.0` works
before that tap exists.

## winget

`packaging/winget/` holds version, installer and defaultLocale manifests
(YAML, schema 1.6.0). `InstallerUrl` and `InstallerSha256` are
**placeholders** until the release zip `wisch-windows-x64-<version>.zip`
is attached to a GitHub Release.

The manifests are **prepared only** — nothing is installable yet. After a
release a maintainer updates the placeholders and submits a PR to
`microsoft/winget-pkgs` (fork, branch, PR); the command then becomes:

```sh
winget install --id daugt.wisch --version 0.1.0
```

## Local verification

`packaging/verify-local.sh` runs the full local check on this machine:
build the web app and the host binary, stage the npm packages, install the packed tarballs
**outside the repo**, then run `--version`, `init`, `validate`, `render`
the MCP initialize/tools-list and `wisch ui` smoke tests, and print packed download
sizes and cold start. It needs mise, `mise run setup:wasm` and `npm ci`. Run it
from the repo root:

```sh
./packaging/verify-local.sh
```

The starter's own tests (`packaging/npm/wisch/test/starter.test.mjs`)
verify exit-code forwarding and SIGINT/SIGTERM handling against a fake
native package:

```sh
node packaging/npm/wisch/test/starter.test.mjs
```

## Publication checklist (manual, not done)

Publication is deliberately **manual**. None of the steps below have been
performed; the artifacts in this repo are preparation only.

1. **Licence and npm names**: confirm that MIT is the intended project
   licence, create/own the `@daugt` npm scope and check that the unscoped
   `wisch` starter name is free; configure npm trusted publishing for a
   manual GitHub Actions publish workflow.
2. **GitHub Release**: tag `v<version>`, download the `wisch-release`
   artifact, create the release and attach `direct/*` (the five
   `wisch-<platform>-<version>.tar.gz|zip` assets) plus `SHA256SUMS`.
3. **npm publish**: publish the five `@daugt/wisch-<platform>` packages
   and the `wisch` starter from the artifact's `npm/` folder for that version.
4. **Homebrew tap**: create the tap repository, fill in `url`/`sha256` in
   `packaging/homebrew/wisch.rb` with the released asset URLs and
   checksums, and submit the formula.
5. **winget**: update `packaging/winget/` manifests with the released
   zip URL and SHA-256, then submit a PR to `microsoft/winget-pkgs`.

Only after all five steps is `npx -y wisch@<version> mcp --workspace
/path/to/docs` working end-to-end.
