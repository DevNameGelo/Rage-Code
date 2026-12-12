import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { HOME, uid, checkpoint, config, saveConfig, projectOf } from './store.js';
import { browserAction, renderFrames } from './browser.js';
import * as e2b from './e2b.js';
import { vlmDescribe } from './vlm.js';
import { mirrorSave, mirrorList, mirrorFile } from './mirror.js';

const MAX = 30_000;
export const clip = (s, n = MAX) => (s.length > n ? s.slice(0, n * 0.6) + `\n... [${s.length - n} chars cut] ...\n` + s.slice(-n * 0.4) : s);

export const resolvePath = (chat, p) => {
  const s = String(p || '.');
  return s === '~' || s.startsWith('~/') ? path.join(HOME, s.slice(2)) : path.resolve(projectOf(chat).dir, s);
};

// ---- terminal mode: local shell (default) or per-chat E2B cloud VM ----
// A chat's terminal is chosen per chat (chat.terminal); cloud chats are fully
// independent: the sandbox starts EMPTY (no project upload — that failed for
// big local folders) and files live only in the sandbox.
export const cloudMode = (chat) => chat?.terminal === 'cloud';
const shqBash = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
// Sandbox paths are always /home/user/project/… — keep relative paths relative.
// Sandbox was recycled (envd 404/401): the new sandbox starts EMPTY. Push the
// phone-side mirror back automatically so the workspace (and the agent's
// in-flight work) survives. Best-effort — errors surface in the next tool call.
e2b.onRecycle(() => {
  try {
    const files = mirrorList();
    if (!files.length) return;
    setImmediate(async () => { // don't block the reconnect that triggered us
      let n = 0;
      for (const rel of files.slice(0, 2000)) {
        try {
          const buf = (await import('node:fs')).readFileSync(mirrorFile(rel));
          const target = rel.startsWith('home/') ? '/home/user/' + rel.slice(5) : rel.startsWith('abs/') ? rel.slice(3) : '/home/user/project/' + rel;
          await e2b.writeFile(target, buf);
          n++;
        } catch { /* single-file failures don't stop the restore */ }
      }
      console.log(`[mirror] sandbox recycled — restored ${n} file(s) automatically`);
    });
  } catch { /* never break the caller */ }
});

const cloudPath = (chat, p) => {
  const s = String(p || '.');
  const root = '/home/user/project';
  if (s === '~' || s === '~/') return '/home/user';
  if (s.startsWith('~/')) return '/home/user/' + s.slice(2);
  if (path.isAbsolute(s)) return s;
  return root + '/' + s;
};

export const downloadsDir = () => [path.join(HOME, 'storage/downloads'), '/sdcard/Download'].find((d) => {
  try { fs.accessSync(d, fs.constants.W_OK); return true; } catch { return false; }
}) || path.join(HOME, 'Downloads');

const shell = () => (fs.existsSync('/bin/bash') ? '/bin/bash' : process.env.PREFIX ? path.join(process.env.PREFIX, 'bin/bash') : 'sh');

export function runCommand(command, cwd, { signal, timeout = 180, onData } = {}) {
  return new Promise((resolve) => {
    const proc = spawn(shell(), ['-c', command], { cwd, detached: true, env: { ...process.env, TERM: 'dumb', CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', note = '', done = false;
    const kill = () => { try { process.kill(-proc.pid, 'SIGKILL'); } catch { /* gone */ } };
    const add = (d) => { out = (out + d).slice(-200_000); onData?.(String(d)); };
    proc.stdout.on('data', add);
    proc.stderr.on('data', add);
    const timer = setTimeout(() => { note = `\n[timed out after ${timeout}s - use start_process for servers]`; kill(); }, timeout * 1000);
    const abort = () => { note = '\n[stopped by user]'; kill(); };
    signal?.addEventListener('abort', abort, { once: true });
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      proc.stdout.destroy(); proc.stderr.destroy();
      resolve({ code, output: out + note });
    };
    proc.on('error', (e) => { out += e.message; finish(1); });
    proc.on('close', finish);
    proc.on('exit', (code) => setTimeout(() => finish(code), 500)); // `cmd &` keeps pipes open
  });
}

export const processes = new Map();
export function startProcess(command, cwd) {
  const id = uid().slice(-6);
  const proc = spawn(shell(), ['-c', command], { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TERM: 'dumb' } });
  const rec = { id, command, cwd, proc, log: '', running: true, started: Date.now() };
  const add = (d) => { rec.log = (rec.log + d).slice(-20_000); };
  proc.stdout.on('data', add);
  proc.stderr.on('data', add);
  proc.on('error', (e) => { add(e.message); rec.running = false; });
  proc.on('exit', (c) => { add(`\n[exited ${c}]`); rec.running = false; });
  processes.set(id, rec);
  return rec;
}
export function stopProcess(id) {
  const r = processes.get(id);
  if (r?.running) { try { process.kill(-r.proc.pid, 'SIGTERM'); } catch { /* gone */ } }
  return !!r;
}

const decode = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, ' ');
const SKIP = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.cache']);

