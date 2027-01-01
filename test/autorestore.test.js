'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-restore-'));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
fs.writeFileSync(path.join(tmp, 'claude-sessions.json'), JSON.stringify({ 'claude-chat-a': { tmux: 'claude-chat-a', mode: 'chat', cwd: tmp, state: 'working' } }));
const claude = require('../lib/claude');
const { create, cutOff, PROMPT } = require('../lib/autorestore');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function setup(chats = []) {
  const clock = { at: 1e12 }, due = create({ restorable: () => chats, now: () => clock.at });
  return { clock, chats, names: n => due(n).list.map(r => r.tmux), due };
}

test('the first look after a start brings back what is gone, as long as the dashboard remembers it', () => {
  const s = setup([{ tmux: 'claude-a', gone: 1e12 - 1000 }, { tmux: 'claude-old', gone: 1e12 - claude.GONE_TTL }]);
  assert.deepStrictEqual(s.names(0), ['claude-a']);
  assert.deepStrictEqual(s.names(1), []);
});

test('chats that all vanish at once while the dashboard runs come back, after a second look', () => {
  const s = setup();
  s.names(2);
  s.chats.push({ tmux: 'claude-a', gone: s.clock.at }, { tmux: 'claude-b', gone: s.clock.at });
  assert.deepStrictEqual(s.due(0), { list: [], wait: 5000 });
  s.clock.at += 5000;
  assert.deepStrictEqual(s.names(0), ['claude-a', 'claude-b']);
});

test('one ended chat among running ones, and a list that was empty for a moment, bring nothing back', () => {
  const s = setup();
  s.names(2);
  s.chats.push({ tmux: 'claude-a', gone: s.clock.at });
  assert.deepStrictEqual(s.names(1), []);
  s.names(0);
  s.clock.at += 1000;
  s.names(1);
  s.clock.at += 20000;
  assert.deepStrictEqual(s.due(0), { list: [], wait: 5000 });
});

test('chats gone long before are left alone, and a chat that keeps dying is not restarted in a loop', () => {
  const s = setup([{ tmux: 'claude-before', gone: 1e12 - 3600e3 }]);
  s.names(1);
  s.chats.push({ tmux: 'claude-a', gone: s.clock.at });
  s.names(0);
  s.clock.at += 5000;
  assert.deepStrictEqual(s.names(0), ['claude-a']);
  s.clock.at += 5000;
  s.names(1);
  s.chats[1].gone = s.clock.at;
  s.names(0);
  s.clock.at += 5000;
  assert.deepStrictEqual(s.names(0), []);
});

test('a turn is noted while it runs and forgotten when it ends, is interrupted or asks something', () => {
  const at = () => claude.get('claude-chat-a').midTurn || null, note = (state, now, f) => claude.noteTurn('claude-chat-a', { state, pending: [], ...f }, now);
  note('working', 1000e3); assert.strictEqual(at(), 1000e3);
  note('working', 1030e3); assert.strictEqual(at(), 1000e3);
  note('working', 1060e3); assert.strictEqual(at(), 1060e3);
  note('exited', 1061e3); note('starting', 1062e3); note('idle', 1063e3, { stale: true }); claude.noteTurn('claude-chat-a', null);
  assert.strictEqual(at(), 1060e3);
  note('working', 1064e3, { pending: [{ rid: '1' }] }); assert.strictEqual(at(), null);
  note('working', 1065e3); note('idle', 1066e3); assert.strictEqual(at(), null);
});

test('only a chat cut in a recent turn goes on by itself, and not twice in a row', () => {
  const now = 1e12, rec = f => ({ mode: 'chat', state: 'working', midTurn: now - 60e3, lastPrompt: 'fix the tests', ...f });
  assert.strictEqual(cutOff(rec(), now), true);
  for (const f of [{ midTurn: null }, { midTurn: now - 7 * 3600e3 }, { state: 'limit' }, { state: 'error' }, { mode: 'term' }, { lastPrompt: PROMPT.slice(0, 199) + '…' }]) assert.strictEqual(cutOff(rec(f), now), false, JSON.stringify(f));
  assert.strictEqual(cutOff(null, now), false);
});
