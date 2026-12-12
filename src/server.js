import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import { publicProviders, listModels, provider, failoverState } from './providers.js';
import * as agent from './agent.js';
import { processes, startProcess, stopProcess, runCommand, downloadsDir, resolvePath, clip, setChatTerminal, terminalInfo, cloudMode } from './tools.js';
import * as e2b from './e2b.js';
import { browserAction, closeBrowser, findChromium } from './browser.js';
import { resetMcp } from './mcp.js';
import { listSkills, installZip, removeSkill, matchSkills, readSkill } from './skills.js';

const { config, saveConfig } = store;
const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web');
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', glb: 'model/gltf-binary', wasm: 'application/wasm', txt: 'text/plain; charset=utf-8', pdf: 'application/pdf', woff2: 'font/woff2' };
const type = (f) => TYPES[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream';

const clients = new Set();
const emit = (chatId, event) => {
  const line = `data: ${JSON.stringify({ chat: chatId, ...event })}\n\n`;
  for (const res of clients) res.write(line);
};

// ---- preview server: separate port = separate origin, cannot read the app's token ----
const previews = new Map(); // random id -> folder
let previewPort = 0;
function addPreview(target) {
  const isFile = fs.statSync(target).isFile();
  const dir = isFile ? path.dirname(target) : target;
  let id = [...previews].find(([, d]) => d === dir)?.[0];
  if (!id) { id = crypto.randomBytes(9).toString('hex'); previews.set(id, dir); }
  return `http://127.0.0.1:${previewPort}/${id}/${isFile ? encodeURIComponent(path.basename(target)) : ''}`;
}
function serveFile(req, res, file, extra = {}) {
  let stat;
  try { stat = fs.statSync(file); if (!stat.isFile()) throw 0; } catch { res.writeHead(404).end('Not found'); return; }
  const head = { 'content-type': type(file), 'cache-control': 'no-store', 'accept-ranges': 'bytes', ...extra };
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  let start = 0, end = stat.size - 1;
  if (range && stat.size) {
    start = range[1] ? Number(range[1]) : Math.max(stat.size - Number(range[2]), 0);
    if (range[1] && range[2]) end = Math.min(Number(range[2]), end);
    if (start > end) { res.writeHead(416).end(); return; }
    head['content-range'] = `bytes ${start}-${end}/${stat.size}`;
  }
  head['content-length'] = stat.size ? end - start + 1 : 0;
  res.writeHead(range ? 206 : 200, head);
  if (!stat.size) return res.end();
  fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}
const previewServer = http.createServer((req, res) => {
  if (!/^(127\.0\.0\.1|localhost):/.test(req.headers.host || '')) return res.writeHead(403).end();
  const [, id, ...rest] = new URL(req.url, 'http://x').pathname.split('/');
  const root = previews.get(id);
  if (!root) return res.writeHead(404).end('Unknown preview');
  let rel;
  try { rel = decodeURIComponent(rest.join('/')); } catch { return res.writeHead(400).end(); }
  let file = path.join(root, path.normalize('/' + rel));
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    if (!rel.endsWith('/') && rel) return res.writeHead(302, { location: req.url.split('?')[0] + '/' }).end();
    const index = path.join(file, 'index.html');
    if (fs.existsSync(index)) file = index;
    else {
      // no index.html: show a simple list instead of "Not found"
      const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
      const items = fs.readdirSync(file, { withFileTypes: true }).map((e) => e.name + (e.isDirectory() ? '/' : ''));
      return res.writeHead(200, { 'content-type': TYPES.html }).end('<meta name=viewport content="width=device-width"><body style="font:18px sans-serif;line-height:2">' +
        items.map((n) => `<a href="${encodeURIComponent(n.replace(/\/$/, ''))}${n.endsWith('/') ? '/' : ''}">${esc(n)}</a><br>`).join(''));
    }
  }
  serveFile(req, res, file);
});

// ---- signed links so <img>/<video> can load files without exposing the token ----
const sign = (f) => crypto.createHmac('sha256', config.token).update(f).digest('hex').slice(0, 32);

const json = (res, data, status = 200) => res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(data));
async function body(req, limit = 2e6) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('Request too large'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}

