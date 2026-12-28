const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-mac.js'), 'utf8');
const textOf = n => n == null ? '' : typeof n !== 'object' ? String(n) : n.kids.map(textOf).join('');
const findAll = (n, pred, out = []) => {
  if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids) findAll(k, pred, out); }
  return out;
};
const settle = async () => { for (let i = 0; i < 20; i++) await null; };
const CHECKS = [{ id: 'ssh', ok: true, label: 'Connection', text: 'signed in as me' }, { id: 'xcode', ok: false, label: 'Xcode', text: 'Install Xcode' }];

const boot = (answers = {}, yes = true) => {
  const calls = [], shown = [], copied = [], asked = [];
  const el = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter(k => k != null), value: attrs?.value || '', disabled: false, focus() {}, remove() { shown.splice(shown.indexOf(this), 1); },
    get isConnected() { return shown.includes(this); }, replaceChildren(...els) { this.kids = els; } });
  const ctx = {
    FEAT: { preview: { copyText: async t => { copied.push(t); return true; } } }, h: el, ico: () => null, toast() {}, confirm: m => { asked.push(m); return yes; },
    document: { body: { append: n => shown.push(n) }, addEventListener() {}, removeEventListener() {} },
    api: async (ep, body) => { calls.push(body === undefined ? [ep] : [ep, JSON.parse(JSON.stringify(body))]); const a = answers[ep]; if (a instanceof Error) throw a; return a || {}; },
  };
  vm.runInNewContext(src, ctx);
  return { mac: ctx.FEAT.mac, calls, shown, copied, asked, answers, slot: () => el('div') };
};
const row = (label, hint, control) => ({ tag: 'row', attrs: {}, kids: [label, ' ', hint, control] });
const button = (nodes, label) => nodes.flatMap(n => findAll(n, k => k.tag === 'button' && textOf(k) === label))[0];
const press = async b => { b.attrs.onclick({ currentTarget: b }); await settle(); };

test('the offer after an update shows only on a machine that is not a Mac and has none connected', async () => {
  for (const [answer, offered] of [[{ available: true, host: '' }, true], [{ available: true, host: 'me@mac' }, false], [{ available: false, host: '' }, false], [new Error('down'), false]]) {
    const p = boot({ mac: answer }), slot = p.slot();
    await p.mac.offer(slot);
    assert.strictEqual(!!button([slot], 'Connect a Mac'), offered, JSON.stringify(answer));
  }
});

test('the offer opens the same screen as Settings, and goes away once a Mac is connected', async () => {
  const p = boot({ mac: { available: true, host: '' }, 'mac/connect': { ok: true, name: 'My Mac', checks: CHECKS } }), slot = p.slot();
  await p.mac.offer(slot);
  await press(button([slot], 'Connect a Mac'));
  assert.ok(p.mac.panelOpen());
  const [input] = findAll(p.shown[0], n => n.tag === 'input'), [form] = findAll(p.shown[0], n => n.tag === 'form');
  input.value = ' me@mac ';
  p.answers.mac = { available: true, host: 'me@mac' };
  form.attrs.onsubmit({ preventDefault() {} }); form.attrs.onsubmit({ preventDefault() {} }); await settle();
  assert.deepStrictEqual(p.calls.filter(c => c[0] === 'mac/connect'), [['mac/connect', { host: 'me@mac' }]], 'a double press asks once');
  assert.ok(textOf(p.shown[0]).includes('My Mac is connected') && textOf(p.shown[0]).includes('Install Xcode'));
  assert.strictEqual(button([slot], 'Connect a Mac'), undefined);
  await press(button(p.shown, 'Done'));
  assert.ok(!p.mac.panelOpen());
});

test('a Mac that does not know this machine shows the command to paste, and an error can be tried again', async () => {
  const p = boot({ mac: { available: true, host: '' }, 'mac/connect': { ok: false, state: 'key', error: 'It does not know this machine yet.', command: 'echo key' } });
  const rows = p.mac.rows(row); await settle();
  await press(button(rows, 'Connect'));
  const [form] = findAll(p.shown[0], n => n.tag === 'form');
  const submit = async () => { form.attrs.onsubmit({ preventDefault() {} }); await settle(); };
  await submit();
  await press(button(p.shown, 'Copy'));
  assert.deepStrictEqual(p.copied, ['echo key']);
  p.answers['mac/connect'] = new Error('down');
  await submit();
  assert.ok(textOf(p.shown[0]).includes('down'));
  assert.strictEqual(button(p.shown, 'Connect').disabled, false);
});

test('Settings shows the connected Mac; Disconnect asks first', async () => {
  const none = boot({ mac: { available: false, host: '' } }), empty = none.mac.rows(row); await settle();
  assert.strictEqual(textOf(empty[0]), '');
  const no = boot({ mac: { available: true, host: 'me@mac' } }, false), kept = no.mac.rows(row); await settle();
  await press(button(kept, 'Disconnect'));
  assert.deepStrictEqual([no.asked.length, no.calls.length], [1, 1]);
  const p = boot({ mac: { available: true, host: 'me@mac' } }), rows = p.mac.rows(row); await settle();
  p.answers.mac = { available: true, host: '' };
  await press(button(rows, 'Disconnect'));
  assert.deepStrictEqual(p.calls[1], ['mac/disconnect', {}]);
  assert.ok(button(rows, 'Connect'));
});
