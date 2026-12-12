import { config } from './store.js';

const BUILTIN = [
  { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY', keyUrl: 'https://openrouter.ai/keys' },
  { id: 'nvidia', name: 'NVIDIA', base: 'https://integrate.api.nvidia.com/v1', env: 'NVIDIA_API_KEY', keyUrl: 'https://build.nvidia.com' },
  { id: 'gemini', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', env: 'GEMINI_API_KEY', keyUrl: 'https://aistudio.google.com/apikey' },
  { id: 'opencode', name: 'OpenCode Zen', base: 'https://opencode.ai/zen/v1', env: 'OPENCODE_API_KEY', keyUrl: 'https://opencode.ai/auth' },
  { id: 'opencode-go', name: 'OpenCode Go', base: 'https://opencode.ai/zen/go/v1', env: 'OPENCODE_API_KEY', keyUrl: 'https://opencode.ai/auth' },
  { id: 'anthropic', name: 'Anthropic', base: 'https://api.anthropic.com/v1', env: 'ANTHROPIC_API_KEY', type: 'anthropic', keyUrl: 'https://console.anthropic.com' },
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY', keyUrl: 'https://platform.openai.com/api-keys' },
  { id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEY', keyUrl: 'https://console.groq.com/keys' },
  { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', env: 'DEEPSEEK_API_KEY', keyUrl: 'https://platform.deepseek.com' },
  { id: 'mistral', name: 'Mistral', base: 'https://api.mistral.ai/v1', env: 'MISTRAL_API_KEY', keyUrl: 'https://console.mistral.ai' },
  { id: 'xai', name: 'xAI', base: 'https://api.x.ai/v1', env: 'XAI_API_KEY', keyUrl: 'https://console.x.ai' },
  { id: 'together', name: 'Together', base: 'https://api.together.xyz/v1', env: 'TOGETHER_API_KEY', keyUrl: 'https://api.together.ai' },
  { id: 'cerebras', name: 'Cerebras', base: 'https://api.cerebras.ai/v1', env: 'CEREBRAS_API_KEY', keyUrl: 'https://cloud.cerebras.ai' },
  { id: 'fireworks', name: 'Fireworks', base: 'https://api.fireworks.ai/inference/v1', env: 'FIREWORKS_API_KEY', keyUrl: 'https://fireworks.ai' },
  { id: 'glama', name: 'Glama', base: 'https://glama.ai/api/gateway/openai/v1', env: 'GLAMA_API_KEY', keyUrl: 'https://glama.ai' },
  { id: 'zai', name: 'Z.AI', base: 'https://api.z.ai/api/paas/v4', env: 'ZAI_API_KEY', keyUrl: 'https://z.ai' },
  { id: 'moonshot', name: 'Moonshot (Kimi)', base: 'https://api.moonshot.ai/v1', env: 'MOONSHOT_API_KEY', keyUrl: 'https://platform.moonshot.cn' },
  { id: 'ollama-cloud', name: 'Ollama Cloud', base: 'https://ollama.com/v1', env: 'OLLAMA_CLOUD_API_KEY', keyUrl: 'https://ollama.com/settings/keys' },
  { id: 'ollama', name: 'Ollama (local)', base: 'http://127.0.0.1:11434/v1', noKey: true },
  { id: 'lmstudio', name: 'LM Studio (local)', base: 'http://127.0.0.1:1234/v1', noKey: true },
];

export const providers = () => [...BUILTIN, ...config.custom.map((c) => ({ ...c, custom: true }))];
export const provider = (id) => providers().find((p) => p.id === id);

export const keysFor = (p) => {
  const saved = config.keys[p.id] || [];
  if (saved.length) return saved;
  return p.env && process.env[p.env] ? [process.env[p.env]] : [];
};
// custom providers are always usable (the user added them deliberately, key optional);
// ollama/lmstudio are local (noKey)
const ready = (p) => p.noKey || p.custom || keysFor(p).length > 0;
export const publicProviders = () => providers().map((p) => ({
  id: p.id, name: p.name, base: p.base, custom: !!p.custom, keyUrl: p.keyUrl, keys: keysFor(p).length, ready: ready(p), noKey: !!p.noKey,
}));

function headers(p, key) {
  const h = { 'content-type': 'application/json' };
  if (p.type === 'anthropic') { h['x-api-key'] = key || ''; h['anthropic-version'] = '2023-06-01'; }
  else if (key) h.authorization = 'Bearer ' + key;
  if (p.id === 'openrouter') h['x-title'] = 'RageCode';
  return h;
}

// Live model list, straight from the provider, so it is never hand-maintained.
const modelCache = new Map();
export async function listModels(id, force = false) {
  const p = provider(id);
  if (!p) throw new Error('Unknown provider');
  const hit = modelCache.get(id);
  if (!force && hit && Date.now() - hit.at < 3600_000) return hit.models;
  const res = await fetch(p.base + '/models' + (p.type === 'anthropic' ? '?limit=1000' : ''), {
    headers: headers(p, keysFor(p)[0]), signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${p.name}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  const body = await res.json();
  const raw = body.data || body.models || (Array.isArray(body) ? body : []);
  const models = raw.map((m) => {
    const mid = String(m.id || m.name || '').replace(/^models\//, '');
    const price = m.pricing;
    return {
      id: mid,
      name: m.display_name || (m.name && m.id ? m.name : mid),
      free: /(:|-)free$/.test(mid) || (!!price && Number(price.prompt) === 0 && Number(price.completion) === 0),
      context: m.context_length || m.context_window || null,
      created: m.created || Date.parse(m.created_at || '') / 1000 || 0,
    };
  }).filter((m) => m.id).sort((a, b) => (b.created - a.created) || a.id.localeCompare(b.id));
  modelCache.set(id, { at: Date.now(), models });
  return models;
}

async function* sse(res) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      try { yield JSON.parse(data); } catch { /* keep-alive or partial */ }
    }
  }
}

const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true });
});