// App version (package.json) so the UI can show it and detect updates.
let VERSION = 'dev';
try { VERSION = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version; } catch { /* dev tree */ }

// ---- file access boundary (security) ----
// Local file endpoints only work inside: project dirs, the downloads folder,
// screenshots and the data dir. Everything else (/etc, ~/.ssh, …) is 400.
// config.allowFullDevice (Settings → Security) turns the boundary off.
const allowedRoots = () => {
  const roots = [];
  for (const p of config.projects || []) { try { roots.push(fs.realpathSync.native(p.dir)); } catch { /* project dir missing */ } }
  for (const p of [downloadsDir(), store.SHOTS, store.DATA]) {
    try { roots.push(fs.realpathSync.native(p)); } catch { /* not created yet */ }
  }
  return roots;
};
const guardPath = (p) => {
  const target = path.resolve(String(p || ''));
  // only realpath what exists, so writing a NEW file inside an allowed dir works
  const real = fs.existsSync(target) ? fs.realpathSync.native(target) : path.join(fs.realpathSync.native(path.dirname(target)), path.basename(target));
  if (config.allowFullDevice) return target; // user opted out of the boundary
  const ok = allowedRoots().some((root) => real === root || real.startsWith(root + path.sep));
  if (!ok) throw Object.assign(new Error('Outside allowed folders. Add the folder as a project in Settings, or enable "Allow whole device" in Settings → Security.'), { status: 400 });
  return target;
};

const publicSettings = () => ({
  model: config.model, mode: config.mode, theme: config.theme, fallbacks: config.fallbacks, instructions: config.instructions, memory: config.memory,
  mcp: config.mcp, hooks: config.hooks, projects: config.projects, schedules: config.schedules, allowFullDevice: !!config.allowFullDevice, allowLocalFetch: !!config.allowLocalFetch,
  providers: publicProviders(), chromium: !!findChromium(), downloads: downloadsDir(),
  failover: failoverState(),
  terminal: terminalInfo(),
  version: VERSION,
});

const publicChat = (c) => {
  const run = agent.runs.get(c.id);
  return { ...c, running: !!run, queued: run?.queue.map((m) => m.text) || [], approvals: run ? [...run.approvals.values()].map((a) => a.entry) : [], partial: run?.partial };
};

function runSchedule(s) {
  let chat = s.chatId && store.getChat(s.chatId);
  if (!chat) { chat = store.newChat({ project: s.project, mode: s.mode }); chat.title = 'Schedule: ' + s.prompt.slice(0, 40); chat.unattended = true; s.chatId = chat.id; }
  if (agent.runs.has(chat.id)) return;
  chat.model ||= config.model;
  agent.send(chat, s.prompt, []);
  emit(chat.id, { type: 'chats' });
}
const tick = () => {
  for (const s of config.schedules) {
    if (Date.now() < s.next) continue;
    s.next = Date.now() + s.minutes * 60_000;
    try { runSchedule(s); } catch (e) { console.error('schedule', e.message); }
    saveConfig();
  }
};