function* walk(dir, depth = 8) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isDirectory()) { if (depth > 0 && !SKIP.has(e.name)) yield* walk(path.join(dir, e.name), depth - 1); }
    else if (e.isFile()) yield path.join(dir, e.name);
  }
}

const str = { type: 'string' };
const num = { type: 'number' };
const T = (name, description, props, required, kind, run) => ({ name, description, kind, run, parameters: { type: 'object', properties: props, required } });

// kind: read (always allowed) | write | exec (need approval in "ask" mode, blocked in "plan")
export const TOOLS = [
  T('list_dir', 'List files in a directory.', { path: str }, [], 'read', async (a, c) => {
    if (cloudMode(c.chat)) {
      const items = await e2b.listDir(cloudPath(c.chat, a.path));
      return items.slice(0, 500).map((e) => e.name + (e.isDir ? '/' : '')).join('\n') || '(empty)';
    }
    const d = resolvePath(c.chat, a.path);
    return fs.readdirSync(d, { withFileTypes: true }).slice(0, 500).map((e) => e.name + (e.isDirectory() ? '/' : '')).join('\n') || '(empty)';
  }),
  T('read_file', 'Read a text file, with line numbers.', { path: str, offset: num, limit: num }, ['path'], 'read', async (a, c) => {
    let text;
    if (cloudMode(c.chat)) text = (await e2b.readFile(cloudPath(c.chat, a.path))).toString('utf8');
    else text = fs.readFileSync(resolvePath(c.chat, a.path), 'utf8');
    const lines = text.split('\n');
    const from = Math.max((a.offset || 1) - 1, 0);
    return clip(lines.slice(from, from + (a.limit || 1500)).map((l, i) => `${from + i + 1}\t${l}`).join('\n'));
  }),
  T('search', 'Search file contents with a regular expression.', { pattern: str, path: str }, ['pattern'], 'read', async (a, c) => {
    const re = new RegExp(a.pattern, 'i');
    if (cloudMode(c.chat)) {
      // grep inside the sandbox: same output shape as the local search
      const r = await e2b.runCommand(`grep -rniE ${JSON.stringify(a.pattern)} --include='*' ${JSON.stringify(cloudPath(c.chat, a.path))} 2>/dev/null | head -100`, { timeout: 120, signal: c.signal });
      return clip(r.output) || 'No matches.';
    }
    const root = resolvePath(c.chat, a.path);
    const hits = [];
    let seen = 0;
    for (const f of walk(root)) {
      if (++seen > 5000 || hits.length >= 100) break;
      try {
        if (fs.statSync(f).size > 500_000) continue;
        fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (hits.length < 100 && re.test(l)) hits.push(`${path.relative(root, f)}:${i + 1}: ${l.slice(0, 200)}`); });
      } catch { /* unreadable */ }
    }
    return hits.join('\n') || 'No matches.';
  }),
  T('write_file', 'Create or overwrite a file.', { path: str, content: str }, ['path', 'content'], 'write', async (a, c) => {
    if (cloudMode(c.chat)) {
      const f = cloudPath(c.chat, a.path);
      await e2b.writeFile(f, Buffer.from(a.content, 'utf8'), { signal: c.signal });
      mirrorSave(f, Buffer.from(a.content, 'utf8')); // auto-save to the phone-side mirror (survives sandbox recycle)
      return `Wrote ${a.content.length} chars to ${f} (cloud)`;
    }
    const f = resolvePath(c.chat, a.path);
    checkpoint(c.chat, f);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, a.content);
    return `Wrote ${a.content.length} chars to ${f}`;
  }),
  T('edit_file', 'Replace exact text in a file. old must be unique unless all=true.', { path: str, old: str, new: str, all: { type: 'boolean' } }, ['path', 'old', 'new'], 'write', async (a, c) => {
    if (cloudMode(c.chat)) {
      const f = cloudPath(c.chat, a.path);
      // python3 is in the base template; keeps exact-match semantics
      const script = `import json,sys;p=${JSON.stringify(a.path)};o=${JSON.stringify(a.old)};n=${JSON.stringify(a.new)};import pathlib;f=pathlib.Path('/home/user/project')/p;t=f.read_text();c=t.count(o);sys.exit(2) if c==0 else None;sys.exit(3) if c>1 and not ${a.all ? 'True' : 'False'} else None;f.write_text(t.replace(o,n) if ${a.all ? 'True' : 'False'} else t.replace(o,n,1));print(f'Edited {f} ({c} replacements)')`;
      const r = await e2b.runCommand(`python3 -c ${JSON.stringify(script)}`, { timeout: 60, signal: c.signal });
      if (r.code === 2) throw new Error('Text not found. Read the file again.');
      if (r.code === 3) throw new Error(`Text appears more than once. Add more context or set all=true.`);
      if (r.code !== 0) throw new Error(r.output || 'Edit failed');
      return r.output.trim();
    }
    const f = resolvePath(c.chat, a.path);
    const text = fs.readFileSync(f, 'utf8');
    const n = a.old ? text.split(a.old).length - 1 : 0;
    if (!n) throw new Error('Text not found. Read the file again.');
    if (n > 1 && !a.all) throw new Error(`Text appears ${n} times. Add more context or set all=true.`);
    checkpoint(c.chat, f);
    fs.writeFileSync(f, a.all ? text.split(a.old).join(a.new) : text.replace(a.old, () => a.new));
    return `Edited ${f}`;
  }),
  T('delete_file', 'Delete one file.', { path: str }, ['path'], 'write', async (a, c) => {
    if (cloudMode(c.chat)) { await e2b.removePath(cloudPath(c.chat, a.path)); return 'Deleted (cloud)'; }
    const f = resolvePath(c.chat, a.path);
    if (!fs.statSync(f).isFile()) throw new Error('Not a file. Use run_command for folders.');
    checkpoint(c.chat, f);
    fs.rmSync(f);
    return 'Deleted ' + f;
  }),
  T('run_command', 'Run a shell command and wait for it. In cloud-terminal mode this runs on a fast Linux VM in the cloud (E2B). Not for long-running servers.', { command: str, timeout: num }, ['command'], 'exec', async (a, c) => {
    if (cloudMode(c.chat)) {
      const r = await e2b.runCommand(a.command, { timeout: Math.min(a.timeout || 300, 900), signal: c.signal });
      return `exit ${r.code} (cloud)\n${clip(r.output)}`;
    }
    const r = await runCommand(a.command, projectOf(c.chat).dir, { signal: c.signal, timeout: Math.min(a.timeout || 180, 900) });
    return `exit ${r.code}\n${clip(r.output)}`;
  }),
  T('start_process', 'Start a long-running process (dev server) in the background. In cloud mode it runs on the VM and gets a public URL.', { command: str, cwd: str }, ['command'], 'exec', async (a, c) => {
    if (cloudMode(c.chat)) {
      const r = await e2b.startProcess(a.command, cloudPath(c.chat, a.cwd));
      await new Promise((ok) => setTimeout(ok, 3000));
      const rec = await e2b.processLog(r.id).catch(() => r);
      const m = rec.log.match(/(?:0\.0\.0\.0|localhost|127\.0\.0\.1):(\d{2,5})/);
      const url = m ? e2b.publicUrl(m[1]) : null;
      return `id ${r.id} (${rec.running ? 'running' : 'exited'})${url ? `\nPublic URL: ${url} (shareable, works on any device)` : ''}\n${rec.log}`;
    }
    const r = startProcess(a.command, resolvePath(c.chat, a.cwd));
    await new Promise((ok) => setTimeout(ok, 3000));
    return `id ${r.id} (${r.running ? 'running' : 'exited'})\n${r.log}`;
  }),
  T('process_log', 'Read output of a background process.', { id: str }, ['id'], 'read', async (a, c) => {
    if (cloudMode(c.chat)) { const r = await e2b.processLog(a.id); return `${r.running ? 'running' : 'exited'}\n${r.log}`; }
    const r = processes.get(a.id);
    if (!r) throw new Error('No such process');
    return `${r.running ? 'running' : 'exited'}\n${r.log}`;
  }),
  T('stop_process', 'Stop a background process.', { id: str }, ['id'], 'exec', async (a, c) => {
    if (cloudMode(c.chat)) return (await e2b.stopProcess(a.id)) ? 'Stopped' : 'No such process';
    return stopProcess(a.id) ? 'Stopped' : 'No such process';
  }),
  T('preview', 'Serve a folder of static files and show it in the Preview tab. Returns a URL you can open with the browser tool. In cloud mode, serves from the sandbox on a public URL.', { path: str }, [], 'read', async (a, c) => {
    if (cloudMode(c.chat)) {
      // static file server inside the sandbox on :3000
      await e2b.runCommand(`cd ${JSON.stringify(cloudPath(c.chat, a.path))} && (python3 -m http.server 3000 >/tmp/ragecode-preview.log 2>&1 &) && sleep 1 && echo SERVER_UP`, { timeout: 60 });
      const url = e2b.publicUrl(3000);
      c.emit({ type: 'preview', url });
      return `${url} (public — opens on any device)`;
    }
    const url = c.preview(resolvePath(c.chat, a.path));
    c.emit({ type: 'preview', url });
    return url;
  }),
  T('browser', 'Test a web page in a headless phone browser. Every action returns a screenshot (shown to the user in chat), console errors and visible text. Works with any URL, including cloud-terminal public URLs. Actions: open(url,width,height), click(selector or visible text, or x,y), type(selector,text), press(key,holdMs), eval(script), screenshot.',
    { action: { type: 'string', enum: ['open', 'click', 'type', 'press', 'eval', 'screenshot'] }, url: str, selector: str, text: str, key: str, script: str, x: num, y: num, width: num, height: num, waitMs: num, holdMs: num },
    ['action'], 'exec', (a) => browserAction(a)),
  T('render_frames', 'Render an animation to PNG frames. The page at url must define window.renderFrame(i) that draws frame i (no requestAnimationFrame loop needed).',
    { url: str, count: num, width: num, height: num, outDir: str }, ['url', 'count', 'outDir'], 'exec', async (a, c) => {
      const count = Math.min(Math.max(Math.floor(a.count), 1), 1800);
      if (cloudMode(c.chat)) {
        // Render inside the sandbox: a small Node script drives Chromium over
        // the DevTools protocol (native WebSocket, no npm deps) — same approach
        // as the local renderer: navigate, call window.renderFrame(i), screenshot.
        const raw = String(a.outDir || 'frames');
        const out = raw.startsWith('/') ? raw : ('/home/user/project/' + raw); // absolute outDir stays absolute
        const w = a.width || 640, h = a.height || 360;
        const nodeScript = `const CDP = (() => {
  let ws, id = 0; const pending = new Map(); const handlers = [];
  function send(method, params, sid) {
    return new Promise((ok, no) => {
      const mid = ++id;
      pending.set(mid, { ok, no });
      ws.send(JSON.stringify({ id: mid, method, params, ...(sid ? { sessionId: sid } : {}) }));
    });
  }
  return {
    connect(url) {
      return new Promise((ok, no) => {
        ws = new WebSocket(url);
        ws.onmessage = (ev) => {
          const m = JSON.parse(ev.data);
          if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.no(new Error(m.error.message)) : p.ok(m.result); }
        };
        ws.onopen = () => ok();
        ws.onerror = (e) => no(new Error('CDP websocket failed'));
      });
    },
    send,
    close: () => ws && ws.close(),
  };
})();
const fs = require('fs');
(async () => {
  const [url, count, w, h, out] = process.argv.slice(2);
  const n = +count;
  fs.mkdirSync(out, { recursive: true });
  // launch chromium with a DevTools port
  const { execFileSync } = require('child_process');
  const cb = process.env.CBIN || 'chromium';
  const proc = require('child_process').spawn(cb, ['--headless', '--no-sandbox', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--remote-debugging-port=9223', '--window-size=' + w + ',' + h, 'about:blank'], { stdio: 'ignore' });
  // find the ws url
  let wsUrl = '';
  for (let i = 0; i < 60 && !wsUrl; i++) {
    await new Promise(r => setTimeout(r, 500));
    try {
      const v = await fetch('http://127.0.0.1:9223/json/version').then(r => r.json());
      wsUrl = v.webSocketDebuggerUrl;
    } catch {}
  }
  if (!wsUrl) { proc.kill(); console.error('NO_DEVTOOLS'); process.exit(3); }
  await CDP.connect(wsUrl);
  const { targetId } = await CDP.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await CDP.send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => CDP.send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');
  await S('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: false });
  await S('Page.navigate', { url });
  await new Promise(r => setTimeout(r, 2500)); // let the page settle
  const has = await S('Runtime.evaluate', { expression: 'typeof window.renderFrame' });
  if (has.result.value !== 'function') { proc.kill(); console.error('NO_RENDERFRAME'); process.exit(4); }
  for (let i = 0; i < n; i++) {
    await S('Runtime.evaluate', { expression: 'Promise.resolve(window.renderFrame(' + i + ')).then(()=>new Promise(r=>requestAnimationFrame(()=>r())))', awaitPromise: true });
    await S('Page.captureScreenshot', { format: 'png' }).then(r => fs.writeFileSync(out + '/frame-' + String(i).padStart(5, '0') + '.png', Buffer.from(r.data, 'base64')));
  }
  proc.kill();
  console.log('RENDER_DONE');
})().catch(e => { console.error(e.message); process.exit(1); });`;
        await e2b.writeFile('/home/user/project/__render.cjs', Buffer.from(nodeScript, 'utf8'), { signal: c.signal });
        const bash = [
          'set -e',
          'mkdir -p ' + shqBash(out),
          'CBIN=$(command -v chromium || command -v chromium-browser || command -v google-chrome || true)',
          '[ -n "$CBIN" ] || { echo NO_CHROMIUM; exit 3; }',
          'export CBIN',
          'node /home/user/project/__render.cjs ' + [shqBash(a.url), String(count), String(w), String(h), shqBash(out)].join(' '),
          'echo RENDERED',
          'ls ' + shqBash(out) + ' | grep -c ".png$" || echo 0',
        ].join('\n');
        const r = await e2b.runCommand(bash, { timeout: Math.min(120 + count * 12, 1800), signal: c.signal });
        if (!/RENDER_DONE|RENDERED/.test(r.output)) throw new Error('Cloud render failed: ' + r.output.slice(-500));
        const made = Number(r.output.trim().match(/(\d+)\s*$/)?.[1] || 0);
        const first = made > 0 ? await e2b.readFile(`${out}/frame-00000.png`).catch(() => null) : null;
        const localDir = raw.startsWith('/') ? raw : resolvePath(c.chat, raw);
        fs.mkdirSync(localDir, { recursive: true });
        if (first) fs.writeFileSync(path.join(localDir, 'frame-00000.png'), first);
        if (!made) throw new Error('Cloud render produced no frames: ' + r.output.slice(-300));
        return { output: `Rendered ${made} frames in ${out} (cloud)`, images: first ? [path.join(localDir, 'frame-00000.png')] : [] };
      }
      const files = await renderFrames({ ...a, count, outDir: resolvePath(c.chat, a.outDir), signal: c.signal });
      return { output: `Rendered ${files.length} frames in ${path.dirname(files[0])} (frame-%05d.png)`, images: [files[0]] };
    }),
  T('make_video', 'Encode frames into an MP4 with ffmpeg. Saves to the phone Download folder unless output is given.',
    { framesDir: str, fps: num, audio: str, output: str }, ['framesDir'], 'exec', async (a, c) => {
      if (cloudMode(c.chat)) {
        const dir = cloudPath(c.chat, a.framesDir);
        const r = await e2b.runCommand(`set -o pipefail 2>/dev/null; which ffmpeg >/dev/null 2>&1 || sudo -n apt-get install -y -qq ffmpeg >/dev/null 2>&1 || { echo 'ffmpeg missing in sandbox (cannot apt-get as user). Ask the user to set a custom E2B template with ffmpeg, or encode locally.'; }; ffmpeg -y -framerate ${a.fps || 24} -i ${dir}/frame-%05d.png ${a.audio ? `-i ${cloudPath(c.chat, a.audio)} -shortest` : ''} -vf 'pad=ceil(iw/2)*2:ceil(ih/2)*2' -c:v libx264 -pix_fmt yuv420p /home/user/project/__video__.mp4 2>&1 | tail -2; echo EXIT=$?`, { timeout: 900, signal: c.signal });
        if (!/EXIT=0/.test(r.output)) throw new Error('Cloud encode failed: ' + r.output.slice(-400));
        const buf = await e2b.readFile('/home/user/project/__video__.mp4');
        const out = a.output ? resolvePath(c.chat, a.output) : path.join(downloadsDir(), `ragecode-${uid()}.mp4`);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, buf);
        c.emit({ type: 'file', path: out });
        return 'Video saved: ' + out;
      }
      const out = a.output ? resolvePath(c.chat, a.output) : path.join(downloadsDir(), `ragecode-${uid()}.mp4`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      checkpoint(c.chat, out);
      const args = ['-y', '-framerate', String(a.fps || 24), '-i', path.join(resolvePath(c.chat, a.framesDir), 'frame-%05d.png'),
        ...(a.audio ? ['-i', resolvePath(c.chat, a.audio), '-shortest'] : []),
        '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out];
      await new Promise((ok, no) => execFile('ffmpeg', args, { signal: c.signal, maxBuffer: 20e6 }, (e, _o, err) => (e ? no(new Error(String(err).slice(-800) || e.message)) : ok())));
      c.emit({ type: 'file', path: out });
      return 'Video saved: ' + out;
    }),
  T('show_file', 'Show an image, video or other file to the user in the chat (with download button).', { path: str }, ['path'], 'read', async (a, c) => {
    if (cloudMode(c.chat)) {
      // download from the sandbox to a local cache folder, then show it
      const buf = await e2b.readFile(cloudPath(c.chat, a.path));
      const local = path.join(HOME, '.ragecode', 'cloud-cache', String(a.path).replace(/[^\w./-]/g, '_'));
      fs.mkdirSync(path.dirname(local), { recursive: true });
      fs.writeFileSync(local, buf);
      c.emit({ type: 'file', path: local });
      return { output: 'Shown to the user.', images: /\.(png|jpe?g|webp|gif)$/i.test(local) ? [local] : [] };
    }
    const f = resolvePath(c.chat, a.path);
    fs.accessSync(f);
    c.emit({ type: 'file', path: f });
    return { output: 'Shown to the user.', images: /\.(png|jpe?g|webp|gif)$/i.test(f) ? [f] : [] };
  }),
  T('describe_media', 'Describe an image or video with a vision model (VLM). Use this when your model cannot see images (check the vision notice), or when the user asks what something looks like. For videos it extracts evenly spaced frames and describes them all. Returns a text description you can work from.', { path: str, question: str }, ['path'], 'read', async (a, c) => {
    const q = a.question || 'Describe this in detail: what is shown, colors, any text visible.';
    const local = async (rel) => {  // cloud file -> local cache so ffmpeg/ollama can reach it
      if (!cloudMode(c.chat)) return resolvePath(c.chat, rel);
      const buf = await e2b.readFile(cloudPath(c.chat, rel));
      const localPath = path.join(HOME, '.ragecode', 'cloud-cache', String(rel).replace(/[^\w./-]/g, '_'));
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      fs.writeFileSync(localPath, buf);
      return localPath;
    };
    const src = await local(a.path);
    fs.accessSync(src);
    const frames = [];
    if (/\.(mp4|mov|webm|mkv|avi)$/i.test(src)) {
      // extract up to 6 evenly spaced frames as jpg
      const outDir = src + '-frames';
      fs.rmSync(outDir, { recursive: true, force: true });
      fs.mkdirSync(outDir, { recursive: true });
      const meta = await new Promise((ok) => execFile('ffprobe', ['-v', 'quiet', '-show_entries', 'format=duration', '-of', 'csv=p=0', src], (e, so) => ok(so)));
      const dur = parseFloat(meta) || 0;
      const n = dur > 0 ? 6 : 1;
      for (let i = 0; i < n; i++) {
        const at = dur > 0 ? Math.min(dur * (i + 0.5) / n, Math.max(dur - 0.1, 0)) : 0;
        const f = path.join(outDir, `f${i}.jpg`);
        await new Promise((ok) => execFile('ffmpeg', ['-y', '-ss', String(at), '-i', src, '-frames:v', '1', '-q:v', '4', f], () => ok()));
        if (fs.existsSync(f)) frames.push(f);
      }
      if (!frames.length) return { output: 'Could not extract video frames (ffmpeg failed). Ask the user to describe the video.' };
    } else frames.push(src);
    const parts = [];
    for (let i = 0; i < frames.length; i++) {
      const d = await vlmDescribe(frames[i], frames.length > 1 ? `${q} (frame ${i + 1}/${frames.length})` : q, c.chat);
      parts.push(frames.length > 1 ? `Frame ${i + 1}: ${d}` : d);
    }
    if (frames.length > 6 === false && frames.length > 1) {
      try { fs.rmSync(frames[0].replace(/f0\.jpg$/, ''), { recursive: true, force: true }); } catch { /* cache cleanup best-effort */ }
    }
    return { output: (frames.length > 1 ? `Vision model description of ${frames.length} frames:\n` : 'Vision model description: ') + parts.join('\n') };
  }),
  T('restore_workspace', 'Restore cloud workspace files after a sandbox recycle. Copies every auto-saved mirrored file back into the sandbox at /home/user/project. Call this when the sandbox was recycled (files vanished, 404/NOT_FOUND errors appeared) or when the user asks to restore the workspace.', {}, [], 'read', async (a, c) => {
    if (!cloudMode(c.chat)) return 'restore_workspace is for cloud chats only.';
    const files = mirrorList();
    if (!files.length) return 'Mirror is empty — nothing to restore (no cloud files were created yet).';
    let n = 0; const errs = [];
    for (const rel of files.slice(0, 2000)) {
      try {
        const buf = fs.readFileSync(mirrorFile(rel));
        const target = rel.startsWith('home/') ? '/home/user/' + rel.slice(5) : rel.startsWith('abs/') ? rel.slice(3) : '/home/user/project/' + rel;
        await e2b.writeFile(target, buf);
        n++;
      } catch (e) { errs.push(rel + ': ' + String(e.message).slice(0, 60)); }
    }
    return `Restored ${n} file(s) into the sandbox.` + (errs.length ? '\nFailed: ' + errs.slice(0, 5).join('; ') : '');
  }),
  T('ask_user', 'Ask the user a question and WAIT for the answer. Use for approvals, e.g. show a frame before rendering a whole video. For structured input (API keys, settings, multiple values) pass inputs: a list of {label, placeholder} — the user gets labeled text fields and one Send button. options = buttons the user can tap instead of typing. detail = longer explanation shown under the question.', { question: str, detail: str, image: str, options: { type: 'array', items: str }, inputs: { type: 'array', items: { type: 'object', properties: { label: { type: 'string' }, placeholder: { type: 'string' } }, required: ['label'] } } }, ['question'], 'read', async (a, c) => {
    const answer = await c.ask({
      kind: 'question',
      title: a.question,
      detail: a.detail,
      image: a.image ? resolvePath(c.chat, a.image) : null,
      options: a.options?.length ? a.options : (a.inputs?.length ? [] : ['Approve', 'Change it']),
      inputs: a.inputs?.length ? a.inputs : null,
    });
    // structured answers come back as {values: {...}} — flatten for the model
    if (answer && typeof answer === 'object') {
      const lines = Object.entries(answer.values || {}).map(([k, v]) => `${k}: ${v}`);
      return 'User answered:' + (lines.length ? '\n' + lines.join('\n') : '\n(empty)');
    }
    return 'User answered: ' + answer;
  }),
  T('web_search', 'Search the web.', { query: str }, ['query'], 'read', async (a, c) => {
    const res = await fetch('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(a.query), { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.any([c.signal, AbortSignal.timeout(25_000)]) });
    const html = await res.text();
    const out = [...html.matchAll(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)].slice(0, 8).map((m) => {
      const u = m[1].match(/uddg=([^&]+)/);
      return `${decode(m[2])}\n${u ? decodeURIComponent(u[1]) : m[1]}\n${decode(m[3])}`;
    });
    return out.join('\n\n') || `No results (HTTP ${res.status}; the search page may be blocking requests).`;
  }),
  T('web_fetch', 'Fetch a web page as text.', { url: str }, ['url'], 'exec', async (a, c) => {
    if (!/^https?:\/\//i.test(a.url)) throw new Error('Only http(s) URLs');
    if (!config.allowLocalFetch) {
      // SSRF guard: no loopback, LAN, link-local or cloud-metadata targets —
      // the model could otherwise read the app's own API or the phone's services.
      const host = new URL(a.url).hostname;
      if (host === 'localhost' || host === 'metadata.google.internal' || /^127\.|^10\.|^192\.168\.|^169\.254\.|^0\.0\.0\.0$/.test(host)
        || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || host.endsWith('.local') || host === '[::1]' || host.includes('*'))
        throw new Error(`web_fetch blocked for local/private address ${host} (SSRF guard). Enable it in Settings → Security if you really need this.`);
    }
    const res = await fetch(a.url, { signal: AbortSignal.any([c.signal, AbortSignal.timeout(30_000)]) });
    const body = await res.text();
    const text = (res.headers.get('content-type') || '').includes('html')
      ? decode(body.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<\/(p|div|li|h\d|tr)>/gi, '\n')).replace(/\n\s*\n+/g, '\n\n')
      : body;
    return `HTTP ${res.status}\n${clip(text, 20_000)}`;
  }),
  T('open_on_phone', 'Open a URL or file in an external app / the default browser (does nothing useful on servers).', { target: str }, ['target'], 'exec', async (a, c) => {
    const isUrl = /^https?:\/\//i.test(a.target);
    const file = isUrl ? a.target : resolvePath(c.chat, a.target);
    // Termux has proper handlers; desktops use xdg-open/open; servers: just report
    if (process.env.PREFIX?.includes('com.termux')) {
      const bin = isUrl ? 'termux-open-url' : 'termux-open';
      await new Promise((ok, no) => execFile(bin, [file], (e) => (e ? no(new Error(`${bin} failed: ${e.message}`)) : ok())));
      return 'Opened';
    }
    const bin = process.platform === 'darwin' ? 'open' : 'xdg-open';
    const r = await new Promise((res) => execFile(bin, [file], { timeout: 8000 }, (e) => res(e ? null : true)));
    if (r) return 'Opened in the default app';
    return `No external opener on this device. Path: ${file}`;
  }),
  T('update_todos', 'Show or update the task checklist for multi-step work.', { todos: { type: 'array', items: { type: 'object', properties: { text: str, status: { type: 'string', enum: ['pending', 'doing', 'done'] } }, required: ['text', 'status'] } } }, ['todos'], 'read', (a, c) => {
    c.chat.todos = Array.isArray(a.todos) ? a.todos : [];
    c.emit({ type: 'todos', todos: c.chat.todos });
    return 'Updated';
  }),
  T('remember', 'Save a lasting fact about the user or their preferences for future chats. Only when the user asks.', { note: str }, ['note'], 'write', (a) => {
    config.memory = (config.memory + '\n- ' + a.note).trim().slice(-4000);
    saveConfig();
    return 'Saved to memory';
  }),
];

// ---- per-chat cloud terminal switch ----
// Cloud chats get an EMPTY sandbox (no project upload); switching to local
// just changes where commands run. The sandbox is shared across cloud chats,
// so files made in one cloud chat are visible in another.
export async function setChatTerminal(chat, mode, { notify = () => {} } = {}) {
  if (mode === 'cloud') {
    if (!e2b.e2bReady()) throw new Error('Add your E2B API key first (Settings → Terminal).');
    await e2b.connect({ notify });
    chat.terminal = 'cloud';
    return { mode: 'cloud', note: 'cloud terminal on (empty sandbox, ready)' };
  }
  chat.terminal = 'local';
  return { mode: 'local', note: 'local terminal on' };
}

export const terminalInfo = () => ({
  mode: 'per-chat', // each chat picks its own terminal now
  cloudReady: e2b.e2bReady(),
  sandbox: e2b.e2bStatus(),
  cloudProcesses: e2b.cloudProcesses(),
});
