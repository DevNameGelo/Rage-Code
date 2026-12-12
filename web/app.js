import { icon } from './icons.js';

// ================= helpers =================
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('on')) n[k] = v;
    else if (k === 'class') n.className = v;
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
  return n;
};
const ic = (name, size, cls) => icon(name, size, cls);
const hydrate = (root = document) => $$('[data-i]', root).forEach((n) => { n.prepend(ic(n.dataset.i, Number(n.dataset.s) || 18)); n.removeAttribute('data-i'); });
const lsGet = (k, d = null) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
const lsJSON = (k, d) => { try { return JSON.parse(lsGet(k)) ?? d; } catch { return d; } };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const fmtSize = (b) => (b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : b > 1e3 ? Math.ceil(b / 1024) + ' KB' : b + ' B');
const stripAnsi = (s) => String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
const base = (p) => String(p).split('/').pop();
hydrate();

const token = location.hash.slice(1) || lsGet('rc_token') || '';
if (location.hash) { lsSet('rc_token', token); history.replaceState(null, '', '/'); }

let settings, chat, attachments = [], cwd = '';
const prefs = { enterSends: lsGet('rc_enter') === '1' };

async function api(path, data, opts = {}) {
  const res = await fetch('/api/' + path, {
    method: data !== undefined || opts.body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token },
    body: opts.body ?? (data !== undefined ? JSON.stringify(data) : undefined),
  });
  const out = await res.json().catch(() => ({ error: res.statusText || 'Network error' }));
  if (!res.ok) throw new Error(out.error);
  return out;
}
const q = (o) => '?' + new URLSearchParams(o);
const cq = (o = {}) => q({ chat: chat.id, ...o });

// true when b is a NEWER semver than a (false when equal or older)
const newerVer = (a, b) => {
  const pa = String(a || '0').split('.').map(Number), pb = String(b || '0').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] || 0) - (pa[i] || 0);
    if (d) return d > 0;
  }
  return false;
};
function toast(text, ms = 3500, kind = '') {
  const t = $('#toast');
  clearTimeout(t.timer);
  if (!text) { t.hidden = true; return; }
  t.className = kind;
  t.replaceChildren(ic(kind === 'err' ? 'alert' : kind === 'busy' ? 'clock' : 'check', 16), el('span', {}, text));
  t.hidden = false;
  t.timer = setTimeout(() => { t.hidden = true; }, ms);
}
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, 6000, 'err'); } };
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied', 1200); }
  catch {
    const t = el('textarea', { value: text }); document.body.append(t); t.select();
    try { document.execCommand('copy'); toast('Copied', 1200); } catch { toast('Copy not allowed', 3000, 'err'); }
    t.remove();
  }
}

// ================= markdown + highlight =================
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KW = new Set('const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of this super null undefined true false def elif lambda pass None True False self local then end elseif nil not and or public private protected static void int float double boolean String package fn mut impl struct enum use pub match type interface echo fi done esac'.split(' '));
const TOK = /(\/\/[^\n]*|--[^\n]*|#(?![0-9a-f]{3,6}\b)[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*\()|\b[A-Za-z_]\w*\b)/g;
function hl(code, lang) {
  const hashComments = /^(py|python|sh|bash|shell|zsh|rb|ruby|yaml|yml|toml|r|perl|dockerfile|conf)$/i.test(lang);
  const dashComments = /^(lua|sql|hs|haskell)$/i.test(lang);
  if (!lang || /^(text|txt|plain|md|markdown|diff|log|output|console|mermaid)$/i.test(lang) || code.length > 60000) return esc(code);
  let out = '', last = 0;
  for (const m of code.matchAll(TOK)) {
    const t = m[0];
    let cls = '';
    if (t.startsWith('//') || t.startsWith('/*')) cls = 't-c';
    else if (t.startsWith('#')) { if (!hashComments) continue; cls = 't-c'; }
    else if (t.startsWith('--')) { if (!dashComments) continue; cls = 't-c'; }
    else if (/^["'`]/.test(t)) cls = 't-s';
    else if (/^\d/.test(t)) cls = 't-n';
    else if (KW.has(t)) cls = 't-k';
    else if (code[m.index + t.length] === '(' || /^\s*\(/.test(code.slice(m.index + t.length, m.index + t.length + 3))) cls = 't-f';
    if (!cls) continue;
    out += esc(code.slice(last, m.index)) + `<span class="${cls}">${esc(t)}</span>`;
    last = m.index + t.length;
  }
  return out + esc(code.slice(last));
}
const inline = (s) => esc(s).split(/(`[^`]+`)/).map((part) => (part.startsWith('`') && part.length > 1 && part.endsWith('`')
  ? `<code>${part.slice(1, -1)}</code>`
  : part.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
    .replace(/(^|\s)(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '$1<a href="$2" target="_blank" rel="noreferrer">$2</a>'))).join('');

// ---- mermaid: render ```mermaid blocks into SVG diagrams (loaded from CDN once) ----
let mermaidLoading = null;
function loadMermaid() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (mermaidLoading) return mermaidLoading;
  // local copy first (works offline), then the CDN as fallback
  const tryLoad = (src) => new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => ok(true);
    s.onerror = () => no(new Error('could not load ' + src));
    document.head.append(s);
  });
  mermaidLoading = tryLoad('/vendor/mermaid.min.js')
    .catch(() => tryLoad('https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js'))
    .then(() => {
      try { window.mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'strict', suppressErrorRendering: true }); } catch { /* defaults */ }
      return window.mermaid;
    })
    .catch(() => { mermaidLoading = null; throw new Error('Could not load the diagram engine (offline?)'); });
  return mermaidLoading;
}
let mSeq = 0;
const mCache = new Map(); // diagram source -> svg (the chat re-renders the whole reply many times per second while streaming)
async function renderMermaid(container, code) {
  code = code.trim();
  const holder = el('div', { class: 'mermaid-box' });
  container.prepend(holder);
  if (mCache.has(code)) { holder.innerHTML = mCache.get(code); return; }
  const id = 'rcm' + (++mSeq);
  try {
    const mermaid = await loadMermaid();
    if (!(await mermaid.parse(code, { suppressErrors: true }))) throw new Error('The diagram syntax is not valid yet.');
    const { svg } = await mermaid.render(id, code);
    if (mCache.size > 100) mCache.delete(mCache.keys().next().value);
    mCache.set(code, svg);
    holder.innerHTML = svg;
    holder.querySelector('svg')?.setAttribute('style', 'max-width:100%;height:auto');
  } catch (e) {
    // belt and braces: after a FAILED render mermaid can leave its work nodes (#id / #d<id>) in <body>.
    // (Do this only on failure: on success the returned svg carries the same id and lives in `holder`.)
    document.getElementById(id)?.remove();
    document.getElementById('d' + id)?.remove();
    holder.replaceChildren(el('div', { class: 'error' }, el('b', {}, 'Diagram error'), el('pre', { class: 'term' }, code.slice(0, 800) + '\n' + String(e.message || e).slice(0, 300))));
  }
}

function markdown(src) {
  const lines = String(src).split('\n');
  let html = '', list = null, para = [], quote = [];
  const flushPara = () => { if (para.length) html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; };
  const flushQuote = () => { if (quote.length) html += `<blockquote>${markdown(quote.join('\n'))}</blockquote>`; quote = []; };
  const flush = () => { flushPara(); flushQuote(); if (list) html += `</${list}>`; list = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if ((m = l.match(/^\s*```\s*([\w+#.-]*)/))) {
      flush();
      const code = [];
      let closed = false;
      while (++i < lines.length) { if (/^\s*```\s*$/.test(lines[i])) { closed = true; break; } code.push(lines[i]); }
      const lang = m[1] || '';
      if (lang === 'mermaid' && closed) html += `<div class="cb mermaid-src" data-lang="mermaid"><div class="cbh"><span>diagram</span></div><pre class="mermaid-code" style="display:none">${esc(code.join('\n'))}</pre></div>`;
      else html += `<div class="cb" data-lang="${esc(lang)}"><div class="cbh"><span>${esc(lang || 'code')}</span></div><pre><code>${hl(code.join('\n'), lang)}</code></pre></div>`;
    } else if ((m = l.match(/^(#{1,6})\s+(.*)/))) { flush(); const n = Math.min(m[1].length, 4); html += `<h${n}>${inline(m[2])}</h${n}>`; }
    else if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(l)) { flush(); html += '<hr>'; }
    else if ((m = l.match(/^\s*>\s?(.*)/))) { flushPara(); if (list) { html += `</${list}>`; list = null; } quote.push(m[1]); }
    else if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      flush();
      const row = (s, t) => '<tr>' + s.trim().slice(1, -1).split('|').map((c) => `<${t}>${inline(c.trim())}</${t}>`).join('') + '</tr>';
      html += '<table>' + row(l, 'th');
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) html += row(lines[i], 'td');
      html += '</table>'; i--;
    } else if ((m = l.match(/^\s*([-*+]|\d+[.)])\s+(.*)/))) {
      flushPara(); flushQuote();
      const tag = /\d/.test(m[1]) ? 'ol' : 'ul';
      if (list !== tag) { if (list) html += `</${list}>`; html += `<${tag}>`; list = tag; }
      const task = m[2].match(/^\[( |x)\]\s+(.*)/i);
      html += `<li>${task ? (task[1] === ' ' ? '☐ ' : '☑ ') + inline(task[2]) : inline(m[2])}</li>`;
    } else if (!l.trim()) flush();
    else { if (list && /^\s{2,}/.test(l)) { html = html.replace(/<\/li>$/, '<br>' + inline(l.trim()) + '</li>'); continue; } if (list || quote.length) flush(); para.push(l); }
  }
  flush();
  return html;
}
function md(text) {
  const d = el('div', { class: 'md', innerHTML: markdown(text) });
  d.querySelectorAll('.cb').forEach((cb) => {
    const code = cb.querySelector('code') ? cb.querySelector('code').textContent : '';
    const btn = el('button', { onclick: () => { copy(code); btn.replaceChildren(ic('check', 13), 'Copied'); setTimeout(() => btn.replaceChildren(ic('copy', 13), 'Copy'), 1500); } }, ic('copy', 13), 'Copy');
    cb.querySelector('.cbh').append(btn);
  });
  // mermaid blocks: swap the hidden source for a rendered SVG
  d.querySelectorAll('.mermaid-src').forEach((cb) => {
    const code = cb.querySelector('.mermaid-code').textContent;
    renderMermaid(cb, code);
  });
  return d;
}

// ================= media =================
const links = new Map();
async function link(path) {
  if (!links.has(path)) links.set(path, (await api('link' + q({ path }))).url);
  return links.get(path);
}
const zoom = (src) => { $('#zoom img').src = src; $('#zoom').hidden = false; };
$('#zoom').onclick = () => { $('#zoom').hidden = true; };
const fileIcon = (name, dir) => (dir ? 'folder' : /\.(png|jpe?g|gif|webp|svg)$/i.test(name) ? 'image' : /\.(mp4|webm|mov)$/i.test(name) ? 'video'
  : /\.(js|mjs|ts|tsx|jsx|py|lua|java|kt|c|cpp|h|rs|go|rb|php|sh|css|html?|json|vue|svelte)$/i.test(name) ? 'code' : /\.(md|txt|log)$/i.test(name) ? 'fileText' : /\.(zip|tar|gz|7z)$/i.test(name) ? 'archive' : 'file');
