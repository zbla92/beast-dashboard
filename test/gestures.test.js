const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const src = read('f-gestures.js');

const boot = (phone = true, touch = true, { menuOpen = false, recording = false, narrow = true } = {}) => {
  const listens = [], state = { start: null, closed: 0 };
  const sandbox = {
    FEAT: {}, IS_PHONE: phone, TOUCH: touch, UI: { menuOpen }, closeMenu: () => { state.closed++; }, window: { matchMedia: () => ({ matches: narrow }) },
    document: { body: { classList: { contains: () => recording } }, addEventListener: (type, fn, o) => { listens.push([type, o.passive]); state.start = fn; } },
  };
  vm.runInNewContext(src, sandbox);
  return { ...sandbox.FEAT.gestures, listens, state };
};
const touchOn = (hit, seen = []) => ({ touches: [{ clientX: 200, clientY: 20 }], target: { closest: sel => sel === hit ? {} : null, addEventListener: type => seen.push(type), removeEventListener() {} } });

test('no gesture starts while dictating, with a menu open or on a screen wider than a phone', () => {
  const TITLE = '#term-bar > .msess';
  for (const [state, listeners, closed] of [[{}, 3, 0], [{ recording: true }, 0, 0], [{ narrow: false }, 0, 0], [{ menuOpen: true }, 0, 1]]) {
    const seen = [], g = boot(true, true, state);
    g.state.start(touchOn(TITLE, seen));
    assert.strictEqual(seen.length, listeners);
    assert.strictEqual(g.state.closed, closed);
  }
  const inMenu = boot(true, true, { menuOpen: true });
  inMenu.state.start(touchOn('#menu'));
  assert.strictEqual(inMenu.state.closed, 0);
});

test('gestures listen only on a phone with a touch screen, and only a swipe can hold up scrolling', () => {
  assert.deepStrictEqual(boot().listens, [['touchstart', true]]);
  assert.deepStrictEqual(boot(false, true).listens, []);
  assert.deepStrictEqual(boot(true, false).listens, []);
  assert.match(src, /'touchmove', move, \{ passive: !swipe \}/);
});

test('the left edge belongs to the back swipe of the system', () => {
  const { inEdge } = boot();
  assert.deepStrictEqual([0, 23, 24, 200].map(inEdge), [true, true, false, false]);
});

test('the axis is open until the finger has moved, then a tie counts as scrolling', () => {
  const { axisOf } = boot();
  assert.strictEqual(axisOf(0, 0), '');
  assert.strictEqual(axisOf(-9, 9), '');
  assert.strictEqual(axisOf(-12, 4), 'x');
  assert.strictEqual(axisOf(12, 4), 'x');
  assert.strictEqual(axisOf(4, -12), 'y');
  assert.strictEqual(axisOf(12, 12), 'y');
});

test('left is the next chat and right the previous one, with nothing past the ends', () => {
  const { neighbour } = boot();
  const names = ['a', 'b', 'c'];
  assert.strictEqual(neighbour(names, 'b', -80), 'c');
  assert.strictEqual(neighbour(names, 'b', 80), 'a');
  assert.strictEqual(neighbour(names, 'c', -80), null);
  assert.strictEqual(neighbour(names, 'a', 80), null);
  assert.strictEqual(neighbour(names, 'b', 0), null);
  assert.strictEqual(neighbour(names, 'a-bot', -80), null);
});

test('the title switches from 60 px on and follows the finger only a little, less at the ends', () => {
  const { switches, follow } = boot();
  assert.deepStrictEqual([-60, -59, 59, 60].map(switches), [true, false, false, true]);
  assert.strictEqual(follow(-50, true), -20);
  assert.strictEqual(follow(400, true), 36);
  assert.ok(Math.abs(follow(-50, false)) < Math.abs(follow(-50, true)));
});

test('a row moves between closed and its buttons, and stays open past half of them', () => {
  const { rowOffset, staysOpen } = boot();
  assert.strictEqual(rowOffset(0, -50, 160), -50);
  assert.strictEqual(rowOffset(0, -400, 160), -160);
  assert.strictEqual(rowOffset(0, 50, 160), 0);
  assert.strictEqual(rowOffset(-160, 100, 160), -60);
  assert.strictEqual(staysOpen(-81, 160), true);
  assert.strictEqual(staysOpen(-80, 160), false);
});

test('the row buttons come from the row menu, which cannot end a session', () => {
  const app = read('app.js');
  const acts = app.slice(app.indexOf('const acts = btn => ['), app.indexOf("const row = h('div', { class: 'titem '"));
  assert.match(acts, /plusClaude/);
  assert.match(acts, /renameDialog/);
  assert.doesNotMatch(acts, /killSession|closeView/);
  assert.match(app, /openMenu\(ev, acts\(ev\.currentTarget\)\)/);
  assert.match(app, /row\._acts = acts;/);
  assert.match(app, /keepRows\(\$\('#term-list'\), rows\);\n  feat\('termRows'\);/);
});

test('code, links and buttons keep their own hold, and Select text gives the text back', () => {
  const off = src.match(/HOLD_OFF = '([^']+)'/)[1].split(', ');
  for (const s of ['pre', 'a', 'button', 'input', 'textarea', '.gs-pick']) assert.ok(off.includes(s), s);
  assert.match(read('f-gestures.css'), /\.gs-msg:not\(\.gs-pick\) > \.ttext \{ -webkit-user-select: none/);
  assert.match(read('f-gestures.css'), /\.gs-msg pre, .*user-select: text/);
});

test('dragging the chat down closes the keyboard, in the iPhone app only', () => {
  const { hidesKeys } = boot();
  assert.deepStrictEqual([[0, 40], [30, 60]].map(d => hidesKeys(...d)), [true, true]);
  assert.deepStrictEqual([[0, 39], [0, -80], [60, 50]].map(d => hidesKeys(...d)), [false, false, false]);
  assert.match(src, /FEAT\.native\?\.inApp && el\.closest\('\.cscroll'\)/);
});
