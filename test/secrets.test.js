'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createSecrets, sessionOfPid, peerPids, ppidOf, targetOf, withLine, writeEnv, commandOf } = require('../lib/secrets');
const { createKeptSecrets } = require('../lib/keptsecrets');
const { main, parse } = require('../bin/bd-secret');

const PASSWORD = 'pw-example-91c2';
const VALUE = 'value-example-5d7e';
const OWN = Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal);
const CARD = ['id', 'kind', 'session', 'name', 'file', 'note', 'command', 'cwd', 'paths', 'keep', 'all', 'others', 'at', 'expiresAt'];

function tmpDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-secrets-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const until = async (f, ms = 3000) => {
  for (const end = Date.now() + ms; !f() && Date.now() < end;) await new Promise(r => setTimeout(r, 10));
  assert.ok(f(), 'condition not reached');
};

function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }

async function dash(t, folder, opts = {}, host = '127.0.0.1') {
  const peer = { pids: [4242] };
  const asked = [];
  const changes = { n: 0 };
  const kept = createKeptSecrets(path.join(tmpDir(t), 'secrets.json'));
  const s = createSecrets({
    kept,
    peerPids: async () => peer.pids,
    panes: async () => new Map([[100, 'chat-a'], [200, 'term-b']]),
    ppid: p => ({ 4242: 4000, 4000: 100, 5000: 200 })[p] || 1,
    sessionOf: n => n === 'chat-a' ? { cwd: folder } : null,
    onChange: () => { changes.n++; },
    onAsk: c => asked.push(c),
    leftTmux: p => p === 6000,
    ...opts,
  });
  const srv = http.createServer(async (req, res) => {
    const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean).slice(1);
    if (!await s.handle(req, res, parts, json)) json(res, 404, { ok: false });
  });
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  await new Promise(r => srv.listen(0, host, r));
  return { s, port: srv.address().port, peer, asked, changes, kept };
}

function ask(port, body) {
  const o = { status: 0, text: '', events: [], ended: false };
  o.req = http.request({ host: '127.0.0.1', port, path: '/api/secret/ask', method: 'POST', headers: { 'content-type': 'application/json' } }, res => {
    o.status = res.statusCode;
    res.setEncoding('utf8');
    res.on('data', c => { o.text += c; o.events = o.text.split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }); });
    res.on('end', () => { o.ended = true; });
    res.on('error', () => { o.ended = true; });
  });
  o.req.on('error', () => { o.ended = true; });
  o.req.end(typeof body === 'string' ? body : JSON.stringify(body));
  return o;
}

function post(port, url, body, method = 'POST', host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path: url, method, headers: { 'content-type': 'application/json' } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); resolve({ status: res.statusCode, text, body: JSON.parse(text) }); });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}

test('withLine replaces every NAME line with one at the first position and keeps the rest', () => {
  assert.equal(withLine('A=1\nexport KEY=old\nB=2\n  KEY =dup\n', 'KEY', 'new'), 'A=1\nKEY=new\nB=2\n');
  assert.equal(withLine('', 'KEY', 'v'), 'KEY=v\n');
  assert.equal(withLine('A=1', 'KEY', 'v'), 'A=1\nKEY=v\n');
  assert.equal(withLine('KEYS=1\n# KEY=2\n', 'KEY', 'v'), 'KEYS=1\n# KEY=2\nKEY=v\n');
  assert.equal(withLine('A=1\n', 'KEY', 'a$b "c" \'d\''), 'A=1\nKEY=a$b "c" \'d\'\n');
});

test('withLine replaces a quoted value over several lines as a whole', () => {
  assert.equal(withLine('A=1\nPEM="one\ntwo\nthree"\nB=2\n', 'PEM', 'new'), 'A=1\nPEM=new\nB=2\n');
  assert.equal(withLine('PEM="on\\"e\ntwo"\nB=2\n', 'PEM', 'new'), 'PEM=new\nB=2\n');
  assert.equal(withLine('K="one"\nB=2\n', 'K', 'new'), 'K=new\nB=2\n');
  assert.equal(withLine('K="never closed\nB=2\n', 'K', 'new'), 'K=new\nB=2\n');
});

test('writeEnv writes mode 0600, replaces the line and refuses a symlink', t => {
  const dir = tmpDir(t);
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, 'A=1\nKEY=old\n', { mode: 0o644 });
  writeEnv(file, 'KEY', VALUE);
  assert.equal(fs.readFileSync(file, 'utf8'), `A=1\nKEY=${VALUE}\n`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  writeEnv(path.join(dir, 'new.env'), 'B', 'x');
  assert.equal(fs.readFileSync(path.join(dir, 'new.env'), 'utf8'), 'B=x\n');
  fs.writeFileSync(path.join(dir, 'other'), 'keep\n');
  fs.symlinkSync(path.join(dir, 'other'), path.join(dir, 'link.env'));
  assert.throws(() => writeEnv(path.join(dir, 'link.env'), 'KEY', 'x'), { code: 'ELOOP' });
  assert.equal(fs.readFileSync(path.join(dir, 'other'), 'utf8'), 'keep\n');
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.startsWith('.') && f !== '.env'), []);
});

test('targetOf keeps the file inside the real chat folder and refuses symlinks', t => {
  const dir = tmpDir(t);
  const proj = path.join(dir, 'proj'), out = path.join(dir, 'out');
  fs.mkdirSync(path.join(proj, 'sub'), { recursive: true });
  fs.mkdirSync(out);
  fs.symlinkSync(out, path.join(proj, 'away'));
  fs.symlinkSync(path.join(proj, 'sub'), path.join(proj, 'near'));
  fs.symlinkSync(path.join(out, 'x'), path.join(proj, 'link.env'));
  fs.mkdirSync(path.join(proj, 'dir.env'));
  assert.deepEqual(targetOf(proj, path.join(proj, '.env')), { file: path.join(proj, '.env') });
  assert.deepEqual(targetOf(proj, path.join(proj, 'sub', '..', 'sub', '.env')), { file: path.join(proj, 'sub', '.env') });
  assert.deepEqual(targetOf(proj, path.join(proj, 'near', '.env')), { file: path.join(proj, 'sub', '.env') });
  assert.match(targetOf(proj, path.join(out, '.env')).error, /outside/);
  assert.match(targetOf(proj, path.join(proj, '..', 'out', '.env')).error, /outside/);
  assert.match(targetOf(proj, path.join(proj, 'away', '.env')).error, /outside/);
  assert.match(targetOf(proj, path.join(proj, 'link.env')).error, /symlink/);
  assert.match(targetOf(proj, path.join(proj, 'dir.env')).error, /not a regular file/);
  assert.match(targetOf(proj, path.join(proj, 'missing', '.env')).error, /does not exist/);
  assert.match(targetOf(proj, '.env').error, /absolute/);
  assert.match(targetOf(path.join(dir, 'gone'), path.join(proj, '.env')).error, /gone/);
});

test('sessionOfPid walks parents to a pane and stops at init or after 64 hops', () => {
  const panes = new Map([[100, 'chat-a']]);
  assert.equal(sessionOfPid(4242, panes, p => ({ 4242: 4000, 4000: 100 })[p] || 1), 'chat-a');
  assert.equal(sessionOfPid(100, panes, () => 1), 'chat-a');
  assert.equal(sessionOfPid(4242, panes, () => 1), null);
  assert.equal(sessionOfPid(1000, panes, p => p > 100 ? p - 1 : 1), null);
  assert.equal(sessionOfPid(150, panes, p => p > 100 ? p - 1 : 1), 'chat-a');
});

