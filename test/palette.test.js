'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('Sleep and Shut down are in the row under the list only when turned on, and in the list only when you type', () => {
  const sleepModal = () => {};
  const ctx = vm.createContext({ FEAT: {}, PAL: { q: '' }, S: { settings: {}, host: { hostname: 'box' } }, sleepModal });
  vm.runInContext(read('f-power.js'), ctx);
  const { paletteFoot, paletteItems, modal } = ctx.FEAT.power;
  const names = list => [...list].filter(Boolean).map(x => x.label);
  assert.deepEqual(names(paletteFoot()), []);
  ctx.S.settings.shutdownButton = true;
  assert.deepEqual([names(paletteFoot()), names(paletteItems())], [['⏻ Shut down…'], []]);
  ctx.S.settings.sleepButton = true;
  ctx.PAL.q = 's';
  assert.deepEqual([names(paletteFoot()), names(paletteItems())], [['☾ Sleep…', '⏻ Shut down…'], ['Sleep', 'Shut down']]);
  assert.deepEqual([...paletteFoot(), ...paletteItems()].map(x => x.run), [sleepModal, modal, sleepModal, modal]);
});

function paletteKeys(ua = 'X11; Linux x86_64') {
  const app = read('app.js');
  const field = { isConnected: true, focused: 0, matches: () => true, focus() { this.focused++; } };
  const on = [];
  const listen = at => (type, fn, capture) => on.push([at, type, fn, capture]);
  const ctx = vm.createContext({ PAL: { open: false }, navigator: { userAgent: ua }, window: { addEventListener: listen('window') }, document: { activeElement: field, addEventListener: listen('document') } });
  ctx.openPalette = () => { ctx.PAL.open = true; };
  ctx.closePalette = () => { ctx.PAL.open = false; };
  vm.runInContext(app.slice(app.indexOf('let palFrom'), app.indexOf("document.addEventListener('keydown', e => {\n  const ae")), ctx);
  const [[at, type, press, capture]] = on;
  const key = over => { let held = 0, stopped = 0; press({ key: 'k', ctrlKey: true, preventDefault: () => { held++; }, stopPropagation: () => { stopped++; }, ...over }); return [held, stopped]; };
  return { ctx, field, key, where: [at, type, capture] };
}

test('Escape in the palette closes only the palette, ahead of anything that listens on the document', () => {
  const p = paletteKeys();
  assert.deepEqual(p.where, ['window', 'keydown', true]);
  const esc = () => p.key({ key: 'Escape', ctrlKey: false });
  assert.deepEqual(esc(), [0, 0]);
  p.key();
  assert.deepEqual(esc(), [1, 1]);
  assert.deepEqual([p.ctx.PAL.open, p.field.focused], [false, 1]);
});