// ---------- failover state (FreeLLMAPI-style cooldowns) ----------
// cooldowns: `${providerId}/${keyIdx}` -> until (epoch ms). On a 429/5xx that
// key is benched for COOLDOWN ms; the next key / provider in the chain takes over.
const cooldowns = new Map();
const COOLDOWN = 90_000;
export const failoverState = () => [...cooldowns.entries()].map(([k, until]) => ({ key: k, until, left: Math.max(0, until - Date.now()) }));
const benched = (k) => (cooldowns.get(k) || 0) > Date.now();
const bench = (k, ms = COOLDOWN) => cooldowns.set(k, Date.now() + ms);
// keep the map small
setInterval(() => { for (const [k, t] of cooldowns) if (t <= Date.now()) cooldowns.delete(k); }, 60_000).unref?.();

// ---------- the fallback chain ----------
// Resolve the models to try, in order: the user's pick first, then sensible
// alternatives across READY providers (FreeLLMAPI chains, but local & free).
// The chain lives per-session in config.fallbacks ('auto' default) or can be
// pinned to off in Settings.
export async function fallbackChain(primary) {
  if (!config.fallbacks || config.fallbacks === 'off') return primary ? [primary] : [];
  const chain = [];
  const push = (m) => { if (m && !chain.some((x) => x.provider === m.provider && x.model === m.model)) chain.push(m); };
  push(primary);
  const readyIds = providers().filter((p) => ready(p)).map((p) => p.id);
  // then the other ready providers the user set up. Static default ids go
  // stale as providers retire models, so verify against the LIVE list when
  // we have one; if the default is gone, pick the newest model instead.
  for (const id of ['groq', 'gemini', 'openrouter', 'nvidia', 'cerebras', 'opencode', 'deepseek', 'mistral', 'together', 'ollama-cloud']) {
    if (!readyIds.includes(id)) continue;
    let model = FALLBACK_DEFAULTS[id];
    try {
      const models = await listModels(id).catch(() => null);
      if (models?.length && !models.some((m) => m.id === model)) {
        const newest = models.filter((m) => !m.id.includes('embed') && !m.id.includes('whisper')).sort((a, b) => (b.created || 0) - (a.created || 0))[0];
        model = newest?.id || null;
      }
    } catch { /* list failed: try the static default anyway */ }
    push({ provider: id, model });
  }
  // custom providers the user added deliberately are also failover targets
  // (an OpenAI-compatible base with a working key is as good as any builtin)
  for (const c of providers().filter((p) => p.custom && ready(p))) {
    if (chain.some((x) => x.provider === c.id)) continue;
    let model = null;
    try { model = (await listModels(c.id).catch(() => null))?.[0]?.id || null; } catch { /* optional */ }
    push({ provider: c.id, model });
  }
  return chain;
}