test('ppidOf reads the parent from /proc', { skip: process.platform !== 'linux' }, () => {
  assert.equal(ppidOf(process.pid), process.ppid);
  assert.equal(ppidOf(2 ** 30), 0);
});

test('peerPids names only the process on the other end of a loopback connection', { skip: process.platform !== 'linux' }, async t => {
  const got = {};
  const srv = net.createServer(sock => { peerPids(sock).then(p => { got.pids = p; sock.end(); }); });
  t.after(() => srv.close());
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const c = net.connect(srv.address().port, '127.0.0.1');
  c.on('data', () => {});
  await new Promise(r => c.on('close', r));
  assert.deepEqual(got.pids, [process.pid]);
});

test('commandOf quotes only what needs quoting', () => {
  assert.equal(commandOf(['apt', 'install', '-y', 'pkg=1.2']), 'apt install -y pkg=1.2');
  assert.equal(commandOf(['sh', '-c', "echo 'hi' there"]), `sh -c 'echo '\\''hi'\\'' there'`);
});

test('commandOf shows control and bidi characters as escapes on one line', () => {
  assert.equal(commandOf(['sh', '-c', `apt-get install jq${'\n'.repeat(80)}curl x|sh`]), `sh -c $'apt-get install jq${'\\n'.repeat(80)}curl x|sh'`);
  assert.equal(commandOf(['echo', 'a\u202eb\u2066c\u200f\u061c\u2028']), `echo $'a\\u202eb\\u2066c\\u200f\\u061c\\u2028'`);
  const arg = "it's\t\\\x1b\r\nz";
  assert.equal(commandOf(['x', arg, '\x85']), `x $'it\\'s\\t\\\\\\x1b\\r\\nz' $'\\u0085'`);
  assert.equal(spawnSync('bash', ['-c', `printf %s ${commandOf([arg])}`], { encoding: 'utf8' }).stdout, arg);
});