function media(path, withActions) {
  const box = el('div', { class: 'media' });
  const name = base(path);
  link(path).then((url) => {
    if (/\.(png|jpe?g|gif|webp|svg)$/i.test(path)) box.prepend(el('img', { src: url, alt: name, onclick: () => zoom(url), onload: stick }));
    else if (/\.(mp4|webm)$/i.test(path)) box.prepend(el('video', { src: url, controls: true, playsInline: true }));
    if (withActions) box.append(el('div', { class: 'fileCard' },
      el('div', { class: 'fi' }, ic(fileIcon(name), 18)), el('div', { class: 'nm' }, name),
      el('button', { class: 'ib sm', 'aria-label': 'Download', onclick: () => { location.href = url + '&dl=1'; } }, ic('download', 17)),
      el('button', { class: 'ib sm', 'aria-label': 'Save to Downloads', onclick: guard(async () => toast('Saved to ' + (await api('save-download' + cq(), { path })).dest)) }, ic('save', 17)),
      el('button', { class: 'ib sm', 'aria-label': 'Save to folder', onclick: guard(async () => { const to = prompt('Save to folder:', settings.downloads); if (to) toast('Saved to ' + (await api('save-download' + cq(), { path, to })).dest); }) }, ic('folderOpen', 17))));
  }).catch((e) => box.append(el('small', {}, e.message)));
  return box;
}

