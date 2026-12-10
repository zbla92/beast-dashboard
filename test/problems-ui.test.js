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
    api: async ep => { calls.push(ep); return { ok: true }; },
  };
  vm.runInNewContext(src, ctx);
  return { problems: ctx.FEAT.problems, calls, opened, state: ctx.S };
};
const report = { id: 'p1', at: 1, session: 'claude-a', cwd: '/p', kind: 'missing-file', text: 'no .env here', seen: false };
const HEADER = '[unattended run] started 2026-04-09 14:05, budget 60 min, finish by 2026-04-09 15:05 (local time)';
const NOTE = [HEADER, 'Nobody is watching this run.', 'If something is broken, report it with bd-report "<what is wrong>" and carry on with what you can.'].join('\n');

test('a problem card shows the chat, the kind, the time and the text', () => {
  const { problems } = boot([report]);
  const [card] = problems.inboxCards();
  const text = textOf(card);
  assert.ok(text.includes('Shop') && text.includes('missing file') && text.includes('2m') && text.includes('no .env here'));
});

test('the inbox gets every unseen report and keeps the same node between updates', () => {
  const { problems, state } = boot([report, { ...report, id: 'p2', session: 'claude-b' }]);
  const first = problems.inboxCards();
  assert.strictEqual(first.length, 2);
  assert.strictEqual(problems.inboxCards()[0], first[0]);
  assert.strictEqual(problems.count(), 2);
  state.problems = [report];
  assert.strictEqual(problems.inboxCards().length, 1);
});

test('Seen posts to the seen route and Open chat opens the chat', async () => {
  const { problems, calls, opened } = boot([report]);
  const [card] = problems.inboxCards();
  await findAll(card, n => n.tag === 'button' && textOf(n) === 'Seen')[0].attrs.onclick();
  assert.deepStrictEqual(calls, ['problem/p1/seen']);
  findAll(card, n => n.tag === 'button' && textOf(n) === 'Open chat')[0].attrs.onclick();
  assert.deepStrictEqual(opened, ['claude-a']);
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
