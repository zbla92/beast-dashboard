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
const boot = secrets => {
  const calls = [];
  const ctx = { FEAT: {}, S: { secrets }, h: el, ico: () => null, claudeOf: () => null, toast() {}, api: async (ep, body) => { calls.push({ ep, value: body?.value }); return { ok: true }; } };
  vm.runInNewContext(src, ctx);
  return { secret: ctx.FEAT.secret, calls, state: ctx.S };
};
const card = { id: 'abc', kind: 'secret', session: 'claude-a', name: 'STRIPE_KEY', file: '/p/.env', note: 'for tests', command: null, cwd: null };
const sudo = { id: 'def', kind: 'sudo', session: 'claude-b', name: null, file: null, note: null, command: 'apt-get install jq', cwd: '/p' };

test('a secret card says what is asked, why and where it goes, with a masked input', () => {
  const { secret } = boot([card]);
  const [el0] = secret.convTail('claude-a');
  const text = textOf(el0);
  assert.ok(text.includes('STRIPE_KEY') && text.includes('for tests') && text.includes('/p/.env'));
  const input = findAll(el0, n => n.tag === 'input')[0];
  assert.strictEqual(input.attrs.type, 'password');
  assert.strictEqual(input.attrs.autocomplete, 'new-password');
});

test('a sudo card shows the command and the folder', () => {
  const { secret } = boot([sudo]);
  const text = textOf(secret.convTail('claude-b')[0]);
  assert.ok(text.includes('apt-get install jq') && text.includes('/p'));
});

test('a chat only gets its own cards, the inbox gets all of them', () => {
  const { secret } = boot([card, sudo]);
  assert.strictEqual(secret.convTail('claude-a').length, 1);
  assert.strictEqual(secret.convTail('claude-x').length, 0);
  assert.strictEqual(secret.inboxCards().length, 2);
  assert.strictEqual(secret.count(), 2);
});

test('the same node comes back while the card is pending, so typing survives a refresh', () => {
  const { secret } = boot([card]);
  assert.strictEqual(secret.convTail('claude-a')[0], secret.convTail('claude-a')[0]);
});

test('Save posts the value once, clears the input and shows saved without it', async () => {
  const { secret, calls } = boot([card]);
  const el0 = secret.convTail('claude-a')[0];
  const input = findAll(el0, n => n.tag === 'input')[0];
  const save = findAll(el0, n => n.tag === 'button' && textOf(n) === 'Save')[0];
  input.value = 'sk-123';
  const sending = save.attrs.onclick();
  assert.strictEqual(input.value, '');
  await sending;
  assert.deepStrictEqual(calls, [{ ep: 'secret/abc/answer', value: 'sk-123' }]);
  const status = findAll(el0, n => n.attrs.class === 'scstatus hidden')[0];
  assert.strictEqual(status.textContent, 'saved');
  await save.attrs.onclick();
  assert.strictEqual(calls.length, 1);
});

test('Decline posts to the decline route', async () => {
  const { secret, calls } = boot([sudo]);
  const decline = findAll(secret.convTail('claude-b')[0], n => n.tag === 'button' && textOf(n) === 'Decline')[0];
  await decline.attrs.onclick();
  assert.strictEqual(calls[0].ep, 'secret/def/decline');
});

test('the status stays on the card after the state update without it arrives', async () => {
  const { secret, state } = boot([card]);
  const el0 = secret.convTail('claude-a')[0];
  const save = findAll(el0, n => n.tag === 'button' && textOf(n) === 'Save')[0];
  findAll(el0, n => n.tag === 'input')[0].value = 'sk-123';
  state.secrets = [];
  await save.attrs.onclick();
  assert.strictEqual(secret.convTail('claude-a')[0], el0);
  assert.strictEqual(secret.count(), 0);
  const status = findAll(el0, n => n.attrs.class === 'scstatus hidden')[0];
  assert.strictEqual(status.textContent, 'saved');
  assert.ok(!JSON.stringify(el0.kids).includes('sk-123'));
});