// ================= scrolling =================
const scroller = $('#scroll');
const nearBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
let sticky = true;
let stickyFreeze = 0; // while set (timestamp), stick() does nothing — used when the user collapses a thinking block
scroller.onscroll = () => {
  // programmatic scrolls don't count: during a freeze, trust the user's intent
  if (stickyFreeze > Date.now()) return;
  sticky = nearBottom(); $('#toBottom').hidden = sticky;
};
function stick() {
  if (stickyFreeze > Date.now()) return; // user is reading history / just collapsed something
  if (sticky) scroller.scrollTop = scroller.scrollHeight;
}
// keep the viewport where the user put it while toggling <details> (thinking blocks)
document.addEventListener('toggle', (e) => {
  const t = e.target;
  if (t.tagName === 'DETAILS' && t.closest('#messages')) {
    const before = scroller.scrollHeight - scroller.scrollTop;
    requestAnimationFrame(() => {
      stickyFreeze = Date.now() + 600; // half a second of scroll freedom
      scroller.scrollTop = scroller.scrollHeight - before;
    });
  }
}, true);
$('#toBottom').onclick = () => { sticky = true; stickyFreeze = 0; scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' }); };

// ================= tool steps =================
const parseArgs = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const TOOLS = {
  read_file: ['fileText', 'Read', (a) => a.path], list_dir: ['folder', 'Listed', (a) => a.path || '.'], search: ['search', 'Searched', (a) => a.pattern || a.query],
  write_file: ['fileEdit', 'Wrote', (a) => a.path], edit_file: ['edit', 'Edited', (a) => a.path], delete_file: ['trash', 'Deleted', (a) => a.path],
  run_command: ['terminal', 'Ran', (a) => a.command], start_process: ['rocket', 'Started', (a) => a.command], stop_process: ['stop', 'Stopped process', (a) => a.id],
  process_log: ['list', 'Checked logs', (a) => a.id], browser: ['globe', 'Browser', (a) => [a.action, a.url || a.selector].filter(Boolean).join(' ')],
  web_search: ['search', 'Searched the web', (a) => a.query], web_fetch: ['link', 'Fetched', (a) => a.url], preview: ['play', 'Preview', (a) => a.path || '.'],
  render_frames: ['film', 'Rendered frames', (a) => a.url || ''], make_video: ['video', 'Made video', (a) => a.path || a.output || ''], show_file: ['image', 'Showed', (a) => a.path],
  open_on_phone: ['external', 'Opened', (a) => a.url || a.path], update_todos: ['listCheck', 'Updated tasks', () => ''], remember: ['brain', 'Remembered', (a) => a.note || ''],
  ask_user: ['help', 'Asked', (a) => a.question], task: ['bot', 'Subagent', (a) => a.prompt], goal_complete: ['target', 'Goal complete', (a) => a.summary],
};
const toolMeta = (call) => {
  const a = parseArgs(call.args);
  const [i, verb, f] = TOOLS[call.name] || ['plug', call.name.replace(/^mcp__|_/g, ' ').trim(), (x) => x.path || x.url || x.query || ''];
  return { i, verb, target: String(f(a) || '').split('\n')[0].slice(0, 160), a };
};
function toolCard(call) {
  const { i, verb, target, a } = toolMeta(call);
  const st = el('span', { class: 'st' }, ic(i, 16));
  const body = el('div', { class: 'body' });
  if (call.name === 'run_command' || call.name === 'start_process') body.append(el('div', { class: 'term' }, el('span', { class: 'cmd' }, '$ ' + (a.command || ''))));
  else if (call.name === 'write_file' && a.content) body.append(el('div', { class: 'cb' }, el('div', { class: 'cbh' }, el('span', {}, a.path)), el('pre', {}, el('code', { innerHTML: hl(a.content.slice(0, 8000), (a.path || '').split('.').pop()) }))));
  else if (call.name === 'edit_file') body.append(el('div', { class: 'term' }, el('span', { class: 't-c' }, '- ' + String(a.old || a.old_str || a.find || '').slice(0, 1500)), '\n', el('span', { class: 't-s' }, '+ ' + String(a.new || a.new_str || a.replace || '').slice(0, 1500))));
  else if (Object.keys(a).length) body.append(el('div', { class: 'kv' }, JSON.stringify(a, null, 2).slice(0, 3000)));
  return el('details', { class: 'step tool', id: 'tool-' + call.id }, el('summary', {}, st, el('span', { class: 'lbl' }, el('b', {}, verb), target ? ' ' + target : ''), ic('chevRight', 14, 'chev')), body);
}
function setToolRunning(id, on) {
  const d = document.getElementById('tool-' + id);
  if (!d) return;
  const st = d.querySelector('.st');
  if (on) { st.dataset.prev ??= '1'; st.replaceChildren(el('span', { class: 'spinner' })); d.querySelector('.lbl').classList.add('shimmer'); }
}
function applyResult(m) {
  const card = document.getElementById('tool-' + m.callId);
  if (!card) return;
  card.classList.add(m.ok ? 'ok' : 'bad');
  card.querySelector('.lbl').classList.remove('shimmer');
  card.querySelector('.st').replaceChildren(ic(m.ok ? 'check' : 'alert', 16));
  const out = stripAnsi(m.output || '').slice(0, 8000);
  const term = card.querySelector('.term');
  if (term && /run_command|start_process/.test(m.name || '')) term.append('\n' + out);
  else if (out.trim()) card.querySelector('.body').append(el('div', { class: 'term' }, out));
  if (m.images?.length) card.after(...m.images.map((p) => media(p)));
}

// ================= messages =================
const thinkTimes = lsJSON('rc_think', {});
function thinkBlock(text, secs, liveNow) {
  const label = liveNow ? `Thinking${secs ? ` · ${secs}s` : '…'}` : secs ? `Thought for ${secs}s` : 'Thought process';
  return el('details', { class: 'step think' },
    el('summary', {}, el('span', { class: 'st' }, liveNow ? el('span', { class: 'spinner' }) : ic('brain', 16)), el('span', { class: 'lbl' + (liveNow ? ' shimmer' : '') }, label), ic('chevRight', 14, 'chev')),
    el('div', { class: 'body' }, text));
}
const actBtn = (name, label, fn) => el('button', { 'aria-label': label, title: label, onclick: fn }, ic(name, 15));
function renderMessage(m) {
  if (m.role === 'user') {
    if (m.auto) return el('div', { class: 'msg auto' }, ic('target', 14), 'Continuing toward the goal');
    return el('div', { class: 'msg user' },
      (m.attachments || []).length ? el('div', { class: 'att' }, m.attachments.map((a) => (/\.(png|jpe?g|gif|webp)$/i.test(a.path) ? media(a.path) : el('span', { class: 'pill' }, ic(fileIcon(a.name), 14), el('span', {}, a.name))))) : null,
      m.text ? el('div', { class: 'bubble' }, m.text) : null,
      el('div', { class: 'actions' }, actBtn('copy', 'Copy', () => copy(m.text)), actBtn('edit', 'Edit', () => editMessage(m))));
  }
  if (m.role === 'assistant') {
    const speak = () => { if (speechSynthesis.speaking) return speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(m.text.replace(/```[\s\S]*?```/g, ' code block ')); speechSynthesis.speak(u); };
    return el('div', { class: 'msg ai' },
      m.thinking ? thinkBlock(m.thinking, thinkTimes[m.id]) : null,
      m.text ? md(m.text) : null,
      (m.toolCalls || []).map(toolCard),
      m.text && !m.toolCalls?.length ? el('div', { class: 'actions' },
        actBtn('copy', 'Copy', () => copy(m.text)),
        actBtn('refresh', 'Retry', guard(() => api('retry' + cq(), {}))),
        'speechSynthesis' in window ? actBtn('volume', 'Read aloud', speak) : null) : null);
  }
  if (m.role === 'file') return el('div', { class: 'msg' }, media(m.path, true));
  if (m.role === 'note') return el('div', { class: 'msg', style: 'opacity:.75' }, ic('info', 15), el('div', { class: 'grow' }, m.text));
  if (m.role === 'skill') return el('div', { class: 'msg' }, el('div', { class: 'skillcard' }, ic('wand', 16), el('div', { class: 'grow' }, el('b', {}, 'Skill: ' + m.name), m.description ? el('small', { class: 'dim' }, ' ' + m.description) : null)));
  if (m.role === 'error') return el('div', { class: 'msg error' }, ic('alert', 17), el('div', { class: 'grow' }, m.text),
    el('button', { class: 'btn', onclick: guard(() => api('retry' + cq(), {})) }, ic('refresh', 14), 'Retry'),
    el('button', { class: 'btn', title: 'Delete this turn\'s messages and run it again from scratch', onclick: guard(() => api('restart-turn' + cq(), {})) }, ic('undo2', 14), 'Restart turn'));
  return null;
}
function addMessage(m) {
  $('#messages .empty')?.remove();
  if (m.role === 'tool') applyResult(m);
  else {
    if (m.role === 'assistant' && m.id && m.thinking && live.thinkSecs && !thinkTimes[m.id]) { thinkTimes[m.id] = live.thinkSecs; lsSet('rc_think', JSON.stringify(Object.fromEntries(Object.entries(thinkTimes).slice(-300)))); }
    const n = renderMessage(m); if (n) $('#messages').append(n);
  }
  if (m.role === 'assistant') resetLive();
  if (m.role === 'user') sticky = true;
  stick();
}

const STARTERS = [
  ['globe', 'Build a website', 'Landing page, tested in a browser', 'Build a beautiful mobile-friendly landing page, preview it, test it in the browser and fix any problems. Topic: '],
  ['sparkles', 'Make a three.js game', 'Touch controls, screenshot-tested', 'Make a simple three.js game with touch controls. Test it in the browser with screenshots and fix errors. Game idea: '],
  ['film', 'Make a video', 'Approve a frame, then render', 'Make a vertical animated video. Show me one frame for approval before rendering everything. Story: '],
  ['search', 'Inspect this project', 'What it does and what is broken', 'Look through this project and tell me what it does and what is broken.'],
];
function greeting() { const h = new Date().getHours(); return h < 5 ? 'Late night build?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }
function empty() {
  const noKey = !settings.providers.some((p) => p.ready && !p.noKey);
  return el('div', { class: 'empty' },
    el('img', { src: '/logo.svg', alt: '' }),
    el('h1', {}, chat.temp ? 'Temporary chat' : `${greeting()}, what are we building?`),
    el('small', {}, chat.temp ? 'Not saved to history.' : prefs.enterSends ? 'Enter sends · Shift+Enter new line · / commands' : 'Type / for commands · ! runs a shell command'),
    el('div', { class: 'starters' }, STARTERS.map(([i, label, sub, text]) => el('button', { onclick: () => fill(text) }, ic(i, 18), el('b', {}, label), el('small', {}, sub)))),
    el('div', { class: 'setup' },
      noKey ? el('button', { class: 'btn primary', onclick: settingsSheet }, ic('key', 16), 'Add an API key to start') : null,
      settings.chromium ? null : el('div', { class: 'banner' }, ic('alert', 16), 'Chromium not found: browser testing and screenshots are off.')));
}

// ================= live stream =================
let live = { text: '', thinking: '' }, frameReq = 0, thinkTimer = 0;
function resetLive() {
  cancelAnimationFrame(frameReq); frameReq = 0; clearInterval(thinkTimer); thinkTimer = 0;
  const keep = live.thinkSecs;
  live = { text: '', thinking: '', thinkSecs: keep };
  $('#live').replaceChildren();
}
function drawLive() {
  if (frameReq) return;
  frameReq = requestAnimationFrame(() => {
    frameReq = 0;
    if (!chat?.running) return;
    const secs = live.thinkStart ? Math.round(((live.thinkEnd || Date.now()) - live.thinkStart) / 1000) : 0;
    const holder = $('#live');
    const kids = [];
    if (live.thinking) {
      const existing = holder.querySelector('.think');
      if (existing?.open) {
        // update in place: keep the element (and the user's scroll inside it)
        const body = existing.querySelector('.body');
        if (body.lastChild?.nodeType === 3) body.lastChild.textContent = live.thinking;
        else body.append(live.thinking);
        const lbl = existing.querySelector('.lbl');
        if (lbl) lbl.textContent = `Thinking${secs ? ` · ${secs}s` : '…'}`;
        kids.push(existing);
      } else {
        const t = thinkBlock(live.thinking, secs, !live.text);
        if (existing) t.open = !!existing.open;
        kids.push(t);
      }
    }
    if (live.text) { const d = md(live.text); d.lastElementChild?.classList.add('caret'); kids.push(d); }
    if (!live.text && !live.thinking) kids.push(el('div', { class: 'msg' }, el('div', { class: 'row' }, ic('sparkles', 22, 'mark'), el('span', { class: 'shimmer dim' }, live.status || 'Working…'))));
    holder.replaceChildren(...kids);
    stick();
  });
}
function startThinkClock() {
  clearInterval(thinkTimer);
  live.thinkStart = Date.now(); live.thinkEnd = 0; live.thinkSecs = 0;
  thinkTimer = setInterval(() => { if (!live.text) drawLive(); }, 1000);
}
function endThinkClock() {
  if (live.thinkStart && !live.thinkEnd) { live.thinkEnd = Date.now(); live.thinkSecs = Math.max(1, Math.round((live.thinkEnd - live.thinkStart) / 1000)); }
  clearInterval(thinkTimer); thinkTimer = 0;
}

// ================= dock: approvals, todos, queue =================
function showApproval(r) {
  if (document.getElementById('ap-' + r.id)) return;
  const answer = guard(async (a) => { await api('approve' + cq(), { id: r.id, answer: a }); });
  const own = el('input', { placeholder: 'Or type a reply…', onkeydown: (e) => { if (e.key === 'Enter' && own.value) answer(own.value); } });
  const iconFor = (o) => (/deny|no|reject/i.test(o) ? 'x' : /always|auto/i.test(o) ? 'zap' : /allow|yes|approve|ok/i.test(o) ? 'check' : null);
  // structured inputs (ask_user with inputs[]): labeled fields + one Send button
  let fields = null;
  if (r.inputs?.length) {
    fields = el('div', { class: 'form' }, r.inputs.map((f) => el('label', { class: 'field' },
      el('span', {}, f.label),
      el('input', { placeholder: f.placeholder || '', type: f.secret ? 'password' : 'text', 'data-k': f.label }))));
  }
  const sendFields = () => {
    if (!fields) return;
    const values = {};
    fields.querySelectorAll('input[data-k]').forEach((i) => { values[i.dataset.k] = i.value; });
    answer({ values });
  };
  $('#approvals').append(el('div', { class: 'card', id: 'ap-' + r.id },
    el('div', { class: 'ttl' }, ic('shield', 17), el('span', {}, r.title)),
    r.detail ? el('pre', {}, r.detail) : null,
    r.image ? media(r.image) : null,
    fields ? el('div', {}, fields, el('div', { class: 'row' }, el('button', { class: 'btn primary', onclick: () => sendFields() }, ic('send', 15), 'Send'))) : null,
    r.options.length ? el('div', { class: 'row' }, r.options.map((o, i) => el('button', { class: 'btn' + (i === 0 ? ' primary' : '') + (/deny/i.test(o) ? ' danger' : ''), onclick: () => answer(o) }, iconFor(o) ? ic(iconFor(o), 15) : null, o))) : null,
    el('div', { class: 'row' }, own, el('button', { class: 'ib', 'aria-label': 'Reply', onclick: () => own.value && answer(own.value) }, ic('send', 17)))));
}
function showTodos(todos = []) {
  const d = $('#todos');
  d.hidden = !todos.length;
  if (!todos.length) return;
  const done = todos.filter((t) => t.status === 'done').length;
  const wasOpen = d.querySelector('details')?.open;
  const det = el('details', { open: wasOpen },
    el('summary', {}, ic('listCheck', 16), el('b', {}, 'Tasks'), el('div', { class: 'bar2' }, el('i', { style: `width:${(done / todos.length) * 100}%` })), el('small', {}, `${done}/${todos.length}`)),
    el('div', { class: 'tl' }, todos.map((t) => el('div', { class: t.status }, ic(t.status === 'done' ? 'circleCheck' : t.status === 'doing' ? 'clock' : 'circle', 15), el('span', {}, t.text)))));
  d.replaceChildren(det);
}
function showQueued(list) {
  $('#queued').replaceChildren(...list.map((t) => el('span', { class: 'pill' }, ic('clock', 13), el('span', {}, 'Queued: ' + t))));
}
function setRunning(on) {
  chat.running = on;
  $('#stopBtn').hidden = !on;
  $('#sendBtn').hidden = on && !input.value.trim() && !attachments.length;
  updateSend();
}

const MODES = { plan: ['map', 'Plan', 'Read only'], ask: ['shield', 'Ask first', 'Approve each action'], auto: ['zap', 'Auto', 'No approvals'] };
const STYLES = { normal: ['pen', 'Normal'], concise: ['list', 'Concise'], explain: ['help', 'Explain'], taglish: ['sparkles', 'Taglish'] };
const providerName = (id) => settings.providers.find((p) => p.id === id)?.name || id;
function header() {
  document.body.classList.toggle('cloudchat', chat.terminal === 'cloud');
  $('#title').textContent = chat.terminal === 'cloud' ? '☁ ' + chat.title : chat.title;
  $('#titleBtn').querySelector('.ic')?.replaceWith(ic(chat.temp ? 'ghost' : 'chevDown', 14));
  $('#modelName').textContent = chat.model ? chat.model.model.split('/').pop() : 'Pick a model';
  $('#modelBtn').title = chat.model ? `${providerName(chat.model.provider)} · ${chat.model.model}` : '';
  const [mi, ml] = MODES[chat.mode] || MODES.ask;
  $('#modeBtn').replaceChildren(ic(mi, 14), ml);
  $('#modeBtn').classList.toggle('on', chat.mode === 'auto');
  const [si, sl] = STYLES[chat.style] || STYLES.normal;
  $('#styleBtn').replaceChildren(ic(si, 14), sl);
  $('#projName').textContent = settings.projects.find((p) => p.id === chat.project)?.name || '';
  // cloud terminal indicator: badge on the Terminal tab + tinted cwd (per chat)
  const cloud = chat?.terminal === 'cloud';
  $('#termCloud')?.remove();
  if (cloud) {
    const tab = $('[data-tab="term"]');
    tab?.append(el('span', { id: 'termCloud', class: 'clouddot', title: 'Cloud terminal (E2B) active' }));
    $('#cwd')?.classList.add('cloudcwd');
  } else {
    $('#cwd')?.classList.remove('cloudcwd');
  }
  $('#hint').textContent = chat.goal ? 'Goal: ' + chat.goal : chat.temp ? 'Temporary chat · not saved' : '/ commands  ·  ! shell  ·  ' + (prefs.enterSends ? 'Enter sends' : 'Ctrl+Enter sends') + (cloud ? '  ·  ☁ cloud terminal' : '');
}

async function openChat(id) {
  const next = await api('chat' + q({ chat: id }));
  chat = next;
  cwd = ''; $('#cwd').textContent = '~'; // each chat starts in its own terminal's default folder (local and cloud paths differ)
  if (!chat.temp) lsSet('rc_chat', id);
  attachments = []; drawAttachments();
  live.thinkSecs = 0; resetLive();
  $('#messages').replaceChildren();
  $('#approvals').replaceChildren();
  sticky = true;
  chat.messages.forEach(addMessage);
  if (!chat.messages.length) $('#messages').append(empty());
  loadDraft(); // restore whatever was being typed in this chat (survives refresh)
  showTodos(chat.todos);
  showQueued(chat.queued || []);
  chat.approvals.forEach(showApproval);
  setRunning(chat.running);
  if (chat.running) {
    live = { ...live, ...(chat.partial || {}) };
    drawLive();
    const answered = new Set(chat.messages.filter((r) => r.role === 'tool').map((r) => r.callId));
    chat.messages.forEach((m) => m.toolCalls?.forEach((c) => { if (!answered.has(c.id)) setToolRunning(c.id, true); }));
  }
  header();
  stick();
}
async function newChat(opts = {}) {
  const c = await api('chats', { project: chat?.project, ...opts });
  closeDrawer(); showTab('chat');
  await openChat(c.id);
}

// ================= events =================
function onEvent(e) {
  if (e.type === 'chats') return drawChats();
  if (!chat || e.chat !== chat.id) { if (e.type === 'status') drawChatsSoon(); return; }
  if (e.type === 'message') addMessage(e.message);
  else if (e.type === 'delta') { if (!live.text) endThinkClock(); live.text += e.text; drawLive(); }
  else if (e.type === 'thinking') { if (!live.thinkStart || live.thinkEnd) startThinkClock(); live.thinking += e.text; drawLive(); }
  else if (e.type === 'thinking_start') { resetLive(); live.thinkStart = 0; live.status = 'Working…'; drawLive(); }
  else if (e.type === 'tool_start') { endThinkClock(); resetLive(); live.status = toolMeta(e.call).verb + '…'; setToolRunning(e.call.id, true); }
  else if (e.type === 'status') { setRunning(e.running); drawChatsSoon(); if (!e.running) { resetLive(); live.thinkSecs = 0; $('#approvals').replaceChildren(); } else drawLive(); }
  else if (e.type === 'approval') { showApproval(e.request); showTab('chat'); navigator.vibrate?.(120); }
  else if (e.type === 'approval_done') document.getElementById('ap-' + e.id)?.remove();
  else if (e.type === 'queued') showQueued(e.queued);
  else if (e.type === 'todos') showTodos(e.todos);
  else if (e.type === 'notice') toast(e.text, 5000);
  else if (e.type === 'skill_used') {
    // show a "skill loaded" card in the chat
    $('#messages .empty')?.remove();
    $('#messages').append(el('div', { class: 'msg' },
      el('div', { class: 'skillcard' }, ic('wand', 16), el('div', { class: 'grow' }, el('b', {}, 'Skill: ' + e.name), e.description ? el('small', { class: 'dim' }, ' ' + e.description) : null))));
    stick();
  }
  else if (e.type === 'preview') go(e.url);
  else if (e.type === 'reload') openChat(chat.id);
}
async function events() {
  let first = true, lostShown = false;
  for (;;) {
    try {
      const res = await fetch('/api/events', { headers: { authorization: 'Bearer ' + token } });
      if (!res.ok) throw new Error();
      if (!first && chat) { if (lostShown) toast('Reconnected', 1500); lostShown = false; await openChat(chat.id); }
      first = false;
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (line.startsWith('data: ')) { try { onEvent(JSON.parse(line.slice(6))); } catch (err) { console.error(err); } }
        }
      }
    } catch { /* reconnect */ }
    first = false;
    if (!lostShown) { toast('Connection lost — is RageCode still running in Termux?', 4000, 'err'); lostShown = true; }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

// ================= slash commands =================
const setChat = guard(async (patch) => { Object.assign(chat, await api('chat' + cq(), patch)); header(); });
const cycle = (keys, cur) => keys[(keys.indexOf(cur) + 1) % keys.length];
const PROMPTS = {
  test: 'Test this website in the browser: open it, click through the main things, show screenshots, then fix every problem you find.',
  init: 'Inspect this project and write a short RAGE.md with its structure, commands and conventions.',
  review: 'Review the code in this project like a senior engineer: list real bugs, security problems and risky code with file:line, most serious first. Do not change files yet.',
  fix: 'Find the root cause of the bugs in this project and fix them. Run or test to verify each fix. Bug: ',
  explain: 'Explain how this project works: entry points, main modules, data flow. Keep it short. ',
  refactor: 'Refactor this code for readability without changing behavior. Verify nothing breaks. Target: ',
  commit: 'Check git status and diff, then write a clear commit message and commit the changes.',
  readme: 'Write or update README.md for this project: what it is, setup, usage, commands.',
};
const COMMANDS = [
  // chat
  ['new', 'plus', 'New chat', 'Chat', () => newChat()],
  ['temp', 'ghost', 'Temporary chat (not saved)', 'Chat', () => newChat({ temp: true })],
  ['cloudchat', 'cloud', 'New CLOUD chat — runs on the E2B cloud VM (heavy work, no file transfer)', 'Chat', () => newChat({ terminal: 'cloud' })],
  ['rename', 'edit', 'Rename this chat', 'Chat', (a) => (a ? renameChat(chat, a) : renameChat(chat))],
  ['star', 'star', 'Star / unstar this chat', 'Chat', () => setChat({ starred: !chat.starred }).then(drawChats)],
  ['export', 'download', 'Export chat as Markdown', 'Chat', () => exportChat(chat)],
  ['delete', 'trash', 'Delete this chat', 'Chat', () => deleteChat(chat)],
  ['retry', 'refresh', 'Retry the last reply', 'Chat', guard(() => api('retry' + cq(), {}))],
  ['stop', 'stop', 'Stop the agent', 'Chat', guard(() => api('stop' + cq(), {}))],
  ['compact', 'layers', 'Summarize a long chat to save context', 'Chat', guard(async () => { toast('Compacting…', 60000, 'busy'); await api('compact' + cq(), {}); toast('Compacted'); })],
  ['undo', 'undo', 'Undo the last file changes', 'Chat', guard(async () => { const { files } = await api('undo' + cq(), {}); toast(files.length ? 'Restored ' + files.map(base).join(', ') : 'Nothing to undo'); })],
  // agent
  ['goal', 'target', 'Work until it is done and verified', 'Agent', null, true],
  ['plan', 'map', 'Plan mode: read only', 'Agent', () => setChat({ mode: 'plan' })],
  ['ask', 'shield', 'Ask-first mode', 'Agent', () => setChat({ mode: 'ask' })],
  ['auto', 'zap', 'Auto mode: no approvals', 'Agent', () => setChat({ mode: 'auto' })],
  ['style', 'pen', 'Reply style: normal, concise, explain, taglish', 'Agent', (a) => setChat({ style: STYLES[a] ? a : cycle(Object.keys(STYLES), chat.style) })],
  ['model', 'cpu', 'Switch model', 'Agent', (a) => (a ? setChat({ model: { provider: chat.model?.provider || settings.providers.find((p) => p.ready)?.id, model: a } }) : modelSheet())],
  ['cancel-goal', 'x', 'Cancel the current goal', 'Agent', () => setChat({ goal: '' })],
  // prompts
  ['init', 'fileText', 'Create RAGE.md project rules', 'Prompts', () => submit(PROMPTS.init)],
  ['review', 'search', 'Code review: bugs and risks', 'Prompts', () => submit(PROMPTS.review)],
  ['fix', 'wand', 'Find and fix a bug', 'Prompts', (a) => (a ? submit(PROMPTS.fix + a) : fill(PROMPTS.fix))],
  ['explain', 'help', 'Explain this project', 'Prompts', (a) => submit(PROMPTS.explain + (a || ''))],
  ['refactor', 'code', 'Refactor without changing behavior', 'Prompts', (a) => (a ? submit(PROMPTS.refactor + a) : fill(PROMPTS.refactor))],
  ['test', 'globe', 'Test the website in a browser', 'Prompts', () => submit(PROMPTS.test)],
  ['commit', 'save', 'Write a commit message and commit', 'Prompts', () => submit(PROMPTS.commit)],
  ['readme', 'fileText', 'Write or update README.md', 'Prompts', () => submit(PROMPTS.readme)],
  // workspace
  ['run', 'terminal', 'Run a shell command here (or start with !)', 'Workspace', (a) => (a ? inlineRun(a) : fill('!'))],
  ['files', 'folder', 'Open the file browser', 'Workspace', () => showTab('files')],
  ['preview', 'play', 'Serve the project and preview it', 'Workspace', (a) => servePreview(a || '.')],
  ['shot', 'camera', 'Screenshot a URL', 'Workspace', (a) => (a ? submit('Open this URL and show me a screenshot: ' + a) : fill('/shot '))],
  ['term', 'terminal', 'Open the terminal', 'Workspace', () => showTab('term')],
  ['cloud', 'cloud', 'Create a new CLOUD chat (E2B VM — heavy work in the cloud). The terminal of a chat is fixed at creation.', 'Chat', () => newChat({ terminal: 'cloud' })],
  ['local', 'phone', 'Create a new LOCAL chat (runs on this device)', 'Chat', () => newChat()],
  ['project', 'layers', 'Switch or edit projects', 'Workspace', () => projectsSheet()],
  ['schedule', 'clock', 'Scheduled prompts', 'Workspace', () => schedulesSheet()],
  ['skills', 'wand', 'Skills: browse, upload a .zip skill, remove', 'Workspace', () => skillsSheet()],
  // app
  ['settings', 'settings', 'Settings and API keys', 'App', () => settingsSheet()],
  ['theme', 'sun', 'Theme: ember, violet, crimson, ocean, light', 'App', (a) => setTheme(THEMES.includes(a) ? a : cycle(THEMES, settings.theme))],
  ['memory', 'brain', 'Edit long-term memory', 'App', () => settingsSheet('memory')],
  ['help', 'help', 'Show all commands', 'App', () => helpSheet()],
].map(([name, i, desc, group, run, needsArg]) => ({ name, i, desc, group, run, needsArg }));
const ARG_CMDS = new Set(['rename', 'style', 'model', 'fix', 'explain', 'refactor', 'run', 'preview', 'shot', 'theme', 'goal']);

let palIndex = 0, palItems = [];
let skillsCache = null, skillsCacheAt = 0; // [{name, description, bundled}]
const loadSkills = async (force) => {
  // refresh when forced, or when the cached copy is stale (new installs show up)
  if (!force && skillsCache && Date.now() - skillsCacheAt < 30_000) return skillsCache;
  try { skillsCache = (await api('skills')).skills; skillsCacheAt = Date.now(); } catch { /* offline */ }
  return skillsCache;
};
// fuzzy score: prefix > word-start > initials > subsequence (same logic server-side)
function fuzzy(name, q) {
  const n = name.toLowerCase();
  if (n === q) return 100;
  if (n.startsWith(q)) return 80;
  const words = n.split(/[-_]/);
  if (words.some((w) => w.startsWith(q))) return 60;
  if (words.map((w) => w[0]).join('').startsWith(q)) return 50;
  let i = 0;
  for (const ch of n) if (ch === q[i]) i++;
  return i === q.length ? 30 : -1;
}
function updatePalette() {
  const v = input.value;
  const m = v.match(/^\/([\w-]*)$/);
  if (!m) { $('#palette').hidden = true; palItems = []; return; }
  // skills may be stale (fresh install) — refresh in the background and redraw
  loadSkills().then((fresh) => { if (fresh && fresh !== skillsCache) updatePalette(); }).catch(() => {});
  const s = m[1].toLowerCase();
  // commands (exact-ish first) + skills (fuzzy) in one list; skills show "skill" badge
  const cmdHits = COMMANDS.filter((c) => c.name.startsWith(s)).concat(COMMANDS.filter((c) => !c.name.startsWith(s) && (c.name + ' ' + c.desc).toLowerCase().includes(s)))
    .map((c) => ({ kind: 'cmd', c, score: c.name.startsWith(s) ? 70 : 40 }));
  const skillHits = (skillsCache || []).map((sk) => ({ kind: 'skill', sk, score: fuzzy(sk.name, s) }))
    .filter((x) => x.score > 0);
  palItems = [...skillHits, ...cmdHits].sort((a, b) => b.score - a.score).map((x) => (x.kind === 'cmd' ? x.c : { name: x.sk.name, i: 'wand', desc: x.sk.description || 'Skill', group: 'Skills', run: null, isSkill: true }));
  if (!palItems.length) {
    if (s.length >= 2) palItems = [{ name: s, i: 'wand', desc: `Send /${s} to the agent as a skill name`, group: 'Skills', run: null, isSkill: true, passthrough: true }];
    else { $('#palette').hidden = true; return; }
  }
  palIndex = Math.min(palIndex, palItems.length - 1);
  let grp = '';
  const kids = [];
  palItems.forEach((c, i) => {
    if (!s && c.group !== grp) { grp = c.group; kids.push(el('div', { class: 'grp' }, grp)); }
    kids.push(el('button', { class: i === palIndex ? 'sel' : '', role: 'option', onpointerdown: (e) => e.preventDefault(), onclick: () => pickCommand(c) },
      ic(c.i, 16), el('b', {}, '/' + c.name), c.isSkill ? el('span', { class: 'badge free' }, 'SKILL') : null, el('small', {}, c.desc)));
  });
  $('#palette').replaceChildren(...kids);
  $('#palette').hidden = false;
  $('#palette .sel')?.scrollIntoView({ block: 'nearest' });
}
function pickCommand(c) {
  if (c.isSkill) {
    // /stick-figure → load the skill (agent side) then let the user type the task
    clearInput();
    fill(`/${c.name} `);
    return;
  }
  if (c.needsArg || (ARG_CMDS.has(c.name) && ['goal', 'run', 'shot'].includes(c.name))) { fill('/' + c.name + ' '); updatePalette(); return; }
  clearInput();
  c.run('');
}
function runSlash(text) {
  const m = text.match(/^\/([\w-]+)(?:\s+([\s\S]*))?$/);
  if (!m) return false;
  const c = COMMANDS.find((x) => x.name === m[1].toLowerCase());
  if (!c || c.name === 'goal') return false; // /goal and unknown /commands (skills) go to the agent
  // if a skill with that name exists, prefer the skill (commands like /model still win by exact name)
  if (skillsCache?.some((sk) => sk.name === m[1].toLowerCase()) && c) {
    const skill = skillsCache.find((sk) => sk.name === m[1].toLowerCase());
    if (skill && !['new', 'temp', 'settings', 'model', 'help', 'stop'].includes(c.name)) return false; // let the agent handle the skill
  }
  clearInput();
  Promise.resolve(c.run((m[2] || '').trim())).catch((e) => toast(e.message, 5000, 'err'));
  return true;
}
function helpSheet() {
  sheet('Commands', (body) => {
    body.append(el('small', {}, 'Type / in the message box. Start a message with ! to run a shell command right here.'));
    let grp = '', menu;
    for (const c of COMMANDS) {
      if (c.group !== grp) { grp = c.group; body.append(el('div', { class: 'sec' }, grp)); menu = el('div', { class: 'menu' }); body.append(menu); }
      menu.append(el('button', { onclick: () => { closeSheet(); pickCommand(c); } }, ic(c.i, 17), el('span', {}, '/' + c.name), el('small', {}, c.desc)));
    }
  });
}

// ================= composer =================
const input = $('#input');
const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, innerHeight * 0.38) + 'px'; };
const updateSend = () => {
  const has = !!input.value.trim() || attachments.length > 0;
  $('#sendBtn').disabled = !has && !chat?.running;
  $('#sendBtn').hidden = !!chat?.running && !has;
};
// Per-chat draft autosave (server-side): typing survives a refresh, and each
// chat keeps its own draft. Falls back to localStorage when offline.
const saveDraft = debounce(() => { lsSet('rc_draft', input.value); api('draft' + cq(), { text: input.value }).catch(() => {}); }, 300);
async function loadDraft() {
  try { const r = await api('draft' + cq()); if (r.text) { input.value = r.text; grow(); updateSend(); return; } } catch { /* offline */ }
  input.value = lsGet('rc_draft') || ''; grow(); updateSend();
}
function fill(text) { showTab('chat'); input.value = text; grow(); input.focus(); input.setSelectionRange(text.length, text.length); updateSend(); updatePalette(); }
function clearInput() { input.value = ''; grow(); lsSet('rc_draft', ''); api('draft' + cq(), { text: '' }).catch(() => {}); updateSend(); updatePalette(); }
input.oninput = () => { grow(); saveDraft(); updateSend(); palIndex = 0; updatePalette(); };
input.onkeydown = (e) => {
  if (!$('#palette').hidden && palItems.length) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); palIndex = (palIndex + (e.key === 'ArrowDown' ? 1 : -1) + palItems.length) % palItems.length; updatePalette(); return; }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); pickCommand(palItems[palIndex]); return; }
    if (e.key === 'Escape') { $('#palette').hidden = true; return; }
  }
  if (e.key === 'Enter' && !e.isComposing && ((e.ctrlKey || e.metaKey) || (prefs.enterSends && !e.shiftKey))) { e.preventDefault(); send(); }
};
let uploading = 0, sending = false;
$('#sendBtn').onpointerdown = (e) => e.preventDefault(); // keep the keyboard open
$('#sendBtn').onclick = () => send();
async function submit(text) { fill(text); await send(); }
const send = guard(async () => {
  const text = input.value.trim();
  if (sending) return;
  if (uploading) return toast('Still uploading…', 2000, 'busy');
  if (!text && !attachments.length) return;
  if (!attachments.length && text.startsWith('/') && runSlash(text)) return;
  if (!attachments.length && text.startsWith('!') && text.length > 1) { clearInput(); return inlineRun(text.slice(1).trim()); }
  if (!chat.model) return modelSheet();
  sending = true;
  const draft = input.value, files = attachments;
  input.value = ''; attachments = []; grow(); drawAttachments(); lsSet('rc_draft', ''); api('draft' + cq(), { text: '' }).catch(() => {}); updatePalette();
  try {
    await api('send' + cq(), { text, attachments: files });
    const fresh = await api('chat' + cq());
    chat.title = fresh.title; chat.goal = fresh.goal; header(); drawChatsSoon();
  } catch (e) { input.value = draft; attachments = files; grow(); drawAttachments(); throw e; } finally { sending = false; updateSend(); }
});
$('#stopBtn').onclick = guard(() => api('stop' + cq(), {}));

