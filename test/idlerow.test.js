'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const appSrc = read('app.js'), homeSrc = read('f-home.js');
const cut = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const HOUR = 3600e3;

function row(settings, r) {
  const calls = [];
  const ctx = vm.createContext({
    S: { settings }, fmtB: String, ico: () => null, gico: g => g, portLinksOf: () => null,
    ago: ts => Math.round((Date.now() - ts) / 60e3) + 'm',
    h: (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat() }),
    act: (label, p) => p, api: (name, body) => calls.push([name, body]),
  });
  vm.runInContext(cut(appSrc, 'const RUN_KIND =', 'async function stopAllDev'), ctx);
  const [, , , meta, actions] = ctx.runRow({ kind: 'docker', name: 'shop', what: 'db', actions: [], ...r }).kids;
  return { time: meta.kids[1].kids[0], buttons: actions.kids.map(b => b.attrs), calls };
}

const settings = { idleStopHours: 2, idleKeep: ['other'] };
const plain = x => JSON.parse(JSON.stringify(x));

test('a row says when it stops, counted from the last use', () => {
  assert.strictEqual(row(settings, { group: 'shop', idle: Date.now() - 80 * 60e3 }).time, 'stops in 40m');
  assert.strictEqual(row(settings, { group: 'shop', idle: Date.now() - 5 * 60e3 }).time, '');
  assert.strictEqual(row(settings, { group: 'shop', idle: Date.now() - 3 * HOUR }).time, 'stops soon');
});

test('a process younger than the limit counts from its start', () => {
  assert.strictEqual(row(settings, { group: 'a/vite', idle: Date.now() - 80 * 60e3, since: Date.now() - 30 * 60e3 }).time, 'up 30m · stops in 90m');
});

test('the pin adds and removes the group of the row', () => {
  const free = row(settings, { group: 'shop', stack: 'shop' });
  assert.strictEqual(free.buttons[0].title, 'Keep the whole shop stack running');
  free.buttons[0].onclick();
  assert.deepStrictEqual(plain(free.calls), [['settings', { idleKeep: ['other', 'shop'] }]]);
  const pinned = row(settings, { group: 'other', idle: Date.now() - 3 * HOUR });
  assert.strictEqual(pinned.time, 'kept running');
  pinned.buttons[0].onclick();
  assert.deepStrictEqual(plain(pinned.calls), [['settings', { idleKeep: [] }]]);
});

test('no pin and no clock while stopping is off or the row has no group', () => {
  assert.strictEqual(row({ idleStopHours: 0 }, { group: 'shop', idle: Date.now() - 3 * HOUR }).buttons.length, 0);
  assert.strictEqual(row(settings, {}).buttons.length, 0);
});

test('stopping soon lists a stack once and leaves out kept ones', () => {
  const now = Date.now(), at = now - 100 * 60e3;
  const containers = [{ id: 'a1', name: 'shop-db', group: 'shop' }, { id: 'a2', name: 'shop-api', group: 'shop' }, { id: 'b1', name: 'other', group: 'other' }];
  const ctx = vm.createContext({ S: { settings, runtime: { external: [], containers, idle: { 'docker:a1': at, 'docker:a2': at, 'docker:b1': at } } } });
  vm.runInContext(cut(homeSrc, 'function stoppingSoon(', 'function homeNow('), ctx);
  assert.deepStrictEqual(Array.from(ctx.stoppingSoon(now).rows, r => r.name), ['shop']);
});
