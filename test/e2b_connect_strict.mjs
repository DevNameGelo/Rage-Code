// Regression: envd's process.Process/Start is a Connect server-streaming RPC.
// A STRICT fake (behaves like connect-go): application/json -> HTTP 415; framed application/connect+json -> stream.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-e2b-'));
process.env.HOME = tmp; process.env.RAGECODE_HOME = path.join(tmp, '.ragecode');
const fr = (obj, flags = 0) => { const j = Buffer.from(JSON.stringify(obj)); const h = Buffer.alloc(5); h[0] = flags; h.writeUInt32BE(j.length, 1); return Buffer.concat([h, j]); };
const wire = [];
const envd = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c); const raw = Buffer.concat(chunks);
  if (req.url === '/process.Process/Start') {
    wire.push(req.headers['content-type']);
    if (!(req.headers['content-type'] || '').startsWith('application/connect+json')) {
      res.writeHead(415, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ code: 'unknown', message: `invalid content-type: "${req.headers['content-type']}"; expecting "application/connect+json"` }));
    }
    const body = JSON.parse(raw.subarray(5, 5 + raw.readUInt32BE(1)));
    assert.ok(body.process?.cmd, 'StartRequest must be {process:{cmd,args,envs,cwd}}');
    const r = spawnSync('bash', body.process.args);
    res.writeHead(200, { 'content-type': 'application/connect+json' });
    res.write(fr({ event: { start: { pid: 1 } } }));
    res.write(fr({ event: { data: { stdout: Buffer.from(r.stdout).toString('base64') } } }));
    res.write(fr({ event: { end: { exitCode: r.status, exited: true, status: 'exit status ' + r.status } } }));
    return res.end(fr({}, 2));
  }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}');
});
await new Promise((r) => envd.listen(0, '127.0.0.1', r));
const api = http.createServer(async (req, res) => { for await (const _ of req); res.writeHead(200, { 'content-type': 'application/json' }); res.end(req.method === 'GET' ? '[]' : JSON.stringify({ sandboxID: 'sbx1', envdAccessToken: 'tok', domain: 'x' })); });
await new Promise((r) => api.listen(0, '127.0.0.1', r));
process.env.RAGECODE_E2B_API = `http://127.0.0.1:${api.address().port}`;
process.env.RAGECODE_E2B_ENVD = `http://127.0.0.1:${envd.address().port}`;
process.env.E2B_API_KEY = 'e2b_test';
const e2b = await import('../src/e2b.js');
const r = await e2b.runCommand('echo hi; exit 3');
assert.deepEqual([r.code, r.output.trim()], [3, 'hi']);
assert.ok(wire.every((w) => w.startsWith('application/connect+json')), 'Start must use application/connect+json: ' + wire);
console.log('PASS e2b_connect_strict'); envd.close(); api.close(); process.exit(0);
