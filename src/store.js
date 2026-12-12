import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const HOME = os.homedir();
export const DATA = process.env.RAGECODE_HOME || path.join(HOME, '.ragecode');
export const CHATS = path.join(DATA, 'chats');
export const CHECKPOINTS = path.join(DATA, 'checkpoints');
export const SHOTS = path.join(DATA, 'shots');
for (const d of [DATA, CHATS, CHECKPOINTS, SHOTS]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

export const uid = () => Date.now().toString(36) + crypto.randomBytes(4).toString('hex');

export function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJSON(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const CONFIG_FILE = path.join(DATA, 'config.json');
const defaults = () => ({
  token: crypto.randomBytes(24).toString('hex'),
  port: 7860,
  keys: {},            // providerId -> [api keys], rotated on rate limit
  custom: [],          // [{id,name,base}]
  model: null,         // {provider, model}
  mode: 'ask',         // plan | ask | auto
  theme: 'ember',
  fallbacks: 'auto',   // 'auto' = switch models on rate limit | 'off' = stick to the chosen model
  terminal: 'local',   // 'local' = run commands on this device | 'cloud' = E2B Linux VM
  e2b: { key: '' },    // E2B API key for the cloud terminal
  instructions: '',
  memory: '',
  mcp: {},             // name -> {command,args,env} | {url,headers}
  hooks: { afterEdit: '', onDone: '' },
  projects: [],        // [{id,name,dir,instructions}]
  schedules: [],
});

export const config = { ...defaults(), ...readJSON(CONFIG_FILE, {}) };
export function saveConfig() { writeJSON(CONFIG_FILE, config); }

// One-time migration: the built-in "Rage AI" provider was removed.
// Keep any real NVIDIA key the user had saved under it; drop the rest.
if (config.keys?.rage) {
  const nv = config.keys.rage.filter((k) => String(k).startsWith('nvapi-'));
  if (nv.length) config.keys.nvidia = [...new Set([...(config.keys.nvidia || []), ...nv])];
  delete config.keys.rage;
}
if (config.model?.provider === 'rage') config.model = null;

export function defaultProjectDir() {
  const d = path.join(HOME, 'ragecode-projects');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
if (!config.projects.length) config.projects.push({ id: 'default', name: 'My Projects', dir: defaultProjectDir(), instructions: '' });
saveConfig();

export const projectOf = (chat) => config.projects.find((p) => p.id === chat.project) || config.projects[0];

const cache = new Map();
const safeId = (id) => /^[a-z0-9]+$/i.test(id || '');
export function getChat(id) {
  if (!safeId(id)) return null;
  if (!cache.has(id)) {
    const c = readJSON(path.join(CHATS, id + '.json'), null);
    if (!c) return null;
    if (c.model?.provider === 'rage') c.model = config.model || null; // provider removed: fall back to the user's current model
    cache.set(id, c);
  }
  return cache.get(id);
}
export function saveChat(chat) {
  chat.updated = Date.now();
  cache.set(chat.id, chat);
  if (!chat.temp) writeJSON(path.join(CHATS, chat.id + '.json'), chat);
}
export function newChat(opts = {}) {
  const chat = {
    id: uid(), title: 'New chat', created: Date.now(), updated: Date.now(), starred: false, temp: !!opts.temp,
    project: opts.project || config.projects[0].id, model: opts.model || config.model, mode: opts.mode || config.mode,
    style: opts.style || 'normal', goal: null, todos: [], messages: [],
    terminal: opts.terminal === 'cloud' ? 'cloud' : 'local', // per-chat terminal (cloud = E2B)
  };
  saveChat(chat);
  return chat;
}
export function deleteChat(id) {
  if (!safeId(id)) return;
  cache.delete(id);
  fs.rmSync(path.join(CHATS, id + '.json'), { force: true });
  fs.rmSync(path.join(CHECKPOINTS, id), { recursive: true, force: true });
}
export function listChats(query = '') {
  const ids = new Set(fs.readdirSync(CHATS).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)));
  const q = query.toLowerCase();
  return [...ids].map(getChat).filter(Boolean)
    .filter((c) => !q || c.title.toLowerCase().includes(q) || c.messages.some((m) => (m.text || '').toLowerCase().includes(q)))
    .sort((a, b) => (b.starred - a.starred) || (b.updated - a.updated))
    .map((c) => ({ id: c.id, title: c.title, starred: c.starred, updated: c.updated, project: c.project, terminal: c.terminal }));
}

// ---- checkpoints (undo file edits per user turn) ----
export function checkpoint(chat, file) {
  const dir = path.join(CHECKPOINTS, chat.id, String(chat.turn || 0));
  fs.mkdirSync(dir, { recursive: true });
  const manifest = path.join(dir, 'manifest.json');
  const list = readJSON(manifest, []);
  if (list.some((e) => e.file === file)) return;
  const entry = { file, backup: null };
  if (fs.existsSync(file)) {
    if (!fs.statSync(file).isFile()) return;
    entry.backup = String(list.length);
    fs.copyFileSync(file, path.join(dir, entry.backup));
  }
  list.push(entry);
  writeJSON(manifest, list);
}
export function undo(chat) {
  const root = path.join(CHECKPOINTS, chat.id);
  const turns = fs.existsSync(root) ? fs.readdirSync(root).map(Number).sort((a, b) => b - a) : [];
  if (!turns.length) return [];
  const dir = path.join(root, String(turns[0]));
  const list = readJSON(path.join(dir, 'manifest.json'), []);
  for (const e of list) {
    if (e.backup === null) fs.rmSync(e.file, { force: true });
    else { fs.mkdirSync(path.dirname(e.file), { recursive: true }); fs.copyFileSync(path.join(dir, e.backup), e.file); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return list.map((e) => e.file);
}
