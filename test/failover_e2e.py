#!/usr/bin/env python3
"""Failover e2e: primary model on a 429-always provider must fall back to a second ready provider."""
import json, time, urllib.request, threading, sys, subprocess, os

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 7872
HOME = os.environ.get('RC_HOME', '/tmp/rc-failover')
BASE = f'http://127.0.0.1:{PORT}'

# --- fake providers: :9944 always 429, :9943 always streams "FAILOVER OK" ---
FOUR2NINE = 0
def start_fakes():
    import http.server
    class H429(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            global FOUR2NINE
            FOUR2NINE += 1
            self.send_response(429)
            self.send_header('content-type', 'application/json')
            self.send_header('retry-after', '2')
            self.end_headers()
            self.wfile.write(b'{"error":{"message":"rate limited"}}')
        def do_GET(self):
            self.send_response(200)
            self.send_header('content-type', 'application/json')
            self.end_headers()
            self.wfile.write(b'{"data":[{"id":"fake-model"}]}')
        def log_message(self, *a): pass
    class HOK(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            self.send_response(200)
            self.send_header('content-type', 'text/event-stream')
            self.end_headers()
            body = 'data: ' + json.dumps({'choices': [{'delta': {'content': 'FAILOVER OK'}}]}) + '\n\ndata: [DONE]\n\n'
            self.wfile.write(body.encode())
        def do_GET(self):
            self.send_response(200)
            self.send_header('content-type', 'application/json')
            self.end_headers()
            self.wfile.write(b'{"data":[{"id":"ok-model"}]}')
        def log_message(self, *a): pass
    s1 = http.server.HTTPServer(('127.0.0.1', 9944), H429)
    s2 = http.server.HTTPServer(('127.0.0.1', 9943), HOK)
    threading.Thread(target=s1.serve_forever, daemon=True).start()
    threading.Thread(target=s2.serve_forever, daemon=True).start()
    return s1, s2

start_fakes()
print('fake providers on :9944 (429) and :9943 (ok)')

def get(p, h):
    with urllib.request.urlopen(urllib.request.Request(BASE + p, headers=h), timeout=60) as r:
        return json.loads(r.read())

def post(p, data=None, h=None):
    req = urllib.request.Request(BASE + p, data=json.dumps(data or {}).encode(), headers={**(h or H), 'content-type': 'application/json'}, method='POST')
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())

TOKEN = json.load(open(f'{HOME}/config.json'))['token']
H = {'authorization': 'Bearer ' + TOKEN}

# add BOTH fake providers: primary (always 429) and fallback (always OK)
r = post('/api/custom', {'name': 'FakeRateLimited', 'base': 'http://127.0.0.1:9944/v1', 'key': 'sk-fake'})
r = post('/api/custom', {'name': 'FakeOK', 'base': 'http://127.0.0.1:9943/v1', 'key': 'sk-ok'})
print('custom providers added:', [p['id'] for p in r['providers'] if p['custom']])
fake_id, ok_id = [p['id'] for p in r['providers'] if p['custom']][:2]

# chat with the fake model as PRIMARY
r = post('/api/chats', {})
cid = r['id']
post(f'/api/chat?chat={cid}', {'model': {'provider': fake_id, 'model': 'fake-model'}})
post(f'/api/send?chat={cid}', {'text': 'Say exactly: FAILOVER OK'})

deadline = time.time() + 300
while time.time() < deadline:
    c = get(f'/api/chat?chat={cid}', H)
    if not c['running'] and c['messages'] and c['messages'][-1]['role'] in ('assistant', 'error'):
        break
    time.sleep(4)
msgs = get(f'/api/chat?chat={cid}', H)['messages']
text = ' '.join(m.get('text', '') for m in msgs if m.get('role') == 'assistant')
print('429s served:', FOUR2NINE)
print('reply:', text[:200])
ok = 'FAILOVER OK' in text and FOUR2NINE >= 1
print('FAILOVER:', 'PASS' if ok else 'FAIL')
sys.exit(0 if ok else 1)
