'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { main, FROM_ITSELF } = require('../bin/bd-clear');

function fakeDash(t, status, out) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    });
  });
  t.after(() => srv.close());
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ env: { BEAST_DASH_PORT: String(srv.address().port) }, seen })));
}

function io(extra = {}) {
  const o = { outs: [], errs: [], stdin: () => 'from stdin\n', session: () => 'claude-chat-1', ...extra };
  o.out = s => o.outs.push(s); o.err = s => o.errs.push(s);
  return o;
}

test('bd-clear queues the note for the chat it runs in and says who wrote it', async t => {
  const d = await fakeDash(t, 200, { ok: true });
  const o = io();
  assert.equal(await main(['Next: T2'], d.env, o), 0, o.errs.join('\n'));
  assert.deepEqual(d.seen, [{ method: 'POST', url: '/api/chat-clear', body: { session: 'claude-chat-1', text: `${FROM_ITSELF}\n\nNext: T2` } }]);
  assert.match(o.outs[0], /End the turn now/);
});

test('"-" reads the note from stdin', async t => {
  const d = await fakeDash(t, 200, { ok: true });
  assert.equal(await main(['-'], d.env, io()), 0);
  assert.equal(d.seen[0].body.text, `${FROM_ITSELF}\n\nfrom stdin`);
});

test('no note, an empty note, two notes or a flag queue nothing', async t => {
  const d = await fakeDash(t, 200, { ok: true });
  for (const argv of [[], ['  '], ['a', 'b'], ['--now']]) assert.equal(await main(argv, d.env, io()), 2, JSON.stringify(argv));
  assert.equal(await main(['-'], d.env, io({ stdin: () => '\n' })), 2);
  assert.equal(d.seen.length, 0);
});

test('outside a chat nothing is sent', async t => {
  const d = await fakeDash(t, 200, { ok: true });
  const o = io({ session: () => null });
  assert.equal(await main(['Next: T2'], d.env, o), 1);
  assert.match(o.errs[0], /inside a dashboard chat/);
  assert.equal(d.seen.length, 0);
});

test('a refusal from the dashboard is printed and fails', async t => {
  const d = await fakeDash(t, 409, { ok: false, error: 'a bot cannot clear its own context' });
  const o = io();
  assert.equal(await main(['Next: T2'], d.env, o), 1);
  assert.deepEqual(o.errs, ['bd-clear: a bot cannot clear its own context']);
});

test('an unreachable dashboard fails with the address it tried', async () => {
  const o = io();
  assert.equal(await main(['Next: T2'], { BEAST_DASH_PORT: '1' }, o), 1);
  assert.match(o.errs[0], /cannot reach the dashboard on 127\.0\.0\.1:1/);
});
