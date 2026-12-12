#!/usr/bin/env node
// RageCode launcher — one command on every device (Android/Termux, PC, laptop, mac).
//   ragecode            start (background) + open the UI
//   ragecode run        run in the foreground (for services/scripts)
//   ragecode stop|status|log|url
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [major] = process.versions.node.split('.').map(Number);
if (major < 20) { console.error('RageCode needs Node 20+ (22 recommended). In Termux: pkg upgrade nodejs-lts'); process.exit(1); }

const { createRequire } = await import('node:module');
const require = createRequire(import.meta.url);
const { config, saveConfig, DATA } = await import('../src/store.js');
const cmd = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--port') || 'start';
const portArg = process.argv.indexOf('--port');
if (portArg > 0) { config.port = Number(process.argv[portArg + 1]); saveConfig(); }
const pidFile = path.join(DATA, 'server.pid');
const logFile = path.join(DATA, 'server.log');
const url = `http://127.0.0.1:${config.port}/#${config.token}`;

// ---- device detection: phone (Termux) vs desktop ----
const isTermux = !!process.env.PREFIX && process.env.PREFIX.includes('com.termux');
const isMac = process.platform === 'darwin';
const lowRam = (() => { try { return os.totalmem() < 3 * 1024 ** 3; } catch { return false; } })(); // < 3 GB

// Phone niceties: keep the CPU awake while the agent works, notify when done.
const quiet = (bin, args = []) => execFile(bin, args, { timeout: 8000 }, () => {});
if (isTermux && cmd === 'start') quiet('termux-wake-lock');
if (isTermux && cmd === 'stop') quiet('termux-wake-unlock');

const alive = async () => {
  try { return (await fetch(`http://127.0.0.1:${config.port}/api/settings`, { headers: { authorization: 'Bearer ' + config.token }, signal: AbortSignal.timeout(1500) })).ok; } catch { return false; }
};

const open = () => {
  console.log(`\n  Open: ${url}\n`);
  if (process.argv.includes('--no-open')) return;
  if (isTermux) quiet('termux-open-url', [url]);
  else if (isMac) quiet('open', [url]);
  else quiet('xdg-open', [url]);
};

