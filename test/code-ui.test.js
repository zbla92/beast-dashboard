const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-code.js'), 'utf8');
const fnSource = name => {
  const start = src.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n  }\n', start) + 4);
};
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const sandbox = {
  plural: (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`,
  esc,
  hlLines: (text, lang) => text.split('\n').map(l => (lang ? `<b>${esc(l)}</b>` : esc(l))),
  MARK_MAX: 500,
  MARK_SHARE: 0.7,
};
vm.runInNewContext(['parseDiff', 'highlight', 'smartAction', 'markRange', 'markPair', 'sharedEnds'].map(fnSource).join('\n'), sandbox);
const { parseDiff, highlight, smartAction, markRange } = sandbox;

const DIFF = '@@ -1,2 +1,2 @@\n ctx line\n-old <line>\n+new line';

test('a diff of a file with no known language still shows its text', () => {
  const p = parseDiff(DIFF);
  highlight(p, null);
  const rows = p.hunks[0].rows;
  assert.strictEqual(rows[0].html, 'ctx line');
  assert.strictEqual(rows[1].html, 'old &lt;line>');
  assert.strictEqual(rows[2].html, 'new line');
});

test('a diff is highlighted once per language and again when the language changes', () => {
  const p = parseDiff(DIFF);
  highlight(p, 'js');
  assert.strictEqual(p.hunks[0].rows[2].html, '<b>new line</b>');
  p.hunks[0].rows[2].html = 'kept';
  highlight(p, 'js');
  assert.strictEqual(p.hunks[0].rows[2].html, 'kept');
  highlight(p, null);
  assert.strictEqual(p.hunks[0].rows[2].html, 'new line');
});

test('a text range is marked in highlighted html, counting entities as one character and tags as none', () => {
  assert.strictEqual(markRange('abcdef', 2, 4), 'ab<mark class="cvw">cd</mark>ef');
  assert.strictEqual(markRange('a&lt;b&amp;c', 1, 4), 'a<mark class="cvw">&lt;b&amp;</mark>c');
  assert.strictEqual(markRange('<i>ab</i>cd', 1, 3), '<i>a<mark class="cvw">b</mark></i><mark class="cvw">c</mark>d');
  assert.strictEqual(markRange('a<i>b</i>', 0, 2), '<mark class="cvw">a</mark><i><mark class="cvw">b</mark></i>');
  assert.strictEqual(markRange('<b><i>xy</i>z</b>', 1, 3), '<b><i>x<mark class="cvw">y</mark></i><mark class="cvw">z</mark></b>');
});

test('marking an empty range or one past the end leaves the html as it was', () => {
  assert.strictEqual(markRange('a<i>b</i>', 1, 1), 'a<i>b</i>');
  assert.strictEqual(markRange('a<i>b</i>', 5, 9), 'a<i>b</i>');
  assert.strictEqual(markRange('<i>ab</i>', 0, 99), '<i><mark class="cvw">ab</mark></i>');
});

test('a paired changed line marks only the words between its shared start and end', () => {
  const p = parseDiff('@@ -1,1 +1,1 @@\n-const count = 10; // a\n+const total = 10; // a');
  highlight(p, null);
  const [del, add] = p.hunks[0].rows;
  assert.strictEqual(del.html, 'const <mark class="cvw">count</mark> = 10; // a');
  assert.strictEqual(add.html, 'const <mark class="cvw">total</mark> = 10; // a');
});

test('a pure insertion marks only the added side', () => {
  const p = parseDiff('@@ -1,1 +1,1 @@\n-foo(a)\n+foo(a, b)');
  highlight(p, null);
  const [del, add] = p.hunks[0].rows;
  assert.strictEqual(del.html, 'foo(a)');
  assert.strictEqual(add.html, 'foo(a<mark class="cvw">, b</mark>)');
});

test('lines that are not a one-to-one pair, are too long, or mostly differ get no marks', () => {
  const marked = text => { const p = parseDiff(text); highlight(p, null); return p.hunks[0].rows.some(r => r.html.includes('<mark')); };
  assert.strictEqual(marked('@@ -1,2 +1,1 @@\n-a x b\n-c x d\n+a y b'), false);
  assert.strictEqual(marked('@@ -1,1 +1,1 @@\n-hello\n+world'), false);
  assert.strictEqual(marked('@@ -1,1 +1,1 @@\n-' + 'a'.repeat(501) + 'x\n+' + 'a'.repeat(501) + 'y'), false);
  assert.strictEqual(marked('@@ -1,1 +1,1 @@\n-' + 'a'.repeat(499) + 'x\n+' + 'a'.repeat(499) + 'y'), true);
});

test('a hunk header keeps its old and new start lines and the function context', () => {
  const p = parseDiff('@@ -10,2 +12,3 @@ function run() {\n ctx');
  assert.deepStrictEqual([p.hunks[0].o, p.hunks[0].n, p.hunks[0].ctx], [10, 12, 'function run() {']);
});

const branch = { branch: 'x', upstream: 'origin/x', ahead: 0, behind: 0, detached: false };

test('the main button never commits on a detached HEAD', () => {
  const r = { ...branch, detached: true, upstream: null };
  for (const n of [{ staged: 2, changes: 0 }, { staged: 0, changes: 2 }, { staged: 0, changes: 0 }]) {
    const a = smartAction(r, { conflicts: 0, ...n }, 'message');
    assert.strictEqual(a.off, true);
    assert.match(a.label, /Detached HEAD/);
  }
});

test('the main button follows conflicts, staged, changes, then the branch state', () => {
  const act = (r, n, msg = 'm') => smartAction({ ...branch, ...r }, { conflicts: 0, staged: 0, changes: 0, ...n }, msg);
  assert.match(act({}, { conflicts: 1, staged: 1 }).label, /Resolve 1 conflict/);
  assert.strictEqual(act({}, { staged: 1 }).run, 'commit');
  assert.strictEqual(act({}, { changes: 3 }).run, 'commitAll');
  assert.strictEqual(act({}, { staged: 1 }, '').off, true);
  assert.strictEqual(act({ upstream: null }, {}).run, 'push');
  assert.strictEqual(act({ ahead: 1 }, {}).run, 'push');
  assert.strictEqual(act({ behind: 1 }, {}).run, 'pull');
  assert.strictEqual(act({ ahead: 1, behind: 1 }, {}).off, true);
  assert.strictEqual(act({}, {}).off, true);
});

test('an empty diff says why there is nothing to show', () => {
  const { emptyReason } = vm.runInNewContext(fnSource('emptyReason') + '({ emptyReason })', {});
  assert.match(emptyReason({ meta: ['rename from a'] }), /Renamed/);
  assert.match(emptyReason({ meta: ['old mode 100644'] }), /mode changed/);
  assert.match(emptyReason({ meta: ['Binary files differ'] }), /Binary/);
  assert.match(emptyReason({ meta: [] }), /No text changes/);
});

test('every code view uses the shared line renderer', () => {
  for (const f of ['app.js', 'f-code.js', 'f-checkpoints.js', 'f-preview.js', 'f-worktrees.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8'), /fcode|tdiff2|chdiff|renderDiff/, f);
  }
});

const editSandbox = { DIFF_CELLS: 4000000, DIFF_CONTEXT: 3 };
vm.runInNewContext(['fuzzyScore', 'sharedEnds', 'changedLines', 'lineOps', 'diffHunks'].map(fnSource).join('\n') + '\nObject.assign(globalThis, { fuzzyScore, changedLines, diffHunks });', editSandbox);
const { fuzzyScore, changedLines, diffHunks } = editSandbox;
const plain = v => JSON.parse(JSON.stringify(v));

test('quick open matches letters in order and ranks file names and boundaries first', () => {
  assert.strictEqual(fuzzyScore('xyz', 'lib/files.js'), -1);
  assert.ok(fuzzyScore('fcode', 'public/f-code.js') > 0);
  assert.ok(fuzzyScore('files', 'lib/files.js') > fuzzyScore('files', 'docs/guide/profiles-and-more.md'));
  assert.ok(fuzzyScore('app', 'public/app.js') > fuzzyScore('app', 'public/f-preview-app-extra.js'));
});

test('changed lines are the 1-based new lines between the shared head and tail', () => {
  assert.deepStrictEqual(plain([...changedLines('a\nb\nc', 'a\nX\nY\nc')]), [2, 3]);
  assert.deepStrictEqual(plain([...changedLines('a\nb', 'a\nb')]), []);
  assert.deepStrictEqual(plain([...changedLines('a', 'a\nb')]), [2]);
});

test('the conflict compare lists changed lines with a few lines of context', () => {
  const from = Array.from({ length: 20 }, (_, i) => 'line ' + (i + 1)).join('\n');
  const to = from.replace('line 10', 'ten');
  const hunks = plain(diffHunks(from, to));
  assert.strictEqual(hunks.length, 1);
  assert.deepStrictEqual(hunks[0].lines, [' line 7', ' line 8', ' line 9', '-line 10', '+ten', ' line 11', ' line 12', ' line 13']);
  assert.strictEqual(hunks[0].o, 7);
  assert.strictEqual(hunks[0].n, 7);
  assert.deepStrictEqual(plain(diffHunks('same', 'same')), []);
});

test('discard keeps the repo it asked about', () => {
  const discard = src.slice(src.indexOf('async function discard(f)'), src.indexOf('function hotFile()'));
  assert.ok(discard.indexOf('const id = C.root') < discard.indexOf('await confirmBox'));
  assert.match(discard, /rowOp\(id, f, 'changes'/);
  assert.doesNotMatch(discard.slice(discard.indexOf('await confirmBox')), /C\.root/);
});

test('a kept new-file draft is saved as a create, never against a base time', () => {
  const edit = src.slice(src.indexOf('function editView()'), src.indexOf('async function save(force)'));
  assert.match(edit, /if \(kept && kept\.isNew\) content\.isNew = true;/);
});

test('the side panel code lives in f-peek.js, not in the Code view', () => {
  for (const name of ['paintPanel', 'toggleWs', 'termBar', 'openDiff', 'openAbs', 'cvpanel', 'MAX_KEPT', 'closeSheet']) assert.ok(!src.includes(name), name);
});

test('every diff section carries the file it shows', () => {
  assert.match(fnSource('diffEl'), /class: 'cvd-sec', 'data-rel': name/);
});

const constSource = name => {
  const start = src.indexOf(`  const ${name} = `);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n', start));
};
const rowSandbox = { esc, plural: sandbox.plural, PREF: { wrapLines: null } };
vm.runInNewContext(['gut', 'uniNo', 'uniRow', 'sideRow', 'endsOf', 'gapAt', 'wrapOn'].map(constSource).concat(['pairRows', 'gapRow', 'diffHtml'].map(fnSource)).join('\n') + '\nObject.assign(globalThis, { diffHtml, wrapOn });', rowSandbox);
const { diffHtml, wrapOn } = rowSandbox;
const lineDiff = () => {
  const p = parseDiff('@@ -4,3 +4,3 @@\n ctx\n-old\n+new\n tail');
  highlight(p, null);
  return p;
};
const count = (html, re) => (html.match(re) || []).length;

test('lines wrap by default and only an explicit choice turns it off', () => {
  assert.strictEqual(wrapOn(), true);
  rowSandbox.PREF.wrapLines = false;
  assert.strictEqual(wrapOn(), false);
  rowSandbox.PREF.wrapLines = null;
});

test('a unified diff shows one number per row: the new number, or the old one for a deleted row', () => {
  const html = diffHtml(lineDiff(), false, true);
  assert.deepStrictEqual([...html.matchAll(/data-n="(\d*)"/g)].map(m => m[1]), ['4', '5', '5', '6']);
  assert.strictEqual(count(html, /class="cvl /g), 5);
  assert.strictEqual(count(html, /class="cvn /g), 4);
});

test('with wrap off the gutter is a sibling of the scrolling code column, never inside it', () => {
  const html = diffHtml(lineDiff(), false, false);
  const code = html.slice(html.indexOf('<div class="cvx">'));
  assert.ok(html.startsWith('<div class="cvg">'));
  assert.strictEqual(count(html, /class="cvn /g), 5);
  assert.doesNotMatch(code, /cvn/);
  assert.strictEqual(count(code, /class="cvl /g), 5);
});

test('a split diff without wrap gets a gutter and a code column for each side', () => {
  const html = diffHtml(lineDiff(), true, false);
  assert.strictEqual(count(html, /class="cvg"/g), 2);
  assert.strictEqual(count(html, /class="cvx"/g), 2);
  assert.doesNotMatch(html.replace(/<div class="cvg">.*?<\/div>/g, ''), /cvn/);
});

test('a split diff with wrap numbers each side on its own row', () => {
  const html = diffHtml(lineDiff(), true, true);
  assert.match(html, /^<div class="cvd-grid">/);
  assert.deepStrictEqual([...html.matchAll(/data-n="(\d+)"/g)].map(m => m[1]), ['4', '4', '5', '5', '6', '6']);
});

test('the gap before a hunk reads as a count of unchanged lines, clickable only when it can expand', () => {
  const p = lineDiff();
  assert.match(diffHtml(p, false, true), /class="cvl hunk" data-i="0"><span class="cvc">⋯ 3 unchanged lines<\/span>/);
  p.expand = () => {};
  assert.match(diffHtml(p, false, true), /class="cvl hunk gap" data-i="0"/);
});

test('a hunk at the top of the file has no gap bar, and one after the last shows once the file length is known', () => {
  const p = parseDiff('@@ -1,2 +1,2 @@ fn()\n-a\n+b\n c');
  highlight(p, null);
  assert.strictEqual(count(diffHtml(p, false, true), /cvl hunk/g), 1);
  assert.doesNotMatch(diffHtml(p, false, true), /unchanged/);
  p.total = 10;
  assert.match(diffHtml(p, false, true), /⋯ 8 unchanged lines<\/span><\/div>$/);
});
