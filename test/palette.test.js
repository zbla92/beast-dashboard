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
  const ctx = vm.createContext({ PAL: { q: '', idx: 0 }, paletteItems: () => [], searchItems: () => [], renderPalette() {}, closePalette: () => { closed++; } });
  const press = vm.runInContext(handler, ctx);
  press({ key: 'Escape', preventDefault() {}, stopPropagation: () => { stopped++; } });
  assert.deepEqual([closed, stopped], [1, 1]);
});
