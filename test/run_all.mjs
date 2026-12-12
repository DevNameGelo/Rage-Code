#!/usr/bin/env node
// npm test runner: every suite, each in a temp dir with its own free ports.
// Offline suites run always. Live-key suites (real model traffic) run only
// when RAGECODE_LIVE_KEY is set; the strict cloud suites run always (mock).
// Exit code 1 if anything failed.
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hasPy = spawnSync('python3', ['-V'], { stdio: 'ignore' }).status === 0;
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
async function runNode(name, file) {
  const r = spawnSync(process.execPath, [path.join('test', file)], { cwd: root, stdio: 'inherit', timeout: 300_000, env: process.env });
  results.push([name, r.status === 0]);
}
async function runPy(name, file, homeEnv) {
  if (!hasPy) return results.push([name + ' (skipped: no python3)', true]);
  spawnSync('pkill', ['-f', 'mock_e2b.py']); // no stale mocks between suites
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-npmtest-'));
  const port = await freePort();
  const env = { ...process.env, ...homeEnv(home) };
  const srv = spawn(process.execPath, ['bin/ragecode.js', 'run', '--port', String(port)], { cwd: root, env, stdio: 'ignore', detached: true }).unref();
  await sleep(2500);
  const r = spawnSync('python3', [path.join('test', file), String(port)], { cwd: root, stdio: 'inherit', timeout: 570_000, env: { ...env, RC_HOME: home } });
  try { process.kill(-srv.pid, 'SIGTERM'); } catch { /* gone */ }
  try { spawnSync('pkill', ['-f', `ragecode.js run --port ${port}`]); } catch { /* gone */ }
  results.push([name, r.status === 0]);
}

// ---- offline node suites ----
await runNode('vision_regression', 'vision_regression.mjs');
await runNode('tools_regression', 'tools_regression.mjs');
await runNode('e2b_connect_strict', 'e2b_connect_strict.mjs');
await runNode('skills_regression', 'skills_regression.mjs');
await runNode('retry_regression', 'retry_regression.mjs');
await runNode('security_boundary', 'security_boundary.mjs');
await runNode('migration_rage', 'migration_rage.mjs');
await runNode('mermaid_stream', 'mermaid_stream.cjs');
await runNode('e2e', 'e2e.js');

// ---- python suites (need the app running; ports are dynamic now) ----
const NVKEY = process.env.RAGECODE_LIVE_KEY || '';
await runPy('e2e_v03', 'e2e_v03.py', (h) => ({ RAGECODE_HOME: h, ...(NVKEY ? { NVIDIA_API_KEY: NVKEY, RAGECODE_KEY: NVKEY } : {}) }));
await runPy('failover_e2e', 'failover_e2e.py', (h) => ({ RAGECODE_HOME: h, NVIDIA_API_KEY: '', RAGECODE_KEY: '' })); // isolated: only its fake providers
await runPy('cloud_e2e', 'cloud_e2e.py', (h) => ({
  RAGECODE_HOME: h, RAGECODE_E2B_API: 'http://127.0.0.1:9945', RAGECODE_E2B_ENVD: 'http://127.0.0.1:9945',
  ...(NVKEY ? { NVIDIA_API_KEY: NVKEY, RAGECODE_KEY: NVKEY } : {}),
}));
await runPy('cloud_render_test', 'cloud_render_test.py', (h) => ({
  RAGECODE_HOME: h, RAGECODE_E2B_API: 'http://127.0.0.1:9945', RAGECODE_E2B_ENVD: 'http://127.0.0.1:9945',
  RAGECODE_CHROME: process.env.RAGECODE_CHROME || '',
  ...(NVKEY ? { NVIDIA_API_KEY: NVKEY, RAGECODE_KEY: NVKEY } : {}),
}));

console.log('\n==== RESULTS ====');
let bad = 0;
for (const [name, ok] of results) { console.log((ok ? 'PASS' : 'FAIL').padEnd(5), name); if (!ok) bad++; }
console.log(`${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
