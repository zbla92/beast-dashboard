const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-pair.js'), 'utf8');
const textOf = n => n == null ? '' : typeof n !== 'object' ? String(n) : n.textContent || n.kids.map(textOf).join('');
const findAll = (n, pred, out = []) => {
  if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids) findAll(k, pred, out); }
  return out;
};
const settle = async () => { for (let i = 0; i < 20; i++) await null; };
const NOW = 1.7e12;
const phone = { id: 'p1', label: 'iPhone · app', kind: 'app', addedAt: NOW, seenAt: NOW, push: true };
const laptop = { id: 'l1', label: 'Mac · Chrome', kind: 'web', addedAt: NOW, seenAt: NOW, push: false };
const caller = { who: 'curl', ip: '100.64.0.9', count: 3, last: NOW };

const boot = ({ answers = {}, sub = null, yes = true } = {}) => {
  const calls = [], shown = [], asked = [], toasts = [], timers = [], done = { reloads: 0, cleared: 0 };
  const store = Object.defineProperty({ 'bd.draft.a': 'half a message', 'bd.theme': 'x' }, 'removeItem', { value: k => { delete store[k]; } });
  const el = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter(k => k != null), value: '', disabled: false, textContent: '', focus() { done.focused = this; }, select() {}, remove() { shown.splice(shown.indexOf(this), 1); },
    after(...els) { shown.splice(shown.indexOf(this) + 1, 0, ...els); }, querySelector(sel) { return findAll(this, n => (n.attrs.class || '').split(' ').includes(sel.slice(1)))[0]; } });
  const answer = ep => { const a = answers[ep]; if (a instanceof Error) throw a; return typeof a === 'function' ? a() : a; };
  const ctx = {
    FEAT: {}, h: el, console, Date, localStorage: store, navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU) Safari/604' },
    document: { hidden: false, body: { append: n => shown.push(n) }, addEventListener: (type, f) => { if (type === 'visibilitychange') done.look = f; } },
    fetch: async (url, opt) => { const ep = url.replace('/api/', ''); calls.push([ep, opt?.body && JSON.parse(opt.body)]); const a = answers[ep]; return { ok: !(a instanceof Error), statusText: 'Bad', json: async () => a instanceof Error ? { error: a.message } : a || {} }; },
    api: async (ep, body) => { calls.push([ep, body]); return answer(ep); },
    pushStatus: async () => sub, clearDevice: async () => { done.cleared++; },
    toast: (m, kind) => toasts.push([m, kind]), confirm: m => { asked.push(m); return yes; },
    setTimeout: (f, ms) => timers.push({ f, ms }), location: { reload: () => { done.reloads++; } },
  };
  vm.runInNewContext(src, ctx);
  const row = (label, hint, control, cls) => el('div', { class: 'sr ' + (cls || '') }, el('b', null, label), el('small', { class: 'sr-h' }, hint), control);
  const open = async () => { shown.push(...ctx.FEAT.pair.rows(row)); await settle(); return shown; };
  return { store, pair: ctx.FEAT.pair, calls, shown, asked, toasts, timers, done, open, answers, look: async () => { done.look(); await settle(); } };
};
const plain = x => JSON.parse(JSON.stringify(x));
const button = (nodes, label) => nodes.flatMap(n => findAll(n, k => k.tag === 'button' && textOf(k) === label))[0];
const devices = over => ({ mode: 'warn', me: 'l1', devices: [laptop, phone], callers: [caller], loosePush: 0, ...over });

test('a refused page asks for a code once, and forgets what it had saved', async () => {
  const p = boot({ answers: { pair: { ok: true } }, sub: { toJSON: () => ({ endpoint: 'e' }) } });
  p.pair.refused(); p.pair.refused();
  assert.deepStrictEqual([p.shown.length, p.done.cleared, p.store], [1, 1, { 'bd.theme': 'x' }]);
  assert.ok(textOf(p.shown[0]).includes('bin/bd-pair'));
  const [form] = findAll(p.shown[0], n => n.tag === 'form'), [input] = findAll(form, n => n.tag === 'input');
  const submit = () => form.attrs.onsubmit({ preventDefault() {} });
  submit();
  assert.deepStrictEqual(p.calls, [], 'an empty code is not sent');
  input.value = 'ABCD-2345'; submit(); submit(); await settle();
  assert.deepStrictEqual(plain(p.calls.map(c => c[0])), ['pair', 'push-subscribe'], 'one try, and push follows the new device');
  assert.deepStrictEqual(plain(p.calls[0][1]), { code: 'ABCD-2345', label: 'iPhone · Safari', kind: 'web' });
  assert.strictEqual(p.done.reloads, 1);
});

