'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const longchat = require('../lib/longchat');
const shared = require('../public/shared-chat');

const memory = () => {
  let data = {};
  longchat.init({ store: { get: () => data, update: patch => { data = { ...data, ...patch }; } } });
  return () => data.longDismissed;
};
const chat = (more = {}) => ({ mode: 'chat', sessionId: 's1', ...more });

test('a chat is long from three compactions, never in a terminal, a side chat or a bot', () => {
  memory();
  assert.strictEqual(longchat.of('a', chat(), 2, false), null);
  assert.deepStrictEqual(longchat.of('a', chat(), 3, false), { compacts: 3 });
  assert.strictEqual(longchat.of('a', chat({ mode: 'term' }), 3, false), null);
  assert.strictEqual(longchat.of('a', chat({ side: 'b' }), 3, false), null);
  assert.strictEqual(longchat.of('a', chat(), 3, true), null);
});

test('a dismiss holds for that session only and goes when the chat is gone', () => {
  const saved = memory();
  assert.strictEqual(longchat.dismiss('a b', 's1').ok, false);
  assert.strictEqual(longchat.dismiss('a', null).ok, false);
  assert.strictEqual(longchat.dismiss('a', 's1').ok, true);
  assert.strictEqual(longchat.of('a', chat(), 4, false), null);
  assert.deepStrictEqual(longchat.of('a', chat({ sessionId: 's2' }), 4, false), { compacts: 4 });
  longchat.expire(null);
  longchat.expire(new Set(['a']));
  assert.deepStrictEqual(saved(), { a: 's1' });
  longchat.expire(new Set(['b']));
  assert.deepStrictEqual(saved(), {});
});

const build = ({ claude, state = 'sent', auth = {} }) => {
  const sent = [], calls = [], toasts = [];
  const node = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(Boolean), dataset: {} });
  const box = { dataset: { chat: 'a' }, row: null, querySelector(sel) { return sel.includes('.lc-ban') ? this.row : sc; } };
  const sc = { after: el => { box.row = el; el.remove = () => { box.row = null; }; } };
  const sandbox = {
    SHARED_CHAT: shared, FEAT: {}, PENDING: {}, S: { claude: { auth } },
    h: (tag, attrs, ...kids) => node(tag, attrs, kids), ico: () => null,
    claudeOf: () => claude, toast: m => toasts.push(m), repaintChat() {},
    api: async (p, body) => { calls.push([p, body.session]); },
    document: { querySelectorAll: () => [box] },
  };
  sandbox.FEAT.outbox = {
    add: (name, m) => { const pm = { ...m }; (sandbox.PENDING[name] ||= []).push(pm); return pm; },
    deliver: async (name, pm) => { sent.push(pm.text); if (state === 'refused') sandbox.PENDING[name] = []; return { state, error: 'no' }; },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'f-longchat.js'), 'utf8'), sandbox);
  sandbox.FEAT.longchat.composerShown(box);
  const all = el => [el, ...el.kids.filter(k => k.tag).flatMap(all)];
  const button = cls => all(box.row).find(k => (k.attrs.class || '').includes(cls)).attrs.onclick;
  return { sent, calls, toasts, box, button };
};
const long = { mode: 'chat', sessionId: 's1', long: { compacts: 4 } };
const settled = () => new Promise(setImmediate);

test('Continue fresh sends once on a double tap and dismisses after the server took it', async () => {
  const t = build({ claude: long });
  t.button('lc-ban-go')();
  t.button('lc-ban-go')();
  await settled();
  assert.deepStrictEqual(t.sent, [shared.CONTINUE_FRESH]);
  assert.deepStrictEqual(t.calls, [['claude-long-dismiss', 'a']]);
});

test('a message that was refused or not confirmed leaves the row', async () => {
  for (const state of ['refused', 'lost']) {
    const t = build({ claude: long, state });
    t.button('lc-ban-go')();
    await settled();
    assert.deepStrictEqual(t.calls, []);
    assert.strictEqual(t.toasts.length, state === 'refused' ? 1 : 0);
  }
});

test('no row without the field or while the sign-in row shows', () => {
  assert.strictEqual(build({ claude: { mode: 'chat', sessionId: 's1' } }).box.row, null);
  assert.strictEqual(build({ claude: long, auth: { personal: { needsLogin: true } } }).box.row, null);
});
