// E2B cloud terminal: a Linux VM in the cloud that RageCode can use instead of
// the local shell. Zero npm dependencies — talks to the E2B REST + envd APIs
// directly (same endpoints the official SDK uses).
//
//   Control API  https://api.e2b.dev  (X-API-KEY header)
//     POST /v2/sandboxes                      create
//     POST /v2/sandboxes/{id}/connect         resume (returns envd access token)
//     POST /sandboxes/{id}/timeout            keep-alive (seconds)
//     GET  /sandboxes                         list (find a reusable one)
//     DELETE /sandboxes/{id}                  kill
//   envd API     https://49983-{id}.e2b.dev   (X-Access-Token + Basic user)
//     POST /process.Process/Start             run a command (connect-RPC, JSON)
//     POST /process.Process/SendSignal        kill a background process
//     POST /process.Process/List              list processes
//     POST /filesystem.Filesystem/ListDir     list a directory
//     POST /filesystem.Filesystem/Stat        file info
//     POST /filesystem.Filesystem/MakeDir     mkdir -p
//     POST /filesystem.Filesystem/Remove      rm
//     GET  /files?path=…                      download a file
//     POST /files?path=…                      upload a file (raw body)
//   Sandbox preview: https://{port}-{id}.e2b.dev/  (public URL of a dev server)
//
// API key: Settings → Terminal → Cloud (E2B) → paste key (from console.e2b.dev).

import { config } from './store.js';

const API = process.env.RAGECODE_E2B_API || 'https://api.e2b.dev';
const TEMPLATE = process.env.RAGECODE_E2B_TEMPLATE || 'base';
const USER = 'user';
const ROOT = '/home/user/project'; // project folder inside the sandbox

export const e2bKey = () => (process.env.E2B_API_KEY || config.e2b?.key || '').trim();
export const e2bReady = () => !!e2bKey();

// ---------- module state ----------
let sb = null; // {id, envdToken, domain, startedAt} | null
let connecting = null; // in-flight connect promise

export const e2bStatus = () => (sb ? { active: true, id: sb.id, uptimeMs: Date.now() - sb.startedAt } : { active: false });

