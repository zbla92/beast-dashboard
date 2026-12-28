const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-secret.js'), 'utf8');
const textOf = n => n == null || n === false ? '' : typeof n !== 'object' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : n.kids.map(textOf).join('');
const findAll = (n, pred, out = []) => {
  if (Array.isArray(n)) for (const x of n) findAll(x, pred, out);
  else if (n && typeof n === 'object') { if (pred(n)) out.push(n); findAll(n.kids, pred, out); }
  return out;
};
const el = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids, value: '', type: attrs?.type, disabled: false, textContent: '', classList: { add() {}, remove() {} }, addEventListener() {}, focus() {} });
const boot = (secrets, answer = async () => ({ ok: true })) => {
  const calls = [], painted = [], timers = [], toasts = [], went = [];
  const ctx = {
    FEAT: {}, S: { secrets }, h: el, ico: () => null,
    requestHead: (icon, text) => el('div', { class: 'who rq-h' }, text),
    toast: (m, kind) => toasts.push({ m, kind }),
    api: async (ep, body) => { calls.push({ ep, value: body?.value }); return answer(ep); },
    paintRequests: name => painted.push(name),
    setTimeout: (f, ms) => timers.push({ f, ms }),
    closeDrawer: () => went.push('close'),
    openTerm: name => went.push(name),
  };
  vm.runInNewContext(src, ctx);
  return { secret: ctx.FEAT.secret, calls, painted, timers, toasts, went, state: ctx.S };
};
const chat = { closest: () => null };
const drawer = { closest: sel => sel === '#drawer' ? {} : null };
const card = { id: 'abc', kind: 'secret', session: 'claude-a', name: 'STRIPE_KEY', file: '/p/.env', note: 'for tests', command: null, cwd: null, at: 5 };
const sudo = { id: 'def', kind: 'sudo', session: 'claude-b', name: null, file: null, note: null, command: 'apt-get install jq', cwd: '/p', at: 6 };
const gone = status => async () => { throw Object.assign(new Error('this request is no longer open'), { status }); };
const shown = (secret, name, box = chat) => secret.requests(name).map(r => r.card(box));
const plain = x => JSON.parse(JSON.stringify(x));
const button = (node, label) => findAll(node, n => n.tag === 'button' && textOf(n) === label)[0];

test('a secret card says what is asked, why and where it goes, with a masked input', () => {
  const { secret } = boot([card]);
  const [el0] = shown(secret, 'claude-a');
  const text = textOf(el0);
  assert.ok(text.includes('STRIPE_KEY') && text.includes('for tests') && text.includes('/p/.env'));
  const input = findAll(el0, n => n.tag === 'input')[0];
  assert.strictEqual(input.attrs.type, 'password');
  assert.strictEqual(input.attrs.autocomplete, 'new-password');
});

test('a sudo card shows the command and the folder', () => {
  const { secret } = boot([sudo]);
  const text = textOf(shown(secret, 'claude-b')[0]);
  assert.ok(text.includes('apt-get install jq') && text.includes('/p'));
});

test('a delete on the Mac shows the paths and the command with Allow and Decline and no input', async () => {
  const del = { id: 'ghi', kind: 'mac', session: 'claude-c', note: 'old builds', command: 'rm -rf ~/old', cwd: '~/copy', paths: ['~/old', '~/older'], at: 7 };
  for (const [label, op, text] of [['Allow', 'answer', 'allowed'], ['Decline', 'decline', 'declined']]) {
    const { secret, calls } = boot([del]);
    const el0 = shown(secret, 'claude-c')[0];
    for (const part of ['~/older', 'rm -rf ~/old', 'old builds', '~/copy']) assert.ok(textOf(el0).includes(part), part);
    assert.strictEqual(findAll(el0, n => n.tag === 'input').length, 0);
    await button(el0, label).attrs.onclick();
    assert.deepStrictEqual(plain(calls.map(c => c.ep)), [`secret/ghi/${op}`]);
    assert.ok(textOf(shown(secret, 'claude-c')[0]).includes(text));
  }
});

test('bug E2: the chat request list is the only place an ask shows, one entry per ask with its own id and time', () => {
  const { secret } = boot([card, sudo]);
  assert.deepStrictEqual(plain(secret.requests('claude-a').map(r => [r.id, r.at])), [['s:abc', 5]]);
  assert.deepStrictEqual(plain(secret.requests('claude-x')), []);
  assert.deepStrictEqual(Object.keys(secret), ['requests', 'field']);
});

test('bug E3: the session drawer gets a row that points to the chat, never a second input', () => {
  const { secret, went } = boot([card]);
  const [req] = secret.requests('claude-a');
  const row = req.card(drawer);
  assert.strictEqual(findAll(row, n => n.tag === 'input').length, 0);
  assert.ok(textOf(row).includes('STRIPE_KEY') && textOf(row).includes('Waiting for you in the chat'));
  button(row, 'Open chat').attrs.onclick();
  assert.deepStrictEqual(went, ['close', 'claude-a']);
  assert.notStrictEqual(req.card(chat), req.card(chat));
});

