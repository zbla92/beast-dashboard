'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FEAT = {};
const chips = [];
const sessions = {};
const S = { claude: { schedule: [] } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'f-cache.js'), 'utf8'), { FEAT, S, claudeOf: n => sessions[n] || null, isCodexChat: cl => !!cl && cl.account === 'cx', isBusy: cl => !!cl && ['working', 'background', 'permission'].includes(cl.state), document: { querySelectorAll: sel => sel.includes('.ccache') ? chips : [] } });
const { view, ahead } = FEAT.cache;
const plain = v => JSON.parse(JSON.stringify(v));

test('no cache information shows nothing', () => {
  for (const cl of [null, {}, { cache: null }]) assert.deepStrictEqual(plain(view(cl)), { text: '', cls: 'ccache', title: '', offer: false });
});

test('warm shows minutes and warns near the end', () => {
  assert.strictEqual(view({ cache: { cold: false, min: 38 } }).text, '38m');
  assert.strictEqual(view({ cache: { cold: false, min: 38 } }).cls, 'ccache');
  assert.strictEqual(view({ cache: { cold: false, min: 5 } }).cls, 'ccache ccache-warn');
  assert.strictEqual(view({ cache: { cold: false, min: 38 } }).offer, false);
});

test('the offer appears only on a cold chat with at least 100k of context', () => {
  const cold = (used, mode) => ({ mode, cache: { cold: true }, ctx: { used } });
  assert.strictEqual(view(cold(100000, 'chat')).offer, true);
  assert.strictEqual(view(cold(99999, 'chat')).offer, false);
  assert.strictEqual(view(cold(150000, 'terminal')).offer, false);
  assert.strictEqual(view({ mode: 'chat', cache: { cold: true }, ctx: null }).offer, false);
  assert.strictEqual(view({ ...cold(150000, 'chat'), account: 'cx' }).offer, false);
  assert.strictEqual(view(cold(150000, 'chat')).cls, 'ccache ccache-warn');
  assert.strictEqual(view(cold(150000, 'terminal')).cls, 'ccache ccache-warn');
  assert.strictEqual(view(cold(99999, 'chat')).cls, 'ccache');
});

test('the countdown changes the chip in place and writes only what differs', () => {
  const writes = [];
  const chip = new Proxy({ textContent: '', className: 'ccache', title: '', parentElement: { dataset: { s: 'a' } } }, { set(o, k, v) { writes.push(k); o[k] = v; return true; } });
  chips.push(chip);
  sessions.a = { cache: { cold: false, min: 38 } };
  FEAT.cache.onState();
  assert.strictEqual(chip.textContent, '38m');
  assert.deepStrictEqual(writes.sort(), ['textContent', 'title']);
  writes.length = 0;
  FEAT.cache.onState();
  assert.deepStrictEqual(writes, []);
  sessions.a = { state: 'working', cache: null };
  FEAT.cache.onState();
  assert.strictEqual(chip.textContent, '');
  chips.length = 0;
});

const coldChat = extra => ({ mode: 'chat', state: 'needs-you', cache: { cold: true }, ctx: { used: 180000 }, usage: { cacheAt: 1 }, ...extra });
const before = (typed, busy) => plain(ahead('c', typed, busy));

test('a message to a cold chat goes behind a compact', () => {
  sessions.c = coldChat();
  assert.deepStrictEqual(before('hello'), ['/compact']);
  assert.deepStrictEqual(before('/home/me/shot.png what is this'), ['/compact']);
});

test('nothing compacts for a command, a busy chat, a question or a permission', () => {
  sessions.c = coldChat();
  for (const typed of ['/model', '/compact', '/plan:start now', '! ls']) assert.strictEqual(before(typed), null, typed);
  assert.strictEqual(before('hello', true), null);
  for (const state of ['working', 'background', 'permission']) { sessions.c = coldChat({ state }); assert.strictEqual(before('yes'), null, state); }
  for (const extra of [{ cache: { cold: false, min: 3 } }, { ctx: { used: 5000 } }, { account: 'cx' }]) { sessions.c = coldChat(extra); assert.strictEqual(before('hello'), null); }
});

test('a message typed while the compact is still ahead queues behind it and asks for no second compact', () => {
  sessions.c = coldChat({ state: 'working', cache: null });
  S.claude.schedule = [{ session: 'c', state: 'waiting', prompts: ['/compact', 'first'] }];
  assert.deepStrictEqual(before('second', true), []);
  assert.strictEqual(before('/model', true), null);
  for (const job of [{ session: 'other', state: 'waiting', prompts: ['/compact', 'x'] }, { session: 'c', state: 'sent', prompts: ['/compact', 'x'] }]) { S.claude.schedule = [job]; assert.strictEqual(before('second', true), null); }
  S.claude.schedule = [];
});

test('a chat that is a specialist call never compacts before a message', () => {
  sessions.c = coldChat();
  FEAT.specialists = { callOf: n => n === 'c' ? { runId: 'r' } : null };
  assert.strictEqual(before('hello'), null);
  delete FEAT.specialists;
});
