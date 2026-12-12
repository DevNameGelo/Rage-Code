// Regression: retry() RESUMES (keeps prior work in context) instead of
// truncating the whole turn back to the user message.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-retry-'));
process.env.RAGECODE_HOME = path.join(tmp, 'rc');
fs.mkdirSync(process.env.RAGECODE_HOME, { recursive: true });

const agent = await import('../src/agent.js');
const store = await import('../src/store.js');

// a chat with a failed turn: user -> tool call -> tool result -> tool call -> error
const chat = store.newChat('retry-test');
chat.id = 'retrytest1';
const msgs = [
  { role: 'user', text: 'do a 10 step thing' },
  { role: 'assistant', text: '', toolCalls: [{ id: 'c1', name: 'run_command', args: { command: 'step1' } }] },
  { role: 'tool', callId: 'c1', text: 'step1 done' },
  { role: 'assistant', text: '', toolCalls: [{ id: 'c2', name: 'run_command', args: { command: 'step2' } }] },
  { role: 'tool', callId: 'c2', text: 'step2 done' },
  { role: 'error', text: 'NVIDIA: 500 boom' },
];
for (const m of msgs) chat.messages.push(m);
store.saveChat(chat);

agent.retry(chat);
const after = store.getChat(chat.id);
const roles = after.messages.map((m) => m.role);
// step1/step2 work must survive; the trailing error must be gone
if (after.messages.some((m) => m.role === 'error')) throw new Error('retry did not drop the trailing error');
if (!after.messages.some((m) => m.role === 'tool' && m.text === 'step1 done')) throw new Error('retry threw away finished work (step1 lost)');
if (!after.messages.some((m) => m.role === 'user')) throw new Error('retry lost the user message');
if (after.messages.length < 5) throw new Error(`retry truncated the turn: ${after.messages.length} left, expected >= 5`);
agent.stop(chat.id); // kill the live run the retry started; we only assert message effects
await new Promise((r) => setTimeout(r, 250)); // let the run finish failing
// strip the fresh error the failed run appended, as a real user would before pressing again
while (store.getChat(chat.id).messages.at(-1)?.role === 'error') store.getChat(chat.id).messages.pop(), store.saveChat(store.getChat(chat.id));

const before2 = store.getChat(chat.id);
before2.model = { provider: 'nope-does-not-exist', model: 'x' }; // run dies instantly, no network
agent.restartTurn(before2);
await new Promise((r) => setTimeout(r, 200));
agent.stop(chat.id);
await new Promise((r) => setTimeout(r, 200)); // let the runs settle
const after2 = store.getChat(chat.id);
// restartTurn wipes the TURN WORK (tool calls/results gone, ends at the user
// message). A fresh trailing error from the run itself is expected and fine.
if (after2.messages.some((m) => m.role === 'tool')) throw new Error('restartTurn must wipe the turn work');
if (!after2.messages.some((m) => m.role === 'user')) throw new Error('restartTurn must keep the user message');
const lastNonError = [...after2.messages].reverse().find((m) => m.role !== 'error');
if (lastNonError?.role !== 'user') throw new Error('restartTurn must end at the user message, got ' + lastNonError?.role);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('PASS retry_regression (resume keeps work; restart-turn wipes)');
process.exit(0);
