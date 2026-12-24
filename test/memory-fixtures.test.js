const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { classifyUser, splitShell } = require('../lib/transcript');

const DIR = path.join(__dirname, 'fixtures', 'memory');
const SHELL_MAX = 4000, TEXT_MAX = 64000;

const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text' && b.text).map(b => b.text).join('\n') : '');
const cut = (s, n) => (Buffer.byteLength(s) > n ? Buffer.from(s).subarray(0, n).toString('utf8').replace(/�+$/, '') : s);

function messagesOf(o) {
  if (o.isSidechain || o.isMeta || o.isCompactSummary) return [];
  if (o.type === 'assistant') { const text = textOf(o.message?.content); return text.trim() ? [{ role: 'assistant', text }] : []; }
  let content = o.message?.content, src = o;
  if (o.type === 'attachment') {
    const a = o.attachment;
    if (a?.type !== 'queued_command' || !(a.origin?.kind === 'human' || (!a.origin && a.commandMode === 'prompt'))) return [];
    content = a.prompt; src = { origin: { kind: 'human' } };
  } else if (o.type !== 'user') return [];
  const { shells, text } = splitShell(content);
  const out = shells.map(s => ({ role: 'shell', text: `$ ${s.cmd}\n${s.out}`.trim() }));
  const k = classifyUser(src, text);
  if (k.kind === 'prompt') out.push({ role: 'user', text: k.text });
  if (k.kind === 'event' && k.status !== 'interrupted') out.push({ role: 'event', text: k.text });
  if (k.kind === 'shell') out.push({ role: 'shell', text: `$ ${k.text}` });
  if (k.kind === 'shell-out' && k.text) out.push({ role: 'shell', text: k.text });
  return out;
}

function read(file) {
  const r = { title: null, cwd: null, messages: [] };
  const lines = fs.readFileSync(file, 'utf8').split('\n').slice(0, -1);
  for (const line of lines) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (!o || typeof o !== 'object') continue;
    if (o.type === 'ai-title') { r.title = o.aiTitle; continue; }
    if (o.cwd && !r.cwd) r.cwd = o.cwd;
    for (const m of messagesOf(o)) r.messages.push({ role: m.role, uuid: o.uuid, ts: Date.parse(o.timestamp), text: cut(m.text, m.role === 'shell' ? SHELL_MAX : TEXT_MAX).replace(/\p{Surrogate}/gu, '�') });
  }
  return r;
}

const names = fs.readdirSync(DIR).filter(f => f.endsWith('.jsonl')).sort();
if (process.env.BD_WRITE_EXPECTED) fs.writeFileSync(path.join(DIR, 'expected.json'), JSON.stringify(Object.fromEntries(names.map(f => [f, read(path.join(DIR, f))])), null, 1) + '\n');
const expected = JSON.parse(fs.readFileSync(path.join(DIR, 'expected.json'), 'utf8'));

for (const f of names) test(`${f} gives the messages the dashboard's own reader sees`, () => assert.deepStrictEqual(read(path.join(DIR, f)), expected[f]));

test('every fixture has its expected messages', () => assert.deepStrictEqual(Object.keys(expected).sort(), names));
