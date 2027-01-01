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
  const calls = [], shown = [], opened = [], closed = [], drafts = [], asked = [];
  const el = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter(k => k != null), value: attrs?.value || '', disabled: false, focus() {}, remove() { shown.splice(shown.indexOf(this), 1); },
    get isConnected() { return shown.includes(this); }, replaceChildren(...els) { this.kids = els; } });
  const ctx = {
    FEAT: {}, savedAcct: () => 'work', $: () => ({ classList: { add: c => closed.push(c) } }), saveDraft: (...a) => drafts.push(a), openTerm: name => opened.push(name), h: el, ico: () => null, toast() {}, confirmBox: async ({ title, text }) => { asked.push(title + ' ' + text); return yes; },
    document: { body: { append: n => shown.push(n) }, addEventListener() {}, removeEventListener() {} },
    api: async (ep, body) => { calls.push(body === undefined ? [ep] : [ep, JSON.parse(JSON.stringify(body))]); const a = answers[ep]; if (a instanceof Error) throw a; return a || {}; },
  };
  vm.runInNewContext(src, ctx);
  return { mac: ctx.FEAT.mac, calls, shown, opened, closed, drafts, asked, answers, slot: () => el('div') };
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

test('the offer explains what the agent does, and one press starts it in a new chat', async () => {
  const p = boot({ mac: { available: true, host: '' }, 'mac/ask': { ok: true, name: 'claude-chat-1', sent: true, prompt: 'go' } }), slot = p.slot();
  await p.mac.offer(slot);
  await press(button([slot], 'Connect a Mac'));
  assert.ok(p.mac.panelOpen());
  assert.strictEqual(findAll(p.shown[0], n => n.tag === 'input').length, 0);
  assert.match(textOf(p.shown[0]), /finds your Mac.*signs in.*checks what is there.*tells you if everything is set up/);
  const go = button(p.shown, 'Start the agent');
  go.attrs.onclick(); go.attrs.onclick(); await settle();
  assert.deepStrictEqual(p.calls.filter(c => c[0] === 'mac/ask'), [['mac/ask', { account: 'work' }]], 'a double press starts one');
  assert.deepStrictEqual([p.opened, p.closed, p.drafts, p.mac.panelOpen()], [['claude-chat-1'], ['hidden'], [], false]);
});

test('a chat that did not get the message keeps it as a draft, and a failed start can be tried again', async () => {
  const p = boot({ mac: { available: true, host: '' }, 'mac/ask': new Error('no login') });
  const rows = p.mac.rows(row); await settle();
  await press(button(rows, 'Connect'));
  await press(button(p.shown, 'Start the agent'));
  assert.ok(textOf(p.shown[0]).includes('no login'));
  p.answers['mac/ask'] = { ok: true, name: 'claude-chat-1', sent: false, prompt: 'go' };
  await press(button(p.shown, 'Start the agent'));
  assert.deepStrictEqual([p.opened, p.drafts], [['claude-chat-1'], [['claude-chat-1', 'go']]]);
});

test('Test shows the checks, and offers the agent when something is missing', async () => {
  const p = boot({ mac: { available: true, host: 'me@mac' }, 'mac/connect': { ok: true, name: 'My Mac', checks: CHECKS } });
  const rows = p.mac.rows(row); await settle();
  await press(button(rows, 'Test'));
  assert.deepStrictEqual(p.calls.filter(c => c[0] === 'mac/connect'), [['mac/connect', { host: 'me@mac' }]]);
  assert.ok(textOf(p.shown[0]).includes('My Mac is connected') && textOf(p.shown[0]).includes('Install Xcode'));
  assert.ok(button(p.shown, 'Let an agent fix it'));
  p.shown[0].attrs.onclick({ target: p.shown[0] });
  p.answers['mac/connect'] = { ok: true, name: 'My Mac', checks: CHECKS.slice(0, 1) };
  await press(button(rows, 'Test'));
  assert.strictEqual(button(p.shown, 'Let an agent fix it'), undefined);
  await press(button(p.shown, 'Done'));
  assert.ok(!p.mac.panelOpen());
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
