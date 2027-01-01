'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createProblems } = require('../lib/problems');
const { createSecrets } = require('../lib/secrets');
const { main, parse } = require('../bin/bd-report');

const REPORT = ['id', 'at', 'session', 'cwd', 'kind', 'text', 'seen'];

function tmpDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-problems-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }

async function dash(t, dir, opts = {}) {
  const peer = { pids: [4242] };
  const reported = [];
  const changes = { n: 0 };
  const chats = { 'chat-a': { cwd: '/work/a' }, 'claude-spec-writer-261210-0900': { cwd: '/work/bots/writer' }, 'claude-chat-261210-0700': { cwd: '/work/b' } };
  const secrets = createSecrets({
    peerPids: async () => peer.pids,
    panes: async () => new Map([[100, 'chat-a'], [200, 'term-b'], [300, 'claude-spec-writer-261210-0900'], [400, 'claude-chat-261210-0700']]),
    ppid: p => ({ 4242: 4000, 4000: 100, 5000: 200, 6000: 300, 7000: 400 })[p] || 1,
    sessionOf: n => chats[n] || null,
  });
  const file = path.join(dir, 'problems.json');
  const p = createProblems({ file, caller: req => secrets.caller(req), fromChat: req => secrets.fromChat(req), onChange: () => { changes.n++; }, onReport: r => reported.push(r), ...opts });
  const srv = http.createServer(async (req, res) => {
    const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean).slice(1);
    if (!await p.handle(req, res, parts, json)) json(res, 404, { ok: false });
  });
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { p, file, port: srv.address().port, peer, reported, changes };
}

function post(port, url, body, method = 'POST') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { 'content-type': 'application/json' } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); resolve({ status: res.statusCode, body: JSON.parse(text) }); });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}

test('a report from a chat is kept, listed as unseen and pushed once', { skip: process.platform === 'darwin' }, async t => {
  const d = await dash(t, tmpDir(t));
  const r = await post(d.port, '/api/problem', { text: '  the .env has no DATABASE_URL\nskipped the migration check  ', kind: 'missing-file' });
  assert.equal(r.status, 200);
  assert.match(r.body.id, /^[A-Za-z0-9_-]{16}$/);
  const [p] = d.p.all();
  assert.deepEqual(Object.keys(p), REPORT);
  assert.deepEqual({ ...p, at: 0 }, { id: r.body.id, at: 0, session: 'chat-a', cwd: '/work/a', kind: 'missing-file', text: 'the .env has no DATABASE_URL\nskipped the migration check', seen: false });
  assert.ok(Math.abs(p.at - Date.now()) < 5000);
  assert.deepEqual(d.reported, [p]);
  assert.equal(d.changes.n, 1);
  assert.deepEqual(d.p.unseen(), [p]);
  assert.deepEqual(JSON.parse(fs.readFileSync(d.file, 'utf8')), [p]);
  assert.deepEqual((await post(d.port, '/api/problems', undefined, 'GET')).body, { ok: true, problems: [p] });
});

test('raise keeps a login problem for a named chat without a request and pushes it', async t => {
  const d = await dash(t, tmpDir(t));
  const id = d.p.raise({ session: 'chat-a', cwd: '/work/a', kind: 'login', text: 'x'.repeat(2500) });
  const [p] = d.p.all();
  assert.deepEqual(Object.keys(p), REPORT);
  assert.deepEqual([p.id, p.session, p.cwd, p.kind, p.text.length, p.seen], [id, 'chat-a', '/work/a', 'login', 2000, false]);
  assert.deepEqual(d.reported, [p]);
  assert.equal(d.changes.n, 1);
});

test('an open card for the same login or key is kept instead of adding a second, a new one comes after it was answered', async t => {
  const d = await dash(t, tmpDir(t));
  const card = { session: 'chat-a', cwd: '/work/a', kind: 'credential', text: 'writer needs API_KEY', access: { bot: 'writer', name: 'API_KEY' } };
  const id = d.p.raise(card);
  assert.equal(d.p.raise({ ...card, text: 'writer needs API_KEY: again' }), id);
  assert.notEqual(d.p.raise({ ...card, session: 'chat-b' }), id);
  assert.notEqual(d.p.raise({ ...card, access: { bot: 'writer', name: 'OTHER_KEY' } }), id);
  assert.equal(d.reported.length, 3);
  d.peer.pids = [9000];
  await post(d.port, `/api/problem/${id}/seen`, {});
  assert.notEqual(d.p.raise(card), id);
});

