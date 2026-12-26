#!/usr/bin/env node
// Stages versioned npm packages from locally built wisch binaries.
//
// Usage:
//   node packaging/npm/stage-packages.js [--version VERSION] [--out DIR]
//
// --version defaults to the version in crates/wisch-cli/Cargo.toml.
// --out defaults to packaging/npm/dist (gitignored).
//
// Binaries are read from target/<triplet>/release/wisch(.exe) (with a host
// target/release fallback only for the host triplet), writes bin/, package.json,
// README.md, LICENSE into a temporary directory, then npm pack's them into
// <out>/.
//
// A platform with no local binary is skipped with a warning — build it first:
//
//   mise run build:ui
//   WISCH_UI_DIST=dist-ui/client cargo build --release --target <triplet> -p wisch-cli
//
// Without WISCH_UI_DIST the binary has no web app for `wisch ui`.
//
// Only the internal `staged/` scratch area is cleared at the end so release
// archives written next to it (tarballs, .sha256 files) survive a re-run.

import fs from 'node:fs';
import os from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');
const CRATE_DIR = join(REPO_ROOT, 'crates', 'wisch-cli');
const STARTER_DIR = join(HERE, 'wisch');

// One entry per native npm package. `os`/`cpu` make npm install a package
// only on matching systems, so `npm install wisch` downloads just this one.
// Scoped package names (e.g. @daugt/wisch-darwin-arm64) must be verified before publication.
const TARGETS = [
  { name: '@daugt/wisch-darwin-arm64', os: 'darwin', cpu: 'arm64', triplet: 'aarch64-apple-darwin', ext: '' },
  { name: '@daugt/wisch-darwin-x64', os: 'darwin', cpu: 'x64', triplet: 'x86_64-apple-darwin', ext: '' },
  { name: '@daugt/wisch-linux-arm64', os: 'linux', cpu: 'arm64', triplet: 'aarch64-unknown-linux-gnu', ext: '' },
  { name: '@daugt/wisch-linux-x64', os: 'linux', cpu: 'x64', triplet: 'x86_64-unknown-linux-gnu', ext: '' },
  { name: '@daugt/wisch-windows-x64', os: 'win32', cpu: 'x64', triplet: 'x86_64-pc-windows-msvc', ext: '.exe' },
];

function argValue(flag) {
  const args = process.argv.slice(2);
  const i = args.indexOf(flag);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

function versionFromCrate() {
  const cargo = fs.readFileSync(join(CRATE_DIR, 'Cargo.toml'), 'utf-8');
  const m = cargo.match(/^version = "([^"]+)"/m);
  return m ? m[1] : '0.1.0';
}

// The host triplet, for the target/release fallback. Only the host platform may
// fall back to a build without --target; anything else must be built explicitly so
// the right binary lands in the right package.
function hostTriplet() {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  }
  if (process.platform === 'linux') {
    return process.arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu';
  }
  if (process.platform === 'win32' && process.arch === 'x64') {
    return 'x86_64-pc-windows-msvc';
  }
  return null;
}

function sourceBinary(platform) {
  const perTarget = join(REPO_ROOT, 'target', platform.triplet, 'release', 'wisch' + platform.ext);
  if (fs.existsSync(perTarget)) return perTarget;
  if (hostTriplet() === platform.triplet) {
    const host = join(REPO_ROOT, 'target', 'release', 'wisch' + platform.ext);
    if (fs.existsSync(host)) return host;
  }
  return null;
}

function platformPackage(platform, version) {
  const pkg = {
    name: platform.name,
    version,
    description: `The ${platform.os} ${platform.cpu} wisch binary.`,
    // No bin entry: only the starter may create node_modules/.bin/wisch.
    os: [platform.os],
    cpu: [platform.cpu],
    files: ['bin/', 'notices/', 'README.md', 'LICENSE'],
    license: 'MIT',
    repository: { type: 'git', url: 'https://github.com/daugtcom/wisch.git' },
    homepage: 'https://wisch.daugt.com',
    bugs: 'https://github.com/daugtcom/wisch/issues',
    publishConfig: { access: 'public' },
  };
  if (platform.os === 'linux') pkg.libc = ['glibc'];
  return pkg;
}

