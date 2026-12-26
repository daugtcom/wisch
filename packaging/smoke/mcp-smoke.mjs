#!/usr/bin/env node
// MCP initialize / tools-list smoke test for wisch.
//
// Usage:
//   node packaging/smoke/mcp-smoke.mjs <workspace-dir> [--read-only]
//
// Spawns the installed `wisch mcp`, sends `initialize` and `tools/list`
// requests over the line-delimited stdio connection, and prints the
// responses. Exit code 0 means both rounds completed and the server then
// exited cleanly when stdin closed.
import { spawn } from 'node:child_process';
import path from 'node:path';

const workspace = process.argv[2] ?? '.';
const readOnly = process.argv.includes('--read-only');

const args = ['mcp', '--workspace', workspace];
if (readOnly) args.push('--read-only');

// On Windows `spawn('./node_modules/.bin/wisch')` fails because Node cannot
// execute a shell script directly; use process.execPath + starter bin there.
const childPath = process.platform === 'win32'
  ? path.join(process.cwd(), 'node_modules', 'wisch', 'bin', 'wisch.js')
  : './node_modules/.bin/wisch';
const childArgs = process.platform === 'win32' ? [childPath, ...args] : args;

const child = spawn(process.platform === 'win32' ? process.execPath : childPath, childArgs, {
  stdio: ['pipe', 'pipe', 'inherit'],
});

let buffer = '';
let resolvedInit = false;
let resolvedTools = false;

function send(message) {
  child.stdin.write(JSON.stringify(message) + '\n');
}

function fail(message) {
  console.error(`mcp-smoke: ${message}`);
  child.kill();
  process.exit(1);
}

child.stdout.on('data', (data) => {
  buffer += data.toString();
  let newline;
  while ((newline = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    process.stdout.write(JSON.stringify(msg) + '\n');

    if (msg.id === 1 && msg.result) {
      resolvedInit = true;
      send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    }
    if (msg.id === 2 && msg.result) {
      resolvedTools = true;
    }
  }
  // Closing stdin must shut the server down; its exit code is checked below.
  if (resolvedInit && resolvedTools) child.stdin.end();
});

child.on('exit', (code, signal) => {
  clearTimeout(timer);
  const answered = resolvedInit && resolvedTools;
  if (!answered || code !== 0) {
    console.error(`mcp-smoke: server exited (code=${code} signal=${signal}, answered=${answered})`);
    process.exitCode = 1;
  }
});

// Give up after 10 seconds.
const timer = setTimeout(() => fail('timed out'), 10000);

// Start: initialize handshake.
send({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'wisch-smoke-test', version: '0.1.0' },
  },
});
