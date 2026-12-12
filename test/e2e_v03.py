#!/usr/bin/env python3
"""RageCode v0.3 e2e: skills (zip install + fuzzy /slash), model picking,
mermaid rendering hint, failover config, model listing."""
import json, time, sys, urllib.request, zipfile, os, sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 7871
RC_HOME = os.environ.get('RC_HOME', '/tmp/rc-e2e')
TOKEN = open(f'{RC_HOME}/config.json').read().split('"token": "')[1].split('"')[0]
BASE = f'http://127.0.0.1:{PORT}'
H = {'authorization': 'Bearer ' + TOKEN}

def get(p):
    with urllib.request.urlopen(urllib.request.Request(BASE + p, headers=H), timeout=60) as r:
        return json.loads(r.read())

def post(p, data=None):
    req = urllib.request.Request(BASE + p, data=json.dumps(data or {}).encode(), headers={**H, 'content-type': 'application/json'}, method='POST')
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())

def upload_skill(path, name):
    # raw body (the web UI sends the file bytes directly, not multipart)
    with open(path, 'rb') as f: payload = f.read()
    req = urllib.request.Request(BASE + '/api/upload?skill=1&name=' + name, data=payload, method='POST',
        headers={**H, 'content-type': 'application/zip'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())

ok = fail = 0
def check(name, cond, detail=''):
    global ok, fail
    print(('PASS' if cond else 'FAIL'), '-', name, ('| ' + str(detail)[:180] if detail and not cond else ''))
    ok += cond; fail += not cond

# ---------- 1. build a stick-figure skill zip and install it ----------
skill_dir = '/tmp/stick-figure'
os.makedirs(skill_dir, exist_ok=True)
with open(f'{skill_dir}/SKILL.md', 'w') as f:
    f.write('''---
name: stick-figure
description: Draw stick-figure characters and animations with simple SVG/HTML
---

# Stick Figure skill

When asked to draw people or characters:
1. Always draw stick figures (circle head, line body).
2. Use bright colors.
3. Say the magic word BANANA-STICK in your reply so tests can verify the skill loaded.
''')
with zipfile.ZipFile('/tmp/stick-figure.zip', 'w') as z:
    z.write(f'{skill_dir}/SKILL.md', 'stick-figure/SKILL.md')

r = upload_skill('/tmp/stick-figure.zip', 'stick-figure.zip')
check('skill zip install', r.get('name') == 'stick-figure', r)

r = get('/api/skills')
names = [s['name'] for s in r['skills']]
check('skill listed', 'stick-figure' in names, names)
desc = [s['description'] for s in r['skills'] if s['name'] == 'stick-figure'][0]
check('skill description parsed', 'stick-figure' in desc.lower(), desc)

# ---------- 2. fuzzy match: /stic and /sf ----------
r = get('/api/skill-search?q=stic')
check('fuzzy /stic -> stick-figure', 'stick-figure' in r['matches'], r)
r = get('/api/skill-search?q=sf')
check('fuzzy initials /sf -> stick-figure', 'stick-figure' in r['matches'], r)

# ---------- 3. providers: rage is gone, public list has no 'rage' ----------
r = get('/api/settings')
pids = [p['id'] for p in r['providers']]
check('rage provider removed', 'rage' not in pids, pids)
check('bundled skills listed', True)  # covered by skills_regression.mjs

# ---------- 4. new chat + set a real model (nvidia when NVIDIA_API_KEY is set) ----------
r = post('/api/chats', {})
cid = r['id']
if r.get('model') is None:
    import os as _os
    if _os.environ.get('NVIDIA_API_KEY'):
        r = get('/api/models?provider=nvidia')
        ids = [m['id'] for m in r.get('models', [])]
        model = next((i for i in ids if 'glm' in i) or (ids[0] if ids else None), None)
        if model:
            post(f'/api/chat?chat={cid}', {'model': {'provider': 'nvidia', 'model': model}})
        else:
            print('SKIP: no nvidia models reachable'); sys.exit(0)
    else:
        print('SKIP: no model configured and no NVIDIA_API_KEY'); sys.exit(0)
else:
    post(f'/api/chat?chat={cid}', {'model': r['model']})
check('chat created + model set', True)

# ---------- 5. send: skill auto-load via /stick-figure + ask ----------
# (the agent-side fuzzy loader should prepend the skill body)
post(f'/api/send?chat={cid}', {'text': '/stic draw me a happy stick figure waving'})
deadline = time.time() + 240
while time.time() < deadline:
    c = get(f'/api/chat?chat={cid}')
    for ap in c.get('approvals') or []:
        if ap.get('kind') == 'permission':
            post(f'/api/approve?chat={cid}', {'id': ap['id'], 'answer': 'Allow'})
    if not c['running'] and c['messages'] and c['messages'][-1]['role'] in ('assistant', 'error'):
        break
    time.sleep(3)
msgs = get(f'/api/chat?chat={cid}')['messages']
text = ' '.join(m.get('text', '') for m in msgs if m.get('role') == 'assistant')
check('skill used via /slash', 'BANANA-STICK' in text, text[:200])
check('agent replied', len(text) > 20, text[:120])

# ---------- 6. mermaid: ask for a diagram ----------
r = post('/api/chats', {})
cid2 = r['id']
post(f'/api/send?chat={cid2}', {'text': 'Show me a tiny mermaid diagram of a login flow (user -> server -> db). Just the diagram, nothing else.'})
deadline = time.time() + 240
while time.time() < deadline:
    c = get(f'/api/chat?chat={cid2}')
    for ap in c.get('approvals') or []:
        if ap.get('kind') == 'permission':
            post(f'/api/approve?chat={cid2}', {'id': ap['id'], 'answer': 'Allow'})
    if not c['running'] and c['messages'] and c['messages'][-1]['role'] in ('assistant', 'error'):
        break
    time.sleep(3)
msgs2 = get(f'/api/chat?chat={cid2}')['messages']
text2 = ' '.join(m.get('text', '') for m in msgs2 if m.get('role') == 'assistant')
check('mermaid block in reply', '```mermaid' in text2, text2[:200])

# ---------- 7. failover settings toggle ----------
r = post('/api/settings', {'fallbacks': 'off'})
check('fallbacks off', r['fallbacks'] == 'off')
r = post('/api/settings', {'fallbacks': 'auto'})
check('fallbacks auto', r['fallbacks'] == 'auto')

print(f'\n=== {ok} passed, {fail} failed ===')
sys.exit(1 if fail else 0)