const routes = {
  'GET /api/settings': () => publicSettings(),
  'POST /api/settings': async ({ data }) => {
    for (const k of ['model', 'mode', 'theme', 'instructions', 'memory', 'hooks', 'fallbacks', 'allowFullDevice', 'allowLocalFetch']) if (data[k] !== undefined) config[k] = data[k];
    if (data.mcp !== undefined) { config.mcp = data.mcp; resetMcp(); }
    saveConfig();
    return publicSettings();
  },
  'GET /api/skills': ({ chat }) => { const pd = store.projectOf(chat).dir; return { skills: listSkills(pd).map((s) => ({ name: s.name, dir: s.dir, bundled: s.bundled, description: readSkill(s.name, pd)?.description || '' })) }; },
  'GET /api/skill-search': ({ q, chat }) => ({ matches: matchSkills(q.get('q') || '', store.projectOf(chat).dir).map((s) => s.name) }),
  'POST /api/skills': async ({ data }) => {
    if (data.remove) return { ok: removeSkill(data.remove) };
    if (data.zip) return installZip(data.zip); // {name, dir}
    throw new Error('Nothing to do');
  },
  'POST /api/keys': ({ data }) => {
    if (!provider(data.provider)) throw new Error('Unknown provider');
    const keys = String(data.keys || '').split(/[\s,]+/).filter(Boolean);
    if (keys.length) config.keys[data.provider] = keys; else delete config.keys[data.provider];
    saveConfig();
    return publicSettings();
  },
  'POST /api/custom': ({ data }) => {
    if (data.remove) { config.custom = config.custom.filter((c) => c.id !== data.remove); delete config.keys[data.remove]; }
    else {
      if (!data.name || !/^https?:\/\//.test(data.base || '')) throw new Error('Name and http(s) base URL required');
      const id = 'custom-' + store.uid();
      config.custom.push({ id, name: data.name, base: data.base.replace(/\/+$/, '') });
      if (data.key) config.keys[id] = [data.key];
    }
    saveConfig();
    return publicSettings();
  },
  'GET /api/models': async ({ q }) => ({ models: await listModels(q.get('provider'), q.has('refresh')) }),

  // ---- per-chat terminal: local ↔ cloud (E2B, empty sandbox, no file transfer) ----
  'POST /api/terminal': async ({ data, chat }) => {
    const mode = data.mode === 'cloud' ? 'cloud' : 'local';
    // A chat's terminal is fixed at creation (v0.5): cloud and local chats are
    // separate workflows with separate histories. Switching mid-chat left
    // sandbox files unreachable on the phone and vice versa, so we no longer
    // allow it — create a new chat of the other kind instead (/cloud, /local).
    if (chat.terminal === mode) return { mode, note: 'already on ' + mode, chat: publicChat(chat), settings: publicSettings() };
    throw new Error(`This ${chat.terminal} chat cannot switch terminals anymore (fixed at creation). Create a new chat: tap "New chat" for local or "Create Cloud Chat" for cloud.`);
  },
  'POST /api/e2b-key': async ({ data }) => {
    config.e2b = { key: String(data.key || '').trim() };
    saveConfig();
    return publicSettings();
  },
  'GET /api/e2b-status': () => terminalInfo(),
  // Latest published version (for the "update available" badge in the UI).
  'GET /api/latest-version': async () => {
    const r = await fetch('https://raw.githubusercontent.com/DevNameGelo/Rage-Code/main/package.json', { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!r?.ok) return { latest: null };
    const j = await r.json().catch(() => ({}));
    return { latest: j.version || null };
  },
  'POST /api/e2b-test': async () => {
    try { return { ok: true, ...(await e2b.ping()) }; }
    catch (e) { return { ok: false, error: e.message }; }
  },
  'POST /api/e2b-kill': async () => { await e2b.kill(); return { ok: true, settings: publicSettings() }; },

  'GET /api/chats': ({ q }) => ({ chats: store.listChats(q.get('q') || ''), running: [...agent.runs.keys()] }),
  'POST /api/chats': ({ data }) => publicChat(store.newChat(data)),
  'GET /api/chat': ({ chat }) => publicChat(chat),
  'POST /api/chat': ({ chat, data }) => {
    for (const k of ['title', 'starred', 'model', 'mode', 'style', 'project', 'goal']) if (data[k] !== undefined) chat[k] = data[k];
    if (data.mode !== undefined) chat.allowed = [];
    store.saveChat(chat);
    if (data.model) config.model = data.model;
    if (data.mode) config.mode = data.mode;
    saveConfig();
    return publicChat(chat);
  },
  'POST /api/delete': ({ chat }) => { agent.stop(chat.id); store.deleteChat(chat.id); return {}; },
  'POST /api/send': ({ chat, data }) => {
    if (!chat.model) throw new Error('Pick a model first (tap the model name at the top).');
    agent.send(chat, String(data.text || ''), data.attachments || []);
    return {};
  },
  'POST /api/edit': ({ chat, data }) => {
    if (agent.runs.has(chat.id)) throw new Error('Stop the agent first');
    const i = chat.messages.findIndex((m) => m.id === data.id && m.role === 'user');
    if (i < 0) throw new Error('Message not found');
    chat.messages.length = i;
    chat.compactedAt = Math.min(chat.compactedAt || 0, i);
    agent.send(chat, String(data.text), []);
    emit(chat.id, { type: 'reload' });
    return {};
  },
  'POST /api/retry': ({ chat }) => { agent.retry(chat); return {}; },
  'POST /api/restart-turn': ({ chat }) => { agent.restartTurn(chat); return {}; },
  'POST /api/stop': ({ chat }) => { agent.stop(chat.id); return {}; },
  'POST /api/approve': ({ chat, data }) => ({ ok: agent.answerApproval(chat.id, data.id, data.answer) }),
  'POST /api/draft': ({ chat, data }) => { chat.draft = String(data.text || '').slice(0, 100_000); store.saveChat(chat); return { ok: true }; },
  // OpenCode device login — same flow as the official CLI:
  // POST /console/auth/device/code -> open console/device?user_code=… -> poll
  // /console/auth/device/token until the user approves in the browser.
  'POST /api/opencode-login': async ({ data }) => {
    const step = String(data.step || 'start');
    if (step === 'start') {
      const r = await fetch('https://opencode.ai/console/auth/device/code', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_id: 'opencode-cli', supports_org_scope: true }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) throw new Error('OpenCode: device code failed (' + r.status + ')');
      const d = await r.json();
      // background poll: when approved, save the token as the provider key
      const tokenPoll = (async () => {
        const deadline = Date.now() + (d.expires_in || 600) * 1000;
        let wait = (d.interval || 5) * 1000;
        while (Date.now() < deadline) {
          await new Promise((ok) => setTimeout(ok, wait));
          let t;
          try {
            const r2 = await fetch('https://opencode.ai/console/auth/device/token', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: d.device_code, client_id: 'opencode-cli' }),
              signal: AbortSignal.timeout(15_000),
            });
            t = await r2.json();
          } catch { continue; /* network hiccup: keep waiting */ }
          if (t?.access_token) { config.keys.opencode = [t.access_token]; config.keys['opencode-go'] = [t.access_token]; saveConfig(); return; }
          if (t?.error === 'slow_down') wait += 5000;
          else if (t?.error && t.error !== 'authorization_pending') return; // expired/denied: stop silently
        }
      })();
      tokenPoll.catch?.(() => {}); // never crash the server on a failed login
      return { url: 'https://opencode.ai/console/device?user_code=' + d.user_code + '&client_id=opencode-cli', code: d.user_code, expiresIn: d.expires_in || 600 };
    }
    throw new Error('Unknown step');
  },
  // attach a file by PATH (local chats): the server clones it into uploads/
  // with fs.cpSync — no HTTP body, no browser memory, instant even for 1 GB.
  'POST /api/attach-path': ({ chat, data }) => {
    if (cloudMode(chat)) throw new Error('Path attach is local-only. For cloud chats, attach the file so it uploads to the sandbox.');
    const src = guardPath(data.path, { mustExist: true });
    const dir = path.join(store.projectOf(chat).dir, 'uploads');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(src);
    let dest = path.join(dir, base);
    for (let i = 1; fs.existsSync(dest); i++) dest = path.join(dir, `${i}-${base}`);
    fs.cpSync(src, dest); // server-side copy — the phone's own disk, no data usage
    return { name: base, path: dest, size: fs.statSync(dest).size };
  },
  'GET /api/draft': ({ chat }) => ({ text: chat.draft || '' }),
  'POST /api/undo': ({ chat }) => ({ files: store.undo(chat) }),
  'POST /api/compact': async ({ chat }) => { await agent.compact(chat); return {}; },

  'POST /api/projects': ({ data }) => {
    if (data.remove) { if (data.remove !== config.projects[0].id) config.projects = config.projects.filter((p) => p.id !== data.remove); }
    else {
      if (!data.name || !data.dir) throw new Error('Name and folder required');
      const dir = resolvePath({ project: config.projects[0].id }, data.dir);
      fs.mkdirSync(dir, { recursive: true });
      const old = config.projects.find((p) => p.id === data.id);
      if (old) Object.assign(old, { name: data.name, dir, instructions: data.instructions || '' });
      else config.projects.push({ id: store.uid(), name: data.name, dir, instructions: data.instructions || '' });
    }
    saveConfig();
    return publicSettings();
  },
  'POST /api/schedules': ({ data }) => {
    if (data.remove) config.schedules = config.schedules.filter((s) => s.id !== data.remove);
    else {
      const minutes = Math.max(Number(data.minutes) || 60, 1);
      if (!data.prompt) throw new Error('Prompt required');
      config.schedules.push({ id: store.uid(), prompt: data.prompt, minutes, next: Date.now() + minutes * 60_000, project: data.project, mode: data.mode || 'ask' });
    }
    saveConfig();
    return publicSettings();
  },

  'GET /api/files': async ({ q, chat }) => {
    if (cloudMode(chat)) {
      const dir = q.get('path') || '.';
      const items = await e2b.listDir(dir === '~' ? '/home/user' : dir.startsWith('/') ? dir : '/home/user/project/' + dir);
      const parent = dir.replace(/\/[^/]*$/, '') || '.';
      return { dir, parent, cloud: true, items: items.slice(0, 1000).map((e) => ({ name: e.name, dir: e.isDir, path: e.path, size: e.size })) };
    }
    const dir = guardPath(resolvePath(chat, q.get('path') || '.'));
    const items = fs.readdirSync(dir, { withFileTypes: true }).map((e) => {
      let size = 0;
      try { size = fs.statSync(path.join(dir, e.name)).size; } catch { /* broken link */ }
      return { name: e.name, dir: e.isDirectory(), path: path.join(dir, e.name), size };
    }).sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
    return { dir, parent: path.dirname(dir), items: items.slice(0, 1000) };
  },
  'GET /api/read': async ({ q, chat }) => {
    if (cloudMode(chat)) {
      const buf = await e2b.readFile(q.get('path'));
      if (buf.length > 1e6) return { binary: true, size: buf.length };
      return buf.includes(0) ? { binary: true, size: buf.length } : { text: buf.toString('utf8'), size: buf.length };
    }
    const f = guardPath(q.get('path'), { mustExist: true });
    const size = fs.statSync(f).size;
    if (size > 1e6) return { binary: true, size };
    const buf = fs.readFileSync(f);
    return buf.includes(0) ? { binary: true, size } : { text: buf.toString('utf8'), size };
  },
  'POST /api/write': async ({ data, chat }) => {
    if (cloudMode(chat)) { await e2b.writeFile(data.path, Buffer.from(data.text, 'utf8')); return {}; }
    fs.writeFileSync(guardPath(data.path), data.text); return {};
  },
  'POST /api/remove': async ({ data, chat }) => {
    if (cloudMode(chat)) { await e2b.removePath(data.path); return {}; }
    fs.rmSync(guardPath(data.path), { recursive: true }); return {};
  },
  'POST /api/save-download': async ({ data, chat }) => {
    const dir = data.to || downloadsDir();
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, path.basename(data.path));
    if (cloudMode(chat)) {
      const buf = await e2b.readFile(data.path);
      fs.writeFileSync(guardPath(dest, { mustExist: false }), buf);
    } else fs.cpSync(guardPath(data.path, { mustExist: true }), guardPath(dest, { mustExist: false }), { recursive: true });
    return { dest };
  },
  'GET /api/link': async ({ q, chat }) => {
    // cloud files: download them to the phone-side cloud-cache first, then the
    // signed link serves the cached local copy (browser stays on-device)
    if (cloudMode(chat) || q.get('path')?.startsWith('/home/user/')) {
      const p = String(q.get('path') || '');
      try { guardPath(p); } catch {
        // not a local path -> pull it from the sandbox into the cache
        const buf = await e2b.readFile(p);
        const local = path.join(store.DATA, 'cloud-cache', p.replace(/[^\w./-]/g, '_'));
        fs.mkdirSync(path.dirname(local), { recursive: true });
        fs.writeFileSync(local, buf);
        return { url: `/file?p=${encodeURIComponent(local)}&s=${sign(local)}`, cloud: true };
      }
    }
    const p = guardPath(q.get('path'), { mustExist: true }); return { url: `/file?p=${encodeURIComponent(p)}&s=${sign(p)}` };
  },
  'POST /api/preview': ({ data, chat }) => ({ url: addPreview(resolvePath(chat, data.path || '.')) }),
  'POST /api/screenshot': async ({ data }) => {
    const r = await browserAction({ action: 'open', url: data.url, width: data.width, height: data.height });
    return { path: r.images[0], output: r.output };
  },
  'POST /api/command': async ({ data, chat }) => {
    if (cloudMode(chat)) {
      const cwd = data.cwd && data.cwd.startsWith('/home/user') ? data.cwd : '/home/user/project'; // a LOCAL path (e.g. /root/...) must never reach the sandbox
      const r = await e2b.runCommand(`${data.command}\nrc=$?; printf '\\n__CWD__%s' "$PWD"; exit $rc`, { cwd, timeout: 600 });
      const i = r.output.lastIndexOf('\n__CWD__');
      return { code: r.code, output: clip(i >= 0 ? r.output.slice(0, i) : r.output), cwd: i >= 0 ? r.output.slice(i + 8) : cwd, cloud: true };
    }
    const cwd = data.cwd || store.projectOf(chat).dir;
    if (data.background) { const p = startProcess(data.command, cwd); return { output: 'Started ' + p.id, cwd }; }
    // keep `cd` between commands
    const r = await runCommand(`${data.command}\nrc=$?; printf '\\n__CWD__%s' "$PWD"; exit $rc`, cwd, { timeout: 120 });
    const i = r.output.lastIndexOf('\n__CWD__');
    return { code: r.code, output: clip(i >= 0 ? r.output.slice(0, i) : r.output), cwd: i >= 0 ? r.output.slice(i + 8) : cwd };
  },
  'GET /api/processes': () => {
    // both lists: local processes + cloud sandbox processes (cloud ones marked)
    const list = [
      ...[...processes.values()].map((p) => ({ id: p.id, command: p.command, running: p.running, log: p.log.slice(-3000) })),
      ...e2b.cloudProcesses(),
    ];
    return { list };
  },
  'POST /api/kill': async ({ data }) => {
    if (String(data.id || '').startsWith('c')) return { ok: await e2b.stopProcess(data.id) };
    return { ok: stopProcess(data.id) };
  },
};

