// Phone-side mirror of cloud sandbox files. Every cloud write (writeFile,
// write_file tool, command that edits files via cp) is auto-saved here, so
// when E2B recycles the sandbox (files vanish) the workspace can be restored
// from the phone with no account, no git, no API. Lives under
//   <RAGECODE_HOME>/mirror/<sandboxId>/...   (same relative paths as sandbox)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { HOME } from './store.js';

const ROOT = String(process.env.RAGECODE_HOME || path.join(HOME, '.ragecode'));
const MIRROR = path.join(ROOT, 'mirror');

// sandbox path -> phone mirror path. /home/user/project/x -> mirror/<sb>/x
const rel = (sandboxPath) => {
  let r = String(sandboxPath);
  if (r === '/home/user/project' || r === '/home/user/project/') return '';
  if (r.startsWith('/home/user/project/')) return r.slice('/home/user/project/'.length);
  if (r.startsWith('/home/user/')) return 'home/' + r.slice('/home/user/'.length);
  if (r.startsWith('/home/user')) return 'home';
  if (r.startsWith('/')) return 'abs' + r; // rare: absolute paths outside home
  return r;
};

export function mirrorSave(sandboxPath, data) {
  try {
    const target = path.join(MIRROR, rel(sandboxPath));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.isBuffer(data) ? data : Buffer.from(data));
  } catch { /* mirror must never break the main flow */ }
}

// save an entire local directory into the mirror under a prefix (used by the
// upload mirror + after-command snapshot sync)
export function mirrorSaveTree(localDir, prefix = '') {
  try {
    for (const e of fs.readdirSync(localDir, { withFileTypes: true })) {
      const from = path.join(localDir, e.name);
      const to = path.join(MIRROR, prefix, e.name);
      if (e.isDirectory()) { fs.mkdirSync(to, { recursive: true }); mirrorSaveTree(from, prefix ? prefix + '/' + e.name : e.name); }
      else fs.cpSync(from, to);
    }
  } catch { /* best effort */ }
}

// list every mirrored file (relative paths) — for restore
export function mirrorList() {
  const out = [];
  const walk = (dir, base = '') => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = base ? base + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else out.push(r);
    }
  };
  walk(MIRROR);
  return out;
}

export function mirrorFile(relPath) { return path.join(MIRROR, relPath); }
export function mirrorDirPath() { return MIRROR; }