if (cmd === 'run') {
  const { serve } = await import('../src/server.js');
  await serve();
  fs.writeFileSync(pidFile, String(process.pid));
  console.log(`RageCode running on port ${config.port}${isTermux ? ' (Termux, wake-locked)' : ''}${lowRam ? ' · low-RAM mode' : ''}`);
} else if (cmd === 'start') {
  console.log('\x1b[38;5;99m\n  ▟▙▁▟▙  RageCode\n  █▘▀▝█  AI coding agent — phone, PC, laptop\n  ▜▄▄▄▛\x1b[0m');
  if (!(await alive())) {
    const log = fs.openSync(logFile, 'a');
    spawn(process.execPath, [fileURLToPath(import.meta.url), 'run'], { detached: true, stdio: ['ignore', log, log] }).unref();
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await new Promise((r) => setTimeout(r, 250)); up = await alive(); }
    if (!up) { console.error(`Server did not start. See ${logFile}`); process.exit(1); }
    if (isTermux) quiet('termux-wake-lock');
  }
  open();
  console.log('  Running in the background. Stop with: ragecode stop');
  if (lowRam) console.log('  Low-RAM device detected: if Android kills the background process, run "ragecode run" inside tmux instead.');
} else if (cmd === 'stop') {
  // kill by pid file, then any stragglers on this port (older installs)
  let stopped = false;
  try { const pid = Number(fs.readFileSync(pidFile, 'utf8')); process.kill(pid, 'SIGTERM'); stopped = true; } catch { /* not running */ }
  try { const { execSync } = await import('node:child_process'); const out = execSync(`ps -ef 2>/dev/null | grep -E 'ragecode.js run' | grep -v grep || true`).toString(); for (const line of out.split('\n').filter(Boolean)) { const pid = Number(line.trim().split(/\s+/)[1]); if (pid && pid !== process.pid) { try { process.kill(pid, 'SIGTERM'); stopped = true; } catch { /* gone */ } } } } catch { /* ps missing */ }
  console.log(stopped ? 'Stopped.' : 'Not running.');
  if (isTermux) quiet('termux-wake-unlock');
} else if (cmd === 'status') {
  console.log((await alive()) ? 'Running: ' + url : 'Not running.');
} else if (cmd === 'url') {
  console.log(url); // copy-friendly for opening on another device
} else if (cmd === 'log') {
  console.log(fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').slice(-4000) : '(empty)');
} else if (cmd === 'update') {
  // self-update: git pull in a clone, or re-download the zip over HTTP
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repo = path.join(here, '..');
  const run = (c) => { const { execSync } = require('node:child_process'); return execSync(c, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] }).toString(); };
  const cur = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
  console.log(`Current: v${cur}. Updating…`);
  let ok = false;
  try {
    if (fs.existsSync(path.join(repo, '.git'))) {
      // fetch + ff-only merge from origin/main explicitly (works even when
      // the local branch is master or has no upstream set)
      let merged = false;
      try { run('git fetch origin main'); } catch { throw new Error('git fetch failed — check your internet connection'); }
      try { run('git merge --ff-only FETCH_HEAD'); merged = true; }
      catch {
        // diverged/unrelated history: sync the working tree to origin/main
        // while keeping local data (chats, config) — they live outside the repo.
        run('git checkout FETCH_HEAD -- .');
        run('git reset');
        merged = true;
      }
      if (merged) console.log('Updated files to the latest GitHub main.');
    } else {
      // not a git checkout: fetch the zip and replace everything except data
      const res = await fetch('https://github.com/DevNameGelo/Rage-Code/archive/refs/heads/main.zip', { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error('download failed: ' + res.status);
      const zip = path.join(os.tmpdir(), `ragecode-update-${Date.now()}.zip`);
      fs.writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
      const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ragecode-update-'));
      const { execFileSync } = require('node:child_process');
      execFileSync('unzip', ['-q', zip, '-d', extractDir]);
      const src = path.join(extractDir, 'Rage-Code-main');
      for (const item of ['bin', 'src', 'web', 'skills', 'test', 'install.sh', 'README.md', 'package.json']) {
        const from = path.join(src, item), to = path.join(repo, item);
        fs.rmSync(to, { recursive: true, force: true });
        fs.cpSync(from, to, { recursive: true });
      }
      fs.rmSync(zip, { force: true }); fs.rmSync(extractDir, { recursive: true, force: true });
      ok = true;
    }
  } catch (e) { console.error('Update failed: ' + e.message + '\nUpdate manually: git pull (or re-download from GitHub).'); process.exit(1); }
  if (ok) {
    const now = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
    // restart if it was running
    if (await alive()) { try { process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGTERM'); } catch { /* not running */ } await new Promise((r) => setTimeout(r, 800)); }
    const wasRunning = await alive();
    if (!wasRunning) { // restart like `start` does
      const log = fs.openSync(logFile, 'a');
      spawn(process.execPath, [fileURLToPath(import.meta.url), 'run'], { detached: true, stdio: ['ignore', log, log] }).unref();
      for (let i = 0; i < 40 && !(await alive()); i++) await new Promise((r) => setTimeout(r, 250));
    }
    console.log(`Updated: v${cur} -> v${now}${(await alive()) ? ' — server restarted' : ''}`);
  }
} else if (cmd === 'logs') {
  console.log(fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').slice(-8000) : '(empty)');
} else if (cmd === 'version') {
  const cur = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version;
  console.log('RageCode v' + cur + (await alive() ? ' (running, ' + url + ')' : ' (not running)'));
} else if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
  console.log(`RageCode v${JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version}

  ragecode              start in the background and open the UI
  ragecode run          run in the FOREGROUND (low-end phones: use this if the
                        background start gets killed — add an & or use tmux)
  ragecode stop         stop the server
  ragecode status       is it running? + URL
  ragecode logs         last log lines        (log = same, shorter)
  ragecode url          print the URL (open it on another device)
  ragecode update       self-update from GitHub
  ragecode version      show the version
  ragecode help         this help

  Options: --port N   --no-open`);
} else {
  console.log('Usage: ragecode [start|run|stop|status|log|logs|url|update|version|help] [--port N] [--no-open]');
}
