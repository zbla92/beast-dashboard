const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { KEYS } = require('../lib/bot-icons');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

const el = tag => {
  const n = { tag, attrs: {}, kids: [], style: { setProperty() {} }, className: '', textContent: '', innerHTML: '', nodeType: 1 };
  n.classList = { list: new Set(), add(c) { this.list.add(c); }, remove(c) { this.list.delete(c); }, contains(c) { return this.list.has(c); } };
  n.setAttribute = (k, v) => { n.attrs[k] = String(v); };
  n.append = (...k) => { n.kids.push(...k); };
  return n;
};

const build = () => {
  const sandbox = { document: { createElementNS: (_, tag) => el(tag), createElement: tag => el(tag) } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('bot-icons.js'), sandbox);
  return sandbox;
};

test('every icon key from the server table has a drawing, in the same order', () => {
  const sb = build();
  assert.deepStrictEqual([...sb.BOT_ICON.keys], KEYS);
  for (const k of KEYS) {
    const s = sb.BOT_ICON.svg(k, 16);
    assert.ok(s.innerHTML.length > 20, k);
    assert.strictEqual(s.attrs.width, '16');
    assert.strictEqual(s.attrs['stroke-width'], '1.6');
    assert.strictEqual(s.attrs.viewBox, '0 0 24 24');
  }
});

test('an unknown key draws the robot', () => {
  const sb = build();
  assert.strictEqual(sb.BOT_ICON.svg('nope', 24).innerHTML, sb.BOT_ICON.svg('robot', 24).innerHTML);
  assert.strictEqual(sb.BOT_ICON.svg(undefined, 24).innerHTML, sb.BOT_ICON.svg('robot', 24).innerHTML);
});

test('a tile draws the key on the bot colour and is labelled with the name', () => {
  const sb = build();
  const t = sb.BOT_ICON.tile({ name: 'db', iconKey: 'database', iconColor: '#84cc16', iconGlyph: null }, 48);
  assert.strictEqual(t.attrs['aria-label'], 'db');
  assert.strictEqual(t.style.width, '48px');
  assert.ok(t.style.background.includes('#84cc16'));
  assert.strictEqual(t.kids.length, 1);
  assert.strictEqual(t.kids[0].innerHTML, sb.BOT_ICON.svg('database', 1).innerHTML);
});

test('a single-character glyph is shown as text and longer text is not', () => {
  const sb = build();
  const g = sb.BOT_ICON.tile({ name: 'writer', iconKey: 'write', iconColor: '#eab308', iconGlyph: '✎' }, 32);
  assert.strictEqual(g.textContent, '✎');
  assert.strictEqual(g.kids.length, 0);
  const long = sb.BOT_ICON.tile({ name: 'writer', iconKey: 'write', iconColor: '#eab308', iconGlyph: 'Ab' }, 32);
  assert.strictEqual(long.kids.length, 1);
});

test('a tile without data still renders the robot on a neutral colour', () => {
  const sb = build();
  const t = sb.BOT_ICON.tile({ name: 'x', iconColor: 'red' }, 32);
  assert.ok(t.style.background.includes('#64748b'));
  assert.strictEqual(t.kids[0].innerHTML, sb.BOT_ICON.svg('robot', 1).innerHTML);
});
