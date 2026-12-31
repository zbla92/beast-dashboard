'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFirstRun, begin } = require('../lib/firstrun');

function setup(t, initial = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-firstrun-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const store = { settings: { devRoot: path.join(home, 'dev'), firstRun: begin(), seenVersion: '', ...initial } };
  const saved = [];
  const save = async patch => { saved.push(patch); store.settings = { ...store.settings, ...patch }; return { settings: store.settings }; };
  return { home, store, saved, f: createFirstRun({ home, version: () => '9.9.9', settings: () => store.settings, save }) };
}

function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }

async function serve(t, f) {
  const srv = http.createServer(async (req, res) => {
    const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean).slice(1);
    if (!await f.handle(req, res, parts, json)) json(res, 404, { error: 'not found' });
  });
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/first-run/`;
  return async (op, body, method = 'POST') => {
    const r = await fetch(base + op, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body || {}) : undefined });
    return { status: r.status, body: await r.json() };
  };
}

test('an install that is not fresh has no first run and its steps are refused', async t => {
  const { f, saved, home } = setup(t, { firstRun: undefined });
  const call = await serve(t, f);
  assert.strictEqual(f.status(), null);
  await f.mark('chat');
  for (const op of ['folder', 'phone', 'finish']) assert.strictEqual((await call(op, { path: '~/dev' })).status, 409);
  assert.deepStrictEqual(saved, []);
  assert.strictEqual(fs.existsSync(path.join(home, 'dev')), false);
});

test('it suggests the projects folder that is already there', t => {
  const { f, home } = setup(t);
  assert.deepStrictEqual(f.status(), { chat: false, phone: false, suggest: path.join(home, 'dev') });
  fs.mkdirSync(path.join(home, 'work'));
  fs.mkdirSync(path.join(home, 'projects'));
  assert.strictEqual(f.status().suggest, path.join(home, 'projects'));
  fs.mkdirSync(path.join(home, 'dev'));
  assert.strictEqual(f.status().suggest, path.join(home, 'dev'));
});

test('a missing folder is made inside home and becomes the projects folder', async t => {
  const { f, saved, home } = setup(t);
  const call = await serve(t, f);
  const r = await call('folder', { path: ' ~/my code ' });
  assert.deepStrictEqual(r, { status: 200, body: { ok: true } });
  assert.strictEqual(fs.statSync(path.join(home, 'my code')).isDirectory(), true);
  assert.deepStrictEqual(saved, [{ devRoot: path.join(home, 'my code') }]);
});

test('nothing is made outside home, for a file, or for a path that is not whole', async t => {
  const { f, saved, home } = setup(t);
  const call = await serve(t, f);
  fs.writeFileSync(path.join(home, 'notes'), 'x');
  const outside = `${home}-next`;
  for (const p of [outside, '~/../' + path.basename(outside), '~/notes', 'dev', '', undefined, 5]) assert.strictEqual((await call('folder', { path: p })).status, 400, String(p));
  assert.strictEqual(fs.existsSync(outside), false);
  assert.deepStrictEqual(saved, []);
});

test('an existing folder outside home is taken as it is', async t => {
  const { f, saved } = setup(t);
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-firstrun-other-')));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  const call = await serve(t, f);
  assert.strictEqual((await call('folder', { path: other })).status, 200);
  assert.deepStrictEqual(saved, [{ devRoot: other }]);
});

test('steps are marked once and finishing also closes What is new', async t => {
  const { f, saved, store } = setup(t);
  const call = await serve(t, f);
  await f.mark('chat');
  await f.mark('chat');
  await call('phone');
  await call('phone');
  assert.deepStrictEqual(saved, [{ firstRun: { chat: true, phone: false } }, { firstRun: { chat: true, phone: true } }]);
  assert.strictEqual((await call('finish')).status, 200);
  assert.strictEqual(store.settings.firstRun, null);
  assert.strictEqual(store.settings.seenVersion, '9.9.9');
  assert.strictEqual(f.status(), null);
});

test('only POST, and an unknown step is not found', async t => {
  const { f } = setup(t);
  const call = await serve(t, f);
  assert.strictEqual((await call('phone', null, 'GET')).status, 405);
  assert.strictEqual((await call('nope')).status, 404);
});
