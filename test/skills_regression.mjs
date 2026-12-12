// Regression: bundled skills load; per-project skills are visible to the skill tool; zip name comes from SKILL.md; bundled/project skills cannot be deleted.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import assert from 'node:assert/strict'; import { execFileSync } from 'node:child_process';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-skills-')); process.env.HOME = tmp; process.env.RAGECODE_HOME = path.join(tmp, '.ragecode');
const sk = await import('../src/skills.js');
const proj = path.join(tmp, 'proj'); fs.mkdirSync(proj + '/.claude/skills/localdemo', { recursive: true });
fs.writeFileSync(proj + '/.claude/skills/localdemo/SKILL.md', '---\ndescription: a project-local skill for tests\n---\n# l\n');
const names = sk.listSkills(proj).map((s) => s.name);
for (const n of ['web-development', 'nextjs-app', 'html-website', 'app-development', 'animation-video', 'localdemo']) assert.ok(names.includes(n), 'missing skill ' + n);
assert.ok(sk.readSkill('localdemo', proj), 'project skill must be loadable');
assert.equal(sk.removeSkill('web-development'), false); assert.equal(sk.removeSkill('localdemo'), false);
fs.mkdirSync(tmp + '/z'); fs.writeFileSync(tmp + '/z/SKILL.md', '---\nname: my-demo\ndescription: d\n---\n# d\n');
execFileSync('zip', ['-q', '../z.zip', 'SKILL.md'], { cwd: tmp + '/z' });
assert.equal((await sk.installZip(tmp + '/z.zip', 'upload-skill-abc.zip')).name, 'my-demo');
console.log('PASS skills_regression'); process.exit(0);
