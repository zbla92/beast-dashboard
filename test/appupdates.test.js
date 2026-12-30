'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createAppUpdates } = require('../lib/appupdates');

const PACK_URL = 'https://example.test/app-updates.json.gz';
const CATALOG = 'beast/android/production/f1/catalog.json';
const OBJECT = 'object/' + 'a'.repeat(64);
const packOf = files => zlib.gzipSync(JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v).toString('base64')])) }));
const shaOf = data => crypto.createHash('sha256').update(data).digest('hex');
const text = (updates, name) => { const hit = updates.find(name.split('/')); return hit && String(hit.body); };

function rig(t, { pack = packOf({ [CATALOG]: '{}', [OBJECT]: 'code' }), sha256 = shaOf(pack), pointer = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-appup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const box = { file: path.join(root, 'app-updates.gz'), urls: [], pack };
  const pointerFile = path.join(root, 'app-update.json');
  box.point = (sum, more) => fs.writeFileSync(pointerFile, JSON.stringify({ url: PACK_URL, sha256: sum, ...more }));
  box.make = () => createAppUpdates({ pointer: pointerFile, file: box.file, fetchPack: async url => { box.urls.push(url); return box.pack; } });
  if (pointer) box.point(sha256);
  return box;
}

test('the files are fetched once, kept, and found by their exact name', async t => {
  const box = rig(t);
  const first = box.make();
  await first.load();
  assert.strictEqual(text(first, CATALOG), '{}');
  assert.strictEqual(text(first, OBJECT), 'code');
  assert.strictEqual(first.find(CATALOG.split('/')).type, 'application/json');
  assert.strictEqual(first.find(OBJECT.split('/')).type, 'application/octet-stream');
  const second = box.make();
  await second.load();
  assert.strictEqual(text(second, OBJECT), 'code');
  assert.deepStrictEqual(box.urls, [PACK_URL]);
});

test('an unknown build and a name that is not a file give nothing', async t => {
  const u = rig(t).make();
  await u.load();
  for (const name of ['', 'object', 'beast/android/production/f2/catalog.json', '../app-update.json', 'constructor', '__proto__']) assert.strictEqual(text(u, name), null, name);
});

test('a file with another sha256 is neither served nor kept', async t => {
  const box = rig(t, { sha256: 'b'.repeat(64) });
  const u = box.make();
  await assert.rejects(u.load(), /sha256/);
  assert.strictEqual(text(u, CATALOG), null);
  assert.ok(!fs.existsSync(box.file));
});

test('a new release replaces the kept file', async t => {
  const box = rig(t);
  await box.make().load();
  box.pack = packOf({ [CATALOG]: '{"new":1}' });
  box.point(shaOf(box.pack));
  const u = box.make();
  await u.load();
  assert.strictEqual(text(u, CATALOG), '{"new":1}');
  assert.strictEqual(text(u, OBJECT), null);
  assert.strictEqual(box.urls.length, 2);
});

test('the phone is told the newest version and the store build it needs', async t => {
  const box = rig(t), stores = { ios: { build: 3, fingerprint: 'i' }, android: { build: 2, fingerprint: 'a' } };
  assert.strictEqual(box.make().versions(), null);
  box.point(shaOf(box.pack), { build: 4, stores });
  assert.deepStrictEqual(box.make().versions(), { build: 4, stores });
});

test('a store build without a JavaScript update is named and nothing is fetched', async t => {
  const box = rig(t), stores = { ios: { build: 3, fingerprint: 'i' }, android: { build: 3, fingerprint: 'a' } };
  box.point(undefined, { url: undefined, build: 3, stores });
  const u = box.make();
  await u.load();
  assert.deepStrictEqual(u.versions(), { build: 3, stores });
  assert.deepStrictEqual(box.urls, []);
});

test('a dashboard without a phone update asks for nothing', async t => {
  const box = rig(t, { pointer: false });
  const u = box.make();
  await u.load();
  assert.strictEqual(u.versions(), null);
  assert.strictEqual(text(u, CATALOG), null);
  assert.deepStrictEqual(box.urls, []);
});