// "!cmd" runs a shell command and shows the result inline (not sent to the model)
async function inlineRun(command) {
  if (!command) return;
  $('#messages .empty')?.remove();
  const out = el('div', { class: 'term' }, el('span', { class: 'cmd' }, '$ ' + command));
  const st = el('span', { class: 'st' }, el('span', { class: 'spinner' }));
  const lbl = el('span', { class: 'lbl shimmer' }, el('b', {}, 'Shell'), ' ' + command);
  const card = el('details', { class: 'step tool', open: true }, el('summary', {}, st, lbl, ic('chevRight', 14, 'chev')), el('div', { class: 'body' }, out));
  const ask = el('button', { class: 'btn', onclick: () => fill(`I ran \`${command}\` and got:\n\`\`\`\n${out.textContent.slice(command.length + 3, 4000)}\n\`\`\`\n`) }, ic('sparkles', 14), 'Send to AI');
  $('#messages').append(el('div', { class: 'msg' }, card, el('div', { class: 'row' }, ask)));
  sticky = true; stick();
  try {
    const r = await api('command' + cq(), { command, cwd });
    cwd = r.cwd; $('#cwd').textContent = cwd;
    out.append('\n' + stripAnsi(r.output) + (r.code ? `\n[exit ${r.code}]` : ''));
    card.classList.add(r.code ? 'bad' : 'ok');
    st.replaceChildren(ic(r.code ? 'alert' : 'check', 16));
  } catch (e) { out.append('\n' + e.message); card.classList.add('bad'); st.replaceChildren(ic('alert', 16)); }
  lbl.classList.remove('shimmer');
  stick();
}