test('closing the last card of a bot is told on, and an archived bot loses its cards', { skip: process.platform === 'darwin' }, async t => {
  const told = [];
  const d = await dash(t, tmpDir(t), { onSeen: p => told.push([p.access && p.access.name, d.p.hasOpenCard('chat-a', 'writer')]), onSave: async () => { throw Object.assign(new Error('no specialist "writer"'), { status: 404 }); } });
  const raise = (name, bot = 'writer') => d.p.raise({ session: 'chat-a', cwd: '/work/a', kind: 'credential', text: 'x', access: { bot, name } });
  const [one, two] = [raise('ONE_KEY'), raise('TWO_KEY')];
  d.peer.pids = [9000];
  assert.equal((await post(d.port, `/api/problem/${one}/save`, { values: { ONE_KEY: 'x'.repeat(65536) } })).status, 409);
  await post(d.port, `/api/problem/${one}/seen`, {});
  await post(d.port, `/api/problem/${two}/seen`, {});
  await post(d.port, `/api/problem/${two}/seen`, {});
  assert.deepEqual(told, [['ONE_KEY', true], ['TWO_KEY', false]]);
  raise('THREE_KEY');
  const other = raise('A_KEY', 'reader');
  d.p.closeCards('writer');
  assert.deepEqual(d.p.unseen().map(p => p.id), [other]);
  assert.equal(told.length, 2);
});

test('a card is answered once, only from the dashboard, and the value is neither kept nor returned', { skip: process.platform === 'darwin' }, async t => {
  const saved = [], loggedIn = [];
  const hold = {};
  const d = await dash(t, tmpDir(t), {
    onSave: async (p, values) => { if (hold.wait) await hold.wait; if (hold.error) throw hold.error; saved.push([p.id, values]); return { status: 200, body: { ok: true } }; },
    onLoggedIn: async p => { loggedIn.push(p.id); return { status: 200, body: { ok: true } }; },
  });
  const card = { session: 'chat-a', cwd: '/work/a', kind: 'credential', text: 'writer needs API_KEY', access: { bot: 'writer', name: 'API_KEY' } };
  const id = d.p.raise(card), body = { values: { API_KEY: 'value-example-5d7e' } };
  for (const act of ['save', 'logged-in']) assert.equal((await post(d.port, `/api/problem/${id}/${act}`, body)).status, 403);
  d.peer.pids = null;
  assert.equal((await post(d.port, `/api/problem/${id}/save`, body)).status, 403);
  d.peer.pids = [9000];
  assert.equal((await post(d.port, `/api/problem/${id}/save`, '{"values":')).status, 400);
  assert.equal((await post(d.port, '/api/problem/aaaaaaaaaaaaaaaa/save', body)).status, 404);
  hold.error = Object.assign(new Error('value-example-5d7e leaked'), {});
  assert.deepEqual(await post(d.port, `/api/problem/${id}/save`, body), { status: 500, body: { ok: false, error: 'could not save it' } });
  hold.error = Object.assign(new Error('a specialist can have at most 50 accesses'), { status: 409 });
  assert.deepEqual(await post(d.port, `/api/problem/${id}/save`, body), { status: 409, body: { ok: false, error: 'a specialist can have at most 50 accesses' } });
  assert.equal(d.p.unseen().length, 1);
  hold.error = null;
  hold.wait = new Promise(r => { hold.go = r; });
  const both = [post(d.port, `/api/problem/${id}/save`, body), post(d.port, `/api/problem/${id}/save`, body)];
  await Promise.race(both);
  hold.go();
  assert.deepEqual((await Promise.all(both)).map(r => r.status).sort(), [200, 404]);
  assert.deepEqual(saved, [[id, body.values]]);
  assert.equal((await post(d.port, `/api/problem/${id}/save`, body)).status, 404);
  assert.deepEqual(d.p.unseen(), []);
  assert.ok(!fs.readFileSync(d.file, 'utf8').includes('value-example'));
  const login = d.p.raise({ session: 'chat-a', cwd: '/work/a', kind: 'login', text: 'x', login: { bot: 'writer', site: null } });
  assert.equal((await post(d.port, `/api/problem/${login}/logged-in`, {})).status, 200);
  assert.deepEqual([loggedIn, d.p.unseen()], [[login], []]);
});

test('bot calls and scheduled fresh chats can report like any chat', { skip: process.platform === 'darwin' }, async t => {
  const d = await dash(t, tmpDir(t));
  d.peer.pids = [6000];
  assert.equal((await post(d.port, '/api/problem', { text: 'the token is refused', kind: 'credential' })).status, 200);
  d.peer.pids = [7000];
  assert.equal((await post(d.port, '/api/problem', { text: 'gh fails without an error' })).status, 200);
  assert.deepEqual(d.p.all().map(p => [p.session, p.cwd, p.kind]), [['claude-chat-261210-0700', '/work/b', 'other'], ['claude-spec-writer-261210-0900', '/work/bots/writer', 'credential']]);
});

