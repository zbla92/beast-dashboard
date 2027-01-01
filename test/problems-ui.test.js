const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-problems.js'), 'utf8');
const secretSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-secret.js'), 'utf8');
const textOf = n => n == null || n === false ? '' : typeof n !== 'object' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : n.kids.map(textOf).join('');
const findAll = (n, pred, out = []) => {
  if (Array.isArray(n)) for (const x of n) findAll(x, pred, out);
  else if (n && typeof n === 'object') { if (pred(n)) out.push(n); findAll(n.kids, pred, out); }
  return out;
};
const el = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids, disabled: false, value: '', remove() { this.removed = true; }, replaceChildren(...k) { this.kids = k; }, addEventListener() {}, focus() {} });
const boot = (problems, over = {}) => {
  const calls = [];
  const painted = [];
  const ctx = {
    FEAT: { inbox: { close() {} } },
    S: { problems },
    h: el,
    ico: () => null,
    ago: () => '2m',
    claudeOf: name => (name === 'claude-a' ? { label: 'Shop' } : null),
    toast() {},
    mdLite: t => t,
    $: () => ({ classList: { add() {}, remove() {} }, replaceChildren() {} }),
    api: async (ep, body) => { calls.push(ep); bodies.push(body); return { ok: true }; },
    paintRequests: name => painted.push(name),
    ...over,
  };
  const bodies = [];
  vm.createContext(ctx);
  vm.runInContext(secretSrc, ctx);
  vm.runInContext(src, ctx);
  return { problems: ctx.FEAT.problems, calls, bodies, painted, state: ctx.S };
};
const report = { id: 'p1', at: 1, session: 'claude-a', cwd: '/p', kind: 'missing-file', text: 'no .env here', seen: false };
const HEADER = '[unattended run] started 2026-04-09 14:05, budget 60 min, finish by 2026-04-09 15:05 (local time)';
const NOTE = [HEADER, 'Nobody is watching this run.', 'If something is broken, report it with bd-report "<what is wrong>" and carry on with what you can.'].join('\n');

test('a problem card shows the chat, the kind, the time and the text', () => {
  const { problems } = boot([report]);
  const text = textOf(problems.card(report));
  assert.ok(text.includes('Shop') && text.includes('missing file') && text.includes('2m') && text.includes('no .env here'));
});

test('a repeated report shows how many times it came', () => {
  const { problems } = boot([report]);
  assert.ok(textOf(problems.card({ ...report, count: 7 })).includes('7 times'));
  assert.ok(!textOf(problems.card(report)).includes('times'));
});

test('a chat gets one request per unseen report of its own, oldest first, and seen ones leave', async () => {
  const { problems, painted, state } = boot([{ ...report, id: 'p2', at: 5 }, report, { ...report, id: 'p3', session: 'claude-b' }]);
  assert.deepStrictEqual(problems.requests('claude-a').map(r => [r.id, r.at]), [['p:p2', 5], ['p:p1', 1]]);
  assert.strictEqual(problems.count(), 3);
  const card = problems.requests('claude-a')[1].card();
  await findAll(card, n => n.tag === 'button' && textOf(n) === 'Seen')[0].attrs.onclick();
  assert.deepStrictEqual(state.problems.map(r => r.id), ['p2', 'p3']);
  assert.deepStrictEqual(painted, ['claude-a']);
});

test('Seen posts to the seen route', async () => {
  const { problems, calls } = boot([report]);
  const card = problems.card(report);
  await findAll(card, n => n.tag === 'button' && textOf(n) === 'Seen')[0].attrs.onclick();
  assert.deepStrictEqual(calls, ['problem/p1/seen']);
});

const LOGIN = { id: 'p2', at: 1, session: 'claude-a', cwd: '/p', kind: 'login', text: 'browser needs a login: login needed on example.com', seen: false, login: { bot: 'browser', site: 'example.com', user: 'EXAMPLE_COM_USER', password: 'EXAMPLE_COM_PASSWORD' } };
const KEY = { id: 'p4', at: 1, session: 'claude-a', cwd: '/p', kind: 'credential', text: 'browser needs API_KEY: for the list', seen: false, access: { bot: 'browser', name: 'API_KEY' } };
const button = (card, label) => findAll(card, n => n.tag === 'button' && textOf(n) === label)[0];
const input = card => { const all = findAll(card, n => n.tag === 'input'); assert.strictEqual(all.length, 1); return all[0]; };

test('a login card asks for one thing at a time and saves both under the names it was given', async () => {
  const { problems, calls, bodies } = boot([LOGIN]);
  let closed = 0;
  const card = problems.card(LOGIN, () => closed++);
  assert.ok(textOf(card).includes('browser needs a login') && textOf(card).includes('Username for example.com'));
  assert.strictEqual(input(card).attrs.type, 'text');
  await button(card, 'Next').attrs.onclick();
  assert.ok(textOf(card).includes('Username for example.com'));
  input(card).value = ' me@example.com ';
  await button(card, 'Next').attrs.onclick();
  assert.ok(textOf(card).includes('Password for example.com'));
  const pass = input(card);
  assert.strictEqual(pass.attrs.type, 'password');
  await button(card, 'Save').attrs.onclick();
  assert.deepStrictEqual(calls, []);
  pass.value = 'pw-dummy';
  await button(card, 'Save').attrs.onclick();
  assert.deepStrictEqual(calls, ['problem/p2/save']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(bodies[0])), { values: { EXAMPLE_COM_USER: 'me@example.com', EXAMPLE_COM_PASSWORD: 'pw-dummy' } });
  assert.strictEqual(pass.value, '');
  assert.strictEqual(closed, 1);
});