async function upload(req, res, q, chat) {
  const name = path.basename(q.get('name') || 'file').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '_').slice(-120);
  // ?skill=1: install the uploaded zip as a skill pack
  if (q.has('skill')) {
    const tmp = path.join(store.DATA, 'upload-skill-' + Date.now().toString(36) + '.zip');
    const out = fs.createWriteStream(tmp);
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 100e6) { out.destroy(); fs.rmSync(tmp, { force: true }); throw new Error('Skill zip over 100 MB'); }
      if (!out.write(c)) await new Promise((ok) => out.once('drain', ok));
    }
    await new Promise((ok) => out.end(ok));
    try {
      const r = await installZip(tmp, name);
      json(res, { name: r.name, path: r.dir, skill: true, description: readSkill(r.name)?.description || '' });
    } finally { fs.rmSync(tmp, { force: true }); }
    return;
  }
  // Cloud chats: the AI's file tools point at the E2B sandbox, so the upload
  // must live THERE, not on the phone. Stream to a temp file, then push it
  // into the sandbox at uploads/<name> and return the cloud path.
  if (cloudMode(chat)) {
    const tmp = path.join(store.DATA, 'upload-tmp-' + Date.now().toString(36) + '-' + name);
    const out = fs.createWriteStream(tmp);
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 500e6) { out.destroy(); fs.rmSync(tmp, { force: true }); throw new Error('File over 500 MB'); }
      if (!out.write(c)) await new Promise((ok) => out.once('drain', ok));
    }
    await new Promise((ok) => out.end(ok));
    try {
      await e2b.makeDir('uploads');
      const cloudDest = 'uploads/' + name;
      await e2b.writeFile(cloudDest, fs.readFileSync(tmp));
      let extracted = null;
      if (/\.zip$/i.test(name)) {
        const r = await e2b.runCommand(`cd /home/user/project/uploads && rm -rf ./${name.replace(/'/g, '')}-x && mkdir -p ./${name.replace(/'/g, '')}-x && cd ./${name.replace(/'/g, '')}-x && unzip -qn ../${name.replace(/'/g, '')} && echo UNZIP_OK`);
        if (r.output.includes('UNZIP_OK')) extracted = '/home/user/project/uploads/' + name.replace(/\.zip$/i, '') + '-x';
      }
      json(res, { name, path: extracted || '/home/user/project/' + cloudDest, size, cloud: true, extracted: !!extracted });
    } finally { fs.rmSync(tmp, { force: true }); }
    return;
  }
  const dir = path.join(store.projectOf(chat).dir, 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  let dest = path.join(dir, name);
  for (let i = 1; fs.existsSync(dest); i++) dest = path.join(dir, `${i}-${name}`);
  const out = fs.createWriteStream(dest);
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 500e6) { out.destroy(); fs.rmSync(dest, { force: true }); throw new Error('File over 500 MB'); }
    if (!out.write(c)) await new Promise((ok) => out.once('drain', ok));
  }
  await new Promise((ok) => out.end(ok));
  let extracted = null;
  if (/\.zip$/i.test(dest)) {
    extracted = dest.slice(0, -4);
    await new Promise((ok) => execFile('unzip', ['-q', '-n', dest, '-d', extracted], (e) => { if (e) extracted = null; ok(); }));
  }
  json(res, { name, path: extracted || dest, size, extracted: !!extracted });
}

