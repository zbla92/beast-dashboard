const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-pictures.js'), 'utf8');
const sandbox = { FEAT: {}, matchMedia: () => ({ matches: false }), HTMLElement: class {}, customElements: { define() {} }, document: { addEventListener() {} } };
vm.runInNewContext(src, sandbox);
const { fitScale, zoomAt, panBy } = sandbox.FEAT.pictures;
const plain = v => JSON.parse(JSON.stringify(v));
const stage = { width: 800, height: 600 }, big = { width: 1600, height: 900 }, fitted = { scale: .5, x: 0, y: 0 };

test('a picture is fitted into the viewer and a small one is not enlarged', () => {
  assert.strictEqual(fitScale(big, stage), .5);
  assert.strictEqual(fitScale({ width: 400, height: 3000 }, stage), .2);
  assert.strictEqual(fitScale({ width: 16, height: 16 }, stage), 1);
});

test('zoom keeps the point under the pointer and stays between fit and 8x', () => {
  assert.deepStrictEqual(plain(zoomAt(fitted, 1, { x: 100, y: -50 }, big, stage)), { scale: 1, x: -100, y: 50 });
  assert.strictEqual(zoomAt(fitted, 99, { x: 0, y: 0 }, big, stage).scale, 8);
  assert.deepStrictEqual(plain(zoomAt({ scale: 2, x: 500, y: 300 }, .01, { x: 0, y: 0 }, big, stage)), { scale: .5, x: 0, y: 0 });
});

test('a zoomed picture cannot be dragged off the screen, and a side that fits stays centred', () => {
  assert.deepStrictEqual(plain(panBy({ scale: 1, x: 0, y: 0 }, 9999, -9999, big, stage)), { scale: 1, x: 400, y: -150 });
  assert.deepStrictEqual(plain(panBy({ scale: .5, x: 0, y: 0 }, 50, 50, big, stage)), { scale: .5, x: 0, y: 0 });
  assert.deepStrictEqual(plain(panBy({ scale: 2, x: 0, y: 0 }, -30, 40, { width: 100, height: 900 }, stage)), { scale: 2, x: 0, y: 40 });
});
