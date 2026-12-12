// Minimal MCP client: stdio and streamable HTTP, tools only.
import { spawn } from 'node:child_process';
import { config } from './store.js';

const clients = new Map();

function stdio(def) {
  const proc = spawn(def.command, def.args || [], { env: { ...process.env, ...def.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let buf = '', err = '', seq = 0, dead = null;
  const fail = (e) => { dead = e; for (const w of waiting.values()) w.no(e); waiting.clear(); };
  proc.on('error', fail);
  proc.on('exit', (c) => fail(new Error(`MCP server exited (${c}) ${err.slice(-300)}`)));
  proc.stdin.on('error', () => {});
  proc.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      try {
        const m = JSON.parse(line);
        const w = waiting.get(m.id);
        if (w && !m.method) { waiting.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); }
      } catch { /* log noise */ }
    }
  });
  const write = (o) => proc.stdin.write(JSON.stringify(o) + '\n');
  return {
    request: (method, params) => new Promise((ok, no) => {
      if (dead) return no(dead);
      const id = ++seq;
      const t = setTimeout(() => { waiting.delete(id); no(new Error(`MCP ${method} timed out`)); }, 90_000);
      waiting.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } });
      write({ jsonrpc: '2.0', id, method, params });
    }),
    notify: (method) => write({ jsonrpc: '2.0', method }),
    close: () => proc.kill(),
  };
}

function http(def) {
  let seq = 0, sessionId = null;
  const post = async (body) => {
    const res = await fetch(def.url, {
      method: 'POST', signal: AbortSignal.timeout(90_000), body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...def.headers, ...(sessionId ? { 'mcp-session-id': sessionId } : {}) },
    });
    sessionId = res.headers.get('mcp-session-id') || sessionId;
    if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);
    if (body.id === undefined) return null;
    const text = await res.text();
    const msgs = (res.headers.get('content-type') || '').includes('event-stream')
      ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)))
      : [JSON.parse(text)];
    const m = msgs.find((x) => x.id === body.id);
    if (!m) throw new Error('MCP: no response');
    if (m.error) throw new Error(m.error.message);
    return m.result;
  };
  return {
    request: (method, params) => post({ jsonrpc: '2.0', id: ++seq, method, params }),
    notify: (method) => post({ jsonrpc: '2.0', method }).catch(() => {}),
    close: () => {},
  };
}

async function connect(name) {
  const def = config.mcp[name];
  const rpc = def.url ? http(def) : stdio(def);
  try {
    await rpc.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ragecode', version: '0.1.0' } });
    await rpc.notify('notifications/initialized');
    const { tools } = await rpc.request('tools/list', {});
    return { rpc, tools };
  } catch (e) { rpc.close(); throw e; }
}

export async function mcpTools(notify) {
  const out = [];
  for (const name of Object.keys(config.mcp)) {
    try {
      if (!clients.has(name)) clients.set(name, connect(name));
      const { tools } = await clients.get(name);
      for (const t of tools) out.push({
        name: `mcp__${name}__${t.name}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64),
        description: (t.description || t.name).slice(0, 1000),
        parameters: t.inputSchema || { type: 'object', properties: {} },
        server: name, tool: t.name,
      });
    } catch (e) { clients.delete(name); notify?.(`MCP "${name}" failed: ${e.message}`); }
  }
  return out;
}

export async function mcpCall(def, args) {
  const { rpc } = await clients.get(def.server);
  const r = await rpc.request('tools/call', { name: def.tool, arguments: args });
  const text = (r.content || []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
  if (r.isError) throw new Error(text);
  return text;
}

export function resetMcp() {
  for (const c of clients.values()) c.then((x) => x.rpc.close()).catch(() => {});
  clients.clear();
}