test('Back returns to the username that was typed', async () => {
  const card = boot([LOGIN]).problems.card(LOGIN);
  input(card).value = 'me';
  await button(card, 'Next').attrs.onclick();
  button(card, 'Back').attrs.onclick();
  assert.strictEqual(input(card).value, 'me');
});

test('a key card has one field, the name is filled in and the card says why', async () => {
  const { problems, calls, bodies } = boot([KEY]);
  const card = problems.card(KEY);
  const text = textOf(card);
  assert.ok(text.includes('browser needs API_KEY') && text.includes('for the list') && text.includes('Only the browser bot gets it'));
  assert.ok(!button(card, 'Log in') && !button(card, 'Log in by hand'));
  input(card).value = ' key dummy ';
  await button(card, 'Save').attrs.onclick();
  assert.deepStrictEqual([calls, JSON.parse(JSON.stringify(bodies))], [['problem/p4/save'], [{ values: { API_KEY: ' key dummy ' } }]]);
});

test('a refused save keeps the card and empties the field, an answered card closes', async () => {
  for (const [status, closes] of [[500, 0], [409, 0], [404, 1]]) {
    let closed = 0;
    const { problems } = boot([KEY], { api: async () => { throw Object.assign(new Error('no'), { status }); } });
    const card = problems.card(KEY, () => closed++);
    const field = input(card);
    field.value = 'dummy';
    await button(card, 'Save').attrs.onclick();
    assert.deepStrictEqual([closed, field.value], [closes, '']);
  }
});

test('a login card without a site has no field, only the browser button, and then I am logged in', async () => {
  const card0 = { ...LOGIN, id: 'p3', login: { bot: 'browser', site: null } };
  const { problems, calls } = boot([card0]);
  const card = problems.card(card0);
  assert.strictEqual(findAll(card, n => n.tag === 'input').length, 0);
  await button(card, 'Log in').attrs.onclick();
  assert.strictEqual(button(card, "I'm logged in").hidden, false);
  await button(card, "I'm logged in").attrs.onclick();
  assert.deepStrictEqual(calls, ['browser-view', 'problem/p3/logged-in']);
});

test('Not now closes a card without an answer', async () => {
  const { problems, calls } = boot([KEY]);
  await button(problems.card(KEY), 'Not now').attrs.onclick();
  assert.deepStrictEqual(calls, ['problem/p4/seen']);
});

test('a chat that only waits for access says so in its header', () => {
  assert.strictEqual(textOf(boot([KEY, LOGIN]).problems.chatBar('claude-a')), 'Needs access');
  assert.strictEqual(textOf(boot([KEY, report]).problems.chatBar('claude-a')), '2 problems');
});

test('a chat with an unseen report gets a marker in its header, other chats get none', () => {
  const { problems } = boot([report, { ...report, id: 'p2' }]);
  assert.ok(textOf(problems.chatBar('claude-a')).includes('2 problems'));
  assert.strictEqual(problems.chatBar('claude-b'), null);
});

test('the unattended note is split at the first blank line and the user text stays whole', () => {
  const { problems } = boot([]);
  const s = problems.split(NOTE + '\n\nfix the build\n\nthen deploy');
  assert.strictEqual(s.minutes, 60);
  assert.strictEqual(s.note, NOTE);
  assert.strictEqual(s.rest, 'fix the build\n\nthen deploy');
  assert.strictEqual(problems.split('[unattended run] soon'), null);
  assert.strictEqual(problems.split('fix the build'), null);
});

test('a message with the note folds it into one line and shows the rest', () => {
  const { problems } = boot([]);
  const body = problems.userBody(NOTE + '\n\nfix the build');
  const summary = findAll(body, n => n.tag === 'summary')[0];
  assert.strictEqual(textOf(summary), 'Unattended run · 60 min budget');
  assert.strictEqual(findAll(body, n => n.tag === 'details').length, 1);
  assert.strictEqual(findAll(body, n => n.attrs.html)[0].attrs.html.trim(), 'fix the build');
  assert.strictEqual(problems.userBody('fix the build'), null);
});

test('recall and previews skip the note, also when it was flattened to one line', () => {
  const { problems } = boot([]);
  assert.strictEqual(problems.bodyOf(NOTE + '\n\nfix the build'), 'fix the build');
  assert.strictEqual(problems.bodyOf('fix the build'), 'fix the build');
  assert.strictEqual(problems.bodyOf(NOTE + '\n\n'), '');
  const flat = NOTE.replace(/\n/g, ' ');
  assert.strictEqual(problems.previewOf(flat + ' fix the build'), 'fix the build');
  assert.strictEqual(problems.previewOf(flat), 'Unattended run · 60 min budget');
  assert.strictEqual(problems.previewOf('fix the build'), 'fix the build');
});
