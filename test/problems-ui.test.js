const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-problems.js'), 'utf8');
const textOf = n => n == null || n === false ? '' : typeof n !== 'object' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : n.kids.map(textOf).join('');
const findAll = (n, pred, out = []) => {
  if (Array.isArray(n)) for (const x of n) findAll(x, pred, out);
  else if (n && typeof n === 'object') { if (pred(n)) out.push(n); findAll(n.kids, pred, out); }
  return out;
};
const el = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids, disabled: false, remove() { this.removed = true; } });
const boot = problems => {
  const calls = [];
  const opened = [];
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
    openTerm: name => opened.push(name),
    api: async (ep, body) => { calls.push(ep); bodies.push(body); return { ok: true }; },
    paintRequests: name => painted.push(name),
  };
  const bodies = [];
  vm.runInNewContext(src, ctx);
  return { problems: ctx.FEAT.problems, calls, bodies, opened, painted, state: ctx.S };
};
const report = { id: 'p1', at: 1, session: 'claude-a', cwd: '/p', kind: 'missing-file', text: 'no .env here', seen: false };
const HEADER = '[unattended run] started 2026-04-09 14:05, budget 60 min, finish by 2026-04-09 15:05 (local time)';
const NOTE = [HEADER, 'Nobody is watching this run.', 'If something is broken, report it with bd-report "<what is wrong>" and carry on with what you can.'].join('\n');

test('a problem card shows the chat, the kind, the time and the text', () => {
  const { problems } = boot([report]);
  const text = textOf(problems.card(report));
  assert.ok(text.includes('Shop') && text.includes('missing file') && text.includes('2m') && text.includes('no .env here'));
});

test('a chat gets one request per unseen report of its own, oldest first, and seen ones leave', async () => {
  const { problems, painted, state } = boot([{ ...report, id: 'p2', at: 5 }, report, { ...report, id: 'p3', session: 'claude-b' }]);
  assert.deepStrictEqual(problems.requests('claude-a').map(r => [r.id, r.at]), [['p:p2', 5], ['p:p1', 1]]);
  assert.strictEqual(problems.count(), 3);
  const card = problems.requests('claude-a')[1].card();
  assert.ok(!textOf(card).includes('Open chat'));
  await findAll(card, n => n.tag === 'button' && textOf(n) === 'Seen')[0].attrs.onclick();
  assert.deepStrictEqual(state.problems.map(r => r.id), ['p2', 'p3']);
  assert.deepStrictEqual(painted, ['claude-a']);
});

test('Seen posts to the seen route and Open chat opens the chat', async () => {
  const { problems, calls, opened } = boot([report]);
  const card = problems.card(report);
  await findAll(card, n => n.tag === 'button' && textOf(n) === 'Seen')[0].attrs.onclick();
  assert.deepStrictEqual(calls, ['problem/p1/seen']);
  findAll(card, n => n.tag === 'button' && textOf(n) === 'Open chat')[0].attrs.onclick();
  assert.deepStrictEqual(opened, ['claude-a']);
});

test('a login card with a site saves the username and password as the bot\'s credentials, marks it seen and tells the chat to call the bot again', async () => {
  const login = { id: 'p2', at: 1, session: 'claude-a', cwd: '/p', kind: 'login', text: 'browser needs a login', seen: false, login: { bot: 'browser', site: 'example.com', user: 'EXAMPLE_COM_USER', password: 'EXAMPLE_COM_PASSWORD' } };
  const { problems, calls, bodies } = boot([login]);
  let closed = 0;
  const card = problems.card(login, () => closed++);
  const who = findAll(card, n => n.tag === 'input' && n.attrs.type !== 'password')[0];
  const pass = findAll(card, n => n.tag === 'input' && n.attrs.type === 'password')[0];
  const save = findAll(card, n => n.tag === 'button' && textOf(n) === 'Save and retry')[0];
  assert.ok(findAll(card, n => n.tag === 'button' && textOf(n) === 'Open its browser').length);
  who.value = ' me@example.com '; pass.value = '';
  await save.onclick();
  assert.deepStrictEqual(calls, []);
  pass.value = 'pw-dummy';
  await save.onclick();
  assert.deepStrictEqual(calls, ['specialist/browser/accesses', 'specialist/browser/accesses', 'problem/p2/seen', 'send']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(bodies.slice(0, 2))), [{ name: 'EXAMPLE_COM_USER', value: 'me@example.com', note: 'example.com login' }, { name: 'EXAMPLE_COM_PASSWORD', value: 'pw-dummy', note: 'example.com password' }]);
  assert.strictEqual(bodies[3].session, 'claude-a');
  assert.ok(!bodies[3].text.includes('pw-dummy') && bodies[3].text.includes('EXAMPLE_COM_PASSWORD'));
  assert.strictEqual(pass.value, '');
  assert.strictEqual(closed, 1);
});

test('a login card without a site has no form, only the browser button', () => {
  const login = { id: 'p3', at: 1, session: 'claude-a', cwd: '/p', kind: 'login', text: 'browser needs a login', seen: false };
  const card = boot([login]).problems.card(login);
  assert.strictEqual(findAll(card, n => n.tag === 'input').length, 0);
  assert.ok(findAll(card, n => n.tag === 'button' && textOf(n) === 'Log in').length);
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