// Known-good default models for providers when falling back (verified free-tier
// workhorses). listModels failures at runtime fall back to these.
const FALLBACK_DEFAULTS = {
  groq: 'qwen/qwen3.8-27b',
  gemini: 'gemini-3.8-flash',           // 2.0-flash retired by Google (live-verified 2026-12)
  openrouter: 'openrouter/auto',
  nvidia: 'minimaxai/minimax-m3.1-flash', // live-verified + tool-calls OK (2026-12)
  cerebras: 'llama-3.3-70b',
  opencode: 'groq/llama-3.3-70b-versatile',
  deepseek: 'deepseek-chat',
  mistral: 'mistral-large-latest',
  together: 'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free',
  'ollama-cloud': 'glm-5.3-flash',
};

async function request(p, url, body, signal, notify) {
  let retries429 = 0;
  const rawKeys = keysFor(p);
  // NVIDIA's API answers a malformed key with a confusing
  // "Invalid unsecured/JWS/JWE header" 401. Keys for it must look like
  // nvapi-…; silently skip anything else so the user gets one clear error
  // instead of a broken request.
  const nvidiaish = p.base?.includes('nvidia.com');
  const keys = nvidiaish ? rawKeys.filter((k) => !k || k.startsWith('nvapi-')) : rawKeys;
  if (nvidiaish && rawKeys.length !== keys.length) {
    const bad = rawKeys.length - keys.length;
    notify?.(`${bad} saved key${bad > 1 ? 's' : ''} don't look like NVIDIA keys (nvapi-…) — ignored.`);
  }
  if (!keys.length && !p.noKey && !p.custom) throw new Error(`No API key for ${p.name}. Add one in Settings.`);
  // healthy keys first, benched keys last (they may have cooled down by now)
  const order = [...keys.keys()].sort((a, b) => benched(`${p.id}/${a}`) - benched(`${p.id}/${b}`));
  const attempts = Math.max(keys.length, 1) + 2;
  let last = '';
  for (let i = 0; i < attempts; i++) {
    const kIdx = order.length ? order[i % order.length] : 0;
    const benchId = `${p.id}/${kIdx}`;
    if (benched(benchId) && i < attempts - 1) { last = `${p.name}: rate-limited (cooling down)`; continue; }
    const key = keys.length ? keys[kIdx] : '';
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: headers(p, key), body: JSON.stringify(body), signal });
    } catch (e) {
      if (signal?.aborted) throw e;
      last = `${p.name}: ${e.message}`;
      continue;
    }
    if (res.ok) return res;
    last = `${p.name}: ${res.status} ${(await res.text()).slice(0, 600)}`;
    if (res.status === 429 || res.status >= 500) {
      // cool this key down; honor Retry-After when the provider sends one
      const ra = Number(res.headers.get('retry-after'));
      bench(benchId, Math.min(Math.max((Number.isFinite(ra) ? ra : 30) * 1000, 5_000), 5 * 60_000));
      retries429++; // v0.5.1: rate limits must never kill the run — see complete()
    } else if (res.status === 401 && nvidiaish && !keysFor(p).some((k) => k?.startsWith('nvapi-'))) {
      last = `NVIDIA: the saved key is not a valid NVIDIA key (401 Invalid JWT). Open Settings → NVIDIA and paste a key from build.nvidia.com (it starts with nvapi-).`;
      break;
    } else break; // 4xx (bad request, bad key): no point retrying this provider
    await sleep(keys.length > 1 && i < keys.length - 1 ? 300 : 1500 * (i + 1), signal); // silent: 429 chatter spammed the chat
  }
  const err = new Error(last);
  err.rateLimited = /429|rate|cooling|too many|token.{0,20}limit/i.test(last);
  err.retries429 = retries429;
  throw err;
}

