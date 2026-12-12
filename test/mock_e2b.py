#!/usr/bin/env python3
"""Protocol-strict mock E2B (envd + control API) for tests.

Mirrors the REAL envd wire protocol so the client cannot drift again:
  * POST /process.Process/Start  -> Connect streaming RPC:
      - Content-Type MUST be application/connect+json (+ Connect-Protocol-Version: 1)
      - body is FRAMED: 1 flag byte (0) + uint32 BE length + JSON payload
        {"process":{cmd,args,envs,cwd},"stdin":false}
      - reply is a stream of framed messages:
          {"event":{"start":{"processID":".."}}}
          {"event":{"data":{"stdout":"<b64>"}}}
          {"event":{"end":{"exitCode":N}}}
        and a FINAL frame with flag bit 2 (0x02) carrying {} or {"error":{code,message}}.
      - plain application/json -> 415 (that was the bug)
  * unary RPCs (filesystem.Filesystem/ListDir|MakeDir|Stat|Remove) -> plain
    application/json + connect-protocol-version, message {"path": "..."}
  * envd auth on every call: X-Access-Token + Basic base64("user:")
  * GET/POST /files: multipart upload (single "file" part); octet-stream -> 415
  * ListDir of a missing dir -> 404 {"code":"not_found",...} (a fresh base
    template has no /home/user/project until the client mkdirs it)
  * control API: X-API-KEY, POST /v2/sandboxes (create), /connect, /timeout,
    GET /sandboxes (reuse), DELETE /sandboxes/{id}

Standalone:  python3 test/mock_e2b.py [port]
Prints       MOCK_E2B_READY port=<p> root=<sandbox home> state=<state.json>
"""
import http.server, json, os, shutil, subprocess, sys, tempfile, base64, re, urllib.parse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 9945
KEY = os.environ.get('MOCK_E2B_KEY', 'e2b_test_key')
SB_ID = 'mocksb123'
SB_DIR = tempfile.mkdtemp(prefix='mock-e2b-')
SANDBOX_ROOT = os.path.join(SB_DIR, 'home/user')  # NOTE: no project/ — client must mkdir
os.makedirs(SANDBOX_ROOT, exist_ok=True)
BIN_DIR = os.path.join(SANDBOX_ROOT, '.bin')  # bin shims so chromium/ffmpeg "exist" in the sandbox
os.makedirs(BIN_DIR, exist_ok=True)
CHROME = os.environ.get('MOCK_CHROME', os.path.expanduser('~/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome'))
for name in ('chromium', 'chromium-browser'):
    p = os.path.join(BIN_DIR, name)
    open(p, 'w').write(f'#!/bin/sh\nexec {CHROME} "$@"\n'); os.chmod(p, 0o755)
FF = os.environ.get('MOCK_FFMPEG', 'ffmpeg')
if FF != 'ffmpeg':
    p = os.path.join(BIN_DIR, 'ffmpeg')
    open(p, 'w').write(f'#!/bin/sh\nexec {FF} "$@"\n'); os.chmod(p, 0o755)
STATE_FILE = os.path.join(SB_DIR, 'state.json')
json.dump({'alive': False, 'created': 0, 'timeout_arms': 0, 'uploads': 0, 'start_calls': 0, 'protocol_violations': []}, open(STATE_FILE, 'w'))

def state(): return json.load(open(STATE_FILE))
def save_state(**patch):
    s = state(); s.update(patch); json.dump(s, open(STATE_FILE, 'w'))
def violation(msg):
    s = state(); s['protocol_violations'].append(msg); json.dump(s, open(STATE_FILE, 'w'))
def b64(s): return base64.b64encode(s.encode()).decode()
def frame(flags, obj):
    payload = json.dumps(obj).encode()
    return bytes([flags]) + len(payload).to_bytes(4, 'big') + payload

def run_in_sandbox(command, cwd):
    real_cwd = cwd.replace('/home/user', SANDBOX_ROOT, 1) if cwd.startswith('/home/user') else SANDBOX_ROOT
    os.makedirs(real_cwd, exist_ok=True)  # bash needs an existing cwd
    translated = command.replace('/home/user', SANDBOX_ROOT)
    env = dict(os.environ, PATH=BIN_DIR + ':' + os.environ.get('PATH', ''))
    r = subprocess.run(['bash', '-c', translated], cwd=real_cwd, capture_output=True, text=True, timeout=300, env=env)
    out = (r.stdout + r.stderr).replace(SANDBOX_ROOT, '/home/user')
    return r.returncode, out

def envd_auth_ok(h):
    tok = h.get('X-Access-Token') == 'tok123'
    auth = h.get('Authorization') or ''
    basic = auth.startswith('Basic ') and base64.b64decode(auth[6:]).decode(errors='ignore').endswith(':')
    return tok and basic