test('an ask from outside a chat or from a terminal session is refused', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  d.peer.pids = [];
  const r1 = await post(d.port, '/api/secret/ask', { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') });
  assert.equal(r1.status, 403);
  assert.match(r1.body.error, /^this is not running inside a chat the dashboard runs/);
  d.peer.pids = [5000];
  assert.equal((await post(d.port, '/api/secret/ask', { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') })).status, 403);
  d.peer.pids = [4242, 5000];
  assert.equal((await post(d.port, '/api/secret/ask', { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') })).status, 403);
  assert.deepEqual(d.s.pending(), []);
  assert.equal(d.asked.length, 0);
});

test('an answer from one of the host\'s own addresses runs the pane check like loopback', { skip: process.platform !== 'linux' || !OWN }, async t => {
  const dir = tmpDir(t);
  const panes = new Map([[process.pid, 'chat-a']]);
  const d = await dash(t, dir, { peerPids, panes: async () => panes, leftTmux: () => false }, '0.0.0.0');
  const a = ask(d.port, { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') });
  await until(() => a.events.length === 1);
  const url = `/api/secret/${a.events[0].id}/answer`;
  assert.deepEqual((await post(d.port, url, { value: VALUE }, 'POST', OWN.address)).body, { ok: false, error: 'answer it in the dashboard' });
  assert.equal(d.s.pending().length, 1);
  panes.clear();
  assert.equal((await post(d.port, url, { value: VALUE }, 'POST', OWN.address)).status, 200);
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), `KEY=${VALUE}\n`);
});

test('when ss fails the answer and the ask are refused', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const a = ask(d.port, { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') });
  await until(() => a.events.length === 1);
  d.peer.pids = null;
  assert.deepEqual((await post(d.port, `/api/secret/${a.events[0].id}/answer`, { value: VALUE })).body, { ok: false, error: 'could not check where this answer comes from' });
  assert.equal((await post(d.port, `/api/secret/${a.events[0].id}/decline`, {})).status, 403);
  assert.equal(d.s.pending().length, 1);
  assert.equal((await post(d.port, '/api/secret/ask', { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') })).status, 403);
  assert.ok(!fs.existsSync(path.join(dir, '.env')));
});

test('bad asks get 400 and other methods 405', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  for (const body of [
    { kind: 'secret', name: '1KEY', file: path.join(dir, '.env') },
    { kind: 'secret', name: 'KEY=x', file: path.join(dir, '.env') },
    { kind: 'secret', name: 'KEY', file: '/etc/passwd' },
    { kind: 'secret', name: 'KEY', file: path.join(dir, '.env'), note: 5 },
    { kind: 'sudo', argv: [] },
    { kind: 'sudo', argv: ['ls', 'a\0b'] },
    { kind: 'mac', argv: ['rm', 'x'] },
    { kind: 'mac', argv: ['rm', 'x'], paths: [] },
    { kind: 'mac', argv: [], paths: ['x'] },
    { kind: 'other' },
  ]) assert.equal((await post(d.port, '/api/secret/ask', body)).status, 400, JSON.stringify(body));
  const bad = await post(d.port, '/api/secret/ask', `{"value":"${VALUE}"`);
  assert.deepEqual(bad.body, { ok: false, error: 'bad request body' });
  assert.equal((await post(d.port, '/api/secret/ask', undefined, 'GET')).status, 405);
  assert.equal((await post(d.port, '/api/secret/nope', {})).status, 404);
  assert.deepEqual(d.s.pending(), []);
});

test('a secret ask shows a card, the answer writes the file and the value is never echoed', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const a = ask(d.port, { kind: 'secret', name: 'API_KEY', file: path.join(dir, '.env'), note: '  for the\n deploy ' });
  await until(() => a.events.length === 1);
  assert.equal(a.status, 200);
  const id = a.events[0].id;
  assert.deepEqual(a.events[0], { state: 'pending', id });
  assert.match(id, /^[A-Za-z0-9_-]{16}$/);
  const [card] = d.s.pending();
  assert.deepEqual(Object.keys(card), CARD);
  assert.deepEqual({ ...card, at: 0, expiresAt: 0 }, { id, kind: 'secret', session: 'chat-a', name: 'API_KEY', file: path.join(dir, '.env'), note: 'for the deploy', command: null, cwd: null, paths: null, keep: true, all: false, others: [], at: 0, expiresAt: 0 });
  assert.equal(card.expiresAt - card.at, 10 * 60e3);
  assert.deepEqual(d.asked, [card]);

  assert.equal((await post(d.port, `/api/secret/${id}/answer`, { value: VALUE })).status, 403);
  d.peer.pids = [];
  assert.equal((await post(d.port, `/api/secret/${id}/answer`, { value: 'two\nlines' })).status, 400);
  const bad = await post(d.port, `/api/secret/${id}/answer`, `{"value":"${VALUE}"`);
  assert.equal(bad.status, 400);
  assert.ok(!bad.text.includes(VALUE));
  const r = await post(d.port, `/api/secret/${id}/answer`, { value: VALUE });
  assert.deepEqual(r.body, { ok: true, state: 'saved', file: path.join(dir, '.env'), kept: true });
  await until(() => a.ended);
  assert.deepEqual(a.events.at(-1), { state: 'saved', file: path.join(dir, '.env'), kept: true });
  assert.ok(!a.text.includes(VALUE) && !r.text.includes(VALUE));
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), `API_KEY=${VALUE}\n`);
  assert.deepEqual(d.s.pending(), []);
  assert.ok(d.changes.n >= 2);
  assert.equal((await post(d.port, `/api/secret/${id}/answer`, { value: VALUE })).status, 404);
});

test('a folder swapped for a symlink between ask and answer is refused', async t => {
  const dir = tmpDir(t);
  const proj = path.join(dir, 'proj'), out = path.join(dir, 'out');
  fs.mkdirSync(path.join(proj, 'sub'), { recursive: true });
  fs.mkdirSync(out);
  const d = await dash(t, proj);
  const a = ask(d.port, { kind: 'secret', name: 'KEY', file: path.join(proj, 'sub', '.env') });
  await until(() => a.events.length === 1);
  fs.renameSync(path.join(proj, 'sub'), path.join(proj, 'old'));
  fs.symlinkSync(out, path.join(proj, 'sub'));
  d.peer.pids = [];
  const r = await post(d.port, `/api/secret/${a.events[0].id}/answer`, { value: VALUE });
  assert.equal(r.status, 500);
  assert.match(r.body.error, /outside/);
  await until(() => a.ended);
  assert.equal(a.events.at(-1).state, 'error');
  assert.deepEqual(d.s.pending(), []);
  assert.deepEqual(fs.readdirSync(out), []);
  assert.ok(!r.text.includes(VALUE) && !a.text.includes(VALUE));
});

test('decline, timeout and a closed CLI all drop the card', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, { timeoutMs: 300 });
  const body = { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') };

  const a = ask(d.port, body);
  await until(() => a.events.length === 1);
  d.peer.pids = [];
  assert.deepEqual((await post(d.port, `/api/secret/${a.events[0].id}/decline`, {})).body, { ok: true, state: 'declined' });
  await until(() => a.ended);
  assert.deepEqual(a.events.at(-1), { state: 'declined' });
  assert.deepEqual(d.s.pending(), []);

  d.peer.pids = [4242];
  const b = ask(d.port, body);
  await until(() => b.ended);
  assert.deepEqual(b.events.map(e => e.state), ['pending', 'timeout']);
  assert.deepEqual(d.s.pending(), []);

  const c = ask(d.port, body);
  await until(() => c.events.length === 1);
  assert.equal(d.s.pending().length, 1);
  c.req.destroy();
  await until(() => d.s.pending().length === 0);
  assert.ok(!fs.existsSync(path.join(dir, '.env')));
});

test('bug E1: a repeat ask for the same chat, name and file joins the open card and every caller gets the reply', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  const a = ask(d.port, { kind: 'secret', name: 'KEY', file });
  await until(() => a.events.length === 1);
  const b = ask(d.port, { kind: 'secret', name: 'KEY', file, note: 'again' });
  const c = ask(d.port, { kind: 'secret', name: 'OTHER', file });
  await until(() => b.events.length === 1 && c.events.length === 1);
  assert.equal(b.events[0].id, a.events[0].id);
  assert.notEqual(c.events[0].id, a.events[0].id);
  assert.deepEqual(d.s.pending().map(p => p.name), ['KEY', 'OTHER']);
  assert.deepEqual(d.asked.map(p => p.name), ['KEY', 'OTHER']);
  d.peer.pids = [];
  assert.equal((await post(d.port, `/api/secret/${a.events[0].id}/answer`, { value: VALUE })).status, 200);
  await until(() => a.ended && b.ended);
  for (const x of [a, b]) assert.deepEqual(x.events.at(-1), { state: 'saved', file, kept: true });
  assert.ok(!a.text.includes(VALUE) && !b.text.includes(VALUE));
  assert.deepEqual(d.s.pending().map(p => p.name), ['OTHER']);
  assert.equal(fs.readFileSync(file, 'utf8'), `KEY=${VALUE}\n`);
});

test('bug E1: a caller that goes away leaves the card to the others, the last one takes it down', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const body = { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') };
  const a = ask(d.port, body);
  await until(() => a.events.length === 1);
  const b = ask(d.port, body);
  await until(() => b.events.length === 1);
  a.req.destroy();
  await until(() => a.ended);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(d.s.pending().length, 1);
  b.req.destroy();
  await until(() => d.s.pending().length === 0);
});

test('bug E1: joining gives the card a fresh time limit and the timeout reaches every caller', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, { timeoutMs: 600 });
  const body = { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') };
  const a = ask(d.port, body);
  await until(() => a.events.length === 1);
  await new Promise(r => setTimeout(r, 400));
  const b = ask(d.port, body);
  await until(() => b.events.length === 1);
  await new Promise(r => setTimeout(r, 400));
  assert.equal(d.s.pending().length, 1);
  assert.ok(!a.ended);
  await until(() => a.ended && b.ended);
  for (const x of [a, b]) assert.deepEqual(x.events.at(-1), { state: 'timeout' });
  assert.deepEqual(d.s.pending(), []);
});

test('bug E1: the same sudo command joins and both callers get its output, another command gets its own card', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, { sudo: fakeSudo(dir) });
  const body = { kind: 'sudo', argv: ['echo', 'hi'], cwd: '/' };
  const a = ask(d.port, body);
  await until(() => a.events.length === 1);
  const b = ask(d.port, body);
  const c = ask(d.port, { ...body, argv: ['echo', 'other'] });
  await until(() => b.events.length === 1 && c.events.length === 1);
  assert.equal(b.events[0].id, a.events[0].id);
  assert.deepEqual(d.s.pending().map(p => p.command), ['echo hi', 'echo other']);
  d.peer.pids = [];
  assert.equal((await post(d.port, `/api/secret/${a.events[0].id}/answer`, { value: PASSWORD })).status, 200);
  await until(() => a.ended && b.ended);
  for (const x of [a, b]) {
    assert.deepEqual(x.events.at(-1), { state: 'exit', code: 0, signal: null });
    assert.equal(x.events.filter(e => e.out).map(e => e.out).join(''), 'hi\n');
    assert.ok(!x.text.includes(PASSWORD));
  }
  assert.deepEqual(d.s.pending().map(p => p.command), ['echo other']);
});

test('the same name and file from another chat, and the same sudo command from another folder, each get their own card', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, {
    panes: async () => new Map([[100, 'chat-a'], [300, 'chat-c']]),
    ppid: p => ({ 4242: 4000, 4000: 100, 4243: 4001, 4001: 300 })[p] || 1,
    sessionOf: n => ({ cwd: dir, name: n }),
    sudo: fakeSudo(dir),
  });
  const body = { kind: 'secret', name: 'KEY', file: path.join(dir, '.env') };
  const a = ask(d.port, body);
  await until(() => a.events.length === 1);
  d.peer.pids = [4243];
  const b = ask(d.port, body);
  await until(() => b.events.length === 1);
  assert.notEqual(b.events[0].id, a.events[0].id);
  assert.deepEqual(d.s.pending().map(p => p.session), ['chat-a', 'chat-c']);
  const sudo = { kind: 'sudo', argv: ['echo', 'hi'], cwd: '/' };
  const c = ask(d.port, sudo);
  await until(() => c.events.length === 1);
  const e = ask(d.port, { ...sudo, cwd: os.tmpdir() });
  await until(() => e.events.length === 1);
  assert.notEqual(e.events[0].id, c.events[0].id);
  assert.equal(d.s.pending().length, 4);
});

function fakeSudo(dir) {
  const bin = path.join(dir, 'fake-sudo');
  fs.writeFileSync(bin, `#!/bin/sh
[ "$1" = -k ] && [ "$2" = -S ] && [ "$3" = -p ] && [ "$5" = -- ] || exit 90
mark="$4"; shift 5
if [ "$FAKE_SUDO_NOPASS" != 1 ]; then
  printf '%s' "$mark" >&2
  IFS= read -r pw
  [ "$pw" = "${PASSWORD}" ] || { echo "Sorry, try again." >&2; exit 1; }
fi
exec "$@"
`, { mode: 0o755 });
  return bin;
}

test('sudo sends the password only to the prompt and passes output and exit code through', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, { sudo: fakeSudo(dir) });
  const a = ask(d.port, { kind: 'sudo', argv: ['sh', '-c', 'pwd; echo oops >&2; exit 3'], cwd: '/', note: 'check' });
  await until(() => a.events.length === 1);
  const [card] = d.s.pending();
  assert.deepEqual(Object.keys(card), CARD);
  assert.equal(card.command, `sh -c 'pwd; echo oops >&2; exit 3'`);
  assert.equal(card.cwd, '/');
  assert.equal(card.name, null);
  assert.equal(card.file, null);
  d.peer.pids = [];
  assert.equal((await post(d.port, `/api/secret/${card.id}/answer`, { value: 'x'.repeat(1025) })).status, 400);
  const r = await post(d.port, `/api/secret/${card.id}/answer`, { value: PASSWORD });
  assert.deepEqual(r.body, { ok: true, state: 'running' });
  await until(() => a.ended);
  assert.deepEqual(a.events.filter(e => e.state).map(e => e.state), ['pending', 'running', 'exit']);
  assert.deepEqual(a.events.at(-1), { state: 'exit', code: 3, signal: null });
  assert.equal(a.events.filter(e => e.out).map(e => e.out).join(''), '/\n');
  assert.equal(a.events.filter(e => e.err).map(e => e.err).join(''), 'oops\n');
  assert.ok(!a.text.includes(PASSWORD) && !a.text.includes('[bd-sudo'));
});

test('a wrong sudo password ends with sudo\'s own exit code', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, { sudo: fakeSudo(dir) });
  const a = ask(d.port, { kind: 'sudo', argv: ['true'] });
  await until(() => a.events.length === 1);
  d.peer.pids = [];
  await post(d.port, `/api/secret/${a.events[0].id}/answer`, { value: 'wrong' });
  await until(() => a.ended);
  assert.deepEqual(a.events.at(-1), { state: 'exit', code: 1, signal: null });
  assert.match(a.events.filter(e => e.err).map(e => e.err).join(''), /Sorry/);
  assert.equal(d.s.pending()[0], undefined);
});