test('on a Mac Ctrl+K stays with the text field, only Cmd+K opens the palette', () => {
  const p = paletteKeys('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
  assert.deepEqual([p.key(), p.ctx.PAL.open], [[0, 0], false]);
  assert.deepEqual([p.key({ ctrlKey: false, metaKey: true }), p.ctx.PAL.open], [[1, 1], true]);
});

function paletteList() {
  const app = read('app.js');
  const code = app.slice(app.indexOf('const palKey'), app.indexOf('// ---------- push notifications'));
  const el = (tag, at = {}, ...kids) => ({ tag, at, kids, classList: { on: / on\b/.test(at.class || ''), toggle(_, v) { this.on = v; } }, scrollIntoView() { ctx.followed++; } });
  const foot = { dataset: {}, replaceChildren(...k) { this.kids = k; } };
  const list = { rows: [], scrollTop: 0, draws: 0, set innerHTML(v) { this.rows = []; this.scrollTop = 0; this.draws++; }, append(...k) { this.rows.push(...k.filter(Boolean)); }, querySelector() { return this.rows.find(r => r.classList.on); } };
  const ctx = vm.createContext({ followed: 0, Node: class {}, PAL: { q: '', idx: 0, shownQ: null, keys: [] }, PAST: {}, items: [], h: el, gico: x => x, TOUCH: false, VV: null, gl: x => x, feat: () => ctx.acts || [], closePalette() {}, settingsModal: (...a) => { ctx.opened = a.length; }, $: s => (s === '#pal-list' ? list : s === '#pal-foot' ? foot : { querySelector: () => true }), document: { querySelectorAll: () => list.rows }, paletteItems: () => ctx.items });
  vm.runInContext(code, ctx);
  const chosen = () => list.rows.findIndex(r => r.classList.on);
  return { ctx, list, foot, chosen, set: (...labels) => { ctx.items = labels.map(label => ({ kind: 'x', label })); }, draw: follow => ctx.renderPalette(follow) };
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

test('before anything is typed each group has one title, over its first row', () => {
  const app = read('app.js');
  const ctx = vm.createContext({});
  vm.runInContext(app.slice(app.indexOf('const PAL_GROUP'), app.indexOf('const PAST =')), ctx);
  const rows = [{ kind: 'action', rank: 0 }, { kind: 'claude', rank: 1 }, { kind: 'claude', rank: 1 }, { kind: 'dev', rank: 10 }, { kind: 'other', rank: 11 }, { kind: 'action', group: 'Bots', rank: 26 }, { kind: 'action', rank: 27 }, { kind: 'action', rank: 37 }];
  assert.deepEqual([...ctx.palHeads(rows)].map(r => r.head), ['Now', 'Chats', undefined, 'Servers and terminals', undefined, 'Bots', 'Actions', undefined]);
});

test('the chosen row stays chosen when a live change moves the title of its group to another row', () => {
  const p = paletteList();
  const app = read('app.js');
  vm.runInContext(app.slice(app.indexOf('const PAL_GROUP'), app.indexOf('const PAST =')), p.ctx);
  const show = (...labels) => { p.ctx.items = p.ctx.palHeads(labels.map(label => ({ kind: 'claude', label, rank: 1 }))); p.draw(); };
  show('a', 'b', 'c');
  p.ctx.PAL.idx = 1; p.draw(true);
  show('b', 'c');
  assert.equal(p.ctx.PAL.idx, 0);
});

test('Cmd/Ctrl+K opens the palette from a text field and gives the cursor back when it closes', () => {
  const p = paletteKeys();
  const held = over => p.key(over)[0];
  assert.equal(held({ ctrlKey: false }), 0);
  assert.equal(held({ metaKey: true, ctrlKey: false }), 1);
  assert.equal(p.ctx.PAL.open, true);
  held({ repeat: true });
  assert.equal(p.ctx.PAL.open, true);
  held();
  assert.deepEqual([p.ctx.PAL.open, p.field.focused], [false, 1]);
});

test('a click on the backdrop gives the cursor back too', () => {
  const box = { dataset: {}, replaceChildren() {} };
  let left = 0;
  const h = (tag, at, ...kids) => ({ at, kids, addEventListener() {} });
  const app = read('app.js');
  const ctx = vm.createContext({ Node: class {}, PAL: { q: '', idx: 0, shownQ: null, keys: [] }, PAST: {}, IS_PHONE: false, TOUCH: false, VV: null, feat: () => [], gl: x => x, h, $: s => (s === '#pal-list' ? { append() {} } : Object.assign(box, { querySelector: () => null, append() {} })), paletteItems: () => [], leavePalette: () => { left++; }, closePalette() {} });
  vm.runInContext(app.slice(app.indexOf('const palKey'), app.indexOf('// ---------- push notifications')), ctx);
  ctx.renderPalette();
  box.onclick();
  assert.equal(left, 1);
});

test('old chats that look the same keep the chosen row apart by their session', () => {
  const p = paletteList();
  const chat = sid => ({ kind: 'hit', sid, label: 'same', sub: 'same', extra: 'same' });
  p.ctx.items = [chat('a'), chat('b')]; p.draw();
  p.list.rows[1].at.onmousemove();
  p.ctx.items = [chat('c'), chat('a'), chat('b')]; p.draw();
  assert.equal(p.chosen(), 2);
});

test('the row under the list always starts with Settings, then what the features add', () => {
  const p = paletteList();
  p.set('a'); p.draw();
  assert.deepEqual(p.foot.kids.map(b => b.kids[0]), ['⚙ Settings']);
  p.foot.kids[0].at.onclick();
  assert.equal(p.ctx.opened, 0);
  p.ctx.acts = [{ label: '⏻ Shut down…', danger: true }];
  p.draw();
  assert.deepEqual(p.foot.kids.map(b => b.kids[0]), ['⚙ Settings', '⏻ Shut down…']);
});
