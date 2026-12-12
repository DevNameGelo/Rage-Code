#!/usr/bin/env node
// Migration test: a config from BEFORE the Rage AI removal must load cleanly:
//  - keys.rage with a real nvapi- key -> migrated into keys.nvidia
//  - keys.rage with garbage -> dropped
//  - config.model.provider === 'rage' -> reset to null
//  - a chat whose model.provider === 'rage' -> reset to the app default
// The app must start, expose settings, and old chats must open without crashing.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import { spawn } from 'node:child_process';

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-mig-'));
const rcHome = path.join(tmp, '.ragecode'); fs.mkdirSync(rcHome, { recursive: true });

// ---- old-world config: rage key (one real-shaped nvapi key + one garbage), rage model
const cfg = {
  token: 'mig-test-token',
  model: { provider: 'rage', model: 'rage-flash' },
  keys: { rage: ['nvapi-real-shaped-key-123', 'garbage_plain_key'], nvidia: [] },
  projects: [{ id: 'default', name: 'My Projects', dir: path.join(tmp, 'proj'), instructions: '' }],
  chats: path.join(rcHome, 'chats'),
};
fs.mkdirSync(path.join(rcHome, 'chats'), { recursive: true });
fs.writeFileSync(path.join(rcHome, 'config.json'), JSON.stringify(cfg));
// ---- an old chat that used rage
const oldChat = {
  id: 'oldchat1', title: 'Old rage chat', project: 'default', terminal: 'local',
  model: { provider: 'rage', model: 'rage-pro' }, messages: [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'hello' }],
};
fs.writeFileSync(path.join(rcHome, 'chats', oldChat.id + '.json'), JSON.stringify(oldChat));

const port = await freePort();
const srv = spawn(process.execPath, ['bin/ragecode.js', 'run', '--port', String(port)], {
  cwd: path.resolve('.'), env: { ...process.env, RAGECODE_HOME: rcHome }, stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((r) => setTimeout(r, 2500));
const H = { authorization: 'Bearer ' + cfg.token, 'content-type': 'application/json' };
const get = async (p) => fetch(`http://127.0.0.1:${port}${p}`, { headers: H });
const post = async (p, body) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: H, body: JSON.stringify(body || {}) });

try {
  const st = await (await get('/api/settings')).json();
  // rage must be gone from the provider list
  if (st.providers.some((p) => p.id === 'rage')) throw new Error('rage provider still present');
  // the real-shaped key must have MIGRATED into nvidia (visible as key count), garbage dropped
  if (st.providers.find((p) => p.id === 'nvidia')?.keys !== 1) throw new Error('nvapi key not migrated to nvidia: ' + JSON.stringify(st.providers.find((p) => p.id === 'nvidia')));
  // global model must be reset (no dangling rage reference)
  if (st.model?.provider === 'rage') throw new Error('config.model still points at rage');
  // the old chat must open, with its rage model reset to the app default (or null)
  const chat = await (await get('/api/chat?chat=oldchat1')).json();
  if (chat.model?.provider === 'rage') throw new Error('old chat still points at rage model');
  if (!Array.isArray(chat.messages) || chat.messages.length < 2) throw new Error('old chat messages lost');
  // the runtime config on disk must be migrated
  const onDisk = JSON.parse(fs.readFileSync(path.join(rcHome, 'config.json'), 'utf8'));
  if (onDisk.keys?.rage) throw new Error('keys.rage still on disk');
  if (!(onDisk.keys?.nvidia || []).includes('nvapi-real-shaped-key-123')) throw new Error('nvapi key not persisted into keys.nvidia');
  console.log('PASS migration_rage (provider removed, key migrated, models reset, old chat opens)');
} finally {
  srv.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 400));
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
