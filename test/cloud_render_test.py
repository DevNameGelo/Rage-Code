#!/usr/bin/env python3
"""Direct cloud tool test: render_frames + make_video through the agent."""
import json, os, sys, time, urllib.request, urllib.error

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 7878
RC_HOME = os.environ.get('RC_HOME', '/tmp/rc-agent2')
TOKEN = json.load(open(RC_HOME + '/config.json'))['token']

# start the strict mock on :9945 — kill any stale mock first (a previous suite
# may have left one with a dead sandbox state) so this run starts fresh.
import subprocess, tempfile, signal
try: subprocess.run(['pkill', '-f', 'mock_e2b.py'], check=False)
except Exception: pass
import time as _t; _t.sleep(0.5)
mock = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(__file__), 'mock_e2b.py'), '9945'],
                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
line = mock.stdout.readline()
assert 'MOCK_E2B_READY' in line, f'mock did not start: {line}'
BASE = f'http://127.0.0.1:{PORT}'

def get(p):
    with urllib.request.urlopen(urllib.request.Request(BASE + p, headers={'authorization': 'Bearer ' + TOKEN}), timeout=60) as r:
        return json.loads(r.read())

def post(p, d):
    req = urllib.request.Request(BASE + p, data=json.dumps(d).encode(),
                                 headers={'authorization': 'Bearer ' + TOKEN, 'content-type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        import sys as _s
        print(f'HTTP {e.code} on {p}:', e.read()[:300].decode(errors='replace'), file=_s.stderr)
        raise

def wait(chat, secs=420):
    deadline = time.time() + secs
    while time.time() < deadline:
        c = get(f'/api/chat?chat={chat}')
        for ap in c.get('approvals') or []:
            if ap.get('kind') == 'permission':
                post(f'/api/approve?chat={chat}', {'id': ap['id'], 'answer': 'Allow'})
        if not c['running'] and c['messages'][-1]['role'] in ('assistant', 'error'):
            return c
        time.sleep(5)
    return get(f'/api/chat?chat={chat}')

chat = post('/api/chats', {'terminal': 'cloud', 'mode': 'auto'})['id']  # uses the app's configured model
# ensure a model with tool-calling is set (nvidia via NVIDIA_API_KEY)
c = get(f'/api/chat?chat={chat}')
if not (c.get('model') or {}).get('provider'):
    if not os.environ.get('NVIDIA_API_KEY'):
        print('SKIP: cloud_render_test needs NVIDIA_API_KEY for a tool-calling model'); sys.exit(0)
    r = get('/api/models?provider=nvidia')
    ids = [m['id'] for m in r.get('models', [])]
    model = next((i for i in ids if 'glm' in i) or (ids[0] if ids else None), None)
    if not model:
        print('SKIP: no nvidia models reachable'); sys.exit(0)
    post(f'/api/chat?chat={chat}', {'model': {'provider': 'nvidia', 'model': model}})
print('chat:', chat)

# save the mock E2B key first (fresh RAGECODE_HOME has none — the write below
# needs a connected sandbox)
post('/api/e2b-key', {'key': os.environ.get('MOCK_E2B_KEY', 'e2b_test_key')})

# motion page with renderFrame
html = '''<!doctype html><canvas id=c width=400 height=225></canvas><script>window.renderFrame=i=>{const x=document.getElementById("c").getContext("2d");x.fillStyle="hsl("+(i*15)+",80%,50%)";x.fillRect(0,0,400,225)}</script>'''
post(f'/api/write?chat={chat}', {'path': '/home/user/project/motion.html', 'text': html})
post(f'/api/command?chat={chat}', {'command': 'cd /home/user/project && (python3 -m http.server 8000 >/dev/null 2>&1 &) && sleep 1 && echo UP'})

post(f'/api/send?chat={chat}', {'text': 'Use the render_frames tool EXACTLY once with: url="http://localhost:8000/motion.html", count=8, width=400, height=225, outDir="frames". Then reply with the tool output verbatim.'})
c = wait(chat)
render_out = [m.get('output', '') for m in c['messages'] if m['role'] == 'tool' and m.get('name') == 'render_frames']
print('RENDER RESULT:', render_out[-1][:250] if render_out else 'no tool call')
ok1 = bool(render_out) and 'Rendered' in render_out[-1] and '(cloud)' in render_out[-1]
print('CHECK1 cloud render:', 'PASS' if ok1 else 'FAIL')

post(f'/api/send?chat={chat}', {'text': 'Now use make_video EXACTLY once with framesDir="frames", fps=8. Reply with the tool output verbatim.'})
c = wait(chat)
video_out = [m.get('output', '') for m in c['messages'] if m['role'] == 'tool' and m.get('name') == 'make_video']
print('VIDEO RESULT:', video_out[-1][:250] if video_out else 'no tool call')
ok2 = bool(video_out) and 'Video saved' in video_out[-1]
print('CHECK2 cloud video:', 'PASS' if ok2 else 'FAIL')

sys.exit(0 if (ok1 and ok2) else 1)
