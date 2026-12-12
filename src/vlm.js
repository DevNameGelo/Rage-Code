// Vision support without model switching: when the user's model can't see
// images, the agent calls describe_media, which routes ONE request to a
// vision model (VLM). The main conversation model never changes.
//
// Resolution order:
//   1. Local ollama with a vision model installed (127.0.0.1:11434) — free, instant
//   2. Ollama Cloud (ollama.com) if a key is saved
//   3. Any ready provider that has a known vision model (one-off request)
import fs from 'node:fs';
import { providers, keysFor, provider } from './providers.js';

const VISION_TABLE = ['gemma3', 'llama3.2-vision', 'llava', 'moondream', 'minicpm-v', 'qwen2.5vl', 'qwen3-vl', 'llama4', 'gpt-4o', 'gpt-4.1', 'gemini', 'claude-3', 'claude-sonnet', 'claude-4', 'pixtral', 'vision'];

async function localOllamaVision(imagePath, prompt) {
  const res = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(4000) });
  if (!res.ok) return null;
  const models = (await res.json()).models || [];
  const hit = models.find((m) => VISION_TABLE.some((v) => m.name.toLowerCase().includes(v)));
  if (!hit) return null;
  const img = fs.readFileSync(imagePath).toString('base64');
  const r = await fetch('http://127.0.0.1:11434/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: hit.name, stream: false, messages: [{ role: 'user', content: prompt, images: [img] }] }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) return null;
  const d = await r.json();
  return d.message?.content?.trim() || null;
}

async function ollamaCloudVision(imagePath, prompt) {
  const p = provider('ollama-cloud');
  const key = keysFor(p)[0];
  if (!key) return null;
  const img = fs.readFileSync(imagePath).toString('base64');
  const res = await fetch('https://ollama.com/api/tags', { headers: { authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return null;
  const models = (await res.json()).models || [];
  const hit = models.find((m) => VISION_TABLE.some((v) => m.name.toLowerCase().includes(v)));
  if (!hit) return null;
  const r = await fetch('https://ollama.com/api/chat', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ model: hit.name, stream: false, messages: [{ role: 'user', content: prompt, images: [img] }] }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!r.ok) return null;
  const d = await r.json();
  return d.message?.content?.trim() || null;
}

async function providerVision(imagePath, prompt) {
  // one-off OpenAI-format vision request to any ready provider with a known vision model
  const b64 = fs.readFileSync(imagePath).toString('base64');
  const mime = /\.png$/i.test(imagePath) ? 'image/png' : 'image/jpeg';
  for (const p of providers()) {
    if (p.noKey || p.type === 'anthropic') continue;
    const key = keysFor(p)[0];
    if (!key) continue;
    try {
      const list = await fetch(p.base + '/models', { headers: { authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(15_000) });
      if (!list.ok) continue;
      const models = (await list.json()).data || [];
      const hit = models.find((m) => VISION_TABLE.some((v) => String(m.id).toLowerCase().includes(v)));
      if (!hit) continue;
      const r = await fetch(p.base + '/chat/completions', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify({ model: hit.id, max_tokens: 500, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } }] }] }),
        signal: AbortSignal.timeout(90_000),
      });
      if (!r.ok) continue;
      const d = await r.json();
      const text = d.choices?.[0]?.message?.content?.trim();
      if (text) return text;
    } catch { /* next provider */ }
  }
  return null;
}

// Describe one image. Throws a friendly error when no VLM is reachable.
export async function vlmDescribe(imagePath, prompt, chat) {
  const routes = [
    ['local ollama', localOllamaVision],
    ['ollama cloud', ollamaCloudVision],
    ['vision provider', providerVision],
  ];
  const attempts = [];
  for (const [name, fn] of routes) {
    try {
      const out = await fn(imagePath, prompt);
      if (out) return out;
      attempts.push(`${name}: no vision model`);
    } catch (e) { attempts.push(`${name}: ${String(e.message).slice(0, 80)}`); }
  }
  throw new Error('No vision model available to describe the image. Tried: ' + attempts.join('; ') + '. Install a vision model in local Ollama (e.g. `ollama pull moondream`) or add a provider with vision (OpenRouter/Gemini/OpenAI key).');
}
