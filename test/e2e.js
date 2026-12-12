// End to end: real server, tools, Chromium and ffmpeg; only the AI model is faked.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-test-'));
process.env.HOME = tmp;
process.env.RAGECODE_HOME = path.join(tmp, '.ragecode');

const html = `<!doctype html><title>Demo</title><meta name=viewport content="width=device-width"><body style="font:24px sans-serif;background:#111;color:#fff;text-align:center">
<h1>Demo site</h1><button onclick="this.textContent='Clicked!'">Tap me</button><script>console.log('ready');window.renderFrame=i=>{document.body.style.background='hsl('+i*40+',60%,30%)'}</script>`;
let previewUrl = '';
const call = (name, args) => ({ name, args });
const scripts = {
  build: [call('write_file', { path: 'site/index.html', content: html }), call('preview', { path: 'site' }),
    () => call('browser', { action: 'open', url: previewUrl }), call('browser', { action: 'click', selector: 'Tap me' }), 'Built and **tested**. The button works.'],
  video: [() => call('render_frames', { url: previewUrl, count: 6, width: 360, height: 640, outDir: 'frames' }),
    call('ask_user', { question: 'Is this frame OK?', image: 'frames/frame-00000.png' }), call('make_video', { framesDir: 'frames', fps: 6 }), 'Video done.'],
  slow: [call('run_command', { command: 'sleep 1; echo slow-done' }), 'Finished the slow job.'],
  stopme: [call('run_command', { command: 'sleep 60' }), 'never'],
  mcp: [call('mcp__demo__hello', { who: 'Gelo' }), 'MCP answered.'],
  goal: ['I think so.', call('goal_complete', { summary: 'ok' }), 'Goal reached.'],
  danger: [call('run_command', { command: 'rm -rf ~' }), 'ok'],
  hi: ['Hello! Here is code:\n\n```js\nconsole.log(1)\n```'],
};
const seen = [];
const mock = http.createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'mock-vision:free', created: 2 }, { id: 'mock-old', created: 1 }] }));
  const body = JSON.parse(raw);
  seen.push(body);
  const anthropic = req.url.endsWith('/messages');
  const msgs = body.messages;
  const textOf = (m) => (typeof m.content === 'string' ? m.content : m.content.filter((b) => b.type === 'text').map((b) => b.text).join(' '));
  let start = -1, key = 'hi';
  msgs.forEach((m, i) => { if (m.role === 'user') { const k = textOf(m).match(/^(?:do )?(build|video|slow|stopme|mcp|goal|danger|hi)\b/)?.[1]; if (k) { key = k; start = i; } } });
  const turn = msgs.slice(start + 1).filter((m) => m.role === 'assistant').length;
  const all = JSON.stringify(msgs);
  previewUrl = all.match(/http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{18}\//)?.[0] || previewUrl;
  let step = scripts[key][turn] ?? 'Done.';
  if (typeof step === 'function') step = step();
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  const id = 'c' + seen.length;
  if (anthropic) {
    if (typeof step === 'string') send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: step } });
    else {
      send({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id, name: step.name } });
      send({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(step.args) } });
    }
  } else if (typeof step === 'string') for (const part of step.match(/[\s\S]{1,8}/g)) send({ choices: [{ delta: { content: part } }] });
  else {
    const a = JSON.stringify(step.args);
    send({ choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name: step.name, arguments: a.slice(0, 10) } }] } }] });
    send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: a.slice(10) } }] } }] });
  }
  res.end('data: [DONE]\n\n');
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mockBase = `http://127.0.0.1:${mock.address().port}/v1`;

const mcpFile = path.join(tmp, 'mcp.mjs');
fs.writeFileSync(mcpFile, `import readline from 'node:readline';
readline.createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return;
const result = m.method === 'tools/list' ? { tools: [{ name: 'hello', inputSchema: { type: 'object', properties: { who: { type: 'string' } } } }] }
 : m.method === 'tools/call' ? { content: [{ type: 'text', text: 'hello ' + m.params.arguments.who }] } : {};
process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n'); });`);

const store = await import('../src/store.js');
const { serve } = await import('../src/server.js');
const { provider } = await import('../src/providers.js');
const { closeBrowser } = await import('../src/browser.js');
const server = await serve(0);
const port = server.address().port;
store.config.port = port;
const base = `http://127.0.0.1:${port}`;
const api = async (p, data, raw) => {
  const r = await fetch(base + '/api/' + p, { method: data !== undefined || raw ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + store.config.token }, body: raw ?? (data === undefined ? undefined : JSON.stringify(data)) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what, ms = 60_000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } throw new Error('Timeout: ' + what); };
const idle = (id) => until(async () => { const c = await api('chat?chat=' + id); return !c.running && c; }, 'idle');
const ok = (s) => console.log('  ✓ ' + s);

// security
assert.equal((await fetch(base + '/api/settings')).status, 401);
assert.equal((await fetch(base + '/file?p=/etc/passwd&s=bad')).status, 403);
const badHost = await new Promise((r) => http.get({ port, host: '127.0.0.1', path: '/', headers: { host: 'evil.example' } }, (x) => r(x.statusCode)));
assert.equal(badHost, 403);
ok('token, signed links and host check');

await api('custom', { name: 'Mock', base: mockBase });
const pid = store.config.custom[0].id;
assert.equal((await api('models?provider=' + pid)).models[0].id, 'mock-vision:free');
ok('live model list');
await api('settings', { mcp: { demo: { command: process.execPath, args: [mcpFile] } } });

const chat = await api('chats', { model: { provider: pid, model: 'mock-vision' }, mode: 'auto' });
const say = (text, extra = {}) => api('send?chat=' + chat.id, { text, ...extra });
const results = (c, name) => c.messages.filter((m) => m.role === 'tool' && m.name === name);