function editMessage(m) {
  sheet('Edit and resend', (body) => {
    const t = el('textarea', { value: m.text, rows: 7 });
    body.append(el('small', {}, 'Later messages are removed. Files already changed stay changed — use /undo.'), t,
      el('button', { class: 'btn primary', onclick: guard(async () => { await api('edit' + cq(), { id: m.id, text: t.value }); closeSheet(); }) }, ic('send', 15), 'Send'));
    setTimeout(() => t.focus(), 50);
  });
}

function drawAttachments() {
  $('#attachments').replaceChildren(...attachments.map((a, i) => el('span', { class: 'pill' }, ic(a.extracted ? 'archive' : fileIcon(a.name), 14), el('span', {}, a.name + (a.extracted ? ' · unzipped' : '')),
    el('button', { 'aria-label': 'Remove', onclick: () => { attachments.splice(i, 1); drawAttachments(); updateSend(); } }, ic('x', 13)))));
  updateSend();
}
async function uploadFiles(files) {
  const target = chat.id;
  for (const f of files) {
    uploading++;
    toast(`Uploading ${f.name}…`, 120000, 'busy');
    try {
      const r = await api('upload' + q({ name: f.name, chat: target }), undefined, { body: f });
      if (chat.id === target) attachments.push(r);
      toast(''); drawAttachments();
    } catch (e) { toast(e.message, 5000, 'err'); } finally { uploading--; }
  }
}
$('#attachBtn').onclick = () => $('#fileInput').click();
// long-press attach (or the ▾ button on desktop) = attach by PATH: the server
// clones the file locally — instant, no upload, no data (local chats only)
let attachTimer = null;
$('#attachBtn').addEventListener('pointerdown', () => { attachTimer = setTimeout(attachByPath, 550); });
['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => $('#attachBtn').addEventListener(ev, () => clearTimeout(attachTimer)));
$('#attachBtn').oncontextmenu = (e) => { e.preventDefault(); attachByPath(); };
async function attachByPath() {
  const p = prompt('Attach a file or folder by its path (cloned locally, no upload — local chats only):', '/sdcard/Download/');
  if (!p?.trim()) return;
  try {
    const r = await api('attach-path' + cq(), { path: p.trim() });
    attachments.push({ name: r.name, path: r.path }); drawAttachments(); updateSend();
    toast('Attached ' + r.name + ' (cloned locally)');
  } catch (e) { toast(e.message, 6000, 'err'); }
}
$('#fileInput').onchange = (e) => { uploadFiles([...e.target.files]); e.target.value = ''; };
input.onpaste = (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); uploadFiles(f); } };
$('#tab-chat').ondragover = (e) => e.preventDefault();
$('#tab-chat').ondrop = (e) => { e.preventDefault(); const f = [...(e.dataTransfer?.files || [])]; if (f.length) uploadFiles(f); };

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  const mic = $('#micBtn');
  mic.hidden = false;
  let rec = null;
  mic.onclick = () => {
    if (rec) return rec.stop();
    rec = new Speech();
    rec.lang = lsGet('rc_voice', 'en-US');
    rec.interimResults = true;
    const start = input.value;
    rec.onresult = (e) => { const t = [...e.results].map((r) => r[0].transcript).join(''); input.value = start + (start ? ' ' : '') + t; grow(); updateSend(); };
    rec.onerror = (e) => toast('Voice: ' + e.error, 3000, 'err');
    rec.onend = () => { rec = null; mic.classList.remove('rec'); mic.replaceChildren(ic('mic', 18)); };
    rec.start();
    mic.classList.add('rec'); mic.replaceChildren(ic('micOff', 18));
  };
}

$('#modeBtn').onclick = () => sheet('Permission mode', (body) => {
  const menu = el('div', { class: 'menu' });
  for (const [k, [i, label, sub]] of Object.entries(MODES)) menu.append(el('button', { onclick: () => { closeSheet(); setChat({ mode: k }); } }, ic(i, 18), el('span', {}, label), el('small', {}, chat.mode === k ? '● ' + sub : sub)));
  body.append(menu, el('small', {}, 'Auto runs commands without asking. Use it only on projects and pages you trust.'));
});
$('#styleBtn').onclick = () => setChat({ style: cycle(Object.keys(STYLES), chat.style) });

// ================= drawer =================
const openDrawer = () => { $('#drawer').classList.add('open'); $('#shade').hidden = false; drawChats(); setTimeout(() => $('#search').focus({ preventScroll: true }), 250); };
const closeDrawer = () => { $('#drawer').classList.remove('open'); $('#shade').hidden = true; };
$('#menuBtn').onclick = openDrawer;
$('#closeDrawer').onclick = closeDrawer;
$('#shade').onclick = closeDrawer;
$('#newBtn').onclick = $('#newChat2').onclick = guard(() => newChat());
$('#cloudChat2').onclick = guard(() => newChat({ terminal: 'cloud' }));
$('#tempChat').onclick = guard(() => newChat({ temp: true }));
$('#search').oninput = debounce(() => drawChats(), 200);
let touchX = null;
document.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX < 24 && $('#tab-chat').classList.contains('on') ? e.touches[0].clientX : null; }, { passive: true });
document.addEventListener('touchend', (e) => { if (touchX !== null && e.changedTouches[0].clientX - touchX > 70) openDrawer(); touchX = null; }, { passive: true });

const drawChatsSoon = debounce(() => drawChats(), 300);
async function drawChats() {
  if (!settings) return;
  const { chats, running } = await api('chats' + q({ q: $('#search').value })).catch(() => ({ chats: [], running: [] }));
  // Cloud and local chats are separate histories: cloud section first (it's
  // the "heavy work" area), then local. Date groups inside each.
  const day = 864e5, today = new Date().setHours(0, 0, 0, 0);
  const dateGroup = (c) => (c.starred ? 'Starred' : c.updated >= today ? 'Today' : c.updated >= today - day ? 'Yesterday' : c.updated >= today - 7 * day ? 'Previous 7 days' : c.updated >= today - 30 * day ? 'Previous 30 days' : 'Older');
  const kids = [];
  const section = (list, label) => {
    if (!list.length) return;
    kids.push(el('div', { class: 'grp big' }, label));
    let last = '';
    for (const c of list) {
      const g = dateGroup(c);
      if (g !== last) { kids.push(el('div', { class: 'grp' }, g)); last = g; }
      kids.push(el('div', { class: 'item' + (c.id === chat?.id ? ' on' : '') },
        el('button', { class: 'main', onclick: guard(async () => { closeDrawer(); showTab('chat'); await openChat(c.id); }) },
          c.terminal === 'cloud' ? el('span', { class: 'cloudbadge', title: 'Cloud chat (E2B)' }, '☁') : null,
          running.includes(c.id) ? el('span', { class: 'spinner' }) : c.starred ? ic('star', 14, 'star') : null, el('span', { class: 'nm' }, c.title)),
        el('button', { class: 'ib', 'aria-label': 'Options', onclick: () => chatMenu(c) }, ic('dots', 17))));
    }
  };
  section(chats.filter((c) => c.terminal === 'cloud'), '☁ Cloud chats');
  section(chats.filter((c) => c.terminal !== 'cloud'), 'Local chats');
  if (!chats.length) kids.push(el('div', { class: 'grp' }, $('#search').value ? 'No matches' : 'No chats yet'));
  $('#chatList').replaceChildren(...kids);
}
async function renameChat(c, name) {
  const title = name || prompt('Rename chat', c.title);
  if (!title?.trim()) return;
  await api('chat' + q({ chat: c.id }), { title: title.trim() });
  if (chat.id === c.id) { chat.title = title.trim(); header(); }
  drawChats();
}
async function exportChat(c) {
  const full = await api('chat' + q({ chat: c.id }));
  const text = `# ${full.title}\n\n` + full.messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.text && !m.auto).map((m) => `## ${m.role === 'user' ? 'You' : 'RageCode'}\n\n${m.text}`).join('\n\n');
  el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/markdown' })), download: (full.title.replace(/[^\w -]/g, '').trim() || 'chat') + '.md' }).click();
}
async function deleteChat(c) {
  if (!confirm(`Delete "${c.title}"?`)) return;
  await api('delete' + q({ chat: c.id }), {});
  if (chat.id === c.id) await newChat();
  drawChats();
}
function chatMenu(c) {
  sheet(c.title, (body) => {
    const act = (fn) => guard(async () => { closeSheet(); await fn(); drawChats(); });
    const isCur = c.id === chat?.id;
    body.append(el('div', { class: 'menu' },
      el('button', { onclick: act(() => renameChat(c)) }, ic('edit', 18), 'Rename'),
      el('button', { onclick: act(async () => { await api('chat' + q({ chat: c.id }), { starred: !c.starred }); if (isCur) chat.starred = !c.starred; }) }, ic('star', 18), c.starred ? 'Unstar' : 'Star'),
      el('button', { onclick: act(() => exportChat(c)) }, ic('download', 18), 'Export as Markdown'),
      isCur ? el('button', { onclick: act(() => COMMANDS.find((x) => x.name === 'undo').run()) }, ic('undo', 18), 'Undo last file changes') : null,
      isCur ? el('button', { onclick: act(() => COMMANDS.find((x) => x.name === 'compact').run()) }, ic('layers', 18), 'Compact chat') : null,
      isCur && chat.goal ? el('button', { onclick: act(() => setChat({ goal: '' })) }, ic('x', 18), 'Cancel goal') : null,
      el('button', { class: 'danger', onclick: act(() => deleteChat(c)) }, ic('trash', 18), 'Delete')));
  });
}
$('#titleBtn').onclick = () => chat && chatMenu(chat);

