'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const shared = require('../public/shared-chat');

test('the last reply is called that, an older one by the start of its first line', () => {
  const { reask } = shared;
  assert.match(reask('shorter', 'Anything', true), /^About your last reply\. Write it again much shorter/);
  assert.match(reask('simpler', '```\n```\n\n## **The** [plan](http://x) for `max_size`\nmore', false), /^About your earlier reply that begins "The plan for max_size"\. Explain it again in simple words/);
  assert.ok(reask('shorter', '- ' + 'word '.repeat(40), false).includes(`"${'word '.repeat(16).trim()}…"`));
  assert.match(reask('shorter', '---', false), /^About an earlier reply of yours\./);
});

const build = ({ state = 'sent' } = {}) => {
  const sent = [], toasts = [];
  const sandbox = {
    SHARED_CHAT: shared, PENDING: {}, FEAT: { specAsk: { messageText: turn => turn.text } },
    h: (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity) }),
    toast: m => toasts.push(m), repaintChat() {}, setTimeout() {},
  };
  sandbox.FEAT.outbox = {
    add: (name, m) => { const pm = { ...m }; (sandbox.PENDING[name] ||= []).push(pm); return pm; },
    deliver: async (name, pm) => { sent.push(pm.text); if (state === 'refused') sandbox.PENDING[name] = []; return { state, error: 'Failed to fetch' }; },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'f-reask.js'), 'utf8'), sandbox);
  const conv = { children: [] };
  const turn = (role, text) => {
    const classes = new Set(['turn', role]), who = { kids: [], append(el) { this.kids.push(el); } };
    const el = { _turn: { text }, who, parentNode: conv, classList: { contains: c => classes.has(c) }, querySelector: () => who };
    conv.children.push(el);
    return el;
  };
  return { sent, toasts, conv, turn, feat: sandbox.FEAT.reask };
};

test('only a finished assistant reply gets the words and the menu entries', () => {
  const t = build();
  const asked = t.turn('user', 'Question'), answer = t.turn('assistant', 'Answer');
  t.feat.conversation('a', t.conv, null, {});
  t.feat.conversation('a', t.conv, null, {});
  assert.strictEqual(asked.who.kids.length, 0);
  assert.deepStrictEqual(Array.from(answer.who.kids[0].kids, b => b.kids[0]), ['Shorter', 'Simpler']);
  assert.strictEqual(answer.who.kids.length, 1);
  assert.strictEqual(t.feat.messageMenu('a', asked), null);
  assert.deepStrictEqual(Array.from(t.feat.messageMenu('a', answer), i => i.label), ['Shorter', 'Simpler']);
});

test('a double tap sends once and an older reply is named', async () => {
  const t = build();
  const first = t.turn('assistant', 'First answer');
  t.turn('assistant', 'Second answer');
  const [shorter] = t.feat.messageMenu('a', first);
  shorter.onclick();
  shorter.onclick();
  await new Promise(setImmediate);
  assert.deepStrictEqual(t.sent, [shared.reask('shorter', 'First answer', false)]);
});

test('a tap without a connection says so', async () => {
  const t = build({ state: 'refused' });
  t.feat.messageMenu('a', t.turn('assistant', 'Answer'))[1].onclick();
  await new Promise(setImmediate);
  assert.deepStrictEqual(t.toasts, ['Not sent: Failed to fetch']);
});
