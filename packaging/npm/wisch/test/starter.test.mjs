#!/usr/bin/env node
// Run the real starter against a fake native package. The fake package has no
// `bin` entry, proving npm links only the starter into node_modules/.bin.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const PLATFORMS = {
  darwin: { arm64: '@daugt/wisch-darwin-arm64', x64: '@daugt/wisch-darwin-x64' },
  linux: { arm64: '@daugt/wisch-linux-arm64', x64: '@daugt/wisch-linux-x64' },
  win32: { x64: '@daugt/wisch-windows-x64' },
};
const nativePkg = PLATFORMS[process.platform]?.[process.arch];
if (!nativePkg) throw new Error(`no platform mapping for ${process.platform}/${process.arch}`);
const root = path.resolve(import.meta.dirname, '../../../..');

function setupFakeNative() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wisch-starter-test-'));
  const starterDir = path.join(tmp, 'node_modules', 'wisch', 'bin');
  fs.mkdirSync(starterDir, { recursive: true });
  fs.copyFileSync(
    path.join(root, 'packaging/npm/wisch/bin/wisch.js'),
    path.join(starterDir, 'wisch.js'),
  );

  const [scope, name] = nativePkg.split('/');
  const nativeDir = path.join(tmp, 'node_modules', scope, name);
  fs.mkdirSync(path.join(nativeDir, 'bin'), { recursive: true });
  fs.writeFileSync(
    path.join(nativeDir, 'package.json'),
    JSON.stringify({ name: nativePkg, version: '0.1.0' }),
  );
  const binary = path.join(
    nativeDir,
    'bin',
    process.platform === 'win32' ? 'wisch.exe' : 'wisch',
  );
  try {
    fs.linkSync(process.execPath, binary);
  } catch {
    fs.copyFileSync(process.execPath, binary);
  }
  fs.chmodSync(binary, 0o755);
  return { tmp, starterBin: path.join(starterDir, 'wisch.js') };
}

function runStarter(starterBin, args, killSignal) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [starterBin, ...args], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ code: -1, signal: null });
    }, 5000);
    if (killSignal) {
      // Signal only after the native child is running; the starter installed
      // its own handlers immediately after spawning that child.
      child.stdout.on('data', data => {
        if (data.toString().includes('READY')) child.kill(killSignal);
      });
    }
    child.on('exit', (code, signal) => finish({ code, signal }));
  });
}

let failures = 0;
async function testExitCode(code) {
  const { tmp, starterBin } = setupFakeNative();
  const { code: actual } = await runStarter(starterBin, ['-e', `process.exit(${code})`]);
  console.log(`exit ${code}: starter returned ${actual}`);
  if (actual !== code) failures += 1;
  fs.rmSync(tmp, { recursive: true, force: true });
}

async function testSignal(signal, number) {
  const { tmp, starterBin } = setupFakeNative();
  const result = await runStarter(
    starterBin,
    ['-e', "console.log('READY'); setInterval(() => {}, 5000)"],
    signal,
  );
  const expected = 128 + number;
  console.log(`${signal}: starter returned code=${result.code} signal=${result.signal}, expected ${expected}`);
  if (result.code !== expected) failures += 1;
  fs.rmSync(tmp, { recursive: true, force: true });
}

for (const code of [0, 42, 2]) await testExitCode(code);
if (process.platform === 'win32') {
  console.log('Signal forwarding tests skipped on Windows; exit-code tests ran.');
} else {
  await testSignal('SIGINT', 2);
  await testSignal('SIGTERM', 15);
}

if (failures) {
  console.error(`${failures} starter test(s) failed.`);
  process.exit(1);
}
console.log('All starter verification tests passed.');
