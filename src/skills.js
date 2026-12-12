// Skills: folders with SKILL.md (Claude/OpenCode-compatible) that can be
// triggered by typing /name (with fuzzy autocomplete) or auto-loaded by the
// agent via the `skill` tool. Users can upload a .zip skill from the UI.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DATA, HOME } from './store.js';

export const SKILL_ROOTS = [
  path.join(DATA, 'skills'),
  path.join(HOME, '.config/ragecode/skills'),
];
// Skills that ship with the app (repo folder ./skills). Lowest priority: user skills with the same name win.
export const BUNDLED_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../skills');
// Per-project skills (.claude/skills, .ragecode/skills) are visible to the skill tool and /skill commands too.
export const rootsFor = (projectDir) => [BUNDLED_ROOT, ...SKILL_ROOTS, ...(projectDir ? [path.join(projectDir, '.claude/skills'), path.join(projectDir, '.ragecode/skills')] : [])];

// Find a skill dir: either <root>/<name>/SKILL.md or <root>/<name>.md
function findSkillFile(root, name) {
  const dir = path.join(root, name);
  const md = path.join(dir, 'SKILL.md');
  if (fs.existsSync(md)) return md;
  const flat = path.join(root, name + '.md');
  if (fs.existsSync(flat)) return flat;
  return null;
}

const cache = new Map(); // name -> {at, skill}
export function listSkills(projectDir, maxAgeMs = 4000) {
  const key = '*' + (projectDir || '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.skill;
  const out = new Map();
  // later roots override earlier ones (project > user > bundled)
  for (const root of rootsFor(projectDir)) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    for (const n of names) {
      if (n.startsWith('.') || n === 'README.md') continue;
      const file = findSkillFile(root, n);
      if (!file) continue;
      const stat = fs.statSync(file);
      const dir = path.dirname(file);
      out.set(n.replace(/\.md$/, ''), {
        name: n.replace(/\.md$/, ''),
        file, dir, root,
        // project-local skills (loaded via .ragecode/skills) are listed by agent.js
        bundled: root === BUNDLED_ROOT,
        mtime: stat.mtimeMs,
      });
    }
  }
  const list = [...out.values()];
  cache.set(key, { at: Date.now(), skill: list });
  return list;
}

export function readSkill(name, projectDir) {
  const s = listSkills(projectDir).find((x) => x.name === name);
  if (!s) return null;
  let text = fs.readFileSync(s.file, 'utf8');
  // strip frontmatter for the model (keep body)
  if (text.startsWith('---')) {
    const end = text.indexOf('\n---', 3);
    if (end > 0) {
      const front = text.slice(4, end);
      text = text.slice(end + 4).replace(/^\s*\n/, '');
      const desc = front.match(/^description:\s*(.+)$/m)?.[1];
      s.description = desc?.trim();
    }
  }
  if (!s.description) {
    s.description = (fs.readFileSync(s.file, 'utf8').split('\n').find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('---')) || '').slice(0, 160);
  }
  return { ...s, body: text };
}

// Fuzzy match for /slash autocomplete: prefix > word-start > subsequence.
// "/stic" -> stick-figure; "/sf" -> stick-figure (initials); typos tolerated.
export function matchSkills(query, projectDir) {
  const q = query.toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (!q) return listSkills(projectDir);
  const scored = [];
  for (const s of listSkills(projectDir)) {
    const n = s.name.toLowerCase();
    let score = -1;
    if (n === q) score = 100;
    else if (n.startsWith(q)) score = 80;
    else {
      const words = n.split(/[-_]/);
      if (words.some((w) => w.startsWith(q))) score = 60;
      else {
        // initials: "sf" matches "stick-figure"
        if (words.map((w) => w[0]).join('').startsWith(q)) score = 50;
        else {
          // subsequence with gap penalty (typo tolerance-ish)
          let i = 0, gaps = 0, last = -1;
          for (const ch of n) {
            if (ch === q[i]) { if (last >= 0 && gaps > 2) { i = 0; break; } i++; last = 0; gaps = 0; }
            else gaps++;
          }
          if (i === q.length) score = 30;
        }
      }
    }
    if (score > 0) scored.push([score, s]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name)).map((x) => x[1]);
}

// Install a skill from a zip the user uploaded. The zip must contain either
// SKILL.md at the root or <skill-name>/SKILL.md (Claude skill zips, ClawHub…).
export function installZip(zipPath, hintName = '') {
  const tmp = path.join(DATA, 'tmp-skill-' + Date.now().toString(36));
  fs.mkdirSync(tmp, { recursive: true });
  const unzip = (dir) => new Promise((ok) => execFile('unzip', ['-q', '-o', zipPath, '-d', dir], { timeout: 30_000 }, (e) => ok(!e)));
  return (async () => {
    if (!(await unzip(tmp))) throw new Error('Could not unzip (is it a valid .zip skill?)');
    // find SKILL.md: root, or one level deep (ignore macOS junk)
    const names = fs.readdirSync(tmp).filter((n) => !n.startsWith('__MACOSX') && !n.startsWith('.'));
    let skillDir = null, name = null;
    if (names.includes('SKILL.md')) {
      skillDir = tmp;
      const fm = fs.readFileSync(path.join(tmp, 'SKILL.md'), 'utf8').match(/^name:\s*([\w-]+)\s*$/m)?.[1];
      name = (fm || String(hintName || path.basename(zipPath)).replace(/\.zip$/i, '')).replace(/[^\w-]/g, '-').slice(0, 40) || 'skill';
    }
    else {
      for (const n of names) {
        const d = path.join(tmp, n);
        try { if (fs.statSync(d).isDirectory() && fs.existsSync(path.join(d, 'SKILL.md'))) { skillDir = d; name = n.replace(/[^\w-]/g, '-').slice(0, 40); break; } } catch { /* skip */ }
      }
    }
    if (!skillDir) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('No SKILL.md found in the zip (expected <skill>/SKILL.md or SKILL.md at the root)'); }
    // sanitize the name
    name = name.toLowerCase().replace(/^-+|-+$/g, '') || 'skill';
    const dest = path.join(SKILL_ROOTS[0], name);
    if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(skillDir, dest);
    fs.rmSync(tmp, { recursive: true, force: true });
    cache.delete('*');
    return { name, dir: dest };
  })();
}

export function removeSkill(name) {
  const s = listSkills().find((x) => x.name === name);
  if (!s || !SKILL_ROOTS.includes(s.root)) return false; // never delete bundled or per-project skills
  if (s.file.endsWith('.md') && path.dirname(s.file) === s.root) fs.rmSync(s.file); // flat file
  else fs.rmSync(s.dir, { recursive: true, force: true });
  cache.delete('*');
  return true;
}

// The one SKILL.md the agent is told about in the system prompt
export function skillsForPrompt(projectDir) {
  return listSkills(projectDir).map((sk) => {
    let desc = '';
    try {
      const text = fs.readFileSync(sk.file, 'utf8');
      desc = text.match(/^description:\s*(.+)$/m)?.[1]?.trim() || text.split('\n').find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('---'))?.slice(0, 160) || '';
    } catch { /* unreadable */ }
    return `- ${sk.name}: ${desc} (use the skill tool with name "${sk.name}")`;
  });
}