test('a wrong code is said on the card and can be tried again', async () => {
  const p = boot({ answers: { pair: new Error('Wrong or expired code') } });
  p.pair.refused();
  const [form] = findAll(p.shown[0], n => n.tag === 'form'), [input] = findAll(form, n => n.tag === 'input');
  input.value = 'x'; form.attrs.onsubmit({ preventDefault() {} }); await settle();
  assert.ok(textOf(p.shown[0]).includes('Wrong or expired code'));
  assert.strictEqual(button(p.shown, 'Pair').disabled, false);
  assert.strictEqual(p.done.reloads, 0);
});

test('a lost live connection asks only when this device is the one refused', async () => {
  for (const [answer, asks] of [[{ mode: 'on', paired: false }, 1], [{ mode: 'on', paired: true }, 0], [{ mode: 'warn', paired: false }, 0], [new Error('down'), 0]]) {
    const p = boot({ answers: { pair: answer } });
    await p.pair.liveDown(); await p.pair.liveDown();
    assert.deepStrictEqual([p.shown.length, p.calls.length], [asks, 1]);
  }
});

test('Settings lists the devices and the callers, and marks this device', async () => {
  const p = boot({ answers: { 'pair/devices': devices() } });
  const text = (await p.open()).map(textOf);
  assert.strictEqual(text.length, 6);
  assert.ok(text[1].includes('Mac · Chrome · this device') && text[2].includes('gets notifications'));
  assert.ok(text[3].includes('Pair another device') && text[4].includes('Turn on'));
  assert.ok(text[5].includes('Not paired: curl') && text[5].includes('100.64.0.9 · 3 calls'));
});

test('without a paired device only the code field is offered', async () => {
  const p = boot({ answers: { 'pair/devices': devices({ mode: 'off', me: null, devices: [], callers: [] }) } });
  const text = (await p.open()).map(textOf);
  assert.deepStrictEqual([text.length, button(p.shown, 'Turn on')], [2, undefined]);
  assert.ok(text[0].includes('every device that reaches this dashboard gets in') && text[1].includes('Pair this device'));
});

test('refusing says first what stops working, and no leaves it', async () => {
  const p = boot({ answers: { 'pair/devices': devices({ loosePush: 2 }) }, yes: false });
  await p.open();
  await button(p.shown, 'Turn on').attrs.onclick(); await settle();
  assert.ok(p.asked[0].includes('curl (100.64.0.9)') && p.asked[0].includes('notifications on 2 devices that are not paired'));
  assert.ok(!p.calls.some(c => c[0] === 'pair/require'));
  const q = boot({ answers: { 'pair/devices': devices(), 'pair/require': {} } });
  await q.open();
  await button(q.shown, 'Turn on').attrs.onclick(); await settle();
  assert.deepStrictEqual(plain(q.calls.filter(c => c[0] === 'pair/require')), [['pair/require', { on: true }]]);
});

test('removing asks first; removing this device reloads the page', async () => {
  const p = boot({ answers: { 'pair/devices': devices(), 'pair/remove': {} } });
  await p.open();
  await findAll(p.shown[2], n => n.tag === 'button')[0].attrs.onclick(); await settle();
  assert.deepStrictEqual([plain(p.calls.filter(c => c[0] === 'pair/remove')), p.done.reloads], [[['pair/remove', { id: 'p1' }]], 0]);
  await findAll(p.shown[1], n => n.tag === 'button')[0].attrs.onclick(); await settle();
  assert.strictEqual(p.done.reloads, 1);
});

test('removing says that the device still gets in while nothing is refused', async () => {
  for (const [mode, says] of [['warn', 'It still gets in'], ['on', 'It has to pair again']]) {
    const p = boot({ answers: { 'pair/devices': devices({ mode }) }, yes: false });
    await p.open();
    await findAll(p.shown[2], n => n.tag === 'button')[0].attrs.onclick(); await settle();
    assert.ok(p.asked[0].includes(says), p.asked[0]);
  }
});

test('a second tab opens by itself once the first one is paired', async () => {
  const p = boot({ answers: { pair: { mode: 'on', paired: false } } });
  p.pair.refused();
  await p.look(); assert.strictEqual(p.done.reloads, 0);
  p.answers.pair = { mode: 'on', paired: true };
  await p.look(); assert.strictEqual(p.done.reloads, 1);
});

test('a shown code leaves the screen when it no longer works', async () => {
  const p = boot({ answers: { 'pair/devices': devices(), 'pair/code': () => ({ code: 'ABCD-2345', expiresAt: Date.now() + 300e3 }) } });
  await p.open();
  await button(p.shown, 'Show a code').attrs.onclick(); await settle();
  const [out] = p.shown.flatMap(n => findAll(n, k => (k.attrs.class || '') === 'pr-shown'));
  assert.strictEqual(out.textContent, 'ABCD-2345');
  assert.ok(p.timers[0].ms > 299e3 && p.timers[0].ms <= 300e3);
  p.timers[0].f();
  assert.strictEqual(out.textContent, '');
});