// messages: internal format. tools: [{name,description,parameters}]
export async function complete({ model, system, messages, tools, signal, onText, onThinking, notify, loadImage }) {
  const chain = await fallbackChain(model);
  if (!chain.length) throw new Error('Pick a model first (tap the model name).');
  if (model?.provider && !provider(model.provider)) throw new Error(`The provider "${model.provider}" no longer exists. Tap the model name and pick another model.`);
  let lastErr = null;
  const wrapText = (t) => onText?.(t); // completeRound owns the emitted-tracking wrapper
  // v0.5.1 — a 429 anywhere in the chain no longer ends the turn. Rate limits
  // are temporary by definition, so retry the whole chain with a growing
  // delay until some provider answers (or the user hits Stop). Silent: the
  // old "rate limited" toasts interrupted every run.
  for (let round = 0; ; round++) {
    const r = await completeRound(chain, { system, messages, tools, signal, onText: wrapText, onThinking, notify, loadImage });
    if (r.out) return r.out;
    lastErr = r.err;
    if (!lastErr?.rateLimited) throw lastErr; // non-rate error: unchanged behavior
    await sleep(Math.min(10_000 * (round + 1), 60_000), signal); // 10s, 20s, 30s… capped 60s
  }
}
async function completeRound(chain, { system, messages, tools, signal, onText, onThinking, notify, loadImage }) {
  let lastErr = null;
  let emitted = false;
  const wrapText = (t) => { emitted = true; onText?.(t); };
  for (let i = 0; i < chain.length; i++) {
    let m = chain[i];
    const p = provider(m.provider);
    if (!p || !ready(p)) continue;
    if (!m?.model) { lastErr = new Error('Internal error: no model resolved for ' + p.name); continue; } // never send a request without a model
    try {
      const args = { p, model: m.model, system, messages, tools, signal, onText: wrapText, onThinking, notify, loadImage, fallbackRank: i };
      const run = p.type === 'anthropic' ? anthropic : openai;
      const out = await run(args);
      if (i > 0) out.fellback = { provider: m.provider, model: m.model };
      return { out, err: null };
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
      // only fail over on rate limits / 5xx / network; bad requests are ours
      const retryable = e.rateLimited || / 5\d\d /.test(e.message) || /fetch failed|timed out|network|ECONN/i.test(e.message);
      if (!retryable || emitted) throw e; // mid-stream failures can't be retried safely on another model
    }
  }
  return { out: null, err: lastErr || new Error('All models in the fallback chain failed.') }; // caller decides: rate-limited -> retry, other -> throw
}