// ================= sheets =================
function sheet(title, build) {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').replaceChildren();
  $('#sheet').hidden = false;
  build($('#sheetBody'));
}
const closeSheet = () => { $('#sheet').hidden = true; };
$('#closeSheet').onclick = closeSheet;
$('#sheet').onclick = (e) => { if (e.target.id === 'sheet') closeSheet(); };
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (!$('#zoom').hidden) $('#zoom').hidden = true; else if (!$('#sheet').hidden) closeSheet(); else closeDrawer(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); fill('/'); }
});

const recentModels = () => lsJSON('rc_recent', []);
function pickModel(provider, model) {
  setChat({ model: { provider, model } });
  settings.model = { provider, model };
  lsSet('rc_recent', JSON.stringify([{ provider, model }, ...recentModels().filter((r) => r.model !== model || r.provider !== provider)].slice(0, 6)));
  closeSheet();
}
function modelSheet() {
  sheet('Choose a model', (body) => {
    const ready = settings.providers.filter((p) => p.ready);
    if (!ready.length) { body.append(el('div', { class: 'banner' }, ic('key', 16), 'No provider is ready yet.'), el('button', { class: 'btn primary', onclick: settingsSheet }, ic('key', 15), 'Add an API key')); return; }
    const recent = recentModels().filter((r) => ready.some((p) => p.id === r.provider));
    if (recent.length) {
      body.append(el('div', { class: 'sec' }, 'Recent'), el('div', { class: 'menu' }, recent.map((r) => el('button', { onclick: () => pickModel(r.provider, r.model) }, ic(chat.model?.model === r.model ? 'circleCheck' : 'cpu', 17), el('span', { class: 'nm' }, r.model.split('/').pop()), el('small', {}, providerName(r.provider))))));
    }
    const select = el('select', {}, ready.map((p) => el('option', { value: p.id }, p.name)));
    select.value = ready.some((p) => p.id === chat.model?.provider) ? chat.model.provider : ready[0].id;
    const search = el('input', { placeholder: 'Search models', type: 'search' });
    const free = el('input', { type: 'checkbox' });
    const list = el('div', { class: 'models' });
    let models = [], request = 0;
    const draw = () => {
      const s = search.value.toLowerCase();
      const shown = models.filter((m) => (!free.checked || m.free) && (m.id + ' ' + (m.name || '')).toLowerCase().includes(s));
      list.replaceChildren(el('small', {}, `${shown.length} models`), ...shown.slice(0, 300).map((m) => el('div', { class: 'item' + (chat.model?.model === m.id ? ' cur' : '') },
        el('button', { class: 'main', onclick: () => pickModel(select.value, m.id) },
          el('span', { class: 'nm' }, m.id), el('span', { class: 'row' }, m.free ? el('span', { class: 'badge free' }, 'FREE') : null, m.context ? el('small', {}, `${Math.round(m.context / 1000)}k context`) : null)))));
    };
    const load = async (refresh) => {
      const mine = ++request;
      list.replaceChildren(el('div', { class: 'row' }, el('span', { class: 'spinner' }), el('small', {}, 'Loading models…')));
      try {
        const r = await api('models' + q({ provider: select.value, ...(refresh ? { refresh: 1 } : {}) }));
        if (mine !== request) return;
        models = r.models; draw();
      } catch (e) { if (mine === request) { models = []; list.replaceChildren(el('div', { class: 'error' }, ic('alert', 16), e.message)); } }
    };
    select.onchange = () => load();
    search.oninput = free.onchange = draw;
    const manual = el('input', { placeholder: 'Or type a model id', autocapitalize: 'off', spellcheck: false });
    body.append(el('div', { class: 'sec' }, 'Browse'),
      el('div', { class: 'row' }, select, el('button', { class: 'ib', 'aria-label': 'Refresh', onclick: () => load(true) }, ic('refresh', 17))),
      search, el('label', { class: 'row dim' }, free, 'Free models only'),
      el('div', { class: 'row' }, manual, el('button', { class: 'btn', onclick: () => manual.value.trim() && pickModel(select.value, manual.value.trim()) }, 'Use')),
      list);
    load();
  });
}
$('#modelBtn').onclick = modelSheet;

const THEMES = ['ember', 'violet', 'crimson', 'ocean', 'light'];
const SWATCH = { ember: '#d97757', violet: '#8f7cff', crimson: '#e8365a', ocean: '#3b9eff', light: '#f0eee6' };
const setTheme = guard(async (t) => {
  document.documentElement.dataset.theme = t;
  $('meta[name=theme-color]').content = t === 'light' ? '#faf9f5' : '#151413';
  $('#themeBtn').replaceChildren(ic(t === 'light' ? 'moon' : 'sun', 18));
  settings = await api('settings', { theme: t });
});
$('#themeBtn').onclick = () => setTheme(cycle(THEMES, settings.theme));