await say('build a site');
let c = await idle(chat.id);
assert.equal(c.messages.filter((m) => m.role === 'error').length, 0, JSON.stringify(c.messages.filter((m) => m.role === 'error')));
const shots = results(c, 'browser');
assert.ok(shots.every((s) => s.ok), shots.map((s) => s.output).join());
assert.match(shots[0].output, /console\.log: ready/);
assert.match(shots[1].output, /Clicked!/);
assert.ok(fs.statSync(shots[1].images[0]).size > 2000);
assert.ok(seen.at(-1).messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'image_url')));
ok('write file → preview → headless browser → click → screenshot sent to model');
assert.equal((await fetch(new URL('/' + previewUrl.split('/')[3] + '/..%2f..%2f.ragecode/config.json', previewUrl))).status, 404);
ok('preview server blocks path traversal');

await say('video please');
const q = await until(async () => (await api('chat?chat=' + chat.id)).approvals[0], 'approval');
assert.equal(q.kind, 'question');
await api('approve?chat=' + chat.id, { id: q.id, answer: 'Approve' });
c = await idle(chat.id);
const video = c.messages.find((m) => m.role === 'file')?.path;
assert.ok(video && fs.statSync(video).size > 1000, results(c, 'make_video')[0]?.output);
assert.match(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height,nb_frames', '-of', 'csv=p=0', video]).toString(), /360,640,6/);
ok('render frames → approval → MP4 saved to Downloads');
const url = (await api('link?path=' + encodeURIComponent(video))).url;
assert.equal((await fetch(base + url, { headers: { range: 'bytes=0-99' } })).status, 206);

await say('slow job');
await sleep(300);
await say('also remember to be quick');
assert.deepEqual((await api('chat?chat=' + chat.id)).queued, ['also remember to be quick']);
c = await idle(chat.id);
assert.ok(c.messages.some((m) => m.text === 'also remember to be quick'));
assert.match(results(c, 'run_command').at(-1).output, /slow-done/);
ok('can send while the agent is working (queued and delivered)');

await say('stopme');
await until(async () => (await api('chat?chat=' + chat.id)).messages.at(-1).toolCalls?.length, 'command started');
await sleep(300);
await api('stop?chat=' + chat.id, {});
c = await idle(chat.id);
await say('hi again');
c = await idle(chat.id);
assert.equal(c.messages.at(-1).role, 'assistant');
ok('stop works and the chat continues afterwards');

await say('mcp test');
c = await idle(chat.id);
assert.equal(results(c, 'mcp__demo__hello')[0].output, 'hello Gelo');
ok('MCP server tool call');

await say('/goal goal mode check');
c = await idle(chat.id);
assert.equal(c.goal, null);
assert.ok(c.messages.some((m) => m.auto));
ok('/goal keeps going until goal_complete');

await say('danger');
const d = await until(async () => (await api('chat?chat=' + chat.id)).approvals[0], 'danger approval');
assert.deepEqual(d.options, ['Allow', 'Deny']);
await api('approve?chat=' + chat.id, { id: d.id, answer: 'Deny' });
c = await idle(chat.id);
assert.match(results(c, 'run_command').at(-1).output, /denied/);
ok('destructive command asks even in Auto mode');

await api('chat?chat=' + chat.id, { mode: 'ask' });
fs.rmSync(path.join(store.config.projects[0].dir, 'site'), { recursive: true });
await say('build again');
const p = await until(async () => (await api('chat?chat=' + chat.id)).approvals[0], 'write approval');
assert.equal(p.kind, 'permission');
await api('approve?chat=' + chat.id, { id: p.id, answer: 'Allow' });
const next = await until(async () => (await api('chat?chat=' + chat.id)).approvals[0], 'browser approval');
await api('stop?chat=' + chat.id, {});
await idle(chat.id);
assert.ok(next);
const site = path.join(store.config.projects[0].dir, 'site/index.html');
assert.ok(fs.existsSync(site));
assert.deepEqual((await api('undo?chat=' + chat.id, {})).files, [site]);
assert.ok(!fs.existsSync(site));
ok('Ask mode needs approval; Undo restores files');

const zdir = path.join(tmp, 'z'); fs.mkdirSync(zdir); fs.writeFileSync(path.join(zdir, 'a.txt'), 'zip content');
execFileSync('zip', ['-q', '-r', path.join(tmp, 'pack.zip'), 'a.txt'], { cwd: zdir });
const up = await api('upload?name=pack.zip&chat=' + chat.id, undefined, fs.readFileSync(path.join(tmp, 'pack.zip')));
assert.equal(fs.readFileSync(path.join(up.path, 'a.txt'), 'utf8'), 'zip content');
ok('zip upload is extracted');

const term = await api('command?chat=' + chat.id, { command: 'cd uploads && echo hey' });
assert.ok(term.cwd.endsWith('uploads') && term.output.startsWith('hey'));
assert.ok((await api('chats?q=slow job')).chats.length === 1);
ok('terminal and chat search');

provider('anthropic').base = mockBase;
await api('keys', { provider: 'anthropic', keys: 'test-key' });
const a = await api('chats', { model: { provider: 'anthropic', model: 'x' }, mode: 'auto' });
await api('send?chat=' + a.id, { text: 'slow' });
c = await idle(a.id);
assert.match(results(c, 'run_command')[0].output, /slow-done/);
assert.equal(seen.at(-1).messages.at(-1).content[0].type, 'tool_result');
ok('Anthropic format');

console.log('\nALL PASSED');
if (process.env.UI) await (await import(process.env.UI)).default({ base, store, api, pid, idle, until });
closeBrowser();
mock.close();
process.exit(0);
