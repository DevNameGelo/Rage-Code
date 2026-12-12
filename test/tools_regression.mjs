// Regression: process_log / stop_process referenced an undefined `c` (ReferenceError) on EVERY call.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-tools-'));
process.env.HOME = tmp; process.env.RAGECODE_HOME = path.join(tmp, '.ragecode');
const { TOOLS } = await import('../src/tools.js');
const ctx = { chat: { project: 'default', terminal: 'local' } };
for (const name of ['process_log', 'stop_process']) {
  const t = TOOLS.find((x) => x.name === name);
  try { await t.run({ id: 'nope' }, ctx); } catch (e) { assert.ok(!(e instanceof ReferenceError), `${name} threw ${e.name}: ${e.message}`); }
}
console.log('PASS tools_regression'); process.exit(0);