test('a report from outside a chat or from a terminal session is refused and nothing is kept', async t => {
  const d = await dash(t, tmpDir(t));
  for (const pids of [[], null, [5000], [4242, 6000]]) {
    d.peer.pids = pids;
    assert.deepEqual(await post(d.port, '/api/problem', { text: 'x' }), { status: 403, body: { ok: false, error: 'run this from a chat the dashboard runs' } }, JSON.stringify(pids));
  }
  assert.deepEqual(d.p.all(), []);
  assert.equal(d.reported.length, 0);
  assert.ok(!fs.existsSync(d.file));
});

test('bad reports get 400 before the caller is checked, wrong methods 405 and unknown routes 404', async t => {
  const calls = { n: 0 };
  const d = await dash(t, tmpDir(t), { caller: async () => { calls.n++; return null; } });
  for (const body of [{ text: '' }, { text: '   ' }, { text: 5 }, {}, { text: 'x', kind: 'nope' }, { text: 'x', kind: 3 }, [1]]) assert.equal((await post(d.port, '/api/problem', body)).status, 400, JSON.stringify(body));
  assert.deepEqual((await post(d.port, '/api/problem', '{"text":')).body, { ok: false, error: 'bad request body' });
  assert.equal(calls.n, 0);
  assert.equal((await post(d.port, '/api/problem', undefined, 'GET')).status, 405);
  assert.equal((await post(d.port, '/api/problems', {})).status, 405);
  assert.equal((await post(d.port, '/api/problem/x/y/z', {})).status, 404);
  assert.equal((await post(d.port, '/api/problem/abc/open', {})).status, 404);
});

test('long text is cut to 2000 characters and only the newest 200 reports are kept', { skip: process.platform === 'darwin' }, async t => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'problems.json');
  fs.writeFileSync(file, JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ id: `old${String(i).padStart(13, '0')}`, at: 1000 - i, session: 'chat-a', cwd: '/work/a', kind: 'other', text: `old ${i}`, seen: true }))));
  const d = await dash(t, dir);
  assert.equal((await post(d.port, '/api/problem', { text: 'y'.repeat(2500) })).status, 200);
  const all = d.p.all();
  assert.equal(all.length, 200);
  assert.equal(all[0].text, 'y'.repeat(2000));
  assert.equal(all[199].text, 'old 198');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 200);
  assert.deepEqual(d.p.unseen(), [all[0]]);
});

test('seen marks a report, takes it off the unseen list and survives a restart', { skip: process.platform === 'darwin' }, async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const { id } = (await post(d.port, '/api/problem', { text: 'x', kind: 'tool' })).body;
  const before = d.changes.n;
  assert.equal((await post(d.port, `/api/problem/${id}/seen`, {})).status, 403);
  assert.deepEqual(d.p.unseen().map(p => p.id), [id]);
  d.peer.pids = [9000];
  assert.deepEqual(await post(d.port, `/api/problem/${id}/seen`, {}), { status: 200, body: { ok: true } });
  assert.deepEqual(await post(d.port, `/api/problem/${id}/seen`, {}), { status: 200, body: { ok: true } });
  assert.equal(d.changes.n, before + 1);
  assert.deepEqual(d.p.unseen(), []);
  assert.equal(d.p.all()[0].seen, true);
  assert.equal((await post(d.port, '/api/problem/' + 'z'.repeat(16) + '/seen', {})).status, 404);
  assert.equal((await post(d.port, '/api/problem/bad/seen', {})).status, 404);
  assert.equal((await post(d.port, `/api/problem/${id}/seen`, undefined, 'GET')).status, 405);
  const again = createProblems({ file: path.join(dir, 'problems.json') });
  assert.deepEqual(again.all().map(p => [p.id, p.seen]), [[id, true]]);
  assert.deepEqual(again.unseen(), []);
});

test('the same report from the same bot or chat raises the count and time of the unseen one', async t => {
  let now = 1000;
  const d = await dash(t, tmpDir(t), { now: () => now, isBot: cwd => cwd.startsWith('/work/bots/') });
  const card = { session: 'claude-a', cwd: '/work/bots/browser', kind: 'tool', text: 'upload is refused' };
  const id = d.p.raise(card);
  const other = d.p.raise({ ...card, session: 'claude-c', cwd: '/work/b' });
  const second = d.p.raise({ ...card, session: 'claude-d', cwd: '/work/b' });
  assert.equal(d.p.all()[0].count, undefined);
  now = 2000;
  assert.equal(d.p.raise({ ...card, session: 'claude-b' }), id);
  assert.deepEqual(d.p.all().map(p => [p.id, p.session, p.at, p.count]), [[id, 'claude-b', 2000, 2], [second, 'claude-d', 1000, undefined], [other, 'claude-c', 1000, undefined]]);
  assert.equal(d.p.raise(card), id);
  assert.equal(d.p.all()[0].count, 3);
  assert.notEqual(d.p.raise({ ...card, kind: 'other' }), id);
  assert.notEqual(d.p.raise({ ...card, text: 'upload failed' }), id);
  d.p.closeCards(undefined);
  assert.notEqual(d.p.raise(card), id);
});