function settingsSheet(focus) {
  closeDrawer();
  sheet('Settings', (body) => {
    const save = guard(async (patch) => { settings = await api('settings', patch); toast('Saved', 1200); });
    const sec = (t) => el('div', { class: 'sec' }, t);

    // ---- version + update check (always visible at the top) ----
    const ver = settings.version || 'dev';
    const verChip = el('span', { class: 'ver', title: 'Installed version' }, 'v' + ver);
    body.append(el('div', { class: 'row verline' },
      verChip,
      el('span', { class: 'dim', style: 'font-size:12px' }, 'RageCode'),
      el('span', { class: 'grow' }),
      el('button', { class: 'btn', onclick: guard(async () => {
        toast('Checking for updates…', 60000, 'busy');
        try {
          const r = await api('latest-version');
          toast(newerVer(ver, r.latest) ? `Update available: v${r.latest} — run: pkg upgrade && ragecode update` : `You are up to date (v${ver})`, 5000);
        } catch (e) { toast(e.message, 4000, 'err'); }
      }) }, 'Check update')));
    // auto-check once per session: silent badge if newer exists
    if (settings.version && !window.__verChecked) {
      window.__verChecked = true;
      api('latest-version').then((r) => { if (newerVer(settings.version, r.latest)) toast(`Update available: v${r.latest} (you have v${settings.version})`, 6000); }).catch(() => {});
    }

    body.append(sec('Appearance'), el('div', { class: 'swatches' }, THEMES.map((t) => el('button', { class: settings.theme === t ? 'on' : '', style: `background:${SWATCH[t]}`, 'aria-label': t, title: t, onclick: async () => { await setTheme(t); settingsSheet(); } }))));

    // Failover: main model → other ready providers when rate limited
    const fb = el('input', { type: 'checkbox', checked: settings.fallbacks !== 'off', onchange: () => save({ fallbacks: fb.checked ? 'auto' : 'off' }) });
    body.append(sec('Model failover'),
      el('label', { class: 'row' }, fb, el('span', { class: 'grow' }, el('b', {}, 'Switch automatically on rate limits'), el('br'), el('small', { class: 'dim' }, 'If your main model hits a rate limit mid-work, RageCode continues on the next ready model from your other providers.'))));
    if (settings.failover?.length) {
      body.append(el('small', { class: 'dim' }, 'Cooling down: ' + settings.failover.map((f) => f.key.split('/')[0]).join(', ')));
    }

    // ---- Security: file access boundary + SSRF guard ----
    const fd = el('input', { type: 'checkbox', checked: !!settings.allowFullDevice, onchange: () => save({ allowFullDevice: fd.checked }) });
    const lf = el('input', { type: 'checkbox', checked: !!settings.allowLocalFetch, onchange: () => save({ allowLocalFetch: lf.checked }) });
    body.append(sec('Security'),
      el('label', { class: 'row' }, fd, el('span', { class: 'grow' }, el('b', {}, 'Allow whole device'), el('br'), el('small', { class: 'dim' }, 'Off: the app (and the AI) can only read/write your project folders, Downloads and its own data. On: no boundary — every folder is reachable. Keep it off unless you need it.'))),
      el('label', { class: 'row' }, lf, el('span', { class: 'grow' }, el('b', {}, 'Allow web_fetch on local/LAN addresses'), el('br'), el('small', { class: 'dim' }, 'Off (safer): the AI\'s web_fetch cannot reach localhost, 192.168.x, 169.254.x (cloud metadata) or the app\'s own API. Turn on only to fetch from your own machine or router.'))));

    // ---- Terminal: Local (default) / Cloud (E2B) ----
    body.append(sec('Terminal'));
    const term = settings.terminal || { mode: 'local' };
    body.append(el('small', { class: 'dim', style: 'display:block;padding:6px 2px' }, 'Each chat is LOCAL or CLOUD from the moment you create it (Create Cloud Chat button, /cloud or /cloudchat). Cloud chats run on a fast E2B Linux VM — separate history, separate files. A chat can no longer switch terminals; create a new one instead.'));
    const keyInput = el('input', { type: 'password', placeholder: term.cloudReady ? 'E2B API key saved — paste to replace' : 'e2b_…  (from console.e2b.dev)', autocomplete: 'off' });
    body.append(el('div', { class: 'prov' },
      el('div', { class: 'ph' }, ic('cloud', 15), 'E2B API key', term.cloudReady ? el('span', { class: 'badge' }, 'SAVED') : null, el('div', { class: 'grow' }),
        el('a', { href: 'https://console.e2b.dev', target: '_blank', rel: 'noreferrer', class: 'dim' }, 'Get key')),
      el('div', { class: 'row' }, keyInput,
        el('button', { class: 'btn', onclick: guard(async () => { if (!keyInput.value.trim()) return; settings = await api('e2b-key', { key: keyInput.value }); settingsSheet(); toast('Key saved'); }) }, 'Save'),
        el('button', { class: 'btn', onclick: guard(async () => { toast('Testing cloud terminal…', 60000, 'busy'); const r = await api('e2b-test', {}); toast(r.ok ? `Cloud OK (${Math.round(r.ms / 100) / 10}s · ${r.info.split('\n')[1] || ''})` : r.error, r.ok ? 4000 : 8000, r.ok ? '' : 'err'); }) }, 'Test'))));
    if (term.mode === 'cloud') {
      const up = Math.round((term.sandbox?.uptimeMs || 0) / 60000);
      body.append(el('div', { class: 'row' },
        el('span', { class: 'badge free' }, 'CLOUD ACTIVE'),
        el('small', { class: 'dim' }, term.sandbox?.id ? `${term.sandbox.id.slice(0, 12)}… · ${up} min` : ''),
        el('div', { class: 'grow' }),
        el('button', { class: 'btn danger', onclick: guard(async () => { await api('e2b-kill', {}); settings = (await api('settings')); toast('Cloud machine stopped'); settingsSheet(); }) }, ic('trash', 14), 'Stop machine')));
    }

    const enter = el('input', { type: 'checkbox', checked: prefs.enterSends, onchange: () => { prefs.enterSends = enter.checked; lsSet('rc_enter', enter.checked ? '1' : '0'); header(); } });
    const voice = el('select', { onchange: () => lsSet('rc_voice', voice.value) }, [['fil-PH', 'Filipino'], ['en-US', 'English (US)'], ['en-PH', 'English (PH)']].map(([v, l]) => el('option', { value: v }, l)));
    voice.value = lsGet('rc_voice', 'en-US');
    body.append(sec('Input'), el('label', { class: 'row' }, enter, 'Enter sends (Shift+Enter for new line)'), el('div', { class: 'row' }, el('small', {}, 'Voice language'), voice));

    body.append(sec('API keys'), el('small', {}, 'Stored only on this phone. Add several keys separated by spaces — they rotate on rate limits.'));
    for (const p of settings.providers.filter((x) => x.id !== 'ollama')) {
      const field = el('input', { type: 'password', placeholder: p.keys ? `${p.keys} key(s) saved — paste to replace` : 'Paste API key', autocomplete: 'off' });
      body.append(el('div', { class: 'prov' },
        el('div', { class: 'ph' }, ic('key', 15), p.name, p.keys ? el('span', { class: 'badge' }, 'READY') : null, el('div', { class: 'grow' }),
          p.keyUrl ? el('a', { href: p.keyUrl, target: '_blank', rel: 'noreferrer', class: 'dim' }, 'Get key') : null),
        el('div', { class: 'row' }, field,
          el('button', { class: 'btn', onclick: guard(async () => { if (!field.value.trim()) return; settings = await api('keys', { provider: p.id, keys: field.value }); settingsSheet(); toast('Key saved'); }) }, 'Save'),
          (p.id === 'opencode' || p.id === 'opencode-go') ? el('button', { class: 'btn', onclick: guard(async () => {
            // Device login — identical to the official CLI: we get a code, you
            // approve it on opencode.ai, and the key is saved automatically.
            const r = await api('opencode-login', { step: 'start' });
            const ok = confirm(`OpenCode login\n\n1. A browser page will open (opencode.ai/console/device)\n2. Sign in and approve code:\n\n     ${r.code}\n\n3. This box closes itself once the key is saved.\n\nOpen the page now?`);
            if (!ok) return;
            window.open(r.url, '_blank');
            let saved = false;
            for (let i = 0; i < Math.ceil(r.expiresIn / 4); i++) {
              await new Promise((ok2) => setTimeout(ok2, 4000));
              settings = await api('settings' + q({}));
              if (settings.providers.find((x) => x.id === 'opencode')?.keys) { saved = true; break; }
            }
            toast(saved ? 'OpenCode connected — key saved automatically!' : 'Login window expired or was not approved. Try Connect via web again.', saved ? 4000 : 8000, saved ? undefined : 'err');
            if (saved) settingsSheet();
          }) }, ic('cloud', 14), 'Connect via web') : null,
          p.keys ? el('button', { class: 'ib', 'aria-label': 'Clear', onclick: guard(async () => { settings = await api('keys', { provider: p.id, keys: '' }); settingsSheet(); }) }, ic('trash', 16)) : null,
          p.custom ? el('button', { class: 'ib', 'aria-label': 'Remove provider', onclick: guard(async () => { settings = await api('custom', { remove: p.id }); settingsSheet(); }) }, ic('x', 16)) : null)));
    }
    const name = el('input', { placeholder: 'Name' }), baseUrl = el('input', { placeholder: 'https://…/v1', autocapitalize: 'off' }), key = el('input', { placeholder: 'API key (optional)', type: 'password' });
    body.append(sec('Custom provider (OpenAI compatible)'), name, baseUrl, key,
      el('button', { class: 'btn', onclick: guard(async () => { settings = await api('custom', { name: name.value, base: baseUrl.value, key: key.value }); settingsSheet(); }) }, ic('plus', 15), 'Add provider'));

    const instructions = el('textarea', { value: settings.instructions, placeholder: 'e.g. Always answer in Taglish. Prefer single-file HTML.' });
    const memory = el('textarea', { value: settings.memory, placeholder: 'Facts the agent should always know.' });
    const mcp = el('textarea', { value: JSON.stringify(settings.mcp, null, 2), spellcheck: false, class: 'editor', style: 'min-height:120px!important' });
    const after = el('input', { value: settings.hooks.afterEdit || '', placeholder: 'After each file edit, e.g. npx prettier -w "$FILE"' });
    const done = el('input', { value: settings.hooks.onDone || '', placeholder: 'When the agent finishes' });
    const memSec = sec('Memory');
    body.append(
      sec('Your instructions'), instructions, el('button', { class: 'btn', onclick: () => save({ instructions: instructions.value }) }, ic('save', 15), 'Save'),
      memSec, memory, el('button', { class: 'btn', onclick: () => save({ memory: memory.value }) }, ic('save', 15), 'Save'),
      sec('MCP servers'), el('small', {}, '{"name":{"command":"npx","args":["-y","pkg"]}} or {"name":{"url":"https://…","headers":{}}}'), mcp,
      el('button', { class: 'btn', onclick: guard(async () => { let v; try { v = JSON.parse(mcp.value || '{}'); } catch { throw new Error('MCP: invalid JSON'); } await save({ mcp: v }); }) }, ic('plug', 15), 'Save MCP'),
      sec('Hooks (shell commands)'), after, done, el('button', { class: 'btn', onclick: () => save({ hooks: { afterEdit: after.value, onDone: done.value } }) }, ic('save', 15), 'Save hooks'));
    if (focus === 'memory') setTimeout(() => { memSec.scrollIntoView({ block: 'start' }); memory.focus(); }, 60);
  });
}
$('#settingsBtn').onclick = () => settingsSheet();

function projectsSheet(editing) {
  closeDrawer();
  sheet('Projects', (body) => {
    const menu = el('div', { class: 'menu' });
    for (const p of settings.projects) {
      menu.append(el('div', { class: 'item' },
        el('button', { class: 'main', onclick: guard(async () => { await setChat({ project: p.id }); cwd = ''; closeSheet(); toast('Working in ' + p.name); }) },
          ic(chat.project === p.id ? 'circleCheck' : 'folder', 17), el('span', { class: 'nm' }, p.name, el('br'), el('small', {}, p.dir))),
        el('button', { class: 'ib', 'aria-label': 'Edit', onclick: () => projectsSheet(p) }, ic('edit', 16)),
        p !== settings.projects[0] ? el('button', { class: 'ib', 'aria-label': 'Remove', onclick: guard(async () => { if (!confirm(`Remove project "${p.name}"? Files are kept.`)) return; settings = await api('projects', { remove: p.id }); projectsSheet(); }) }, ic('trash', 16)) : null));
    }
    const name = el('input', { placeholder: 'Project name', value: editing?.name || '' });
    const dir = el('input', { placeholder: 'Folder, e.g. ~/mysite or /sdcard/Download/x', value: editing?.dir || '', autocapitalize: 'off', spellcheck: false });
    const ins = el('textarea', { placeholder: 'Instructions for this project', value: editing?.instructions || '' });
    body.append(menu, el('div', { class: 'sec' }, editing ? 'Edit project' : 'New project'), name, dir, ins,
      el('div', { class: 'row' },
        el('button', { class: 'btn primary', onclick: guard(async () => { settings = await api('projects', { id: editing?.id, name: name.value, dir: dir.value, instructions: ins.value }); projectsSheet(); }) }, ic('save', 15), 'Save'),
        editing ? el('button', { class: 'btn', onclick: () => projectsSheet() }, 'Cancel') : null));
  });
}
$('#projectsBtn').onclick = () => projectsSheet();

function schedulesSheet() {
  closeDrawer();
  sheet('Schedules', (body) => {
    body.append(el('small', {}, 'Runs only while RageCode is running in Termux. In “Ask first” mode it waits for your approval.'));
    if (settings.schedules.length) body.append(el('div', { class: 'menu' }, settings.schedules.map((s) => el('div', { class: 'item' },
      el('button', { class: 'main' }, ic('clock', 17), el('span', { class: 'nm' }, s.prompt, el('br'), el('small', {}, `every ${s.minutes} min · ${s.mode}`))),
      el('button', { class: 'ib', 'aria-label': 'Remove', onclick: guard(async () => { settings = await api('schedules', { remove: s.id }); schedulesSheet(); }) }, ic('trash', 16))))));
    const prompt_ = el('textarea', { placeholder: 'What should it do?' });
    const minutes = el('input', { type: 'number', value: 60, min: 1, style: 'max-width:110px' });
    const mode = el('select', {}, el('option', { value: 'ask' }, 'Ask first'), el('option', { value: 'auto' }, 'Auto (no approval)'));
    body.append(el('div', { class: 'sec' }, 'New schedule'), prompt_, el('div', { class: 'row' }, el('small', {}, 'Every'), minutes, el('small', {}, 'minutes'), mode),
      el('button', { class: 'btn primary', onclick: guard(async () => { settings = await api('schedules', { prompt: prompt_.value, minutes: minutes.value, mode: mode.value, project: chat.project }); schedulesSheet(); }) }, ic('plus', 15), 'Add schedule'));
  });
}
$('#schedBtn').onclick = () => schedulesSheet();

// ================= skills manager =================
let skillZipInput;
function skillsSheet() {
  closeDrawer();
  sheet('Skills', async (body) => {
    body.append(el('small', {}, 'Skills are capability packs. Type / and the skill name in chat (fuzzy: /stic finds stick-figure), or upload a .zip containing SKILL.md.'));
    const list = el('div', { class: 'menu' });
    body.append(list);
    list.replaceChildren(el('div', { class: 'row' }, el('span', { class: 'spinner' }), el('small', {}, 'Loading…')));
    const skills = await loadSkills(true);
    if (!skills.length) list.replaceChildren(el('div', { class: 'grp dim', style: 'padding:16px;text-align:center' }, 'No skills installed yet — upload a .zip skill below.'));
    else list.replaceChildren(...skills.map((s) => el('div', { class: 'item' },
      el('button', { class: 'main', onclick: () => { closeSheet(); fill(`/${s.name} `); } }, ic('wand', 17), el('span', { class: 'nm' }, s.name, el('br'), el('small', {}, s.description || 'Skill'))),
      el('button', { class: 'ib', 'aria-label': 'Remove skill', onclick: guard(async () => { await api('skills', { remove: s.name }); skillsCache = null; skillsSheet(); }) }, ic('trash', 16)))));
    // upload: hidden file input → /api/upload?skill=1
    if (!skillZipInput) {
      skillZipInput = el('input', { type: 'file', accept: '.zip', hidden: true });
      skillZipInput.onchange = async (e) => {
        const f = e.target.files[0];
        e.target.value = '';
        if (!f) return;
        toast(`Installing ${f.name}…`, 60000, 'busy');
        try {
          const r = await api('upload' + q({ name: f.name, skill: 1 }), undefined, { body: f });
          skillsCache = null;
          toast(`Skill "${r.name}" installed${r.description ? ': ' + r.description.slice(0, 80) : ''}`, 5000);
          closeSheet();
          setTimeout(skillsSheet, 60);
        } catch (err) { toast(err.message, 6000, 'err'); }
      };
      document.body.append(skillZipInput);
    }
    body.append(el('div', { class: 'sec' }, 'Add a skill'),
      el('button', { class: 'btn primary', onclick: () => skillZipInput.click() }, ic('upload', 15), 'Upload .zip skill'),
      el('small', { class: 'dim' }, 'The zip must contain SKILL.md at its root or inside one folder (Claude/ClawHub skill zips work).'));
  });
}

