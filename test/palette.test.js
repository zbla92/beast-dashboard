'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('Escape in the palette closes only the palette, the page never sees the key', () => {
  const app = read('app.js');
  const handler = /inp\.addEventListener\('keydown', (e => \{[\s\S]*?\n    \})\);/.exec(app.slice(app.indexOf('function renderPalette')))[1];
  let closed = 0, stopped = 0;
  const ctx = vm.createContext({ PAL: { q: '', idx: 0 }, paletteItems: () => [], searchItems: () => [], renderPalette() {}, leavePalette: () => { closed++; } });
  const press = vm.runInContext(handler, ctx);
  press({ key: 'Escape', preventDefault() {}, stopPropagation: () => { stopped++; } });
  assert.deepEqual([closed, stopped], [1, 1]);
});

function paletteList() {
  const app = read('app.js');
  const code = app.slice(app.indexOf('const palKey'), app.indexOf('// ---------- push notifications'));
  const el = (tag, at = {}, ...kids) => ({ tag, at, kids, classList: { on: / on\b/.test(at.class || ''), toggle(_, v) { this.on = v; } }, scrollIntoView() { ctx.followed++; } });
  const list = { rows: [], scrollTop: 0, draws: 0, set innerHTML(v) { this.rows = []; this.scrollTop = 0; this.draws++; }, append(...k) { this.rows.push(...k.filter(Boolean)); }, querySelector() { return this.rows.find(r => r.classList.on); } };
  const ctx = vm.createContext({ followed: 0, Node: class {}, PAL: { q: '', idx: 0, shownQ: null, keys: [] }, PAST: {}, items: [], h: el, gico: x => x, $: s => (s === '#pal-list' ? list : { querySelector: () => true }), document: { querySelectorAll: () => list.rows }, paletteItems: () => ctx.items });
  vm.runInContext(code, ctx);
  const chosen = () => list.rows.findIndex(r => r.classList.on);
  return { ctx, list, chosen, set: (...labels) => { ctx.items = labels.map(label => ({ kind: 'x', label })); }, draw: follow => ctx.renderPalette(follow) };
}

test('a new state leaves the open list alone, or redraws it at the same scroll with the same row chosen', () => {
  const p = paletteList();
  p.set('a', 'b', 'c'); p.draw();
  p.list.scrollTop = 40;
  p.draw();
  assert.deepEqual([p.list.draws, p.list.scrollTop], [1, 40]);
  p.list.rows[1].at.onmousemove();
  assert.deepEqual([p.list.draws, p.chosen()], [1, 1]);
  p.set('new', 'a', 'b', 'c'); p.draw();
  assert.deepEqual([p.list.draws, p.list.scrollTop, p.chosen(), p.ctx.followed], [2, 40, 2, 0]);
});

test('typing starts the list from the top, and the arrow keys bring the choice into view', () => {
  const p = paletteList();
  p.set('a', 'b'); p.draw();
  p.list.scrollTop = 40;
  p.ctx.PAL.idx = 1; p.draw(true);
  assert.deepEqual([p.chosen(), p.ctx.followed], [1, 1]);
  p.ctx.PAL.q = 'a'; p.ctx.PAL.idx = 0; p.draw();
  assert.equal(p.list.scrollTop, 0);
});

test('Cmd/Ctrl+K opens the palette from a text field and gives the cursor back when it closes', () => {
  const app = read('app.js');
  const field = { isConnected: true, focused: 0, matches: () => true, focus() { this.focused++; } };
  const on = [];
  const ctx = vm.createContext({ PAL: { open: false }, document: { activeElement: field, addEventListener: (type, fn, capture) => on.push([type, fn, capture]) } });
  ctx.openPalette = () => { ctx.PAL.open = true; };
  ctx.closePalette = () => { ctx.PAL.open = false; };
  vm.runInContext(app.slice(app.indexOf('let palFrom'), app.indexOf("document.addEventListener('keydown', e => {\n  const ae")), ctx);
  const [[type, press, capture]] = on;
  assert.deepEqual([type, capture], ['keydown', true]);
  const key = over => { let held = 0; press({ key: 'k', ctrlKey: true, preventDefault: () => { held++; }, stopPropagation() {}, ...over }); return held; };
  assert.equal(key({ ctrlKey: false }), 0);
  assert.equal(key({ metaKey: true, ctrlKey: false }), 1);
  assert.equal(ctx.PAL.open, true);
  key({ repeat: true });
  assert.equal(ctx.PAL.open, true);
  key();
  assert.deepEqual([ctx.PAL.open, field.focused], [false, 1]);
});