test('Save posts the value once, clears the input and repaints the chat with saved and without the value', async () => {
  const { secret, calls, painted } = boot([card]);
  const el0 = shown(secret, 'claude-a')[0];
  const input = findAll(el0, n => n.tag === 'input')[0];
  input.value = 'sk-123';
  const sending = button(el0, 'Save').attrs.onclick();
  assert.strictEqual(input.value, '');
  await sending;
  await button(el0, 'Save').attrs.onclick();
  assert.deepStrictEqual(calls, [{ ep: 'secret/abc/answer', value: 'sk-123' }]);
  assert.deepStrictEqual(painted, ['claude-a']);
  const [req] = secret.requests('claude-a');
  assert.strictEqual(req.sig, 'saved');
  for (const box of [chat, drawer]) {
    const after = req.card(box);
    assert.strictEqual(findAll(after, n => n.tag === 'input').length, 0);
    assert.ok(textOf(after).includes('saved'));
    assert.ok(!JSON.stringify(after).includes('sk-123'));
  }
});

test('Decline posts to the decline route', async () => {
  const { secret, calls } = boot([sudo]);
  await button(shown(secret, 'claude-b')[0], 'Decline').attrs.onclick();
  assert.strictEqual(calls[0].ep, 'secret/def/decline');
  assert.strictEqual(secret.requests('claude-b')[0].sig, 'declined');
});

test('bug E4: an answered card leaves on its own timer, even before the state update and if that update is late', async () => {
  const { secret, painted, timers, state } = boot([card]);
  const el0 = shown(secret, 'claude-a')[0];
  findAll(el0, n => n.tag === 'input')[0].value = 'sk-123';
  await button(el0, 'Save').attrs.onclick();
  assert.deepStrictEqual(timers.map(x => x.ms), [6000]);
  assert.strictEqual(secret.requests('claude-a').length, 1);
  timers[0].f();
  assert.deepStrictEqual(painted, ['claude-a', 'claude-a']);
  assert.deepStrictEqual(plain(secret.requests('claude-a')), []);
  state.secrets = [];
  assert.deepStrictEqual(plain(secret.requests('claude-a')), []);
});

test('bug E4: a card answered here stays with its status after the state update without it', async () => {
  const { secret, state } = boot([card]);
  const el0 = shown(secret, 'claude-a')[0];
  findAll(el0, n => n.tag === 'input')[0].value = 'sk-123';
  await button(el0, 'Save').attrs.onclick();
  state.secrets = [];
  assert.deepStrictEqual(plain(secret.requests('claude-a').map(r => [r.id, r.sig])), [['s:abc', 'saved']]);
});

for (const status of [404, 409]) {
  test(`bug E5: a ${status} on answer says it was answered on another device and leaves after 2 s, without an error`, async () => {
    const { secret, timers, toasts } = boot([card], gone(status));
    const el0 = shown(secret, 'claude-a')[0];
    findAll(el0, n => n.tag === 'input')[0].value = 'sk-123';
    await button(el0, 'Save').attrs.onclick();
    assert.deepStrictEqual(toasts, []);
    const [req] = secret.requests('claude-a');
    assert.strictEqual(req.sig, 'Answered on another device');
    assert.ok(textOf(req.card(chat)).includes('Answered on another device'));
    assert.deepStrictEqual(timers.map(x => x.ms), [2000]);
    timers[0].f();
    assert.deepStrictEqual(plain(secret.requests('claude-a')), []);
  });
}

test('bug E5: after a restart the new ask replaces the stale card', () => {
  const { secret, state } = boot([card]);
  assert.deepStrictEqual(plain(secret.requests('claude-a').map(r => r.id)), ['s:abc']);
  state.secrets = [{ ...card, id: 'xyz' }];
  assert.deepStrictEqual(plain(secret.requests('claude-a').map(r => r.id)), ['s:xyz']);
});

test('any other failure keeps the card open with a toast that holds no value', async () => {
  const { secret, toasts } = boot([card], async () => { throw Object.assign(new Error('could not write /p/.env (EACCES)'), { status: 500 }); });
  const el0 = shown(secret, 'claude-a')[0];
  findAll(el0, n => n.tag === 'input')[0].value = 'sk-123';
  await button(el0, 'Save').attrs.onclick();
  assert.deepStrictEqual(toasts, [{ m: 'could not write /p/.env (EACCES)', kind: 'err' }]);
  assert.strictEqual(secret.requests('claude-a')[0].sig, '');
  assert.strictEqual(button(el0, 'Save').disabled, false);
});