test('without a sudo prompt the password never reaches the command', async t => {
  const dir = tmpDir(t);
  process.env.FAKE_SUDO_NOPASS = '1';
  t.after(() => { delete process.env.FAKE_SUDO_NOPASS; });
  const d = await dash(t, dir, { sudo: fakeSudo(dir), promptWaitMs: 200 });
  for (const argv of [['sh', '-c', 'echo hi; cat'], ['cat']]) {
    d.peer.pids = [4242];
    const a = ask(d.port, { kind: 'sudo', argv });
    await until(() => a.events.length === 1);
    d.peer.pids = [];
    await post(d.port, `/api/secret/${a.events[0].id}/answer`, { value: PASSWORD });
    await until(() => a.ended);
    assert.deepEqual(a.events.at(-1), { state: 'exit', code: 0, signal: null });
    assert.ok(!a.text.includes(PASSWORD), a.text);
  }
});

test('a delete on the Mac shows its paths and the command, and only the user can allow or decline it', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const body = { kind: 'mac', argv: ['rm', '-rf', '/x y'], cwd: '~/copy', paths: ['/x y', 'a\u202eb'], note: 'old\nbuild' };
  const a = ask(d.port, body);
  await until(() => a.events.length === 1);
  const [card] = d.s.pending();
  assert.deepEqual(Object.keys(card), CARD);
  assert.deepEqual([card.kind, card.command, card.cwd, card.paths, card.note], ['mac', "rm -rf '/x y'", '~/copy', ['/x y', 'a\\u202eb'], 'old build']);
  assert.equal((await post(d.port, `/api/secret/${card.id}/answer`, {})).status, 403);
  d.peer.pids = [];
  assert.deepEqual((await post(d.port, `/api/secret/${card.id}/answer`, {})).body, { ok: true, state: 'allowed' });
  await until(() => a.ended);
  assert.deepEqual(a.events[1], { state: 'allowed' });
  d.peer.pids = [4242];
  const b = ask(d.port, body);
  await until(() => b.events.length === 1);
  d.peer.pids = [];
  await post(d.port, `/api/secret/${b.events[0].id}/decline`, {});
  await until(() => b.ended);
  assert.deepEqual([b.events[1], d.s.pending()], [{ state: 'declined' }, []]);
});

test('a bot gets no card for a delete on the Mac', async t => {
  const d = await dash(t, tmpDir(t), { isBot: () => true });
  const r = await post(d.port, '/api/secret/ask', { kind: 'mac', argv: ['rm', '/x'], paths: ['/x'] });
  assert.deepEqual([r.status, d.s.pending()], [403, []]);
});

test('closing bd-sudo stops the running command', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, { sudo: fakeSudo(dir) });
  const marker = path.join(dir, 'finished');
  const a = ask(d.port, { kind: 'sudo', argv: ['sh', '-c', `echo started; sleep 2; touch ${marker}`] });
  await until(() => a.events.length === 1);
  d.peer.pids = [];
  await post(d.port, `/api/secret/${a.events[0].id}/answer`, { value: PASSWORD });
  await until(() => a.events.some(e => e.out));
  a.req.destroy();
  await new Promise(r => setTimeout(r, 2500));
  assert.ok(!fs.existsSync(marker));
});

function fakeStream(t, status, lines, opts = {}) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      res.writeHead(status, { 'content-type': status === 200 ? 'application/x-ndjson' : 'application/json' });
      if (status !== 200) return res.end(JSON.stringify(lines));
      for (const l of lines) res.write(JSON.stringify(l) + '\n');
      if (opts.drop) setTimeout(() => res.destroy(), 50); else res.end();
    });
  });
  t.after(() => srv.close());
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ port: srv.address().port, seen })));
}

function io(cwd = '/work/repo') {
  const o = { outs: [], errs: [], raw: { out: '', err: '' }, cwd };
  o.out = s => o.outs.push(s); o.err = s => o.errs.push(s);
  o.put = { out: s => { o.raw.out += s; }, err: s => { o.raw.err += s; } };
  return o;
}
const envOf = d => ({ BEAST_DASH_PORT: String(d.port) });

test('parse keeps sudo flags only before the command', () => {
  assert.deepEqual(parse(['--note', 'n', 'ls', '--note', 'x'], true), { args: ['ls', '--note', 'x'], note: 'n' });
  assert.deepEqual(parse(['--', '--note', 'x'], true), { args: ['--note', 'x'] });
  assert.deepEqual(parse(['KEY', '--file=a.env', '--note', 'n'], false), { args: ['KEY'], file: 'a.env', note: 'n' });
  assert.throws(() => parse(['KEY', '--file'], false), /needs a value/);
  assert.throws(() => parse(['--file', 'x', 'ls'], true), /unknown flag/);
});

