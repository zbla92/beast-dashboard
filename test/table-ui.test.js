const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'public');
const src = fs.readFileSync(path.join(pub, 'f-table.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');

function load({ secure = true, write, blob = {} } = {}) {
  const seen = { toasts: [], saved: [], written: [] };
  const ctx = { font: '', scale() {}, fillRect() {}, strokeRect() {}, fillText() {}, measureText: t => ({ width: t.length * 8 }) };
  const sandbox = {
    FEAT: {}, Intl, URL: { createObjectURL: () => 'blob:table', revokeObjectURL() {} }, setTimeout: () => {},
    window: { Intl, isSecureContext: secure, ClipboardItem: write && class { constructor(items) { this.items = items; } } },
    navigator: write ? { clipboard: { write: async items => { seen.written.push(items); await write(); } } } : {},
    document: { documentElement: {}, addEventListener() {}, createElement: () => ({ getContext: () => ctx, toBlob: done => done(blob) }) },
    getComputedStyle: () => ({ getPropertyValue: () => ' #000 ' }),
    toast: message => seen.toasts.push(message), ico: () => null,
    h: (tag, attrs) => ({ ...attrs, click: () => seen.saved.push(attrs.download) }),
  };
  sandbox.ClipboardItem = sandbox.window.ClipboardItem;
  vm.runInNewContext(src, sandbox);
  return { ...sandbox.FEAT.table, seen };
}

const { widthOf, runsOf, textOf, layoutOf, scaleOf } = load();
const plain = value => JSON.parse(JSON.stringify(value));
const cells = rows => rows.map(row => row.map(text => [{ text }]));
const measure = text => text.length * 10;

const txt = text => ({ nodeType: 3, textContent: text });
const el = (tag, attrs, ...childNodes) => ({ nodeType: 1, tagName: tag, childNodes, classList: { contains: name => (attrs.class || '').split(' ').includes(name) }, getAttribute: name => attrs[name] ?? null });

test('display width counts wide characters and emoji as two and combining marks as none', () => {
  assert.strictEqual(widthOf('abc'), 3);
  assert.strictEqual(widthOf('日本'), 4);
  assert.strictEqual(widthOf('✅ ok'), 5);
  assert.strictEqual(widthOf('⚠️'), 2);
  assert.strictEqual(widthOf('👨‍👩‍👧'), 2);
  assert.strictEqual(widthOf('e\u0301'), 1);
  assert.strictEqual(widthOf('a\u200bb'), 2);
});

test('the text form aligns columns with spaces under a dashed rule', () => {
  assert.strictEqual(textOf(cells([['Name', 'Qty', 'Note'], ['apple', '3', ''], ['fig', '12', 'ripe']])),
    'Name   Qty  Note\n-----  ---  ----\napple  3\nfig    12   ripe');
});

test('the text form pads uneven rows and lines up emoji', () => {
  assert.strictEqual(textOf(cells([['A', 'B'], ['✅ done', 'x'], ['no'], ['1', '2', 'extra']])),
    'A        B\n-------  ---  -----\n✅ done  x\nno\n1        2    extra');
});

test('a copied file link keeps its whole path', () => {
  const file = (path, text) => [runsOf(el('TD', {}, el('A', { href: '#', class: 'mpath mlink', 'data-path': path }, txt(text))))];
  assert.deepStrictEqual(textOf([file('/x', 'File'), file('/work/shop/a.ts', 'a.ts'), file('/work/a.ts', '/work/a.ts')]).split('\n').slice(2), ['a.ts (/work/shop/a.ts)', '/work/a.ts']);
});

test('cell text is the visible text, with a link URL only when the text is not the URL', () => {
  const cell = (...nodes) => runsOf(el('TD', {}, ...nodes));
  const rows = [[cell(txt('Item'))], [cell(el('B', {}, txt('bold')), txt(' and '), el('CODE', {}, txt('a<br>b')), txt(' one<br/>two\nthree'))],
    [cell(el('A', { href: 'https://example.com/d' }, el('B', {}, txt('docs'))))], [cell(el('A', { href: 'https://example.com' }, txt('https://example.com')))],
    [cell(el('A', { href: '#', class: 'mpath' }, el('SPAN', { class: 'fi' }, txt('JS')), txt('a.js')), txt(' '), el('IMG', { alt: 'shot' }))]];
  assert.deepStrictEqual(textOf(rows).split('\n').slice(2), ['bold and a<br>b one two three', 'docs (https://example.com/d)', 'https://example.com', 'a.js shot']);
  assert.strictEqual(rows[1][0][0].b, true);
  assert.strictEqual(rows[1][0][2].code, true);
  assert.strictEqual(rows[2][0][0].link, true);
});

test('columns fit their longest line, the header is bold and long cells wrap at the maximum width', () => {
  const bold = [];
  const layout = layoutOf(cells([['Id', 'Text'], ['1', Array(10).fill('abcdefghi').join(' ')]]), (text, run) => { if (run.b) bold.push(text); return measure(text); });
  assert.deepStrictEqual(bold, ['Id', 'Text']);
  assert.deepStrictEqual(plain(layout.widths), [40, 310]);
  assert.deepStrictEqual(plain(layout.heights), [32, 92]);
  assert.strictEqual(layout.width, 40 + 310 + 32);
  assert.strictEqual(layout.height, 32 + 92 + 32);
  assert.ok(layout.cells[1][1].every(line => line.at(-1).text === 'abcdefghi' && line[0].x === 0));
});

test('a word wider than a column breaks, and the URL added for the text form is not drawn', () => {
  const layout = layoutOf([[[{ text: 'x'.repeat(70) }, { text: ' (https://example.com)', url: true }]]], measure);
  assert.deepStrictEqual(plain(layout.cells[0][0].map(line => line.map(p => p.text).join('').length)), [32, 32, 6]);
});

test('the image scale drops to stay inside canvas limits and gives up when it would be unreadable', () => {
  assert.strictEqual(scaleOf(800, 600), 2);
  assert.ok(Math.floor(4000 * scaleOf(4000, 3000)) * Math.floor(3000 * scaleOf(4000, 3000)) <= 16e6);
  assert.strictEqual(scaleOf(20000, 100), 16384 / 20000);
  assert.strictEqual(scaleOf(10000, 10000), 0);
  assert.strictEqual(scaleOf(400, 40000), 0);
});

const tableEl = rows => ({ rows: rows.map(row => ({ cells: row.map(text => el('TD', {}, txt(text))) })) });

test('the image goes to the clipboard when the browser can write one', async () => {
  const { copyImage, seen } = load({ write: async () => {} });
  await copyImage(tableEl([['A'], ['1']]));
  assert.strictEqual(seen.written.length, 1);
  assert.deepStrictEqual(seen.saved, []);
  assert.deepStrictEqual(seen.toasts, ['copied']);
});

test('without image clipboard, on plain http or when refused, the image is saved as a file', async () => {
  for (const options of [{}, { secure: false, write: async () => {} }, { write: async () => { throw new Error('denied'); } }]) {
    const { copyImage, seen } = load(options);
    await copyImage(tableEl([['A'], ['1']]));
    assert.deepStrictEqual(seen.saved, ['table.png']);
    assert.deepStrictEqual(seen.toasts, ['Images cannot be copied here, saved as table.png']);
  }
});

test('a table too large for a canvas says so', async () => {
  const { copyImage, seen } = load({ write: async () => {} });
  await copyImage(tableEl(Array(2000).fill(['row'])));
  assert.deepStrictEqual(seen.toasts, ['This table is too large for an image']);
  assert.strictEqual(seen.written.length, 0);
});

test('a rendered table gets one copy button beside it, outside the scrolling table', () => {
  const md = { SHARED_CHAT: require('../public/shared-chat'), S: {},ico: () => ({ outerHTML: '<i></i>' }), esc: s => s };
  vm.runInNewContext(appSrc.slice(appSrc.indexOf('function chatFilePath('), appSrc.indexOf('// A past conversation from search')) + ';this.mdLite = mdLite;', md);
  const table = '<table class="mtbl"><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>';
  const wrapped = `<div class="mtbl-wrap">${table}<button type="button" class="mtcopy" title="copy table" aria-label="copy table"><i></i></button></div>`;
  assert.strictEqual(md.mdLite('before\n| a |\n|---|\n| 1 |\nafter'), `before${wrapped}after`);
  assert.strictEqual(md.mdLite('| a |\n|---|\n| 1 |'), wrapped);
  assert.strictEqual(md.mdLite('| a |\n|---|\n| 1 |\nbetween\n| a |\n|---|\n| 1 |\n').split('class="mtcopy"').length, 3);
});