def parse_framed(body):
    out, i = [], 0
    while i < len(body):
        if len(body) - i < 5: break
        flags = body[i]
        ln = int.from_bytes(body[i+1:i+5], 'big')
        out.append((flags, json.loads(body[i+5:i+5+ln].decode())))
        i += 5 + ln
    return out

class Mock(http.server.ThreadingHTTPServer):
    daemon_threads = True

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header('content-type', 'application/json')
        self.send_header('content-length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_body(self):
        te = (self.headers.get('transfer-encoding') or '').lower()
        if 'chunked' in te:
            body = b''
            while True:
                size_line = self.rfile.readline().strip()
                try: size = int(size_line.split(b';')[0], 16)
                except ValueError: break
                if size == 0:
                    self.rfile.readline(); break
                body += self.rfile.read(size); self.rfile.readline()
            return body
        n = int(self.headers.get('content-length') or 0)
        return self.rfile.read(n) if n else b''

    def do_GET(self):
        if self.path.startswith('/sandboxes'):
            return self.control()
        if not state()['alive']:
            return self._json({'code': 'not_found', 'message': 'sandbox is gone'}, 404)
        if self.path.startswith('/files?'):
            if not envd_auth_ok(self.headers):
                return self._json({'code': 'unauthenticated'}, 401)
            p = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)['path'][0]
            real = p.replace('/home/user', SANDBOX_ROOT, 1)
            if not os.path.isfile(real): return self._json({'code': 'not_found', 'message': 'no such file'}, 404)
            body = open(real, 'rb').read()
            self.send_response(200)
            self.send_header('content-length', str(len(body)))
            self.send_header('content-type', 'application/octet-stream')
            self.end_headers()
            self.wfile.write(body)
            return
        return self._json({'code': 'not_found'}, 404)

    def do_DELETE(self):
        if self.path.startswith('/sandboxes/'):
            save_state(alive=False)
            return self._json({})
        return self._json({'code': 'not_found'}, 404)

    def do_POST(self):
        raw = self._read_body()
        if self.path.startswith('/sandboxes') or self.path.startswith('/v2/sandboxes'):
            return self.control()
        if not state()['alive']:
            return self._json({'code': 'not_found', 'message': 'sandbox is gone'}, 404)
        if not envd_auth_ok(self.headers):
            return self._json({'code': 'unauthenticated', 'message': 'missing X-Access-Token / Basic user'}, 401)

        # ---- streaming Connect RPC: process.Process/Start ----
        if self.path == '/process.Process/Start':
            ct = (self.headers.get('Content-Type') or '').lower()
            if 'application/connect+json' not in ct:
                violation(f'Start content-type was {ct!r}, expected application/connect+json')
                return self._json({'code': 'unsupported_media_type', 'message': f'envd wants Connect framing (application/connect+json), got {ct}'}, 415)
            if not (self.headers.get('Connect-Protocol-Version') or ''):
                violation('Start missing Connect-Protocol-Version header')
                return self._json({'code': 'invalid_argument', 'message': 'Connect-Protocol-Version header required'}, 400)
            frames_in = parse_framed(raw)
            if not frames_in or frames_in[0][0] != 0:
                violation('Start body not framed (flag byte != 0)')
                return self._json({'code': 'invalid_argument', 'message': 'request must be framed: 1 flag byte + uint32 len + JSON'}, 400)
            proc = frames_in[0][1].get('process') or {}
            args = proc.get('args') or []
            if len(args) >= 2 and args[0] in ('-lc', '-c'):
                command = args[1]
            elif proc.get('cmd'):
                command = proc['cmd'] + ' ' + ' '.join(args)
            else:
                command = 'true'
            cwd = proc.get('cwd') or '/home/user'
            save_state(start_calls=state()['start_calls'] + 1)
            try:
                code, out = run_in_sandbox(command, cwd)
            except subprocess.TimeoutExpired:
                return self._stream([(0, {'event': {'start': {'processID': 'p1'}}}), (2, {'error': {'code': 'deadline_exceeded', 'message': 'timeout'}})])
            events = [(0, {'event': {'start': {'processID': 'p1'}}})]
            if out:
                events.append((0, {'event': {'data': {'stdout': b64(out)}}}))
            events.append((0, {'event': {'end': {'exitCode': code}}}))
            events.append((2, {}))  # EndOfStream flag
            return self._stream(events)

        # ---- /files upload: multipart endpoint (NOT a unary RPC) ----
        if self.path.startswith('/files?'):
            return self.upload_files(raw)

        # ---- unary filesystem RPCs: plain application/json is CORRECT ----
        ct = (self.headers.get('Content-Type') or '').lower()
        if 'application/json' not in ct:
            violation(f'unary {self.path} content-type {ct!r}, expected application/json')
            return self._json({'code': 'unsupported_media_type', 'message': f'unary RPCs use application/json, got {ct}'}, 415)
        try:
            body = json.loads(raw)
        except Exception:
            return self._json({'code': 'invalid_argument', 'message': 'bad json'}, 400)

        if self.path == '/filesystem.Filesystem/ListDir':
            p = body['path'].replace('/home/user', SANDBOX_ROOT, 1)
            if not os.path.isdir(p):
                return self._json({'code': 'not_found', 'message': f'path not found: lstat {body["path"]}: no such file or directory'}, 404)
            items = sorted(os.scandir(p), key=lambda e: e.name)
            return self._json({'entries': [{'name': e.name, 'isDir': e.is_dir(), 'path': e.path.replace(SANDBOX_ROOT, '/home/user'), 'size': e.stat().st_size if e.is_file() else 0} for e in items]})

        if self.path == '/filesystem.Filesystem/MakeDir':
            p = body['path'].replace('/home/user', SANDBOX_ROOT, 1)
            if os.path.isdir(p):
                # real envd answers 409 already_exists (seen live)
                return self._json({'code': 'already_exists', 'message': f'directory already exists: {body["path"]}'}, 409)
            os.makedirs(p, exist_ok=True)
            return self._json({})

        if self.path == '/filesystem.Filesystem/Remove':
            p = body['path'].replace('/home/user', SANDBOX_ROOT, 1)
            if os.path.exists(p):
                (shutil.rmtree if os.path.isdir(p) else os.remove)(p)
            return self._json({})

        if self.path == '/filesystem.Filesystem/Stat':
            p = body['path'].replace('/home/user', SANDBOX_ROOT, 1)
            if not os.path.exists(p):
                return self._json({'code': 'not_found', 'message': 'no such file'}, 404)
            return self._json({'path': body['path'], 'size': os.stat(p).st_size, 'isDir': os.path.isdir(p)})

        return self._json({'code': 'not_found', 'message': f'unknown rpc {self.path}'}, 404)

    def _stream(self, frames):
        body = b''.join(frame(f, m) for f, m in frames)
        self.send_response(200)
        self.send_header('content-type', 'application/connect+json')
        self.send_header('content-length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def upload_files(self, raw):
        ctype = (self.headers.get('Content-Type') or '').lower()
        if not ctype.startswith('multipart/'):
            violation(f'/files upload content-type {ctype!r}, expected multipart/form-data')
            return self._json({'code': 'unsupported_media_type', 'message': 'expected multipart/form-data'}, 415)
        p = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)['path'][0]
        real = p.replace('/home/user', SANDBOX_ROOT, 1)
        m = re.search(r'boundary=(?:"([^"]+)"|([^;,\s]+))', ctype)
        boundary = (m.group(1) or m.group(2)).encode() if m else b'----x'
        payload = None
        for part in raw.split(b'--' + boundary):
            if b'filename="' not in part: continue
            seg = part.split(b'\r\n\r\n', 1)
            if len(seg) == 2:
                payload = seg[1].rsplit(b'\r\n--', 1)[0]
                if payload.endswith(b'\r\n'): payload = payload[:-2]  # strip the part's trailing CRLF
        if payload is None:
            return self._json({'code': 'invalid_argument', 'message': 'no file part found'}, 400)
        os.makedirs(os.path.dirname(real), exist_ok=True)
        open(real, 'wb').write(payload)
        save_state(uploads=state()['uploads'] + 1)
        return self._json({'path': p, 'name': os.path.basename(p), 'type': 'file'})

    # ---------------- control API (api.e2b.dev) ----------------
    def control(self):
        if self.headers.get('X-API-KEY') != KEY:
            return self._json({'code': 'unauthenticated', 'message': 'bad API key'}, 401)
        if self.path in ('/v2/sandboxes', '/sandboxes') and self.command == 'POST':
            save_state(alive=True, created=state()['created'] + 1)
            return self._json({'sandboxID': SB_ID, 'clientID': 'c1', 'envdAccessToken': 'tok123', 'domain': 'e2b.app', 'envdVersion': '1.0.0'})
        if self.path in (f'/v2/sandboxes/{SB_ID}/connect', f'/sandboxes/{SB_ID}/connect'):
            if not state()['alive']: return self._json({'code': 'not_found', 'message': 'sandbox expired'}, 404)
            return self._json({'sandboxID': SB_ID, 'envdAccessToken': 'tok123', 'domain': 'e2b.app', 'envdVersion': '1.0.0'})
        if self.path in (f'/sandboxes/{SB_ID}/timeout', f'/v2/sandboxes/{SB_ID}/timeout'):
            save_state(timeout_arms=state()['timeout_arms'] + 1)
            return self._json({})
        if self.path.startswith('/sandboxes') and self.command == 'GET':
            lst = [{'sandboxID': SB_ID, 'metadata': {'ragecode': '1'}, 'state': 'running'}] if state()['alive'] else []
            return self._json(lst)
        return self._json({'code': 'not_found', 'message': f'unknown control path {self.path}'}, 404)

if __name__ == '__main__':
    print(f'MOCK_E2B_READY port={PORT} root={SANDBOX_ROOT} state={STATE_FILE}', flush=True)
    Mock(('127.0.0.1', PORT), Handler).serve_forever()