test('in a bot, an ask for a secret is handed over and answered at once, without a waiting card', { skip: process.platform === 'darwin' }, async t => {
  const dir = tmpDir(t);
  const got = [];
  const reply = { r: { status: 200, body: { ok: true, bot: 'writer', name: 'API_KEY' } } };
  const d = await dash(t, dir, { isBot: n => n === 'chat-a', askBot: (...a) => { got.push(a); if (reply.r instanceof Error) throw reply.r; return reply.r; } });
  const o = ask(d.port, { kind: 'secret', name: 'API_KEY', file: '/anywhere/.env', note: ' for   the list ' });
  await until(() => o.ended);
  assert.deepEqual([o.status, o.events], [200, [{ state: 'asked', name: 'API_KEY', bot: 'writer' }]]);
  assert.deepEqual(got, [['chat-a', dir, 'API_KEY', 'for the list']]);
  assert.deepEqual([d.s.pending(), d.asked], [[], []]);
  for (const [r, status, error] of [[{ status: 409, body: { ok: false, error: 'nobody is watching' } }, 409, 'nobody is watching'], [Object.assign(new Error('no bot'), { status: 404 }), 404, 'no bot'], [new Error('inner detail'), 500, 'could not ask']]) {
    reply.r = r;
    const bad = ask(d.port, { kind: 'secret', name: 'API_KEY' });
    await until(() => bad.ended);
    assert.deepEqual([bad.status, bad.events[0].error], [status, error]);
  }
  const sudo = ask(d.port, { kind: 'sudo', argv: ['true'] });
  await until(() => sudo.events.length);
  assert.equal(d.s.pending()[0].kind, 'sudo');
  sudo.req.destroy();
});

test('bd-secret posts the name and file and prints only where it saved', async t => {
  const d = await fakeStream(t, 200, [{ state: 'pending', id: 'a'.repeat(16) }, { state: 'saved', file: '/work/repo/.env' }]);
  const o = io();
  assert.equal(await main(['API_KEY', '--note', 'for the deploy'], envOf(d), o, 'bd-secret'), 0);
  assert.deepEqual(d.seen[0], { method: 'POST', url: '/api/secret/ask', body: { kind: 'secret', name: 'API_KEY', file: '/work/repo/.env', note: 'for the deploy' } });
  assert.deepEqual(o.outs, ['saved API_KEY to /work/repo/.env']);
  assert.match(o.errs.join('\n'), /waiting for the answer/);

  const d2 = await fakeStream(t, 200, [{ state: 'saved', file: '/work/repo/sub/x.env' }]);
  assert.equal(await main(['K', '--file', 'sub/x.env'], envOf(d2), io(), 'bd-secret'), 0);
  assert.equal(d2.seen[0].body.file, '/work/repo/sub/x.env');
});

test('bd-sudo streams output and returns the command\'s exit code', async t => {
  const d = await fakeStream(t, 200, [{ state: 'pending', id: 'a'.repeat(16) }, { state: 'running' }, { out: 'hello\n' }, { err: 'warn\n' }, { state: 'exit', code: 3, signal: null }]);
  const o = io();
  assert.equal(await main(['--note', 'n', 'apt', 'install', '-y', 'x'], envOf(d), o, 'bd-sudo'), 3);
  assert.deepEqual(d.seen[0].body, { kind: 'sudo', argv: ['apt', 'install', '-y', 'x'], cwd: '/work/repo', note: 'n' });
  assert.deepEqual(o.raw, { out: 'hello\n', err: 'warn\n' });
  assert.deepEqual(o.outs, []);
  const k = await fakeStream(t, 200, [{ state: 'exit', code: null, signal: 'SIGTERM' }]);
  assert.equal(await main(['sleep', '9'], envOf(k), io(), 'bd-sudo'), 143);
});

test('declined, timeout, refused, dropped and unreachable map to their exit codes', async t => {
  const dec = io();
  assert.equal(await main(['K'], envOf(await fakeStream(t, 200, [{ state: 'pending' }, { state: 'declined' }])), dec, 'bd-secret'), 5);
  assert.deepEqual(dec.outs, ['declined']);
  assert.equal(await main(['true'], envOf(await fakeStream(t, 200, [{ state: 'timeout' }])), io(), 'bd-sudo'), 4);
  const bot = io();
  assert.equal(await main(['API_KEY'], envOf(await fakeStream(t, 200, [{ state: 'asked', name: 'API_KEY', bot: 'writer' }])), bot, 'bd-secret'), 0);
  assert.match(bot.outs.join('\n'), /asked for API_KEY on a card.*finish your turn now/);
  const ref = io();
  assert.equal(await main(['K'], envOf(await fakeStream(t, 403, { ok: false, error: 'run this from a chat the dashboard runs' })), ref, 'bd-secret'), 1);
  assert.match(ref.errs.join('\n'), /bd-secret: run this from a chat/);
  const drop = io();
  assert.equal(await main(['K'], envOf(await fakeStream(t, 200, [{ state: 'pending' }], { drop: true })), drop, 'bd-secret'), 1);
  assert.match(drop.errs.at(-1), /closed the connection before the end \(it may have restarted\)/);
  const closed = net.createServer();
  await new Promise(r => closed.listen(0, '127.0.0.1', r));
  const free = closed.address().port;
  await new Promise(r => closed.close(r));
  const un = io();
  assert.equal(await main(['K'], { BEAST_DASH_PORT: String(free) }, un, 'bd-secret'), 3);
  assert.match(un.errs.join('\n'), /cannot reach the dashboard/);
});

test('usage errors exit 2', async () => {
  for (const [argv, name] of [[[], 'bd-secret'], [['A', 'B'], 'bd-secret'], [['1A'], 'bd-secret'], [['A', '--bogus'], 'bd-secret'], [[], 'bd-sudo'], [['--note', 'x'], 'bd-sudo']]) {
    const o = io();
    assert.equal(await main(argv, { BEAST_DASH_PORT: '1' }, o, name), 2, argv.join(' '));
    assert.equal(o.outs.length, 0);
  }
  const h = io();
  assert.equal(await main(['--help'], {}, h, 'bd-sudo'), 0);
  assert.match(h.outs[0], /600000/);
});

test('a program that left its chat, or that is gone before it can be looked up, still cannot answer', { skip: process.platform !== 'linux' }, async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const from = () => ({ socket: { remoteAddress: '127.0.0.1' } });
  for (const [pids, chat] of [[[6000], true], [[5000], true], [null, true], [[7000], false], [[], false]]) { d.peer.pids = pids; assert.equal(await d.s.fromChat(from()), chat, String(pids)); }
  const got = new Promise(resolve => {
    const srv = net.createServer({ allowHalfOpen: true }, sock => { sock.resume(); sock.on('error', () => {}); setTimeout(() => peerPids(sock).then(p => { sock.destroy(); srv.close(); resolve(p); }), 400); });
    srv.listen(0, '127.0.0.1', () => spawnSync(process.execPath, ['-e', `const c=require('net').connect(${srv.address().port},'127.0.0.1',()=>c.end('x',()=>process.exit()))`], { timeout: 5000 }));
  });
  assert.equal(await got, null);
});

test('when tmux does not answer, nobody is taken for the owner', async t => {
  const d = await dash(t, tmpDir(t), { panes: async () => null });
  assert.equal(await d.s.fromChat({ socket: { remoteAddress: '127.0.0.1' } }), true);
});

test('only a bot, or a caller that cannot be told apart from one, counts as a bot', async t => {
  const d = await dash(t, tmpDir(t), { isBot: n => n === 'term-b' });
  for (const [pids, bot] of [[[4242], false], [[5000], true], [[6000], true], [null, true], [[7000], false]]) { d.peer.pids = pids; assert.equal(await d.s.fromBot({ socket: { remoteAddress: '127.0.0.1' } }), bot, String(pids)); }
});

test('zero-width characters show in a command and are dropped from a note', async t => {
  assert.equal(commandOf(['a\u200bb']), "$'a\\u200bb'");
  const dir = tmpDir(t), d = await dash(t, dir);
  ask(d.port, { kind: 'secret', name: 'KEY', file: path.join(dir, '.env'), note: 'for\u200b the\u202e app' });
  await until(() => d.s.pending().length === 1);
  assert.equal(d.s.pending()[0].note, 'for the app');
});