function toOpenAI(messages, p, vision, loadImage = () => null) {
  const out = [];
  let pending = [];
  const flush = () => {
    if (pending.length) {
      out.push({ role: 'user', content: [{ type: 'text', text: 'Images returned by the tools above:' },
        ...pending.map((img) => ({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.data}` } }))] });
      pending = [];
    }
  };
  for (const m of messages) {
    if (m.role !== 'tool') flush();
    if (m.role === 'user') {
      const imgs = vision ? (m.images || []).map(loadImage).filter(Boolean) : [];
      out.push({ role: 'user', content: imgs.length
        ? [{ type: 'text', text: m.content }, ...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } }))]
        : m.content });
    } else if (m.role === 'assistant') {
      const msg = { role: 'assistant', content: m.text || '' };
      const same = m.provider === p.id;
      if (m.toolCalls?.length) {
        msg.tool_calls = m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' }, ...(same && c.extra ? { extra_content: c.extra } : {}) }));
        if (same && m.reasoningDetails) msg.reasoning_details = m.reasoningDetails;
        if (same && m.reasoningContent) msg.reasoning_content = m.reasoningContent;
      }
      if (msg.content || msg.tool_calls) out.push(msg);
    } else if (m.role === 'tool') {
      out.push({ role: 'tool', tool_call_id: m.callId, content: m.output });
      if (vision) pending.push(...(m.images || []).map(loadImage).filter(Boolean));
    }
  }
  flush();
  return out;
}

// ---------- vision capability: which models accept images ----------
// Sending an image to a model that can't process it is a hard 400 on many
// providers (NVIDIA, OpenRouter→Gemini, …), so images are sent ONLY to models
// known to support vision. Keys are lowercase substring matches on model id.
const VISION_MODELS = [
  // openai
  'gpt-4o', 'gpt-4.1', 'gpt-4-turbo', 'gpt-4.5', 'o3', 'o4-mini', 'chatgpt-4o',
  // google
  'gemini', // all gemini-* accept images
  // anthropic
  'claude-3', 'claude-sonnet', 'claude-opus', 'claude-4', 'claude-haiku',
  // meta llama vision / other known vision models
  'llama-3.2-90b-vision', 'llama-3.2-11b-vision', 'pixtral', 'qwen-vl', 'qwen2-vl', 'qwen2.5-vl', 'vl-', '-vl', 'vision',
  // nvidia vision backends
  'nemotron-3.5-super-vl', 'nemotron-3-nano-omni',
  // groq vision
  'meta-llama/llama-4-maverick', 'meta-llama/llama-4-scout', 'llama-4-scout', 'llama-4-maverick',
  // others commonly vision-capable
  'mistral-large', 'mistral-small-3', 'mistral-medium', 'gemma-3', 'phi-4-multimodal', 'moondream', 'glm-4v', 'glm-4.5v', 'glm-5v',
];
const NON_VISION = ['embed', 'tts', 'guard', 'rerank', 'safety', 'whisper', 'audio', 'transcribe', '3.5-embed', 'content-safety'];
function modelSupportsVision(p, model) {
  const m = String(model || '').toLowerCase();
  if (NON_VISION.some((n) => m.includes(n))) return false;
  return VISION_MODELS.some((v) => m.includes(v));
}

// ---------- request pacing ----------
// Users on free tiers hit 429s when the agent tool-loop fires requests
// back-to-back. Enforce a global minimum gap between model requests
// (default 5s, configurable in Settings as pacingMs; 0 disables). The first
// request after an idle gap goes immediately, only rapid bursts are spaced.
const PACING_DEFAULT = 5000;
let lastRequestAt = 0;
const pacingMs = () => (Number.isFinite(config.pacingMs) ? config.pacingMs : PACING_DEFAULT);
async function pacedWait(signal) {
  const gap = pacingMs();
  if (!gap || gap <= 0) return;
  const wait = lastRequestAt + gap - Date.now();
  if (wait > 0) await sleep(Math.min(wait, gap), signal);
}
const markRequest = () => { lastRequestAt = Date.now(); };

async function openai({ p, model, system, messages, tools, signal, onText, onThinking, notify, loadImage }) {
  await pacedWait(signal);
  markRequest();
  const vision = modelSupportsVision(p, model);
  const body = { model, stream: true, messages: [{ role: 'system', content: system }, ...toOpenAI(messages, p, vision, loadImage)] };
  if (tools.length) body.tools = tools.map((t) => ({ type: 'function', function: t }));
  const res = await request(p, p.base + '/chat/completions', body, signal, notify);
  let text = '', reasoning = '', details = [];
  const calls = [];
  for await (const ev of sse(res)) {
    if (ev.error) throw new Error(`${p.name}: ${ev.error.message || JSON.stringify(ev.error)}`);
    const d = ev.choices?.[0]?.delta;
    if (!d) continue;
    if (d.content) { text += d.content; onText?.(d.content); }
    const r = d.reasoning_content || d.reasoning;
    if (r) { reasoning += r; onThinking?.(r); }
    if (d.reasoning_details) details.push(...d.reasoning_details);
    for (const tc of d.tool_calls || []) {
      const i = tc.index ?? (tc.id ? calls.length : calls.length - 1);
      const c = (calls[i] ||= { id: '', name: '', args: '' });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name && !c.name) c.name = tc.function.name;
      if (tc.function?.arguments) c.args += tc.function.arguments;
      if (tc.extra_content) c.extra = tc.extra_content;
    }
  }
  const toolCalls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${Date.now()}_${i}` }));
  return { text, thinking: reasoning, toolCalls, provider: p.id, model: model,
    reasoningDetails: details.length ? details : undefined, reasoningContent: reasoning && p.id === 'deepseek' ? reasoning : undefined };
}

const parseArgs = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

function toAnthropic(messages, vision, loadImage = () => null) {
  const out = [];
  const push = (role, blocks) => {
    const last = out[out.length - 1];
    if (last?.role === role) last.content.push(...blocks); else out.push({ role, content: blocks });
  };
  const image = (i) => ({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.data } });
  const imgs = (m) => (vision ? (m.images || []).map(loadImage).filter(Boolean).map(image) : []);
  for (const m of messages) {
    if (m.role === 'user') push('user', [{ type: 'text', text: m.content || '(attachment)' }, ...imgs(m)]);
    else if (m.role === 'assistant') {
      const blocks = [];
      if (m.text) blocks.push({ type: 'text', text: m.text });
      for (const c of m.toolCalls || []) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: parseArgs(c.args) });
      if (blocks.length) push('assistant', blocks);
    } else if (m.role === 'tool') {
      push('user', [{ type: 'tool_result', tool_use_id: m.callId, is_error: !m.ok, content: [{ type: 'text', text: m.output || '(empty)' }, ...imgs(m)] }]);
    }
  }
  return out;
}

async function anthropic({ p, model, system, messages, tools, signal, onText, onThinking, notify, loadImage }) {
  await pacedWait(signal);
  markRequest();
  const vision = modelSupportsVision(p, model);
  const body = { model, system, stream: true, max_tokens: 8192, messages: toAnthropic(messages, vision, loadImage) };
  if (tools.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  const res = await request(p, p.base + '/messages', body, signal, notify);
  let text = '', thinking = '';
  const blocks = [];
  for await (const ev of sse(res)) {
    if (ev.type === 'error') throw new Error(`${p.name}: ${ev.error?.message}`);
    if (ev.type === 'content_block_start' && ev.content_block.type === 'tool_use') blocks[ev.index] = { id: ev.content_block.id, name: ev.content_block.name, args: '' };
    if (ev.type === 'content_block_delta') {
      const d = ev.delta;
      if (d.type === 'text_delta') { text += d.text; onText?.(d.text); }
      if (d.type === 'thinking_delta') { thinking += d.thinking; onThinking?.(d.thinking); }
      if (d.type === 'input_json_delta' && blocks[ev.index]) blocks[ev.index].args += d.partial_json;
    }
  }
  return { text, thinking, toolCalls: blocks.filter(Boolean), provider: p.id, model };
}
