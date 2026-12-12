// UI regression (needs `playwright` + a Chromium): while a reply that contains a ```mermaid block is STREAMING,
// no "Syntax error in text" bombs may leak into <body>, and the finished reply must show exactly one diagram.
const { chromium } = require('playwright'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawn } = require('child_process'); const assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-mm-'));
const reply = "Flow:\n\n```mermaid\nflowchart TD\n  A[💡 Idea] --> B[📝 Requirement<br/>features & screens]\n  B --> C[Build]\n```\n\nDone.";
const mock = http.createServer(async (req, res) => {
  for await (const _ of req);
  if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'plain-model' }] }));
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const part of reply.match(/[\s\S]{1,6}/g)) { res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: part } }] }) + '\n\n'); await new Promise((r) => setTimeout(r, 60)); }
  res.end('data: [DONE]\n\n');
});
mock.listen(0, '127.0.0.1', async () => {
  const env = { ...process.env, HOME: tmp, RAGECODE_HOME: path.join(tmp, '.ragecode') };
  fs.mkdirSync(env.RAGECODE_HOME, { recursive: true });
  fs.writeFileSync(path.join(env.RAGECODE_HOME, 'config.json'), JSON.stringify({ port: 7893, token: 'tok', custom: [{ id: 'custom-m', name: 'Mock', base: `http://127.0.0.1:${mock.address().port}/v1` }], model: { provider: 'custom-m', model: 'plain-model' } }));
  const srv = spawn('node', [path.join(__dirname, '../bin/ragecode.js'), 'run'], { env, stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 1500));
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto('http://127.0.0.1:7893/#tok'); await p.waitForTimeout(1200);
  await p.fill('#input', 'diagram the flow'); await p.click('#sendBtn');
  let bombs = 0;
  for (let i = 0; i < 40; i++) { await p.waitForTimeout(150); bombs = Math.max(bombs, await p.evaluate(() => document.querySelectorAll('body > [id^="drcm"], body > [id^="rcm"]').length)); }
  await p.waitForTimeout(2500);
  const end = await p.evaluate(() => ({ leaked: document.querySelectorAll('body > [id^="drcm"], body > [id^="rcm"]').length, text: document.body.innerText.includes('Syntax error in text'), diagrams: document.querySelectorAll('.mermaid-box svg').length }));
  await b.close(); srv.kill(); mock.close();
  try { assert.ok(bombs <= 1, 'leaked error nodes while streaming: ' + bombs); assert.deepEqual(end, { leaked: 0, text: false, diagrams: 1 }); console.log('PASS mermaid_stream'); process.exit(0); }
  catch (e) { console.error('FAIL mermaid_stream:', e.message, JSON.stringify(end)); process.exit(1); }
});