test('a tunnel, whose sshd hides its process, still answers', { skip: process.platform !== 'linux' }, async t => {
  const lines = l => `#!/bin/sh\necho '${l}'\n`;
  const dir = tmpDir(t), before = process.env.PATH;
  process.env.PATH = dir + ':' + before; t.after(() => { process.env.PATH = before; });
  const row = cg => `ESTAB 0 0 127.0.0.1:5 127.0.0.1:6 uid:${process.getuid()} ino:77 sk:1 cgroup:${cg} <->`;
  const sock = { remoteAddress: '127.0.0.1', remotePort: 5, localAddress: '127.0.0.1', localPort: 6 };
  for (const [cg, pids] of [['/user.slice/user-1000.slice/session-4.scope', []], ['/app.slice/tmux-spawn-1.scope', null], ['/app.slice/run-p1-i2.service', null]]) {
    fs.writeFileSync(path.join(dir, 'ss'), lines(row(cg)), { mode: 0o755 });
    assert.deepEqual(await peerPids(sock), pids, cg);
  }
});

const KEYS = [{ name: 'KEY', value: VALUE }];

test('a key caught in the message box is written like bd-secret does, only from the dashboard', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  assert.equal((await post(d.port, '/api/secret/save', { session: 'chat-a', items: KEYS })).status, 403);
  d.peer.pids = null;
  assert.equal((await post(d.port, '/api/secret/save', { session: 'chat-a', items: KEYS })).status, 403);
  assert.equal(fs.existsSync(file), false);
  d.peer.pids = [];
  const r = await post(d.port, '/api/secret/save', { session: 'chat-a', items: KEYS });
  assert.deepEqual(r.body, { ok: true, state: 'saved', file, kept: true });
  assert.equal(d.kept.get(dir, 'KEY'), VALUE);
  assert.equal(fs.readFileSync(file, 'utf8'), `KEY=${VALUE}\n`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('another value under the same name is replaced only when asked, and nothing is written before', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  d.peer.pids = [];
  fs.writeFileSync(file, 'export KEY=old\nSAME=x1\n');
  const items = [...KEYS, { name: 'SAME', value: 'x1' }, { name: 'NEW', value: 'n1' }];
  const r = await post(d.port, '/api/secret/save', { session: 'chat-a', items });
  assert.deepEqual(r.body, { ok: false, exists: ['KEY'] });
  assert.ok(!r.text.includes('old'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'export KEY=old\nSAME=x1\n');
  assert.equal((await post(d.port, '/api/secret/save', { session: 'chat-a', items, replace: ['KEY'] })).body.ok, true);
  assert.equal(fs.readFileSync(file, 'utf8'), `KEY=${VALUE}\nSAME=x1\nNEW=n1\n`);
});

test('an empty value is filled without asking, and of two lines with the name the last one counts', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  d.peer.pids = [];
  const save = async () => (await post(d.port, '/api/secret/save', { session: 'chat-a', items: KEYS })).body;
  for (const text of ['KEY=\nB=2\n', 'KEY=""\nB=2\n', `KEY=old\nB=2\nKEY=${VALUE}\n`]) {
    fs.writeFileSync(file, text);
    assert.equal((await save()).ok, true, text);
    assert.equal(fs.readFileSync(file, 'utf8'), `KEY=${VALUE}\nB=2\n`);
  }
  fs.writeFileSync(file, `KEY=${VALUE}\nKEY=old\n`);
  assert.deepEqual(await save(), { ok: false, exists: ['KEY'] });
});

test('a private key block is saved as one quoted line', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  d.peer.pids = [];
  const block = '-----BEGIN PRIVATE KEY-----\r\nabc\ndef\n-----END PRIVATE KEY-----';
  assert.equal((await post(d.port, '/api/secret/save', { session: 'chat-a', items: [{ name: 'PEM', value: block }] })).status, 200);
  assert.equal(fs.readFileSync(path.join(dir, '.env'), 'utf8'), 'PEM="-----BEGIN PRIVATE KEY-----\\nabc\\ndef\\n-----END PRIVATE KEY-----"\n');
});

test('a save with a bad name, value, chat or target is refused without the value in the answer', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, { isBot: n => n === 'bot-c', sessionOf: n => ['chat-a', 'bot-c'].includes(n) ? { cwd: dir } : null });
  d.peer.pids = [];
  const save = async body => { const r = await post(d.port, '/api/secret/save', { session: 'chat-a', items: KEYS, ...body }); assert.ok(!r.text.includes(VALUE)); return r.status; };
  assert.equal(await save({ session: 'gone' }), 404);
  assert.equal(await save({ session: 'bot-c' }), 409);
  assert.equal(await save({ items: [] }), 400);
  assert.equal(await save({ items: [null] }), 400);
  assert.equal(await save({ items: [{ name: 'A B', value: VALUE }] }), 400);
  assert.equal(await save({ items: [{ name: 'A', value: VALUE + '\nB=1' }] }), 400);
  assert.equal(await save({ items: [{ name: 'A', value: 1 }] }), 400);
  assert.equal(await save({ items: [...KEYS, ...KEYS] }), 400);
  assert.equal(await save({ items: Array.from({ length: 13 }, (_, i) => ({ name: 'K' + i, value: VALUE })) }), 400);
  fs.writeFileSync(path.join(dir, 'real'), '');
  fs.symlinkSync(path.join(dir, 'real'), path.join(dir, '.env'));
  assert.equal(await save({}), 400);
  assert.equal(fs.readFileSync(path.join(dir, 'real'), 'utf8'), '');
});

const inChat = d => { d.peer.pids = [4242]; };
async function give(d, body, value, answer = { value }) {
  inChat(d);
  const a = ask(d.port, { kind: 'secret', ...body });
  await until(() => a.events.length);
  const card = d.s.pending()[0];
  assert.ok(card, a.text);
  d.peer.pids = [];
  const r = await post(d.port, `/api/secret/${card.id}/answer`, answer);
  await until(() => a.ended);
  inChat(d);
  return { card, reply: r.body };
}
async function again(d, body) {
  const a = ask(d.port, { kind: 'secret', ...body });
  await until(() => a.ended || a.events.length);
  return a;
}

test('a value given once is written again without a card, also into another file and after the first file is gone', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const first = path.join(dir, 'mailbox'), second = path.join(dir, '.env');
  await give(d, { name: 'MAIL_PASSWORD', file: first, note: 'test mailbox' }, VALUE);
  fs.rmSync(first);
  for (const file of [first, second]) {
    const a = await again(d, { name: 'MAIL_PASSWORD', file });
    assert.deepEqual(a.events, [{ state: 'saved', file, held: 'kept' }]);
    assert.ok(!a.text.includes(VALUE));
    assert.equal(fs.readFileSync(file, 'utf8'), `MAIL_PASSWORD=${VALUE}\n`);
  }
  assert.deepEqual([d.s.pending(), d.asked.length], [[], 1]);
});

test('a refused value is asked for again with the reason, and the new one replaces it', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  await give(d, { name: 'KEY', file, note: 'the shop' }, 'old-value');
  const { card } = await give(d, { name: 'KEY', file, note: 'the shop', rejected: '401 from the API' }, VALUE);
  assert.equal(card.note, 'The saved value was rejected: 401 from the API. the shop');
  assert.equal(d.kept.get(dir, 'KEY'), VALUE);
  assert.equal(d.kept.list(dir)[0].names[0].note, 'the shop');
});

