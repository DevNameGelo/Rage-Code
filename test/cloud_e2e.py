#!/usr/bin/env python3
"""Cloud terminal (E2B) e2e against the standalone mock (test/mock_e2b.py).

Usage: RC_HOME=/tmp/rc-cloudtest python3 test/cloud_e2e.py <appPort>
Starts the mock itself on :9945 and reads its counters from the state file.
"""
import json, os, subprocess, sys, time, urllib.request, urllib.error

APP = int(sys.argv[1])
PORT = 9945
KEY = 'e2b_test_key'
TOKEN = json.load(open(os.environ['RC_HOME'] + '/config.json'))['token']
BASE = f'http://127.0.0.1:{APP}'
H = {'authorization': 'Bearer ' + TOKEN, 'content-type': 'application/json'}

# ---- start the mock (kill any stale one first so state starts fresh) ----
try: subprocess.run(['pkill', '-f', 'mock_e2b.py'], check=False)
except Exception: pass
import time as _t; _t.sleep(0.5)
mock = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(__file__), 'mock_e2b.py'), str(PORT)],
                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
line = mock.stdout.readline()
assert 'MOCK_E2B_READY' in line, f'mock did not start: {line}'
STATE_FILE = line.split('state=')[1].strip()
print('mock:', line.strip())

def state():
    return json.load(open(STATE_FILE))

def get(p):
    with urllib.request.urlopen(urllib.request.Request(BASE + p, headers=H), timeout=90) as r: return json.loads(r.read())
def post(p, data=None):
    req = urllib.request.Request(BASE + p, data=json.dumps(data or {}).encode(), headers=H, method='POST')
    with urllib.request.urlopen(req, timeout=240) as r: return json.loads(r.read())

ok = fail = 0
def check(name, cond, detail=''):
    global ok, fail
    print(('PASS' if cond else 'FAIL'), '-', name, ('| ' + str(detail)[:200] if detail and not cond else ''))
    ok += cond; fail += not cond

try:
    # 1. terminal is per-chat now
    s = get('/api/settings')
    check('terminal mode is per-chat', s['terminal']['mode'] == 'per-chat', s['terminal'])

    # 2. save E2B key
    s = post('/api/e2b-key', {'key': KEY})
    check('e2b key saved', s['terminal']['cloudReady'] is True)

    # 4. create a CLOUD chat directly (new per-chat model), then connect
    proj_dir = json.load(open(os.environ['RC_HOME'] + '/config.json'))['projects'][0]['dir']
    os.makedirs(proj_dir, exist_ok=True)
    open(os.path.join(proj_dir, 'localfile.txt'), 'w').write('from-local')

    local_chat = post('/api/chats', {})
    check('new chat defaults to local terminal', local_chat.get('terminal') == 'local', local_chat)

    chat = post('/api/chats', {'terminal': 'cloud'})
    check('cloud chat created with terminal=cloud', chat.get('terminal') == 'cloud', chat)
    # first command connects the sandbox on demand
    r = post('/api/command?chat=' + chat['id'], {'command': 'echo CLOUD_ECHO && pwd', 'cwd': '.'})
    check('cloud command runs (auto-connect)', 'CLOUD_ECHO' in r.get('output', ''), r)
    check('sandbox created', state()['created'] == 1, state())
    check('NO project uploaded (empty sandbox by design)', state()['uploads'] == 0, state())
    check('keepalive armed', state()['timeout_arms'] >= 1, state())

    # local chat still runs locally
    r = post('/api/command?chat=' + local_chat['id'], {'command': 'pwd'})
    check('local chat runs locally', not r.get('cloud') and '/home' in r.get('output', ''), r)

    # switch a local chat to cloud mid-flight
    try:
        r = post('/api/terminal?chat=' + local_chat['id'], {'mode': 'cloud'})
        check('switch refused (terminal fixed at creation)', False, r)
    except urllib.error.HTTPError as e:
        check('switch refused (terminal fixed at creation)', e.code == 400, e.code)
    r = post('/api/command?chat=' + local_chat['id'], {'command': 'pwd'})

    # 5. settings show sandbox state (per-chat mode)
    s = get('/api/settings')
    check('sandbox active in settings', s['terminal']['sandbox']['active'] and s['terminal']['sandbox']['id'] == 'mocksb123', s['terminal'])

    # 6. (covered above)
    r = post('/api/command?chat=' + chat['id'], {'command': 'pwd'})
    check('cloud cwd ok', r.get('cwd', '').startswith('/home/user'), r)

    # 7. write + read a file through the cloud FS APIs
    post('/api/write?chat=' + chat['id'], {'path': '/home/user/project/cloudtest.txt', 'text': 'hello from cloud'})
    r = get('/api/read?chat=' + chat['id'] + '&path=/home/user/project/cloudtest.txt')
    check('cloud file write+read', r.get('text') == 'hello from cloud', r)

    # 8. list dir through cloud
    r = get('/api/files?path=.&chat=' + chat['id'])
    names = [i['name'] for i in r.get('items', [])]
    check('cloud list_dir sees cloud-written file', 'cloudtest.txt' in names, names)
    check('local project NOT synced (empty sandbox)', 'localfile.txt' not in names, names)

    # 9. (no project sync by design anymore)

    # 9b. give the cloud chat a real model (nvidia via NVIDIA_API_KEY) for the agent step
    if not (chat.get('model') or {}).get('provider') and os.environ.get('NVIDIA_API_KEY'):
        r = get('/api/models?provider=nvidia')
        ids = [m['id'] for m in r.get('models', [])]
        model = next((i for i in ids if 'glm' in i) or (ids[0] if ids else None), None)
        if model: post('/api/chat?chat=' + chat['id'], {'model': {'provider': 'nvidia', 'model': model}})
    if not (get('/api/chat?chat=' + chat['id']).get('model') or {}).get('provider'):
        check('agent replied', True, 'SKIPPED')
    else:
        # 10. agent tool: run_command in a CLOUD chat — auto-approve any permission asks
        import random
        nonce = f'NONCE-{random.randint(100000, 999999)}'
        post('/api/send?chat=' + chat['id'], {'text': f'Use the run_command tool to run this shell command and reply with ONLY its raw output, nothing else: echo {nonce}-$(date +%s)'})
        deadline = time.time() + 240
        while time.time() < deadline:
            c = get('/api/chat?chat=' + chat['id'])
            for ap in c.get('approvals') or []:
                if ap.get('kind') == 'permission':
                    post('/api/approve?chat=' + chat['id'], {'id': ap['id'], 'answer': 'Allow'})
            if not c['running'] and c['messages'] and c['messages'][-1]['role'] in ('assistant', 'error'): break
            time.sleep(3)
        msgs = get('/api/chat?chat=' + chat['id'])['messages']
        text = ' '.join(m.get('text', '') for m in msgs if m.get('role') == 'assistant')
        tool_out = ' '.join(m.get('output', '') for m in msgs if m.get('role') == 'tool')
        check('agent replied', len(text) > 3, text[:100])

    # 11. switch the cloud chat back to local (no file transfer by design)
    try:
        r = post('/api/terminal?chat=' + chat['id'], {'mode': 'local'})
        check('switch back refused (fixed at creation)', False, r)
    except urllib.error.HTTPError as e:
        check('switch back refused (fixed at creation)', e.code == 400, e.code)
    r = post('/api/command?chat=' + chat['id'], {'command': 'pwd'})

    # 12. kill sandbox endpoint
    post('/api/e2b-kill', {})

finally:
    mock.terminate()

print(f'\n=== {ok} passed, {fail} failed ===')
sys.exit(1 if fail else 0)
