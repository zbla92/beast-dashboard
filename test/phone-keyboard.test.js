const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const src = appSrc.slice(appSrc.indexOf('const KB_MIN_HEIGHT'), appSrc.indexOf('function syncKeyboard'));
const ctx = vm.createContext({});
vm.runInContext(src + ';this.keyboardUp = keyboardUp;this.nextKb = nextKb;', ctx);
const { keyboardUp, nextKb } = ctx;

test('the keyboard counts as up only while typing in the chat and the view shrank a lot', () => {
  assert.strictEqual(keyboardUp(844, 470, true), true);
  assert.strictEqual(keyboardUp(844, 470, false), false);
  assert.strictEqual(keyboardUp(844, 844, true), false);
});

test('a browser address bar sliding away is not a keyboard', () => {
  assert.strictEqual(keyboardUp(844, 760, true), false);
});

test('the full height is kept while typing, so the keyboard shows as a difference', () => {
  assert.strictEqual(nextKb({ base: 844, width: 390 }, 470, 390, true).base, 844);
  assert.strictEqual(nextKb({ base: 800, width: 390 }, 844, 390, true).base, 844);
});

test('with nothing focused the current height becomes the new full height', () => {
  assert.strictEqual(nextKb({ base: 844, width: 390 }, 420, 390, false).base, 420);
});

test('rotating starts over from the new height, even with the composer focused', () => {
  assert.strictEqual(nextKb({ base: 844, width: 390 }, 390, 844, true).base, 390);
  assert.strictEqual(keyboardUp(nextKb({ base: 844, width: 390 }, 390, 844, true).base, 390, true), false);
});

test('rounding from zoom does not count as rotating', () => {
  assert.strictEqual(nextKb({ base: 844, width: 390 }, 470, 391, true).base, 844);
});

test('a text field only takes the finger when it has text left to scroll that way', () => {
  const c = vm.createContext({});
  vm.runInContext(appSrc.match(/const cannotScroll = .*/)[0] + ';this.cannotScroll = cannotScroll;', c);
  const field = scrollTop => ({ scrollHeight: 400, clientHeight: 250, scrollTop });
  assert.strictEqual(c.cannotScroll({ scrollHeight: 48, clientHeight: 48, scrollTop: 0 }, 20), true);
  assert.strictEqual(c.cannotScroll(field(0), 20), true);
  assert.strictEqual(c.cannotScroll(field(0), -20), false);
  assert.strictEqual(c.cannotScroll(field(150), -20), true);
  assert.strictEqual(c.cannotScroll(field(60), 20), false);
});

const kbSrc = appSrc.slice(appSrc.indexOf('const VV ='), appSrc.indexOf('function fitTermPanel'));
const bootKeyboard = saved => {
  const store = { 'bd.kbHeight': JSON.stringify(saved) }, classes = new Set();
  const vv = { height: 874, width: 402, scale: 1, offsetTop: 0 };
  const field = { matches: () => true, closest: () => field };
  const c = vm.createContext({
    window: { visualViewport: vv, matchMedia: () => ({ matches: true }) }, TERM: { open: true }, now: 1000,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    document: { activeElement: null, body: { classList: { contains: n => classes.has(n), toggle: (n, on) => { on ? classes.add(n) : classes.delete(n); } } } },
  });
  vm.runInContext('Date.now = () => now;' + kbSrc + ';Object.assign(this, { KB, viewport, syncKeyboard, expectKeyboard });', c);
  const step = () => { const v = c.viewport(); c.syncKeyboard(v.height); return v; };
  step();
  return { c, vv, field, step, open: () => classes.has('kb-open'), saved: () => JSON.parse(store['bd.kbHeight']) };
};

test('the room for the keyboard is made as soon as the message box is tapped', () => {
  const k = bootKeyboard({ 402: 396 });
  k.c.document.activeElement = k.field; k.c.expectKeyboard(k.field);
  assert.strictEqual(k.step().height, 478);
  assert.strictEqual(k.open(), true);
  k.vv.height = 440;
  assert.strictEqual(k.step().height, 440);
  assert.strictEqual(k.saved()[402], 434);
});

test('a keyboard that never comes gives the room back and is not expected again', () => {
  const k = bootKeyboard({ 402: 396 });
  k.c.document.activeElement = k.field; k.c.expectKeyboard(k.field); k.step();
  k.c.now += 800;
  assert.strictEqual(k.step().height, 874);
  assert.strictEqual(k.open(), false);
  k.c.expectKeyboard(k.field);
  assert.strictEqual(k.step().height, 874);
});

test('the chat keeps its keyboard layout until the keyboard has really gone', () => {
  const k = bootKeyboard({});
  k.c.document.activeElement = k.field; k.vv.height = 478; k.step();
  assert.strictEqual(k.open(), true);
  k.c.document.activeElement = null; k.c.KB.leaving = k.c.now + 400; k.step();
  assert.strictEqual(k.open(), true);
  k.vv.height = 874; k.step();
  assert.strictEqual(k.open(), false);
});