function fake(t, status, body) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      seen.push({ method: req.method, url: req.url, body: text ? JSON.parse(text) : null });
      json(res, status, body);
    });
  });
  t.after(() => srv.close());
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, seen })));
}

function io() {
  const o = { outs: [], errs: [] };
  o.out = s => o.outs.push(s); o.err = s => o.errs.push(s);
  return o;
}
const envOf = d => ({ BEAST_DASH_PORT: String(d.port) });

test('parse reads the text, --kind and --list', () => {
  assert.deepEqual(parse(['tool broke', '--kind', 'tool']), { args: ['tool broke'], kind: 'tool' });
  assert.deepEqual(parse(['--kind=credential', 'x']), { args: ['x'], kind: 'credential' });
  assert.deepEqual(parse(['--list']), { args: [], list: true });
  assert.throws(() => parse(['x', '--kind']), /needs a value/);
  assert.throws(() => parse(['x', '--bogus']), /unknown flag/);
});

test('bd-report posts the text and kind and prints reported', async t => {
  const d = await fake(t, 200, { ok: true, id: 'a'.repeat(16) });
  const o = io();
  assert.equal(await main(['the token is refused', '--kind', 'credential'], envOf(d), o), 0);
  assert.deepEqual(d.seen, [{ method: 'POST', url: '/api/problem', body: { text: 'the token is refused', kind: 'credential' } }]);
  assert.deepEqual(o.outs, ['reported']);
  assert.deepEqual(o.errs, []);
  assert.equal(await main(['x'], envOf(d), io()), 0);
  assert.deepEqual(d.seen[1].body, { text: 'x', kind: 'other' });
});

test('bd-report --list prints every kept report with its text indented', async t => {
  const at = new Date(2026, 11, 10, 14, 32).getTime();
  const d = await fake(t, 200, { ok: true, problems: [{ id: 'a'.repeat(16), at, session: 'chat-a', cwd: '/work/a', kind: 'tool', text: 'gh fails\nwith no error', seen: false }, { id: 'b'.repeat(16), at, session: 'chat-b', cwd: '/work/b', kind: 'other', text: 'x', seen: true }] });
  const o = io();
  assert.equal(await main(['--list'], envOf(d), o), 0);
  assert.deepEqual(d.seen, [{ method: 'GET', url: '/api/problems', body: null }]);
  assert.deepEqual(o.outs, ['2026-12-10 14:32\ttool\tchat-a\tunseen\n  gh fails\n  with no error', '2026-12-10 14:32\tother\tchat-b\tseen\n  x']);
  const none = io();
  assert.equal(await main(['--list'], envOf(await fake(t, 200, { ok: true, problems: [] })), none), 0);
  assert.deepEqual(none.outs, ['no reports']);
});

test('refused and unreachable map to their exit codes', async t => {
  const ref = io();
  assert.equal(await main(['x'], envOf(await fake(t, 403, { ok: false, error: 'run this from a chat the dashboard runs' })), ref), 1);
  assert.deepEqual(ref.errs, ['bd-report: run this from a chat the dashboard runs']);
  assert.deepEqual(ref.outs, []);
  const closed = net.createServer();
  await new Promise(r => closed.listen(0, '127.0.0.1', r));
  const free = closed.address().port;
  await new Promise(r => closed.close(r));
  const un = io();
  assert.equal(await main(['x'], { BEAST_DASH_PORT: String(free) }, un), 3);
  assert.match(un.errs.join('\n'), /cannot reach the dashboard/);
});

test('usage errors exit 2', async () => {
  for (const argv of [[], ['a', 'b'], ['  '], ['x', '--kind', 'nope'], ['x', '--bogus'], ['--list', 'x'], ['--list', '--kind', 'tool']]) {
    const o = io();
    assert.equal(await main(argv, { BEAST_DASH_PORT: '1' }, o), 2, argv.join(' '));
    assert.equal(o.outs.length, 0);
  }
  const h = io();
  assert.equal(await main(['--help'], {}, h), 0);
  assert.match(h.outs[0], /--kind/);
});