async function api(path, { method = 'POST', body, key, timeout = 60_000, signal } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...(key ? { 'X-API-KEY': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 400);
    const err = new Error(`E2B ${res.status}: ${text}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

// envd base: normally https://49983-{sandboxId}.{domain}; tests override the
// whole thing with RAGECODE_E2B_ENVD=http://127.0.0.1:PORT (same host for all
// sandboxes — the mock ignores the id).
const envdBase = () => process.env.RAGECODE_E2B_ENVD
  ? process.env.RAGECODE_E2B_ENVD.replace(/\/+$/, '')
  : `https://49983-${sb.id}.${sb.domain || 'e2b.app'}`;

// connect-rpc unary call over JSON: POST {base}/{service}/{method}
async function rpc(method, message, { timeout = 120_000, signal, _retried = false } = {}) {
  if (!sb) throw new Error('Cloud terminal is not connected.');
  const res = await fetch(`${envdBase()}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Access-Token': sb.envdToken, authorization: 'Basic ' + Buffer.from(USER + ':').toString('base64') },
    body: JSON.stringify(message),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    // A recycled sandbox answers 404 / NOT_FOUND on every envd call: reconnect
    // once (a new sandbox) and retry the operation so the AI can continue.
    if (!_retried && (res.status === 404 || res.status === 401)) {
      const bodyText = await res.text().catch(() => '');
      if (res.status === 404 || /unauthorized|expired|invalid/i.test(bodyText)) {
        recycled?.();
        sb = null;
        await connect({ force: true, notify: () => {} }).catch(() => { throw new Error('Cloud terminal: sandbox was recycled and reconnect failed. Try again in a moment.'); });
        return rpc(method, message, { timeout, signal, _retried: true });
      }
    }
    throw new Error(`Cloud terminal ${method}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  }
  return res.json();
}

// ---------- lifecycle ----------
const keepAliveMin = 15 * 60; // sandbox TTL we keep re-arming
let keepAliveTimer = null;

export async function connect({ force = false, notify = () => {} } = {}) {
  const key = e2bKey();
  if (!key) throw new Error('Add your E2B API key first (Settings → Terminal).');
  if (sb && !force) return sb;
  if (connecting) return connecting;
  connecting = (async () => {
    // Reuse a previous sandbox of ours if it is still alive (its files survive).
    const listed = await api('/sandboxes', { method: 'GET', key, timeout: 20_000 }).catch(() => []);
    const mine = (Array.isArray(listed) ? listed : listed?.sandboxes || []).find((s) => s.metadata?.ragecode === '1');
    if (mine?.sandboxID) {
      try {
        const c = await api(`/v2/sandboxes/${mine.sandboxID}/connect`, { body: { timeout: keepAliveMin }, key });
        sb = { id: mine.sandboxID, envdToken: c.envdAccessToken || '', domain: c.domain || 'e2b.dev', startedAt: Date.now() };
        await armKeepAlive(key);
        await ensureProjectDir().catch(() => {});
        notify('Cloud terminal reconnected (files kept).');
        return sb;
      } catch { /* dead sandbox — make a new one */ }
    }
    const created = await api('/v2/sandboxes', { body: { templateID: TEMPLATE, timeout: keepAliveMin, metadata: { ragecode: '1' } }, key, timeout: 90_000 });
    sb = { id: created.sandboxID, envdToken: created.envdAccessToken || '', domain: created.domain || 'e2b.dev', startedAt: Date.now() };
    await armKeepAlive(key);
    await ensureProjectDir().catch(() => {});
    notify('Cloud terminal started (E2B Linux VM).');
    return sb;
  })().finally(() => { connecting = null; });
  return connecting;
}

async function armKeepAlive(key) {
  clearInterval(keepAliveTimer);
  const bump = () => api(`/sandboxes/${sb.id}/timeout`, { body: { timeout: keepAliveMin }, key, timeout: 20_000 }).catch(() => { /* sandbox gone; next command reconnects */ });
  await bump();
  keepAliveTimer = setInterval(bump, Math.max(keepAliveMin - 120, 60) * 1000);
  keepAliveTimer.unref?.();
}

export async function kill() {
  clearInterval(keepAliveTimer);
  const id = sb?.id;
  sb = null;
  if (id) await api(`/sandboxes/${id}`, { method: 'DELETE', key: e2bKey(), timeout: 20_000 }).catch(() => {});
}

// ---------- commands ----------
// envd's process.Process/Start is a Connect *server-streaming* RPC. Over JSON that means:
//   * Content-Type: application/connect+json  (plain application/json -> HTTP 415)
//   * request body  = ONE frame:   [flags:1 byte = 0][length:4 bytes big-endian][JSON]
//   * response body = N frames in the same format; the last has flags & 2 (end-of-stream) and
//     carries {} or {"error":{code,message}} (HTTP status stays 200 even for RPC errors)
//   * request message = {"process":{"cmd","args","envs","cwd"},"stdin":false}
//   * each response message = {"event":{"start":{pid}}} | {"event":{"data":{"stdout"|"stderr"|"pty": base64}}}
//                           | {"event":{"end":{exitCode,exited,status,error}}} | {"event":{"keepalive":{}}}
const envdAuth = () => ({ 'X-Access-Token': sb.envdToken, authorization: 'Basic ' + Buffer.from(USER + ':').toString('base64') });
const frame = (obj) => { const j = Buffer.from(JSON.stringify(obj)); const h = Buffer.alloc(5); h.writeUInt32BE(j.length, 1); return Buffer.concat([h, j]); };
async function* frames(res) {
  let buf = Buffer.alloc(0);
  for await (const chunk of res.body) {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 5) {
      const len = buf.readUInt32BE(1);
      if (buf.length < 5 + len) break;
      const flags = buf[0], payload = buf.subarray(5, 5 + len);
      buf = buf.subarray(5 + len);
      yield { flags, msg: len ? JSON.parse(payload.toString('utf8')) : {} };
    }
  }
}

// Run a shell command in the sandbox and collect stdout+stderr+exit code.
export async function runCommand(command, { cwd = ROOT, timeout = 600, signal, onData, _retried = false } = {}) {
  await ensure();
  const res = await fetch(`${envdBase()}/process.Process/Start`, {
    method: 'POST',
    headers: { 'content-type': 'application/connect+json', 'connect-protocol-version': '1', ...envdAuth() },
    body: frame({ process: { cmd: '/bin/bash', args: ['-lc', command], envs: {}, cwd }, stdin: false }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout * 1000 + 15_000)]) : AbortSignal.timeout(timeout * 1000 + 15_000),
  });
  if (!res.ok && !_retried && (res.status === 404 || res.status === 401)) {
    // recycled sandbox: reconnect once and re-run the command
    recycled?.();
    sb = null;
    await connect({ force: true, notify: () => {} }).catch(() => { throw new Error('Cloud terminal: sandbox was recycled and reconnect failed.'); });
    return runCommand(command, { cwd, timeout, signal, onData, _retried: true });
  }
  if (!res.ok) throw new Error(`Cloud terminal: ${res.status} ${(await res.text()).slice(0, 300)}`);
  let output = '', code = null;
  for await (const { flags, msg } of frames(res)) {
    if (flags & 2) { if (msg.error) throw new Error(`Cloud terminal: ${msg.error.code}: ${msg.error.message}`); break; }
    const ev = msg.event || {};
    for (const k of ['stdout', 'stderr', 'pty']) if (ev.data?.[k]) { output += Buffer.from(ev.data[k], 'base64').toString(); onData?.(output); }
    if (ev.end) code = ev.end.exitCode ?? 0;
  }
  if (code === null) { output += '\n[cloud terminal: stream ended without an exit status]'; code = 1; }
  return { code, output: output || '(no output)' };
}

