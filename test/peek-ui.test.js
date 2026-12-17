const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'public');
const src = fs.readFileSync(path.join(pub, 'f-peek.js'), 'utf8');
const constSource = name => {
  const start = src.indexOf(`  const ${name} = `);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n', start) + 1);
};
const sandbox = { MIN_W: 480, MAX_DEFAULT: 1100, MIN_CHAT: 360, EDITS: ['Edit', 'MultiEdit', 'Write'] };
vm.runInNewContext(['defaultWidth', 'clampWidth', 'insetOf', 'firstScope', 'editCounts', 'cardSig', 'closing', 'pillText'].map(constSource).join('\n') + 'Object.assign(this, { defaultWidth, clampWidth, insetOf, firstScope, editCounts, cardSig, closing, pillText });', sandbox);
const { defaultWidth, clampWidth, insetOf, firstScope, editCounts, cardSig, closing, pillText } = sandbox;

test('the default width leaves 400px for the chat, between 480 and 1100', () => {
  assert.strictEqual(defaultWidth(1000), 600);
  assert.strictEqual(defaultWidth(700), 480);
  assert.strictEqual(defaultWidth(2400), 1100);
});

test('a dragged width stays between the minimum and the room left for a 360px chat', () => {
  assert.strictEqual(clampWidth(200, 1200), 480);
  assert.strictEqual(clampWidth(900, 1200), 840);
  assert.strictEqual(clampWidth(undefined, 1440), 1040);
});

test('the chat inset never takes more than the frame minus 360px', () => {
  assert.strictEqual(insetOf(600, 1200), 600);
  assert.strictEqual(insetOf(1100, 1200), 840);
});

test('the panel opens on the last finished turn when there is one, else on uncommitted changes', () => {
  const items = [{ kind: 'undo', id: 'u', endAt: 5 }, { kind: 'turn', id: 't2', endAt: 9 }, { kind: 'turn', id: 't1', endAt: 4 }];
  assert.deepEqual(firstScope(items, false), { kind: 'turn', id: 't2' });
  assert.deepEqual(firstScope([], false), { kind: 'wip' });
});

test('the panel opens on Now while a turn runs and ignores an open turn when the chat is idle', () => {
  const items = [{ kind: 'turn', id: 't3', endAt: null }, { kind: 'turn', id: 't2', endAt: 9 }];
  assert.deepEqual(firstScope(items, true), { kind: 'turn', id: 't3' });
  assert.deepEqual(firstScope(items, false), { kind: 'turn', id: 't2' });
  assert.deepEqual(firstScope(items.slice(0, 1), false), { kind: 'wip' });
});

test('edit counts per file cover finished edits only', () => {
  const steps = [
    { k: 'tool', name: 'Edit', file: '/r/a.js', done: true }, { k: 'tool', name: 'Write', file: '/r/a.js', done: true }, { k: 'tool', name: 'MultiEdit', file: '/r/b.js', done: true },
    { k: 'tool', name: 'Edit', file: '/r/b.js', done: false }, { k: 'tool', name: 'Read', file: '/r/a.js', done: true }, { k: 'text' },
  ];
  assert.deepEqual([...editCounts(steps)], [['/r/a.js', 2], ['/r/b.js', 1]]);
});

test('a card reloads only when its own edit count or numbers change', () => {
  const e = { id: 't1', endAt: null };
  const before = cardSig(e, { a: 1, d: 1 }, 1);
  assert.strictEqual(cardSig(e, { a: 1, d: 1 }, 1), before);
  assert.notStrictEqual(cardSig(e, { a: 1, d: 1 }, 2), before);
  assert.notStrictEqual(cardSig(e, { a: 2, d: 1 }, 1), before);
  assert.notStrictEqual(cardSig({ id: 't1', endAt: 7 }, { a: 1, d: 1 }, 1), before);
});

test('the follow pill says Following, or counts the edits that landed out of view', () => {
  assert.strictEqual(pillText(true, 3), 'Following');
  assert.strictEqual(pillText(false, 0), 'Follow');
  assert.strictEqual(pillText(false, 2), 'Follow ↓ 2');
});

test('follow turns off on the reader\'s own input and never on a scroll event', () => {
  assert.match(src, /\['wheel', 'touchmove'\]\) R\.scroll\.addEventListener\(type, unfollow/);
  assert.match(src, /pointerdown', ev => \{ if \(ev\.target === R\.scroll\) unfollow/);
  assert.match(src, /USER_KEYS\.includes\(ev\.key\)\) unfollow/);
  assert.match(src, /onclick: \(\) => \{ unfollow\(\); toCard/);
  assert.doesNotMatch(src, /addEventListener\('scroll'/);
});

test('a turn that has ended but is still being snapshotted counts as closing until every repo has its post', () => {
  assert.strictEqual(closing({ endAt: null, repos: [{ post: null }] }), false);
  assert.strictEqual(closing({ endAt: 5, repos: [{ post: 'a' }, { post: null }] }), true);
  assert.strictEqual(closing({ endAt: 5, repos: [{ post: 'a' }] }), false);
});

test('the checkpoints are fetched again after a delay while a turn is closing', () => {
  assert.match(src, /if \(c\.items\.some\(closing\)\) c\.retry = setTimeout\(\(\) => \{ if \(R\.ck === c && panelOn\(\)\) loadCk\(true\); \}, CLOSE_MS\)/);
  assert.match(src, /const shown = live \|\| closing\(e\)/);
  assert.match(src, /\(shown \? N\.lists\.get\(x\.top\) \|\| \[\] : x\.list\)/);
});

test('a failed turn diff list keeps the previous list and a failed transcript leaves the state alone', () => {
  assert.match(src, /lists\[i\]\?\.list \|\| \(N\.id === e\.id && N\.lists\.get\(x\.top\)\) \|\| \[\]/);
  assert.match(src, /catch\(\(\) => null\);\n    if \(!t\) return 0;/);
});

test('closing the panel stops the Now refresh and nothing fetches while it is closed', () => {
  assert.match(src, /if \(!on\) \{ clearTimeout\(R\.now\.timer\);/);
  assert.match(src, /clearTimeout\(N\.timer\);\n    if \(!panelOn\(\)\) return;/);
  assert.match(src, /const \{ sess, scope \} = R;\n    if \(!panelOn\(\)\) return 0;/);
});

test('Now only takes over the scope while the chat is busy', () => {
  assert.match(src, /else if \(R\.auto && isBusy\(claude\(R\.sess\)\)\) Object\.assign/);
});

test('the tool card open button opens the file as a plain path', () => {
  assert.match(src, /openFile\(t\.file\); \}/);
});

test('nothing outside the panel reaches into the old panel API on the Code view', () => {
  const files = fs.readdirSync(pub).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(path.join(pub, f), 'utf8')).join('\n');
  assert.doesNotMatch(files, /FEAT\.code\??\.(peek|openDiff|openFile|closeSheet|filesOn|toChat|showFiles|sheetOpen)\b/);
});