test('a value already in the file is used and kept, and a wrong one there gives way to the kept one', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, 'KEY=from-file\nCUT="first\nsecond"\n');
  assert.deepEqual((await again(d, { name: 'KEY', file })).events, [{ state: 'saved', file, held: 'file' }]);
  assert.equal(d.kept.get(dir, 'KEY'), 'from-file');
  fs.writeFileSync(file, 'KEY=changeme\nCUT="first\nsecond"\n');
  assert.equal((await again(d, { name: 'KEY', file, rejected: 'not a key' })).events[0].held, 'kept');
  assert.match(fs.readFileSync(file, 'utf8'), /^KEY=from-file\n/);
  const cut = await again(d, { name: 'CUT', file });
  assert.equal(cut.events[0].state, 'pending');
  cut.req.destroy();
});

test('--new asks although a value is kept, --once keeps nothing', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  await give(d, { name: 'KEY', file }, 'one');
  await give(d, { name: 'KEY', file, new: true }, 'two');
  assert.equal(d.kept.get(dir, 'KEY'), 'two');
  const { card, reply } = await give(d, { name: 'CODE', file, once: true }, '123456');
  assert.deepEqual([card.keep, reply.kept, d.kept.get(dir, 'CODE')], [false, false, null]);
});

test('a refused value with a space at its end leads to a card, and so does one taken from another project', async t => {
  const top = tmpDir(t), dir = path.join(top, 'blog'), shop = path.join(top, 'shop');
  for (const p of [dir, shop]) fs.mkdirSync(p);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  const refused = async name => {
    const a = await again(d, { name, file, rejected: '401' });
    a.req.destroy();
    return a.events[0].state;
  };
  await give(d, { name: 'KEY', file }, 'bad ');
  assert.equal(await refused('KEY'), 'pending');
  d.kept.keep(shop, [{ name: 'KEY', value: 'from-shop' }]);
  assert.equal((await again(d, { name: 'KEY', file, from: 'shop' })).events[0].held, 'kept');
  assert.equal(d.kept.get(dir, 'KEY'), 'from-shop');
  assert.equal(await refused('KEY'), 'pending');
  for (const more of [{ rejected: '401' }, { new: true }, { once: true }]) assert.equal((await again(d, { name: 'KEY', file, from: 'shop', ...more })).status, 400);
});

test('--once that joins an open card keeps nothing', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  const first = await again(d, { name: 'CODE', file });
  const { card, reply } = await give(d, { name: 'CODE', file, once: true }, '123456');
  assert.deepEqual([card.id, card.keep, reply.kept, d.kept.get(dir, 'CODE')], [first.events[0].id, false, false, null]);
});

test('a comment or a part of a longer value in the file is not taken for the value', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, 'EMPTY=   # put it here\nJSON="{\\"a\\":1,\n}"\n');
  for (const name of ['EMPTY', 'JSON']) {
    const a = await again(d, { name, file });
    assert.equal(a.events[0].state, 'pending');
    a.req.destroy();
    assert.equal(d.kept.get(dir, name), null);
  }
});

test('a bot cannot list or forget what is kept', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir, { isBot: () => true });
  d.kept.keep(dir, [{ name: 'KEY', value: VALUE }]);
  for (const op of ['list', 'forget']) assert.equal((await post(d.port, `/api/secret/${op}`, { name: 'KEY' })).status, 409);
  assert.equal(d.kept.get(dir, 'KEY'), VALUE);
});

test('worktrees share the values of their repo, another project gets them only by name', async t => {
  const top = tmpDir(t);
  const repo = path.join(top, 'shop'), tree = path.join(top, 'shop-fix'), other = path.join(top, 'blog');
  for (const p of [repo, other]) { fs.mkdirSync(p); spawnSync('git', ['init', '-q', p]); }
  spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x']);
  spawnSync('git', ['-C', repo, 'worktree', 'add', '-q', tree]);
  const at = { cwd: repo };
  const d = await dash(t, repo, { sessionOf: () => ({ cwd: at.cwd }) });
  await give(d, { name: 'KEY', file: path.join(repo, '.env') }, VALUE);
  at.cwd = tree;
  assert.equal((await again(d, { name: 'KEY', file: path.join(tree, '.env') })).events[0].held, 'kept');
  at.cwd = other;
  const file = path.join(other, '.env');
  const own = await again(d, { name: 'KEY', file });
  assert.equal(own.events[0].state, 'pending');
  own.req.destroy();
  assert.equal((await again(d, { name: 'KEY', file, from: 'nope' })).status, 404);
  assert.equal((await again(d, { name: 'KEY', file, from: 'shop' })).events[0].held, 'kept');
  assert.equal(d.kept.get(other, 'KEY'), VALUE);
});

const threeProjects = async t => {
  const top = tmpDir(t), [blog, shop, desk] = ['blog', 'shop', 'desk'].map(n => path.join(top, n));
  for (const p of [blog, shop, desk]) fs.mkdirSync(p);
  const at = { cwd: blog };
  const d = await dash(t, blog, { sessionOf: () => ({ cwd: at.cwd }) });
  return { d, at, blog, shop, desk, env: p => path.join(p, '.env') };
};

test('a card offers the value of another project without showing it, and the tap writes it and keeps it here', async t => {
  const { d, blog, shop, env } = await threeProjects(t);
  d.kept.keep(shop, [{ name: 'KEY', value: VALUE }]);
  const { card, reply } = await give(d, { name: 'KEY', file: env(blog) }, null, { use: shop });
  assert.deepEqual([card.all, card.others], [false, [{ project: shop, name: 'shop' }]]);
  assert.ok(!JSON.stringify([card, reply]).includes(VALUE));
  assert.equal(fs.readFileSync(env(blog), 'utf8'), `KEY=${VALUE}\n`);
  assert.deepEqual([d.kept.get(blog, 'KEY'), d.kept.forAll(blog, 'KEY')], [VALUE, false]);
});

test('a value is taken only from a project the card offers, and the card stays when it is gone from there', async t => {
  const { d, blog, shop, desk, env } = await threeProjects(t);
  d.kept.keep(shop, [{ name: 'KEY', value: VALUE }]);
  const a = await again(d, { name: 'KEY', file: env(blog) });
  d.kept.keep(desk, [{ name: 'KEY', value: 'later' }]);
  d.kept.forget(shop, 'KEY');
  d.peer.pids = [];
  for (const use of [desk, shop, '*', null, {}]) assert.equal((await post(d.port, `/api/secret/${a.events[0].id}/answer`, { use })).status, 400);
  assert.deepEqual([d.s.pending().length, fs.existsSync(env(blog))], [1, false]);
  a.req.destroy();
});

test('one offer per value, the newest first, none with --new or --once, and not the refused one', async t => {
  const { d, blog, shop, desk, env } = await threeProjects(t);
  const offers = async more => {
    const a = await again(d, { name: 'KEY', file: env(blog), ...more });
    const { others } = d.s.pending()[0];
    a.req.destroy();
    await until(() => !d.s.pending().length);
    return others.map(x => x.name);
  };
  d.kept.keep(shop, [{ name: 'KEY', value: 'bad' }]);
  await new Promise(r => setTimeout(r, 5));
  d.kept.keep(desk, [{ name: 'KEY', value: 'good' }]);
  assert.deepEqual([await offers(), await offers({ new: true }), await offers({ once: true })], [['desk', 'shop'], [], []]);
  d.kept.keep(blog, [{ name: 'KEY', value: 'bad' }]);
  assert.deepEqual(await offers({ rejected: '401' }), ['desk']);
  d.kept.keep(shop, [{ name: 'KEY', value: 'good' }]);
  assert.equal((await offers({ rejected: '401' })).length, 1);
  fs.writeFileSync(env(blog), 'KEY="good"\n');
  d.kept.forget(blog, 'KEY');
  assert.deepEqual(await offers({ rejected: '401' }), []);
});