// ================= tabs =================
let procTimer;
function showTab(name) {
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  $$('.tab').forEach((t) => t.classList.toggle('on', t.id === 'tab-' + name));
  clearInterval(procTimer);
  if (name === 'files') loadFiles($('#pathInput').value || '.');
  if (name === 'term') { drawProcs(); procTimer = setInterval(() => { if (!document.hidden) drawProcs(); }, 3000); setTimeout(() => $('#termInput').focus({ preventScroll: true }), 50); }
  if (name === 'chat') stick();
}
$$('#tabs button').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

// ---- files ----
let fileItems = [], fileDir = '';
const drawFiles = () => {
  const f = $('#fileFilter').value.toLowerCase();
  const shown = fileItems.filter((x) => !f || x.name.toLowerCase().includes(f));
  $('#fileList').replaceChildren(...shown.map((x) => el('div', { class: 'item' + (x.dir ? ' dir' : '') },
    el('button', { class: 'main', onclick: () => (x.dir ? loadFiles(x.path) : viewFile(x.path)) }, ic(fileIcon(x.name, x.dir), 17), el('span', { class: 'nm' }, x.name)),
    x.dir ? null : el('small', {}, fmtSize(x.size)),
    el('button', { class: 'ib', 'aria-label': 'Options', onclick: () => fileMenu(x, fileDir) }, ic('dots', 17)))),
  shown.length ? '' : el('div', { class: 'grp dim', style: 'padding:20px;text-align:center' }, 'Empty'));
};
const loadFiles = guard(async (path) => {
  const r = await api('files' + cq({ path }));
  $('#pathInput').value = r.dir; fileDir = r.dir;
  $('#upDir').onclick = () => loadFiles(r.parent);
  fileItems = r.items;
  drawFiles();
});
$('#fileFilter').oninput = drawFiles;
$('#refreshFiles').onclick = () => loadFiles($('#pathInput').value || '.');
$('#pathInput').onchange = () => loadFiles($('#pathInput').value);
$('#newFile').onclick = guard(async () => {
  const name = prompt('New file name (end with / for a folder)');
  if (!name) return;
  const path = $('#pathInput').value.replace(/\/$/, '') + '/' + name;
  if (name.endsWith('/')) { await api('command' + cq(), { command: `mkdir -p "${path.replace(/"/g, '\\"')}"`, cwd: fileDir }); return loadFiles(fileDir); }
  const exists = await api('read' + cq({ path })).then(() => true, () => false);
  if (!exists) await api('write' + cq(), { path, text: '' });
  viewFile(path);
  loadFiles(fileDir);
});
const viewFile = guard(async (path) => {
  const r = await api('read' + cq({ path }));
  sheet(base(path), (body) => {
    if (r.binary || /\.(png|jpe?g|gif|webp|mp4|webm)$/i.test(path)) { body.append(media(path, true)); return; }
    const t = el('textarea', { value: r.text, rows: 18, spellcheck: false, autocapitalize: 'off', autocorrect: 'off', class: 'editor' });
    let dirty = false;
    t.oninput = () => { dirty = true; };
    t.onkeydown = (e) => { if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); } if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); saveBtn.click(); } };
    const saveBtn = el('button', { class: 'btn primary', onclick: guard(async () => { await api('write' + cq(), { path, text: t.value }); dirty = false; toast('Saved', 1200); }) }, ic('save', 15), 'Save');
    body.append(el('small', {}, `${path} · ${fmtSize(r.size)}`), t, el('div', { class: 'row' }, saveBtn,
      el('button', { class: 'btn', onclick: () => copy(t.value) }, ic('copy', 15), 'Copy'),
      /\.html?$/i.test(path) ? el('button', { class: 'btn', onclick: () => { closeSheet(); servePreview(path); } }, ic('play', 15), 'Preview') : null,
      el('button', { class: 'btn', onclick: () => { if (dirty && !confirm('Discard unsaved changes?')) return; closeSheet(); fill(`Look at ${path} and `); } }, ic('sparkles', 15), 'Ask AI')));
  });
});
function fileMenu(f, dir) {
  sheet(f.name, (body) => body.append(el('div', { class: 'menu' },
    el('button', { onclick: () => { closeSheet(); fill(`Look at ${f.path} and `); } }, ic('sparkles', 18), 'Ask AI about this'),
    f.dir || /\.html?$/i.test(f.name) ? el('button', { onclick: () => { closeSheet(); servePreview(f.path); } }, ic('play', 18), 'Preview') : null,
    f.dir ? null : el('button', { onclick: guard(async () => { location.href = (await link(f.path)) + '&dl=1'; }) }, ic('download', 18), 'Download'),
    el('button', { onclick: guard(async () => toast('Saved to ' + (await api('save-download' + cq(), { path: f.path })).dest)) }, ic('save', 18), 'Copy to Downloads'),
    el('button', { onclick: () => { copy(f.path); closeSheet(); } }, ic('link', 18), 'Copy path'),
    el('button', { onclick: () => { closeSheet(); cwd = f.dir ? f.path : dir; $('#cwd').textContent = cwd; showTab('term'); } }, ic('terminal', 18), 'Open in terminal'),
    el('button', { class: 'danger', onclick: guard(async () => { if (!confirm(`Delete ${f.name}? This cannot be undone.`)) return; await api('remove' + cq(), { path: f.path }); closeSheet(); loadFiles(dir); }) }, ic('trash', 18), 'Delete'))));
}

// ---- preview ----
function go(url) {
  if (!url) return;
  $('#previewUrl').value = url; $('#frame').src = url; $('#frameEmpty').hidden = true;
}
const servePreview = guard(async (path) => { go((await api('preview' + cq(), { path })).url); showTab('preview'); });
const previewTarget = () => { const u = $('#previewUrl').value.trim(); return !u ? '' : /^https?:\/\//i.test(u) ? u : 'http://' + u; };
$('#goPreview').onclick = () => go(previewTarget());
$('#previewUrl').onkeydown = (e) => { if (e.key === 'Enter') go(previewTarget()); };
$('#previewProject').onclick = () => servePreview('.');
$('#reloadPreview').onclick = () => { if (previewTarget()) { $('#frame').src = 'about:blank'; setTimeout(() => go(previewTarget()), 30); } };
$('#openExternal').onclick = () => { if (previewTarget()) window.open(previewTarget(), '_blank', 'noopener'); };
$('#askPreview').onclick = () => { showTab('chat'); fill(`Test ${previewTarget() || 'this website'} in the browser: open it, click through the main things, show screenshots, then fix every problem you find.`); };
$('#shotPreview').onclick = guard(async () => {
  if (!previewTarget()) return toast('Enter a URL first', 2000, 'err');
  toast('Taking screenshot…', 30000, 'busy');
  const r = await api('screenshot', { url: previewTarget() });
  toast('');
  sheet('Screenshot', (body) => body.append(media(r.path, true), r.output ? el('div', { class: 'term' }, r.output) : null));
});

// ---- terminal ----
const termOut = $('#termOut');
let hist = lsJSON('rc_hist', []), histI = -1;

// Welcome banner: shows the app version once settings have loaded (they
// arrive async, so patch the span as soon as the version is known).
const welcomeVer = el('span', { class: 'dim' }, 'v' + (settings?.version || '…'));
const welcome = el('div', { class: 'welcome' }, 'RageCode ', welcomeVer, ' terminal — commands run in the project folder. \`cd\` is remembered.\n');
if (!settings?.version) api('settings').then((s) => { welcomeVer.textContent = 'v' + (s.version || 'dev'); }).catch(() => { welcomeVer.textContent = ''; });
termOut.append(welcome);
const tAppend = (cls, text) => { termOut.append(el('div', { class: cls }, text)); termOut.scrollTop = termOut.scrollHeight; };
const runTerm = guard(async (cmdIn) => {
  const command = (cmdIn ?? $('#termInput').value).trim();
  if (!command) return;
  $('#termInput').value = ''; histI = -1;
  hist = [command, ...hist.filter((h) => h !== command)].slice(0, 60); lsSet('rc_hist', JSON.stringify(hist));
  if (command === 'clear') { termOut.replaceChildren(); return; }
  tAppend('in', command);
  const bg = $('#bg').checked;
  const t0 = Date.now();
  try {
    const r = await api('command' + cq(), { command, cwd, background: bg });
    cwd = r.cwd || cwd;
    $('#cwd').textContent = cwd;
    if (r.output) tAppend(r.code ? 'err' : '', stripAnsi(r.output));
    tAppend('meta', `${r.cloud ? '☁ cloud · ' : ''}${r.code ? `exit ${r.code} · ` : ''}${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) { tAppend('err', e.message); }
  drawProcs();
});
$('#runBtn').onclick = () => runTerm();
$('#termInput').onkeydown = (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runTerm(); }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    histI = Math.max(-1, Math.min(hist.length - 1, histI + (e.key === 'ArrowUp' ? 1 : -1)));
    $('#termInput').value = histI < 0 ? '' : hist[histI];
  }
};
const KEYS = [['↑', () => $('#termInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }))], ['↓', () => $('#termInput').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))],
  ['clear', () => runTerm('clear')], ['ls -la', () => runTerm('ls -la')], ['cd ..', () => runTerm('cd ..')], ['pwd', () => runTerm('pwd')], ['git status', () => runTerm('git status')],
  ['npm i', () => runTerm('npm install')], ['npm run dev', () => { $('#bg').checked = true; runTerm('npm run dev'); $('#bg').checked = false; }], ['|', () => ins(' | ')], ['~/', () => ins('~/')]];
function ins(t) { const i = $('#termInput'); i.value += t; i.focus(); }
$('#termKeys').append(...KEYS.map(([l, fn]) => el('button', { onpointerdown: (e) => e.preventDefault(), onclick: fn }, l)));
async function drawProcs() {
  const { list } = await api('processes').catch(() => ({ list: [] }));
  const open = new Set($$('.proc details[open]').map((d) => d.dataset.id));
  $('#procs').replaceChildren(...list.map((p) => el('div', { class: 'proc' },
    el('details', { 'data-id': p.id, open: open.has(p.id) },
      el('summary', {}, el('span', { class: 'dot' + (p.running ? ' on' : '') }), el('span', { class: 'nm' }, p.command),
        (p.log.match(/(?:localhost|127\.0\.0\.1):(\d{2,5})/) || [])[1] ? el('button', { class: 'ib', 'aria-label': 'Preview', onclick: (e) => { e.preventDefault(); go('http://127.0.0.1:' + p.log.match(/(?:localhost|127\.0\.0\.1):(\d{2,5})/)[1]); showTab('preview'); } }, ic('globe', 15)) : null,
        p.running ? el('button', { class: 'ib', 'aria-label': 'Stop', onclick: guard(async (e) => { e.preventDefault(); await api('kill', { id: p.id }); drawProcs(); }) }, ic('stop', 15)) : null),
      el('pre', {}, stripAnsi(p.log))))));
}

// ================= boot =================
(async () => {
  try {
    settings = await api('settings');
    // version badge in the drawer brand + silent update check
    const brand = $('.brand b');
    if (brand && !$('.brand .ver')) brand.append(el('span', { class: 'ver', title: 'Installed version' }, ' v' + (settings.version || 'dev')));
    api('latest-version').then((r) => { if (newerVer(settings.version, r.latest)) toast(`Update available: v${r.latest} (you have v${settings.version})`, 7000); }).catch(() => {});
    loadSkills(); // for the / command palette (fire and forget)
    if (!THEMES.includes(settings.theme)) settings.theme = 'ember';
    document.documentElement.dataset.theme = settings.theme;
    $('#themeBtn').replaceChildren(ic(settings.theme === 'light' ? 'moon' : 'sun', 18));
    if (settings.theme === 'light') $('meta[name=theme-color]').content = '#faf9f5';
    const last = lsGet('rc_chat');
    try { if (!last) throw 0; await openChat(last); } catch { await newChat(); }
    input.value = lsGet('rc_draft') || ''; grow(); updateSend();
    events();
  } catch (e) {
    $('#messages').append(el('div', { class: 'error' }, ic('alert', 17), el('div', { class: 'grow' }, e.message)));
  }
})();
