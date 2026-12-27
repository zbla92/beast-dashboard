const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const http = require('node:http');
const { freePort } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['.git', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let tmp, app, pasted, proc, base, log = '';

const until = async (what, fn) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } throw new Error('timed out: ' + what); };
const post = (route, body, headers = {}) => fetch(`${base}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const modeOf = (...p) => (fs.statSync(path.join(app, ...p)).mode & 0o777).toString(8);

test.before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-httpguards-')));
  app = path.join(tmp, 'app');
  fs.cpSync(ROOT, app, { recursive: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  const home = path.join(tmp, 'home'), bin = path.join(tmp, 'bin'), run = path.join(tmp, 'run');
  pasted = path.join(home, 'dev', '.pasted');
  for (const d of [pasted, bin, run, path.join(app, 'state'), path.join(app, 'state-backups')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(bin, 'tailscale'), `#!/bin/sh\n[ "$1" = status ] && echo '${JSON.stringify({ BackendState: 'Running', Self: { Online: true, DNSName: 'box.tail1.ts.net.' } })}'\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'tmux'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(pasted, 'a.png'), PNG);
  fs.writeFileSync(path.join(tmp, 'outside.txt'), 'private');
  fs.symlinkSync(path.join(tmp, 'outside.txt'), path.join(pasted, 'link.txt'));
  fs.writeFileSync(path.join(pasted, 'a.js'), 'x()');
  const trap = path.join(home, 'dev', 'trap'); fs.mkdirSync(trap);
  fs.symlinkSync('/dev/zero', path.join(trap, 'package.json')); execFileSync('mkfifo', [path.join(trap, 'Makefile')]);
  const port = await freePort();
  fs.writeFileSync(path.join(app, 'state', 'settings.json'), JSON.stringify({ port, autoExpose: false, devRoot: path.join(home, 'dev'), publicHost: 'box.example' }), { mode: 0o644 });
  fs.writeFileSync(path.join(app, 'state-backups', 'state-2026-01-01.tar.gz'), 'x', { mode: 0o644 });
  base = `http://127.0.0.1:${port}`;
  const versions = path.join(tmp, 'versions'), link = path.join(tmp, 'claude');
  fs.mkdirSync(versions);
  fs.writeFileSync(path.join(versions, '1.0.0'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.symlinkSync(path.join(versions, '1.0.0'), link);
  fs.writeFileSync(path.join(app, 'state', 'claude-version.json'), JSON.stringify({ good: { '1.0.0': 1 }, bad: {}, lkg: null, pin: null }), { mode: 0o644 });
  fs.writeFileSync(path.join(app, 'state', 'claude-sessions.json'), JSON.stringify({ 'claude-stuck': { tmux: 'claude-stuck', cwd: home, mode: 'chat', state: 'idle', gone: Date.now() } }));
  proc = spawn('node', ['server.js'], { cwd: app, env: { ...process.env, BD_TEST: '1', BD_CLAUDE_VERSIONS: versions, BD_CLAUDE_LINK: link, HOME: home, XDG_RUNTIME_DIR: run, PATH: bin + ':' + process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const out of [proc.stdout, proc.stderr]) out.on('data', d => { log += d; });
  await until('boot', () => fetch(`${base}/api/version`).then(r => r.ok, () => false));
});
test.after(() => { if (proc) proc.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });

test('a Claude version that is already known at the start is handled without an error', () => {
  assert.match(log, /beast-dash on http/);
  assert.doesNotMatch(log, /ReferenceError|listener/);
});

test('the page says what it may load, connect to, frame and submit to', async () => {
  const csp = (await fetch(base + '/')).headers.get('content-security-policy').split('; ');
  for (const rule of ["default-src 'self'", "script-src 'self'", "form-action 'self'", "object-src 'none'", "img-src 'self' data: blob:", "media-src 'self' blob:"]) assert.ok(csp.includes(rule), rule);
  for (const rule of ['connect-src', 'frame-src']) assert.ok(csp.includes(`${rule} 'self' http://127.0.0.1:* http://box.example:*`), rule);
});

test('no answer is open to type guessing', async () => {
  for (const p of ['/', '/app.js', '/api/state', '/api/file?p=' + encodeURIComponent(path.join(pasted, 'a.png'))]) assert.strictEqual((await fetch(base + p)).headers.get('x-content-type-options'), 'nosniff', p);
});

test('an uploaded file opens, a link in the upload folder that leads out of it does not', async () => {
  const get = p => fetch(`${base}/api/file?p=${encodeURIComponent(p)}`);
  const png = await get(path.join(pasted, 'a.png'));
  assert.deepStrictEqual([png.status, png.headers.get('content-type')], [200, 'image/png']);
  assert.deepStrictEqual(Buffer.from(await png.arrayBuffer()), PNG);
  for (const p of [path.join(pasted, 'link.txt'), path.join(tmp, 'outside.txt'), path.join(pasted, '..', '..', '..', 'outside.txt'), pasted, path.join(pasted, 'none.txt')]) assert.strictEqual((await get(p)).status, 404, p);
});

test('the version answer also says which API the server speaks and the oldest it still serves', async () => {
  const body = await (await fetch(base + '/api/version')).json();
  assert.match(body.v, /^[0-9a-z]+$/);
  assert.deepStrictEqual(body, { v: body.v, deviceCache: true, api: 1, apiMin: 1 });
});

test('state files and backups can be read only by their owner, also those from before', async () => {
  for (const p of [['state'], ['state-backups']]) assert.strictEqual(modeOf(...p), '700', p[0]);
  for (const p of [['state', 'settings.json'], ['state', 'event-log.jsonl'], ['state-backups', 'state-2026-01-01.tar.gz']]) assert.strictEqual(modeOf(...p), '600', p.join('/'));
  assert.strictEqual((await post('settings', { shutdownButton: false })).status, 200);
  assert.strictEqual(modeOf('state', 'settings.json'), '600');
});

test('a push address is taken only for a known push service', async () => {
  const sub = endpoint => post('push-subscribe', { subscription: { endpoint, keys: { p256dh: 'x', auth: 'y' } }, label: 'x' }).then(r => r.status);
  for (const bad of ['https://evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com/x', 'nope', 7]) assert.strictEqual(await sub(bad), 400, String(bad));
  for (const good of ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://wns2-par02p.notify.windows.com/w/?token=a']) assert.strictEqual(await sub(good), 200, good);
  for (let i = 4; i < 20; i++) assert.strictEqual(await sub('https://web.push.apple.com/n' + i), 200);
  assert.strictEqual(await sub('https://web.push.apple.com/one-more'), 400);
  assert.strictEqual(await sub('https://web.push.apple.com/a'), 200);
});

test('a Mac is connected only through its own route, which tests it first', async () => {
  assert.strictEqual((await post('settings', { mac: { host: 'me@mac' } })).status, 400);
  const r = await (await post('mac/connect', { host: '-oProxyCommand=x' })).json();
  assert.strictEqual(r.ok, false);
  assert.strictEqual((await (await fetch(base + '/api/mac')).json()).host, '');
  assert.strictEqual((await post('mac/connect', { host: 'me@mac' }, { origin: 'https://evil.example' })).status, 403);
});

test('waking Whisper is a POST, a GET only looks', async () => {
  const warm = await post('transcribe/warm', {});
  assert.deepStrictEqual([warm.status, await warm.json()], [200, { ok: false, installed: false }]);
  assert.deepStrictEqual(await (await fetch(base + '/api/transcribe?warm=1')).json(), { ok: false, installed: false });
});

test('a hook dated in the future counts as now', async () => {
  const at = Date.now();
  assert.strictEqual((await post('hook', { hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'go', cwd: tmp }, { 'x-tmux-session': 'claude-later', 'x-ts': String(at + 3600e3) })).status, 200);
  const rec = [].concat(Object.values(await (await fetch(base + '/api/claude/sessions')).json())).flat().find(r => r.tmux === 'claude-later');
  assert.ok(rec.since >= at && rec.since <= Date.now() + 5000, String(rec.since - at));
});

const status = (headers, p = '/api/version') => new Promise((resolve, reject) => http.get(base + p, { headers }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject));

test('it answers to its own names and to no other', async () => {
  await until('own name', async () => await status({ host: 'other.tail2.ts.net' }) === 403);
  const short = os.hostname().toLowerCase().split('.')[0];
  for (const host of ['localhost', '127.0.0.1', '[::1]:1', '100.64.0.9:8787', 'box.example', 'box', 'box.tail1.ts.net', 'BOX.tail1.ts.net:443', 'mac.tail1.ts.net', short]) assert.strictEqual(await status({ host }), 200, host);
  for (const host of ['evil', 'evil.example', 'other.tail2.ts.net', 'xtail1.ts.net', 'box.tail1.ts.net.evil.example', 'box.example.evil']) assert.strictEqual(await status({ host }), 403, host);
});

test('nothing is answered through Tailscale Funnel', async () => {
  assert.strictEqual(await status({ 'tailscale-funnel-request': '?1' }), 403);
  assert.strictEqual(await status({ 'tailscale-funnel-request': '?1' }, '/'), 403);
});

test('an uploaded script is text, uploads are private, and no other site can embed an answer', async () => {
  const js = await fetch(base + '/api/file?p=' + encodeURIComponent(path.join(pasted, 'a.js')));
  assert.deepStrictEqual([js.headers.get('content-type'), js.headers.get('cross-origin-resource-policy')], ['text/plain; charset=utf-8', 'same-origin']);
  const up = await (await fetch(base + '/api/paste-image?name=note.txt', { method: 'POST', body: 'x' })).json();
  assert.strictEqual((fs.statSync(up.path).mode & 0o777).toString(8), '600');
  assert.strictEqual((fs.statSync(path.dirname(up.path)).mode & 0o777).toString(8), '700');
});

test('a chat that survives the kill is an error and stays on record', async () => {
  const r = await post('stop', { session: 'claude-stuck', force: true });
  assert.strictEqual(r.status, 500);
  assert.match((await r.json()).error, /still running/);
  const { claude } = await (await fetch(base + '/api/state')).json();
  assert.ok(claude.restorable.some(x => x.tmux === 'claude-stuck'));
});

test('a push address with oversized keys is refused',async () => {
  const sub = keys => post('push-subscribe', { subscription: { endpoint: 'https://web.push.apple.com/a', keys }, label: 'x' }).then(r => r.status);
  assert.deepStrictEqual([await sub({ p256dh: 'x'.repeat(201), auth: 'y' }), await sub({ p256dh: 'x', auth: ['y'] })], [400, 400]);
});