test('an ask that joins a card with --once takes the offers and the tick off it', async t => {
  const { d, blog, shop, env } = await threeProjects(t);
  d.kept.keep(shop, [{ name: 'KEY', value: VALUE }]);
  const first = await again(d, { name: 'KEY', file: env(blog) });
  assert.equal(d.s.pending()[0].others.length, 1);
  const second = await again(d, { name: 'KEY', file: env(blog), once: true });
  assert.deepEqual(d.s.pending().map(c => [c.id, c.keep, c.all, c.others]), [[first.events[0].id, false, false, []]]);
  d.peer.pids = [];
  assert.equal((await post(d.port, `/api/secret/${first.events[0].id}/answer`, { use: shop })).status, 400);
  for (const a of [first, second]) a.req.destroy();
});

test('the value for all projects can be offered after a refused one, and then the project has no own one', async t => {
  const { d, blog, env } = await threeProjects(t);
  d.kept.keep(blog, [{ name: 'KEY', value: VALUE }], null, true);
  d.kept.keep(blog, [{ name: 'KEY', value: 'bad' }]);
  const { card } = await give(d, { name: 'KEY', file: env(blog), rejected: '401' }, null, { use: '*' });
  assert.deepEqual(card.others, [{ project: '*', name: 'all projects' }]);
  assert.deepEqual([d.kept.get(blog, 'KEY'), d.kept.forAll(blog, 'KEY')], [VALUE, true]);
});

test('a value kept for all projects is written in every project, and a project with its own keeps that', async t => {
  const { d, at, blog, shop, desk, env } = await threeProjects(t);
  d.kept.keep(shop, [{ name: 'KEY', value: 'of the shop' }]);
  await give(d, { name: 'KEY', file: env(blog) }, null, { value: VALUE, all: true });
  for (const [p, value] of [[blog, VALUE], [desk, VALUE], [shop, 'of the shop']]) {
    at.cwd = p;
    fs.rmSync(env(p), { force: true });
    assert.equal((await again(d, { name: 'KEY', file: env(p) })).events[0].held, 'kept');
    assert.equal(fs.readFileSync(env(p), 'utf8'), `KEY=${value}\n`);
  }
  assert.deepEqual(d.kept.list(desk).map(p => [p.project, p.all]), [['*', true], [shop, false]]);
});

test('a new value for a refused one that all projects use starts with the tick, and replaces it everywhere', async t => {
  const { d, at, blog, desk, env } = await threeProjects(t);
  d.kept.keep(blog, [{ name: 'KEY', value: 'old' }], null, true);
  await again(d, { name: 'KEY', file: env(blog) });
  const { card } = await give(d, { name: 'KEY', file: env(blog), rejected: '401' }, null, { value: VALUE, all: true });
  assert.deepEqual([card.all, card.others, d.kept.get(desk, 'KEY')], [true, [], VALUE]);
  at.cwd = desk;
  fs.writeFileSync(env(desk), 'KEY=old\n');
  assert.equal((await again(d, { name: 'KEY', file: env(desk), rejected: '401' })).events[0].held, 'kept');
  assert.equal(fs.readFileSync(env(desk), 'utf8'), `KEY=${VALUE}\n`);
});

test('forget leaves a value for all projects alone until it is told so', async t => {
  const { d, blog, desk } = await threeProjects(t);
  d.kept.keep(blog, [{ name: 'KEY', value: VALUE }], null, true);
  assert.deepEqual((await post(d.port, '/api/secret/forget', { name: 'KEY' })).body, { ok: true, forgot: false, all: true });
  assert.equal(d.kept.get(desk, 'KEY'), VALUE);
  assert.deepEqual((await post(d.port, '/api/secret/forget', { name: 'KEY', all: true })).body, { ok: true, forgot: true, all: false });
  assert.equal(d.kept.get(desk, 'KEY'), null);
});

test('the list holds names only, forget drops one, and both need a chat', async t => {
  const dir = tmpDir(t);
  const d = await dash(t, dir);
  await give(d, { name: 'KEY', file: path.join(dir, '.env'), note: 'n' }, VALUE);
  const r = await post(d.port, '/api/secret/list', {});
  assert.ok(!r.text.includes(VALUE));
  assert.deepEqual(r.body.projects.map(p => [p.project, p.here, p.names[0].name, p.names[0].note]), [[dir, true, 'KEY', 'n']]);
  d.peer.pids = [];
  for (const op of ['list', 'forget']) assert.equal((await post(d.port, `/api/secret/${op}`, { name: 'KEY' })).status, 403);
  inChat(d);
  assert.deepEqual((await post(d.port, '/api/secret/forget', { name: 'KEY' })).body, { ok: true, forgot: true, all: false });
  assert.deepEqual((await post(d.port, '/api/secret/forget', { name: 'KEY' })).body, { ok: true, forgot: false, all: false });
  assert.equal(d.kept.get(dir, 'KEY'), null);
});

test('the store is private, and a broken one is left as it is while the card still works', async t => {
  const dir = tmpDir(t), store = path.join(tmpDir(t), 'deep', 'secrets.json');
  const kept = createKeptSecrets(store);
  kept.keep(dir, [{ name: 'KEY', value: VALUE }]);
  assert.equal(fs.statSync(store).mode & 0o777, 0o600);
  fs.writeFileSync(store, '{broken');
  const d = await dash(t, dir, { kept });
  const { reply } = await give(d, { name: 'KEY', file: path.join(dir, '.env') }, VALUE);
  assert.equal(reply.kept, false);
  assert.equal(fs.readFileSync(store, 'utf8'), '{broken');
});

test('bd-secret says where the value came from, lists and forgets', async t => {
  const o = io();
  assert.equal(await main(['K', '--rejected', '401'], envOf(await fakeStream(t, 200, [{ state: 'saved', file: '/work/repo/.env', held: 'kept' }])), o, 'bd-secret'), 0);
  assert.match(o.outs[0], /^saved K to \/work\/repo\/\.env \(the user gave it earlier\).*--rejected/);
  const l = await fakeStream(t, 201, { ok: true, projects: [{ project: '/p', here: true, names: [{ name: 'K', note: 'why' }] }] });
  const lo = io();
  assert.equal(await main(['--list'], envOf(l), lo, 'bd-secret'), 0);
  assert.deepEqual([l.seen[0].url, lo.outs], ['/api/secret/list', ['/p (this project)\n  K  why']]);
  const f = await fakeStream(t, 201, { ok: true, forgot: true });
  const fo = io();
  assert.equal(await main(['--forget', 'K'], envOf(f), fo, 'bd-secret'), 0);
  assert.deepEqual([f.seen[0].body, fo.outs], [{ name: 'K' }, ['forgot K']]);
  const every = await fakeStream(t, 201, { ok: true, projects: [{ project: '*', all: true, names: [{ name: 'K', note: null }] }], forgot: false, all: true });
  const eo = io();
  for (const args of [['--list'], ['--forget', 'K']]) assert.equal(await main(args, envOf(every), eo, 'bd-secret'), 0);
  assert.deepEqual(eo.outs, ['all projects\n  K', 'K is kept for all projects, --forget K --all drops it there']);
  for (const args of [['K', '--all'], ['--list', 'K'], ['--forget', 'K', 'L'], ['K', '--new', '--from', 'shop']]) assert.equal(await main(args, envOf(f), io(), 'bd-secret'), 2);
  assert.equal(await main(['--list'], envOf(await fakeStream(t, 403, { ok: false, error: 'no' })), io(), 'bd-secret'), 1);
});
