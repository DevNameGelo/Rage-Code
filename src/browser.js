// Headless Chromium over the DevTools protocol. No npm packages needed.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SHOTS, uid } from './store.js';

export function findChromium() {
  if (process.env.RAGECODE_CHROME) return process.env.RAGECODE_CHROME;
  for (const name of ['chromium-browser', 'chromium', 'google-chrome']) {
    try { return execFileSync('sh', ['-c', `command -v ${name}`]).toString().trim(); } catch { /* next */ }
  }
  return null;
}

let session = null;
let starting = null;

async function launch() {
  const bin = findChromium();
  if (!bin) throw new Error('Chromium not found. In Termux run: pkg install x11-repo tur-repo && pkg install chromium');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ragecode-chrome-'));
  const proc = spawn(bin, [
    '--headless=new', '--no-sandbox', '--no-first-run', '--no-default-browser-check', '--disable-dev-shm-usage',
    '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--hide-scrollbars', '--mute-audio',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((ok, no) => {
    let log = '';
    const timer = setTimeout(() => { proc.kill('SIGKILL'); no(new Error('Chromium did not start: ' + log.slice(-400))); }, 40_000);
    proc.stderr.on('data', (d) => {
      log = (log + d).slice(-4000);
      const m = log.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
      if (m) { clearTimeout(timer); ok(m[1]); }
    });
    proc.on('error', (e) => { clearTimeout(timer); no(e); });
    proc.on('exit', () => { clearTimeout(timer); no(new Error('Chromium exited: ' + log.slice(-400))); });
  });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('DevTools connection failed')); });

  let seq = 0;
  const waiting = new Map();
  const s = { proc, ws, profile, logs: [], loaded: null };
  s.send = (method, params = {}) => new Promise((ok, no) => {
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); no(new Error(method + ' timed out')); }, 45_000);
    waiting.set(id, { ok, no, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) {
      const w = waiting.get(m.id); waiting.delete(m.id); clearTimeout(w.timer);
      m.error ? w.no(new Error(m.error.message)) : w.ok(m.result);
      return;
    }
    const p = m.params;
    if (m.method === 'Runtime.consoleAPICalled') s.logs.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description ?? a.type).join(' ')}`);
    if (m.method === 'Runtime.exceptionThrown') s.logs.push('UNCAUGHT: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    if (m.method === 'Log.entryAdded' && p.entry.level === 'error') s.logs.push(`error: ${p.entry.text} ${p.entry.url || ''}`);
    if (m.method === 'Page.loadEventFired') s.loaded?.();
    if (m.method === 'Page.javascriptDialogOpening') s.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
    if (s.logs.length > 200) s.logs.splice(0, s.logs.length - 200);
  };
  ws.onclose = () => { if (session === s) session = null; };
  proc.on('exit', () => { if (session === s) session = null; });
  for (const d of ['Page', 'Runtime', 'Log']) await s.send(d + '.enable');
  return s;
}

async function get() {
  if (session) return session;
  starting ||= launch().then((s) => (session = s)).finally(() => { starting = null; });
  return starting;
}

export function closeBrowser() {
  if (!session) return;
  const { proc, profile } = session;
  session = null;
  proc.once('exit', () => fs.rm(profile, { recursive: true, force: true }, () => {}));
  proc.kill();
}

async function viewport(s, width = 390, height = 844) {
  await s.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
}

async function evaluate(s, expression) {
  const r = await s.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

async function navigate(s, url) {
  const loaded = new Promise((ok) => { s.loaded = ok; setTimeout(ok, 20_000); });
  const r = await s.send('Page.navigate', { url });
  if (r.errorText) throw new Error(`Could not open ${url}: ${r.errorText}`);
  await loaded;
  await new Promise((ok) => setTimeout(ok, 700));
}

async function shot(s, file) {
  const { data } = await s.send('Page.captureScreenshot', { format: file.endsWith('.png') ? 'png' : 'jpeg', ...(file.endsWith('.png') ? {} : { quality: 75 }) });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
}

const find = (selector) => `(() => { const q = ${JSON.stringify(selector)}; let el = null; try { el = document.querySelector(q); } catch {}
  el ||= [...document.querySelectorAll('button,a,input,[role=button],summary,label')].find((e) => (e.innerText || e.value || e.ariaLabel || '').trim().toLowerCase().includes(q.toLowerCase()));
  if (!el) throw new Error('Element not found: ' + q); el.scrollIntoView({ block: 'center' }); return el; })()`;

const KEYS = { Enter: 13, Escape: 27, Space: 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Tab: 9, Backspace: 8 };

export async function browserAction(a) {
  const s = await get();
  let result = '';
  if (a.action === 'open') {
    s.logs.length = 0;
    await viewport(s, a.width, a.height);
    await navigate(s, a.url);
  } else if (a.action === 'click') {
    if (a.selector) await evaluate(s, `${find(a.selector)}.click()`);
    else for (const type of ['mousePressed', 'mouseReleased']) await s.send('Input.dispatchMouseEvent', { type, x: a.x, y: a.y, button: 'left', clickCount: 1 });
  } else if (a.action === 'type') {
    await evaluate(s, `(() => { const el = ${find(a.selector)}; el.focus(); if ('value' in el) el.value = ''; })()`);
    await s.send('Input.insertText', { text: a.text || '' });
  } else if (a.action === 'press') {
    const code = a.key === 'Space' ? 'Space' : a.key.length === 1 ? 'Key' + a.key.toUpperCase() : a.key;
    const key = a.key === 'Space' ? ' ' : a.key;
    const vk = KEYS[a.key] || a.key.toUpperCase().charCodeAt(0);
    const base = { key, code, windowsVirtualKeyCode: vk };
    await s.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(a.key === 'Enter' ? { text: '\r' } : key.length === 1 ? { text: key } : {}) });
    await new Promise((ok) => setTimeout(ok, Math.min(a.holdMs || 50, 5000)));
    await s.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  } else if (a.action === 'eval') {
    result = JSON.stringify(await evaluate(s, a.script)) ?? 'undefined';
  } else if (a.action !== 'screenshot') {
    throw new Error('Unknown action ' + a.action);
  }
  await new Promise((ok) => setTimeout(ok, Math.min(a.waitMs ?? 300, 10_000)));
  const file = await shot(s, path.join(SHOTS, uid() + '.jpg'));
  const info = await evaluate(s, `({ url: location.href, title: document.title, text: (document.body?.innerText || '').slice(0, 2500) })`);
  const logs = s.logs.splice(0).slice(-30).join('\n');
  return {
    output: `URL: ${info.url}\nTitle: ${info.title}\n${result ? 'Result: ' + result + '\n' : ''}Console:\n${logs || '(no messages)'}\n\nVisible text:\n${info.text}`,
    images: [file],
  };
}

// Render an animation: the page defines window.renderFrame(i) and we screenshot each call.
export async function renderFrames({ url, count, width = 720, height = 1280, outDir, signal }) {
  const s = await get();
  fs.mkdirSync(outDir, { recursive: true });
  await viewport(s, width, height);
  await navigate(s, url);
  if (!(await evaluate(s, `typeof window.renderFrame === 'function'`))) throw new Error('The page must define window.renderFrame(frameIndex)');
  const files = [];
  for (let i = 0; i < count; i++) {
    if (signal?.aborted) throw new Error('Stopped');
    await evaluate(s, `Promise.resolve(window.renderFrame(${i})).then(() => new Promise(r => requestAnimationFrame(() => r(true))))`);
    files.push(await shot(s, path.join(outDir, `frame-${String(i).padStart(5, '0')}.png`)));
  }
  return files;
}