const server = http.createServer(async (req, res) => {
  try {
    // Host check blocks DNS-rebinding from websites you visit.
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '')) return res.writeHead(403).end();
    const url = new URL(req.url, 'http://x');
    const q = url.searchParams;
    if (url.pathname === '/file') {
      const p = q.get('p') || '';
      if (q.get('s') !== sign(p)) return res.writeHead(403).end();
      // signed links only serve files inside the allowed roots
      try { guardPath(p); } catch { return res.writeHead(403).end(); }
      // sandbox: a project's HTML/SVG opened from here must not run as the app
      return serveFile(req, res, p, { 'content-security-policy': 'sandbox', 'x-content-type-options': 'nosniff', ...(q.has('dl') ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(p))}` } : {}) });
    }
    if (!url.pathname.startsWith('/api/')) {
      // serve static files from web/, safely (no ../ escapes), index.html at /
      const rel = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      const file = rel ? path.normalize(path.join(WEB, rel)) : path.join(WEB, 'index.html');
      if (file.startsWith(WEB + path.sep) || file === WEB) return serveFile(req, res, file, { 'x-frame-options': 'DENY' });
      return res.writeHead(404).end();
    }
    const given = Buffer.from(req.headers.authorization || '');
    const want = Buffer.from('Bearer ' + config.token);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return json(res, { error: 'Unauthorized. Open RageCode with the `ragecode` command.' }, 401);

    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(': hi\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    const needsChat = () => {
      const c = store.getChat(q.get('chat'));
      return c || { project: config.projects[0].id, missing: true };
    };
    if (url.pathname === '/api/upload' && req.method === 'POST') return await upload(req, res, q, needsChat());
    const key = `${req.method} ${url.pathname}`;
    const handler = routes[key];
    if (!handler) return json(res, { error: 'Not found' }, 404);
    const chat = needsChat();
    if (/\/api\/(chat|delete|send|edit|retry|stop|approve|undo|compact)$/.test(url.pathname) && chat.missing) return json(res, { error: 'Chat not found' }, 404);
    const data = req.method === 'POST' ? await body(req) : {};
    json(res, await handler({ q, data, chat }));
  } catch (e) {
    if (!res.headersSent) json(res, { error: e.message }, 400); else res.destroy();
  }
});

export async function serve(port = config.port) {
  // one stray rejection (a hook, a keep-alive, a schedule...) must not kill the whole server
  process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
  process.on('uncaughtException', (e) => console.error('[uncaughtException]', e));
  agent.setHooks(emit, addPreview);
  const listen = (s, p) => new Promise((ok, no) => { s.once('error', no); s.listen(p, '127.0.0.1', () => ok(s.address().port)); });
  await listen(server, port);
  previewPort = await listen(previewServer, 0);
  const timer = setInterval(tick, 15_000);
  const shutdown = () => {
    clearInterval(timer);
    for (const id of agent.runs.keys()) agent.stop(id);
    for (const id of processes.keys()) stopProcess(id);
    resetMcp();
    closeBrowser();
    setTimeout(() => process.exit(0), 300);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}
