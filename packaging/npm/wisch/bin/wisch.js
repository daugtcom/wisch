#!/usr/bin/env node
// The wisch npm starter. It resolves the matching native binary package
// (an optionalDependency of this package) and spawns that binary with
// the arguments and stdio inherited, forwarding the exit code and signals.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { platform, arch, constants as osConstants } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';

// Package name per system/arch. npm installs only the optionalDependency
// whose os/cpu fields match (e.g. @daugt/wisch-darwin-arm64), so the match
// should be installed. Scope ownership must be verified before publishing.
const PLATFORMS = {
  darwin: {
    arm64: '@daugt/wisch-darwin-arm64',
    x64: '@daugt/wisch-darwin-x64',
  },
  linux: {
    arm64: '@daugt/wisch-linux-arm64',
    x64: '@daugt/wisch-linux-x64',
  },
  win32: {
    x64: '@daugt/wisch-windows-x64',
  },
};

const system = platform();
const cpu = arch();
const pkgName = PLATFORMS[system]?.[cpu];

if (!pkgName) {
  process.stderr.write(
    `wisch: unsupported platform ${system}/${cpu}\n` +
      'wisch supports macOS (arm64/x64), Linux (x64/arm64) and Windows (x64).\n',
  );
  process.exit(1);
}

// Resolve the installed native package directly. Native packages deliberately
// have no `bin` entry, so npm links only the starter into node_modules/.bin.
const require = createRequire(import.meta.url);
let binPath;
try {
  const pkgJsonPath = require.resolve(`${pkgName}/package.json`);
  binPath = path.join(
    path.dirname(pkgJsonPath),
    'bin',
    system === 'win32' ? 'wisch.exe' : 'wisch',
  );
} catch {
  process.stderr.write(
    `wisch: native package ${pkgName} is not installed.\n` +
      'Run this package from npm so the matching optional dependency is available.\n',
  );
  process.exit(1);
}

if (!binPath || !existsSync(binPath)) {
  process.stderr.write(`wisch: binary not found in ${pkgName}.\n`);
  process.exit(1);
}

// Forward the arguments, stdio (stdin/stdout/stderr) and the exit code.
// Signals go to the child; the exit code follows the child.
const child = spawn(binPath, process.argv.slice(2), {
  stdio: 'inherit',
  env: process.env,
});

child.on('error', error => {
  process.stderr.write(`wisch: could not start ${pkgName}: ${error.message}\n`);
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGQUIT']) {
  process.on(signal, () => child.kill(signal));
}

child.on('exit', (code, signal) => {
  if (signal) {
    // The child was terminated by a signal. Exit with the POSIX convention
    // 128 + signum so callers see the signal death. Do NOT re-raise the
    // signal on ourselves (that recursion turned signal deaths into 0).
    const signum = osConstants.signals[signal] ?? 0;
    process.exit(128 + signum);
  }
  process.exit(code ?? 1);
});