async function ensure() {
  if (sb) return sb;
  await connect({ notify: () => {} });
  return sb;
}

// Mirror module subscribes here to learn about recycles (to log + auto-restore).
let recycled = () => {};
export const onRecycle = (fn) => { recycled = fn; };

// The base template's home is /home/user — the project folder does NOT exist
// on a fresh sandbox (envd ListDir would 404). Create it right after connect,
// before any file operation or command runs with it as cwd.
async function ensureProjectDir() {
  if (!sb) return;
  try {
    await rpc('filesystem.Filesystem/MakeDir', { path: ROOT });
  } catch {
    // MakeDir unavailable (very old envd): fall back to a shell mkdir
    await runCommand('mkdir -p ' + shq(ROOT), { cwd: '/home/user', timeout: 30 }).catch(() => {});
  }
}

// ---------- background processes (cloud dev servers) ----------
const bg = new Map(); // our id -> {id, pid, command, log, running, started}
let bgSeq = 0;

export async function startProcess(command, cwd = ROOT) {
  await ensure();
  // nohup-style: detach inside the VM so it survives the RPC call
  const logFile = `/tmp/ragecode-bg-${Date.now().toString(36)}.log`;
  const r = await runCommand(`cd ${shq(cwd)} && nohup /bin/bash -lc ${shq(command)} > ${logFile} 2>&1 & echo "BG_PID=$!"`, { timeout: 30 });
  const pid = Number(r.output.match(/BG_PID=(\d+)/)?.[1] || 0);
  const id = 'c' + (++bgSeq);
  const rec = { id, pid, command, cwd, logFile, log: '', running: pid > 0, started: Date.now(), cloud: true };
  bg.set(id, rec);
  return rec;
}

export async function processLog(id) {
  const rec = bg.get(id);
  if (!rec) throw new Error('No such process');
  const r = await runCommand(`cat ${shq(rec.logFile)} 2>/dev/null; kill -0 ${rec.pid} 2>/dev/null && echo __RUNNING__ || echo __EXITED__`, { timeout: 30 }).catch(() => ({ output: rec.log }));
  rec.log = r.output.includes('__EXITED__') ? r.output.replace('__EXITED__', '') : r.output.replace('__RUNNING__', '');
  rec.running = r.output.includes('__RUNNING__');
  return rec;
}