function platformReadme(platform) {
  return [
    `# ${platform.name}`,
    '',
    `The native wisch binary for ${platform.os} ${platform.cpu}.`,
    'Install the `wisch` starter package instead; npm picks this package automatically on matching systems.',
    '',
    'Usage: `npx -y wisch@<version> mcp --workspace /path/to/docs`',
    '',
  ].join('\n');
}

function packTo(dir, name, out) {
  // npm pack <dir> writes <name>-<version>.tgz into --pack-destination.
  const packed = execSync(`npm pack "${dir}" --pack-destination "${out}"`, { encoding: 'utf-8' });
  const tarball = packed.trim().split('\n').pop();
  return join(out, tarball);
}

function stageTempDir() {
  // Create a unique temp directory that will be removed after staging, keeping
  // release artifacts (tarballs, .sha256 files) outside the repo untouched.
  const tmp = fs.mkdtempSync(join(os.tmpdir(), 'wisch-stage-'));
  return tmp;
}

function stagePlatform(p, version, stagedDir, out) {
  const base = stageTempDir();
  const dir = join(base, p.name);
  const bin = sourceBinary(p);
  if (!bin) {
    console.warn(
      `stage-packages: no binary for ${p.name} (see the header of this script for the build commands; target ${p.triplet}), skipping`,
    );
    return null;
  }
  fs.mkdirSync(join(dir, 'bin'), { recursive: true });
  const dstBin = join(dir, 'bin', 'wisch' + p.ext);
  fs.copyFileSync(bin, dstBin);
  fs.chmodSync(dstBin, 0o755);
  fs.copyFileSync(join(HERE, 'LICENSE'), join(dir, 'LICENSE'));
  const notices = join(REPO_ROOT, 'target', 'notices');
  if (!fs.existsSync(notices)) {
    throw new Error('missing target/notices; run node packaging/collect-notices.mjs first');
  }
  fs.cpSync(notices, join(dir, 'notices'), { recursive: true });
  fs.writeFileSync(join(dir, 'README.md'), platformReadme(p));
  fs.writeFileSync(join(dir, 'package.json'), JSON.stringify(platformPackage(p, version), null, 2) + '\n');
  const tarball = packTo(dir, p.name, out);
  console.log(`staged ${p.name} -> ${tarball}`);
  // Remove the temp scratch directory so dist only holds release archives.
  fs.rmSync(base, { recursive: true, force: true });
  return tarball;
}

function stageStarter(version, stagedDir, out) {
  const base = stageTempDir();
  const dir = join(base, 'wisch');
  fs.mkdirSync(join(dir, 'bin'), { recursive: true });
  const pkg = JSON.parse(fs.readFileSync(join(STARTER_DIR, 'package.json'), 'utf-8'));
  pkg.version = version;
  const optional = {};
  for (const p of TARGETS) optional[p.name] = version;
  pkg.optionalDependencies = optional;
  fs.writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  fs.copyFileSync(join(STARTER_DIR, 'bin', 'wisch.js'), join(dir, 'bin', 'wisch.js'));
  fs.copyFileSync(join(STARTER_DIR, 'README.md'), join(dir, 'README.md'));
  fs.copyFileSync(join(HERE, 'LICENSE'), join(dir, 'LICENSE'));
  const tarball = packTo(dir, 'wisch', out);
  console.log(`staged wisch -> ${tarball}`);
  fs.rmSync(base, { recursive: true, force: true });
  return tarball;
}

function main() {
  const version = argValue('--version') ?? versionFromCrate();
  const out = argValue('--out') ?? join(HERE, 'dist');
  const staged = join(out, 'staged');
  // Only clear our own scratch area; release assets in `out` survive.
  fs.rmSync(staged, { recursive: true, force: true });
  fs.mkdirSync(staged, { recursive: true });

  let count = 0;
  for (const p of TARGETS) {
    if (stagePlatform(p, version, staged, out)) count += 1;
  }
  if (count === 0) {
    throw new Error('no binaries found; build at least the host target first');
  }
  stageStarter(version, staged, out);
  console.log(`\nstaged ${count + 1} packages (incl. starter) in ${out}`);
}

try {
  main();
} catch (err) {
  console.error(`stage-packages: ${err.message}`);
  process.exit(1);
}
