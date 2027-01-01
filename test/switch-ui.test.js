'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const slice = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const code = slice('async function renderChatPane', 'const tailKey') + slice('const NO_TRANSCRIPT', 'function chatOffline') + app.match(/^const pendingKey = .*$/m)[0];

const boot = () => {
  const painted = [], asked = [], timers = [];
  const pane = {
    dataset: {}, kids: [], classList: { toggle() {} },
    get firstChild() { return this.kids[0] || null; },
    set innerHTML(v) { this.kids = []; },
    append(...k) { this.kids.push(...k); },
    replaceChildren() { this.kids = []; },
  };
  const TERM = { active: 'a', open: true, chatN: 40, chatEv: {} };
  const ctx = {
    TERM, PENDING: {}, MY_VER: 'v', window: {}, FEAT: { openat: { arrive: (pane, opening) => opening, arrived() {} } },
    $: () => pane, chatMode: () => true, liveStream() {}, liveWanted: () => null, claudeOf: () => ({}), stateKey: () => '', queuedKey: () => '', liveKey: () => '', tailKey: () => '',
    chatSelected: () => false, chatOffline() {}, updateFailed() {}, document: { body: { classList: { contains: () => false } } },
    h: (tag, at, text) => text,
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    api: url => new Promise(done => asked.push({ url, done })),
    renderConversation: (box, name, t) => { painted.push([name, t.sig]); box.dataset.chat = name; box.kids = ['turns of ' + name]; },
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const open = name => { TERM.active = name; return ctx.renderChatPane(); };
  const answer = async (i, sig) => { asked[i].done({ ver: sig, sig, total: 1, turns: [] }); await new Promise(r => setImmediate(r)); };
  return { ctx, pane, painted, asked, timers, open, answer };
};

test('a chat already in memory is painted in the same task as the switch', async () => {
  const t = boot();
  t.open('a'); await t.answer(0, 'a1');
  t.open('b'); await t.answer(1, 'b1');
  t.painted.length = 0;
  t.open('a');
  assert.deepStrictEqual(t.painted, [['a', 'a1']]);
  await t.answer(2, 'a2');
  assert.deepStrictEqual(t.painted, [['a', 'a1'], ['a', 'a2']]);
});

test('a chat not in memory shows nothing of the old one, and loading only after a delay', () => {
  const t = boot();
  t.open('a');
  assert.deepStrictEqual(t.pane.kids, []);
  assert.strictEqual(t.timers[0].ms, 150);
  t.timers[0].fn();
  assert.deepStrictEqual(t.pane.kids, ['loading…']);
});

test('switching while the other chat is still loading asks at once, and its late answer is not shown', async () => {
  const t = boot();
  t.open('a');
  t.open('b');
  assert.strictEqual(t.asked.length, 2);
  await t.answer(0, 'a1');
  assert.deepStrictEqual(t.painted, []);
  t.timers[0].fn();
  assert.deepStrictEqual(t.pane.kids, []);
});

test('only the last ten transcripts stay in memory', async () => {
  const t = boot();
  const fetch = async name => { const p = t.ctx.fetchTranscript(name, 40); await t.answer(t.asked.length - 1, name); await p; };
  for (let i = 0; i <= 10; i++) await fetch('c' + i);
  t.ctx.fetchTranscript('c0', 40);
  t.ctx.fetchTranscript('c1', 40);
  assert.doesNotMatch(t.asked.at(-2).url, /&v=/);
  assert.match(t.asked.at(-1).url, /&v=c1$/);
});
