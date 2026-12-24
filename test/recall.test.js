'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRecall, BIN } = require('../lib/recall');

const FIXTURES = path.join(__dirname, 'fixtures', 'memory');
const built = fs.existsSync(BIN) ? false : 'beast-recall is not built';

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-recall-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function make(t, opts = {}) {
  const dir = temp(t), logs = [];
  const r = createRecall({ state: path.join(dir, 'state'), roots: () => [{ account: 'personal', dir: FIXTURES }], env: {}, log: m => logs.push(m), ...opts });
  t.after(() => r.stop());
  return { r, logs, dir };
}

function fake(t, body) {
  const file = path.join(temp(t), 'fake-recall');
  fs.writeFileSync(file, `#!${process.execPath}\nrequire('readline').createInterface({ input: process.stdin }).on('line', l => { const q = JSON.parse(l); const say = o => process.stdout.write(JSON.stringify({ id: q.id, ...o }) + '\\n'); ${body} });\n`, { mode: 0o755 });
  return file;
}

test('finds text in a chat with the fields the palette reads', { skip: built }, async t => {
  const { r, dir } = make(t);
  assert.equal(await r.find('drip valve'), null);
  await r.sync();
  const { hits, files } = await r.find('drip valve');
  assert.equal(files, 1);
  assert.deepEqual(Object.keys(hits[0]).sort(), ['account', 'cwd', 'file', 'mtime', 'role', 'sessionId', 'snippet', 'title', 'ts']);
  assert.deepEqual([hits[0].sessionId, hits[0].title, hits[0].role], ['normal', 'Watering the garden', 'assistant']);
  assert.equal((await r.find('walrus')).hits.length, 0);
  const { chats, total } = await r.chats('VALVE drip');
  assert.equal(total, 1);
  assert.deepEqual([chats[0].sessionId, chats[0].missing], ['normal', 0]);
  assert.match(chats[0].snippet, /drip valve/i);
  assert.ok(chats[0].uuid);
  assert.equal((await r.places(chats[0].file, 'VALVE drip')).uuids.at(-1), chats[0].uuid);
  assert.equal(await r.places('/nowhere.jsonl', 'valve'), null);
  const { passages } = await r.query({ terms: [{ t: 'djubrivo', w: 1 }] });
  assert.equal(passages[0].turns[0].text, 'Kako čuvamo đubrivo i žbunje?');
  assert.equal(r.status().ready, true);
  assert.equal(fs.statSync(path.join(dir, 'state')).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, 'state', 'index.bin')).mode & 0o777, 0o600);
});

test('is off without the binary, when told so and in a test copy', async t => {
  for (const o of [{ bin: '/nowhere/beast-recall' }, { env: { BD_RECALL: 'node' } }, { env: { BD_TEST: '1' } }]) {
    const { r } = make(t, o);
    assert.equal(await r.sync(), null);
    assert.equal(await r.find('anything'), null);
    assert.equal(r.status().mode, 'off');
    assert.ok(r.status().reason);
  }
});

test('a crash gives no answer, the next call starts again, and three in a row turn it off', async t => {
  const { r, logs } = make(t, { bin: fake(t, `if (q.cmd === 'sync') say({ ok: true, files: 1, messages: 1 }); else process.exit(3);`) });
  await r.sync();
  assert.equal(await r.find('boom'), null);
  assert.equal(r.status().mode, 'rust');
  assert.equal(r.status().ready, false);
  assert.equal(await r.find('boom'), null);
  await r.sync();
  assert.equal(r.status().ready, true);

  const { r: dead } = make(t, { bin: fake(t, 'process.exit(3);') });
  for (let i = 0; i < 3; i++) assert.equal(await dead.sync(), null);
  assert.match(dead.status().reason, /3 failures in a row, last: exited 3/);
  assert.ok(logs.length);
});

test('a slow answer is given up on, and answers find their question by id', async t => {
  const { r } = make(t, { limits: { find: 100 }, bin: fake(t, `if (q.q === 'slow') return; if (q.q === 'late') return setTimeout(() => say({ ok: true, hits: ['late'] }), 40); say({ ok: true, hits: [q.q] });`) });
  await r.sync();
  const [late, quick] = await Promise.all([r.find('late'), r.find('quick')]);
  assert.deepEqual([late.hits, quick.hits], [['late'], ['quick']]);
  assert.equal(await r.find('slow'), null);
  assert.match(r.status().lastError, /no answer to "find"/);
});

test('a search during a slow sync waits its turn or gives up, and the program lives on', async t => {
  const { r } = make(t, { limits: { find: 60, query: 1000 }, bin: fake(t, `if (q.cmd !== 'sync') return say({ ok: true, pid: process.pid }); global.n = (global.n || 0) + 1; if (n === 1) return say({ ok: true }); const end = Date.now() + 300; while (Date.now() < end); say({ ok: true });`) });
  await r.sync();
  const { pid } = await r.find('x');
  const slow = r.sync();
  const [found, asked] = await Promise.all([r.find('x'), r.query({ terms: [] })]);
  await slow;
  assert.equal(found, null);
  assert.equal(asked.pid, pid);
  assert.equal((await r.find('x')).pid, pid);
  assert.equal(r.status().lastError, null);
});

test('letters cut between two chunks of output stay whole', async t => {
  const { r } = make(t, { bin: fake(t, `const b = Buffer.from(JSON.stringify({ id: q.id, ok: true, hits: ['žabč'] }) + '\\n'); const at = b.indexOf(0xc5) + 1; process.stdout.write(b.subarray(0, at)); setTimeout(() => process.stdout.write(b.subarray(at)), 20);`) });
  await r.sync();
  assert.deepEqual((await r.find('x')).hits, ['žabč']);
});

test('the index is not part of the nightly backup or the one before an update', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /'--exclude=\.\/recall'/);
  for (const f of ['install.sh', 'install-mac.sh']) assert.match(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), /tar -czf .*--exclude=\.\/recall \./, f);
});
