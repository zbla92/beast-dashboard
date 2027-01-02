const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const { spawn, execFileSync } = require('node:child_process');
const { freePort } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const SID = '11111111-2222-4333-8444-555555555555';
const CHAT = 'live-chat';
const SKIP = new Set(['.git', '.claude', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);
let tmp, proc, port, runner, say;

const until = async (what, pred) => { for (let i = 0; i < 400; i++) { const v = await pred(); if (v) return v; await new Promise(r => setTimeout(r, 25)); } throw new Error('timeout: ' + what); };
const post = (route, body) => fetch(`http://127.0.0.1:${port}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async r => { assert.strictEqual(r.status, 200, await r.clone().text()); return r.json(); });

const listen = async (t, target) => {
  const res = await new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port, path: target, agent: false, headers: { 'accept-encoding': 'gzip' } }, resolve).on('error', reject); });
  t.after(() => res.destroy());
  assert.strictEqual(res.headers['content-encoding'], 'gzip');
  let text = '';
  res.pipe(zlib.createGunzip()).setEncoding('utf8').on('error', () => {}).on('data', d => { text += d; });
  return () => [...text.matchAll(/event: (\S+)\ndata: (.*)\n\n/g)].map(([, ev, data]) => ({ ev, data: JSON.parse(data) }));
};

test.before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-traffic-')));
  const app = path.join(tmp, 'app'), home = path.join(tmp, 'home'), bin = path.join(tmp, 'bin'), run = path.join(tmp, 'run');
  fs.cpSync(ROOT, app, { recursive: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  port = await freePort();
  const socks = path.join(run, `beast-dash-test-${port}`);
  for (const d of [path.join(home, 'dev'), bin, socks, path.join(app, 'state')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh\n[ "$1" = list-panes ] && printf '${CHAT}\\t1\\t1\\t${tmp}\\tclaude\\t0\\t1\\n'\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(app, 'state', 'settings.json'), JSON.stringify({ port, autoExpose: false, devRoot: path.join(home, 'dev') }));
  fs.writeFileSync(path.join(app, 'state', 'claude-sessions.json'), JSON.stringify({ [CHAT]: { tmux: CHAT, mode: 'chat', account: 'personal', cwd: tmp, sessionId: SID, state: 'idle', since: Date.now(), firstSeen: Date.now() } }));
  const shop = path.join(home, 'dev', 'web-shop');
  fs.mkdirSync(shop);
  fs.writeFileSync(path.join(shop, 'package.json'), JSON.stringify({ name: 'web-shop' }));
  execFileSync('git', ['init', '-q', shop]);
  const conns = new Set();
  runner = net.createServer(c => {
    conns.add(c);
    c.on('error', () => {}).on('close', () => conns.delete(c));
    c.on('data', d => { if (String(d).includes('"hello"')) c.write(JSON.stringify({ ev: 'snapshot', v: 4, state: 'idle', sessionId: SID, pending: [], inbox: [], shells: [], tasks: [] }) + '\n'); });
  });
  await new Promise(resolve => runner.listen(path.join(socks, CHAT + '.sock'), resolve));
  say = o => { for (const c of conns) c.write(JSON.stringify(o) + '\n'); };
  proc = spawn('node', ['server.js'], { cwd: app, env: { ...process.env, BD_TEST: '1', HOME: home, XDG_RUNTIME_DIR: run, PATH: bin + ':' + process.env.PATH }, stdio: 'ignore' });
  await until('boot', () => fetch(`http://127.0.0.1:${port}/api/version`).then(r => r.ok, () => false));
});
test.after(() => { if (proc) proc.kill('SIGKILL'); if (runner) runner.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('a client gets the whole state once, and every later change as a patch that follows the last one', async t => {
  const events = await listen(t, '/api/events');
  await until('first state', () => events().some(e => e.ev === 'state'));
  const muted = name => post('claude-mute', { session: name, muted: true });
  await muted('one'); await muted('two');
  const patched = await until('patch', () => { const p = events().filter(e => e.ev === 'patch'); return p.some(e => JSON.stringify(e.data.ops).includes('"two"')) && p; });
  assert.strictEqual(events().filter(e => e.ev === 'state').length, 1);
  let seq = events().find(e => e.ev === 'state').data.seq;
  for (const { data } of patched) { assert.strictEqual(data.from, seq); seq = data.to; }
  const before = events().filter(e => e.ev === 'patch').length;
  await muted('two');
  await until('a patch for an action that changed nothing', () => events().filter(e => e.ev === 'patch').length > before);
});

test('actions in the same moment are pushed together', async t => {
  const events = await listen(t, '/api/events');
  await until('first state', () => events().some(e => e.ev === 'state'));
  await Promise.all(Array.from({ length: 20 }, (_, i) => post('claude-mute', { session: 'many-' + i, muted: true })));
  await until('the last one', () => events().filter(e => e.ev === 'patch').some(e => JSON.stringify(e.data.ops).includes('many-19')));
  assert.ok(events().filter(e => e.ev === 'patch').length < 10, `${events().filter(e => e.ev === 'patch').length} patches`);
});

test('the stream of a chat is compressed and groups the text without losing any or changing the order', async t => {
  const events = await listen(t, '/api/hl-live/' + CHAT);
  await until('snapshot', () => events().some(e => e.ev === 'snapshot'));
  const words = Array.from({ length: 200 }, (_, i) => `word${i} `);
  for (const text of words.slice(0, 100)) say({ ev: 'delta', text });
  say({ ev: 'block' });
  for (const text of words.slice(100)) say({ ev: 'delta', text });
  say({ ev: 'result' });
  await until('result', () => events().some(e => e.ev === 'result'));
  const got = events().filter(e => ['delta', 'block', 'result'].includes(e.ev));
  assert.strictEqual(got.map(e => e.ev === 'delta' ? e.data.text : `<${e.ev}>`).join(''), words.slice(0, 100).join('') + '<block>' + words.slice(100).join('') + '<result>');
  assert.ok(got.length <= 20, `${got.length} events`);
});

test('the page is sent with brotli once that copy is ready, and with gzip until then or to a browser without it', async () => {
  const get = (encodings, file = '/f-all.js') => new Promise((resolve, reject) => { http.get({ host: '127.0.0.1', port, path: file, agent: false, headers: encodings ? { 'accept-encoding': encodings } : {} }, res => { const chunks = []; res.on('data', d => chunks.push(d)).on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) })); }).on('error', reject); });
  const first = await get('gzip, br');
  assert.strictEqual(first.headers['content-encoding'], 'gzip');
  const plain = (await get('')).body;
  assert.deepStrictEqual(zlib.gunzipSync(first.body), plain);
  const br = await until('the brotli copy', async () => { const r = await get('gzip, deflate, br, zstd'); return r.headers['content-encoding'] === 'br' && r; });
  assert.strictEqual(br.headers.vary, 'accept-encoding');
  assert.deepStrictEqual(zlib.brotliDecompressSync(br.body), plain);
  assert.ok(br.body.length < first.body.length * 0.9, `${br.body.length} of ${first.body.length}`);
  assert.strictEqual((await get('gzip')).headers['content-encoding'], 'gzip');

  fs.appendFileSync(path.join(tmp, 'app', 'public', 'app.js'), '\nwindow.released = 999;\n');
  await until('the brotli copy of the next version', async () => { await get('', '/api/version'); const r = await get('br'); return r.headers['content-encoding'] === 'br' && zlib.brotliDecompressSync(r.body).includes('window.released = 999;'); });
});

test('the state leaves out what only the server uses', async () => {
  const state = await until('the project and its work in progress', async () => { const s = await fetch(`http://127.0.0.1:${port}/api/state`).then(r => r.json()); return s.projects.length && s.wip.roots.length && s; });
  const has = (row, ...fields) => fields.filter(f => f in row);
  const [project] = state.projects, [root] = state.wip.roots;
  assert.deepStrictEqual([project.name, root.name, root.untracked], ['web-shop', 'web-shop', 1]);
  assert.deepStrictEqual(has(project, 'pkgName', 'setName', 'iconCustom', 'orgIconCustom'), []);
  assert.deepStrictEqual(has(root, 'repoPath', 'oldest', 'editors'), []);
  for (const c of state.runtime.containers) assert.deepStrictEqual(has(c, 'composeDir', 'composeFiles', 'networks'), []);
});
