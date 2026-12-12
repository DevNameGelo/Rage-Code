// Regression: the file API only works inside allowed folders (projects,
// downloads, app data). /etc, ~, symlink escapes -> 400. allowFullDevice opens it.
// Spawns the real server on a free port with a temp RAGECODE_HOME.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import { spawn } from 'node:child_process';

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-sec-'));
const home = path.join(tmp, 'home'); fs.mkdirSync(home, { recursive: true });
const proj = path.join(tmp, 'proj'); fs.mkdirSync(proj, { recursive: true });
fs.writeFileSync(path.join(proj, 'ok.txt'), 'inside');
// symlink escape: allowed dir entry that points outside
fs.symlinkSync('/etc', path.join(proj, 'jailbreak'));

const port = await freePort();
const env = { ...process.env, RAGECODE_HOME: path.join(home, '.ragecode'), HOME: home, RAGECODE_CHROME: process.env.RAGECODE_CHROME || '' };
const srv = spawn(process.execPath, ['bin/ragecode.js', 'run', '--port', String(port)], { cwd: path.resolve('.'), env, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => setTimeout(r, 2500));

const get = async (p) => fetch(`http://127.0.0.1:${port}${p}`, { headers: { authorization: 'Bearer ' + JSON.parse(fs.readFileSync(path.join(home, '.ragecode/config.json'))).token } });
const post = async (p, body) => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { authorization: 'Bearer ' + JSON.parse(fs.readFileSync(path.join(home, '.ragecode/config.json'))).token, 'content-type': 'application/json' }, body: JSON.stringify(body) });

try {
  // register the test project through the normal API (how users add projects)
  let r0 = await post('/api/projects', { name: 'sectest', dir: proj });
  if (!r0.ok) throw new Error('project add failed: ' + r0.status + ' ' + await r0.text());
  const st = await (await get('/api/settings')).json();
  const chat = { id: st.projects[0].id }; // any chat works for /api/read
  const q = (obj) => new URLSearchParams(obj).toString();

  // 1. project file is readable
  let r = await get('/api/read?' + q({ path: path.join(proj, 'ok.txt'), chat: chat.id }));
  if (!r.ok) throw new Error('project file read failed: ' + r.status + ' ' + await r.text());
  // 2. /etc/passwd is blocked
  r = await get('/api/read?' + q({ path: '/etc/passwd', chat: chat.id }));
  if (r.status !== 400) throw new Error('/etc/passwd must be 400, got ' + r.status);
  // 3. home dotfiles blocked
  r = await get('/api/read?' + q({ path: path.join(home, '.bashrc'), chat: chat.id }));
  if (r.status !== 400) throw new Error('home dotfile must be 400, got ' + r.status);
  // 4. symlink escape blocked (project/jailbreak -> /etc)
  r = await get('/api/read?' + q({ path: path.join(proj, 'jailbreak/hostname'), chat: chat.id }));
  if (r.status !== 400) throw new Error('symlink escape must be 400, got ' + r.status);
  // 5. write outside blocked
  r = await post('/api/write', { path: '/tmp/rc-sec-evil.txt', text: 'x', chat: chat.id });
  if (r.status !== 400) throw new Error('write outside must be 400, got ' + r.status);
  // 6. remove outside blocked
  r = await post('/api/remove', { path: '/etc', chat: chat.id });
  if (r.status !== 400) throw new Error('remove /etc must be 400, got ' + r.status);
  // 7. signed link for outside path -> 403 at /file
  const link = await (await get('/api/link?' + q({ path: '/etc/hostname' }))).json();
  if (link.url) throw new Error('link must be refused for outside path');
  // 8. allowFullDevice re-opens (the user opted in)
  r = await post('/api/settings', { allowFullDevice: true });
  if (!r.ok) throw new Error('settings save failed');
  r = await get('/api/read?' + q({ path: '/etc/hostname', chat: chat.id }));
  if (!r.ok) throw new Error('allowFullDevice must permit /etc/hostname, got ' + r.status);
  await post('/api/settings', { allowFullDevice: false });
  console.log('PASS security_boundary (project ok; /etc, ~, symlink, write, remove, link all blocked; opt-in works)');
} finally {
  srv.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 400));
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
