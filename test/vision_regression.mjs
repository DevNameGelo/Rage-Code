// Regression: a NON-vision model + an image in the history must never produce
// "NVIDIA: 400 model field is required" (visionModelFor() was async and not awaited).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import assert from 'node:assert/strict';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-vision-'));
process.env.HOME = tmp; process.env.RAGECODE_HOME = path.join(tmp, '.ragecode');
const store = await import('../src/store.js'); const { complete } = await import('../src/providers.js');
const seen = [];
const mock = http.createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'minimax-m3.1-flash' }] }));
  const b = JSON.parse(raw); seen.push(b);
  if (!b.model) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'model field is required' } })); }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'ok' } }] }) + '\n\ndata: [DONE]\n\n'); res.end();
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
store.config.custom.push({ id: 'custom-nv', name: 'NVIDIA', base: `http://127.0.0.1:${mock.address().port}/v1` });
const png = path.join(tmp, 's.png');
fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const loadImage = (f) => ({ mime: 'image/png', data: fs.readFileSync(f).toString('base64') });
const model = { provider: 'custom-nv', model: 'minimax-m3.1-flash' };
const notes = [];
const r = await complete({ model, system: 's', tools: [], loadImage, notify: (t) => notes.push(t),
  messages: [{ role: 'user', content: 'hi' }, { role: 'tool', callId: 'x', output: 'screenshot', images: [png] }] });
assert.equal(r.text, 'ok');
assert.equal(seen.at(-1).model, 'minimax-m3.1-flash', 'request must always carry a model');
assert.ok(!notes.some((n) => /undefined/.test(n)), 'notice must not say "undefined": ' + notes);
assert.ok(!JSON.stringify(seen.at(-1)).includes('image_url'), 'non-vision model must not receive images');
console.log('PASS vision_regression');
mock.close(); process.exit(0);