export async function stopProcess(id) {
  const rec = bg.get(id);
  if (!rec) return false;
  rec.running = false;
  if (rec.pid) await runCommand(`kill -TERM -${rec.pid} 2>/dev/null; kill -TERM ${rec.pid} 2>/dev/null; true`, { timeout: 20 }).catch(() => {});
  return true;
}

export const cloudProcesses = () => [...bg.values()].map((p) => ({ id: p.id, command: p.command, running: p.running, log: p.log.slice(-3000), cloud: true }));

// ---------- files ----------
export async function readFile(file, { signal, _retried = false } = {}) {
  await ensure();
  const res = await fetch(`${envdBase()}/files?path=${encodeURIComponent(abs(file))}&username=${USER}`, {
    headers: { 'X-Access-Token': sb.envdToken, authorization: 'Basic ' + Buffer.from(USER + ':').toString('base64') },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
  });
  if (!res.ok && !_retried && (res.status === 404 || res.status === 401)) {
    // sandbox recycled: reconnect once, then retry the read
    recycled?.(); sb = null;
    await connect({ force: true, notify: () => {} }).catch(() => { throw new Error('Cloud read: sandbox recycled, reconnect failed.'); });
    return readFile(file, { signal, _retried: true });
  }
  if (!res.ok) {
    // envd's /files GET can't read some files (root-owned after sudo, odd
    // permissions, large). Fall back to a shell read — cat runs as the
    // sandbox user and sudo -n covers root-owned files. base64 keeps binary safe.
    const r = await runCommand(`base64 -w0 ${shq(abs(file))} 2>/dev/null || sudo -n base64 -w0 ${shq(abs(file))} 2>/dev/null`, { timeout: 120, signal, _retried: true }).catch(() => null);
    if (r?.code === 0 && r.output.trim()) return Buffer.from(r.output.trim(), 'base64');
    throw new Error(`Cloud read ${res.status}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function writeFile(file, data, { signal, _retried = false } = {}) {
  await ensure();
  // Real envd versions differ: new ones accept a raw application/octet-stream
  // body, older ones 415 anything that is not multipart/form-data. Multipart
  // works on BOTH, so always upload that way (same format as the official SDK:
  // a single "file" form part; the target path goes in the ?path= query).
  const boundary = 'ragecode' + Date.now().toString(36);
  const pre = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${path.basename(abs(file))}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
  const post = `\r\n--${boundary}--\r\n`;
  const body = Buffer.concat([Buffer.from(pre, 'utf8'), Buffer.isBuffer(data) ? data : Buffer.from(data), Buffer.from(post, 'utf8')]);
  const res = await fetch(`${envdBase()}/files?path=${encodeURIComponent(abs(file))}&username=${USER}`, {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'X-Access-Token': sb.envdToken, authorization: 'Basic ' + Buffer.from(USER + ':').toString('base64') },
    body,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(120_000)]) : AbortSignal.timeout(120_000),
  });
  if (!res.ok && !_retried && (res.status === 404 || res.status === 401)) {
    // sandbox recycled: reconnect once, then retry the write
    recycled?.(); sb = null;
    await connect({ force: true, notify: () => {} }).catch(() => { throw new Error('Cloud write: sandbox recycled, reconnect failed.'); });
    return writeFile(file, data, { signal, _retried: true });
  }
  if (!res.ok) throw new Error(`Cloud write ${res.status}: ${(await res.text()).slice(0, 200)}`);
  mirrorSave(abs(file), data); // phone-side auto-save; survives sandbox recycle
  return true;
}

export async function listDir(dir, { depth = 1 } = {}) {
  await ensure();
  const r = await rpc('filesystem.Filesystem/ListDir', { path: abs(dir), depth });
  const entries = r.entries || r.files || [];
  return entries.map((e) => ({ name: e.name, isDir: e.isDir ?? (e.type === 'directory'), path: (e.path || abs(dir) + '/' + e.name), size: e.size || 0 }));
}

export async function statFile(file) {
  await ensure();
  return rpc('filesystem.Filesystem/Stat', { path: abs(file) });
}

export async function makeDir(dir) {
  await ensure();
  try {
    return await rpc('filesystem.Filesystem/MakeDir', { path: abs(dir) });
  } catch (e) {
    // real envd answers 409 already_exists when the dir is there — that's success for us
    if (/409|already_exists/.test(e.message)) return {};
    throw e;
  }
}

export async function removePath(p) {
  await ensure();
  return rpc('filesystem.Filesystem/Remove', { path: abs(p) });
}

// ---------- project sync ----------
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { mirrorSave } from './mirror.js';
import path from 'node:path';

const SKIP_SYNC = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.cache', 'uploads']);

function* walkFiles(dir, base = '', depth = 10) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith('.') && base === '' && ['..', '.'].includes(e.name)) continue;
    if (SKIP_SYNC.has(e.name)) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) { if (depth > 0) yield* walkFiles(path.join(dir, e.name), rel, depth - 1); }
    else if (e.isFile()) yield rel;
  }
}

// Upload the local project to the sandbox as a tar.gz (fast, preserves structure).
export async function uploadProject(dir, { onProgress } = {}) {
  await ensure();
  const files = [...walkFiles(dir)].slice(0, 4000);
  if (!files.length) { onProgress?.(0); return 0; } // empty project: nothing to sync
  const tar = await new Promise((ok, no) => {
    const tmp = path.join(os.tmpdir(), 'ragecode-sync-' + Date.now() + '.tgz');
    const args = ['czf', tmp, '-C', dir, ...files.map((f) => './' + f)];
    execFile('tar', args, { maxBuffer: 10e6, timeout: 120_000 }, (e) => (e ? no(e) : ok(tmp)));
  });
  try {
    const buf = fs.readFileSync(tar);
    if (buf.length > 80e6) throw new Error(`Project too large to sync (${Math.round(buf.length / 1e6)} MB tar). Exclude heavy folders or sync a subfolder.`);
    await writeFile(ROOT + '/__sync__.tgz', buf);
    await runCommand(`cd ${ROOT} && tar xzf __sync__.tgz && rm __sync__.tgz && echo SYNC_OK`, { timeout: 300 });
    onProgress?.(files.length);
    return files.length;
  } finally { fs.rmSync(tar, { force: true }); }
}

// Download the sandbox project back to the local disk (tar.gz → extract).
export async function downloadProject(dir) {
  await ensure();
  await runCommand(`cd ${ROOT} && tar czf /home/user/__down__.tgz --exclude='__sync__.tgz' --exclude='node_modules' . 2>/dev/null; ls -la /home/user/__down__.tgz`, { timeout: 300 });
  const buf = await readFile('/home/user/__down__.tgz');
  if (!buf.length) throw new Error('Nothing to download from the cloud terminal.');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(os.tmpdir(), 'ragecode-down-' + Date.now() + '.tgz');
  fs.writeFileSync(tmp, buf);
  try {
    await new Promise((ok, no) => execFile('tar', ['xzf', tmp, '-C', dir], { maxBuffer: 10e6, timeout: 120_000 }, (e) => (e ? no(e) : ok())));
  } finally { fs.rmSync(tmp, { force: true }); }
  await runCommand('rm -f /home/user/__down__.tgz', { timeout: 30 }).catch(() => {});
  return true;
}

// ---------- helpers ----------
const abs = (p) => (p.startsWith('/') ? p : `${ROOT}/${p}`);
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// Public URL for a port served inside the sandbox (e.g. a dev server).
export const publicUrl = (port) => (sb ? `https://${port}-${sb.id}.${sb.domain || 'e2b.app'}` : null);

// Quick connectivity check used by Settings.
export async function ping() {
  const t0 = Date.now();
  await connect({ force: true, notify: () => {} });
  const r = await runCommand('echo CLOUD_OK && uname -m && nproc', { timeout: 60 });
  return { ok: /CLOUD_OK/.test(r.output), id: sb?.id, ms: Date.now() - t0, info: r.output.trim().slice(0, 200) };
}
