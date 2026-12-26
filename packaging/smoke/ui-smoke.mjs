#!/usr/bin/env node
// Smoke test for `wisch ui` of the installed package: the binary must carry the
// web app, hand out a session and stop when its input ends.
//
// Usage: node packaging/smoke/ui-smoke.mjs   (in the folder of the install)
import { spawn } from 'node:child_process';
import path from 'node:path';

const starter = path.join(process.cwd(), 'node_modules', 'wisch', 'bin', 'wisch.js');
const child = spawn(process.execPath, [starter, 'ui', '--no-open'], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const timer = setTimeout(() => {
  console.error('ui-smoke: timed out');
  child.kill();
  process.exit(1);
}, 30000);

try {
  const address = await new Promise((resolve, reject) => {
    let buffer = '';
    child.stdout.on('data', data => {
      buffer += data;
      if (buffer.includes('\n')) resolve(buffer.slice(0, buffer.indexOf('\n')).trim());
    });
    child.on('exit', code => reject(new Error(`exited with ${code} before printing an address`)));
  });
  const url = new URL(address);
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  check(token, 'the address has no token');

  const page = await fetch(url);
  check(page.status === 200, `the page answered ${page.status}`);
  const html = await page.text();
  const script = html.match(/\/assets\/[^"']+\.js/)?.[0];
  check(script, 'the page names no script');
  const asset = await fetch(new URL(script, url));
  check(asset.status === 200, `${script} answered ${asset.status}`);
  check((await asset.text()).length > 0, `${script} is empty`);

  const session = await fetch(new URL('/api/session', url), {
    method: 'POST',
    headers: { origin: url.origin, authorization: `Bearer ${token}` },
  });
  check(session.status === 200, `the session answered ${session.status}`);
  await session.text();

  child.stdin.end();
  const { code, signal } = await exited;
  check(code === 0, `the server exited with code=${code} signal=${signal}`);
  console.log('wisch ui served the web app and stopped with its input.');
} catch (error) {
  console.error(`ui-smoke: ${error.message}`);
  child.kill();
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
}
