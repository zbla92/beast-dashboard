const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { createPairing, cookieOf } = require('../lib/pairing');
const { ownerOf } = require('../lib/localtoken');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['.git', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);

const unit = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-pairing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: 1e12 }, file = path.join(dir, 'pairing.json'), tokenFile = path.join(dir, 'local-token');
  const make = () => { const p = createPairing({ file, tokenFile, now: () => clock.t }); p.boot(); return p; };
  return { dir, clock, file, tokenFile, make, p: make() };
};
const req = (headers = {}, method = 'GET') => ({ method, headers, socket: { remoteAddress: '127.0.0.1' } });
const asked = (p, headers, route = '/api/state', method = 'GET') => p.check(req(headers, method), route);
const bearer = token => ({ authorization: `Bearer ${token}` });
const paired = (p, label = 'Phone') => p.pair({ code: p.newCode().code, label });

test('nothing is asked before the first device, then only noted, then refused', t => {
  const { p } = unit(t);
  assert.deepStrictEqual([p.mode(), asked(p, {}).ok, p.unpaired()], ['off', true, []]);
  assert.strictEqual(p.setRequire(true).ok, false, 'nobody could get in');
  const d = paired(p);
  assert.deepStrictEqual([p.mode(), asked(p, { 'user-agent': 'curl/8' }).ok, p.unpaired().map(c => [c.who, c.ip, c.count])], ['warn', true, [['curl', '127.0.0.1', 1]]]);
  assert.strictEqual(p.setRequire(true).mode, 'on');
  assert.strictEqual(asked(p, {}).ok, false);
  assert.strictEqual(asked(p, { cookie: `x=1; bd_device=${d.token}` }).device.id, d.id);
  assert.strictEqual(asked(p, { cookie: `__Host-bd_device=${d.token}` }).device.id, d.id);
  assert.strictEqual(asked(p, bearer(d.token)).device.id, d.id);
  assert.strictEqual(asked(p, { ...bearer('A'.repeat(43)), cookie: `bd_device=${d.token}` }).ok, false, 'a wrong header does not fall back to the cookie');
  assert.ok(p.remove(d.id));
  assert.deepStrictEqual([p.mode(), asked(p, bearer(d.token)).ok], ['on', false], 'still closed without a device');
  assert.strictEqual(asked(p, {}, '/api/pair/code', 'POST').ok, false, 'and nobody gets a code');
});

test('the panel can tell whether its code still works', t => {
  const { p, clock } = unit(t);
  assert.strictEqual(p.codeUntil(), null);
  const first = p.newCode();
  assert.deepStrictEqual([p.codeUntil(), first.lastsMs], [first.expiresAt, 5 * 60e3]);
  clock.t += 1000;
  assert.notStrictEqual(p.newCode().expiresAt, first.expiresAt);
  paired(p); assert.strictEqual(p.codeUntil(), null, 'used');
  p.newCode(); clock.t += 5 * 60e3; assert.strictEqual(p.codeUntil(), null, 'too old');
});

test('a code works once, for five minutes, and a new one replaces the old one', t => {
  const { p, clock } = unit(t);
  const first = p.newCode().code, second = p.newCode().code;
  assert.match(second, /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  assert.strictEqual(p.pair({ code: first }).ok, false);
  assert.strictEqual(p.pair({ code: ` ${second.toLowerCase().replace('-', ' ')} ` }).ok, true);
  assert.strictEqual(p.pair({ code: second }).ok, false);
  const late = p.newCode().code; clock.t += 5 * 60e3;
  assert.strictEqual(p.pair({ code: late }).ok, false);
  for (const code of [undefined, '', null, 5, {}, 'x'.repeat(5000)]) assert.strictEqual(p.pair({ code }).status, 400);
});

test('a device that is removed cannot come back with a code it made before', t => {
  const { p } = unit(t);
  const d = paired(p), { code } = p.newCode();
  p.remove(d.id);
  assert.strictEqual(p.pair({ code }).ok, false);
});

test('a code made while nothing is paired is dead once something is, whoever made it and whatever happens to the file', t => {
  const { p } = unit(t);
  const early = p.newCode().code, other = p.newCode().code;
  assert.deepStrictEqual([p.pair({ code: early }).ok, p.pair({ code: other }).ok, p.pair({ code: other }).ok, p.codeUntil()], [false, true, false, null], 'two callers: the newer code wins, once');
  p.setRequire(true);
  for (const code of [early, other]) assert.strictEqual(p.pair({ code }).ok, false);

  const q = unit(t).p, stranger = q.newCode().code, machine = q.newCode().code;
  assert.deepStrictEqual([q.pair({ code: stranger }).ok, q.pair({ code: machine }).ok, q.pair({ code: stranger }).ok], [false, true, false]);
  q.remove(q.devices()[0].id);
  assert.deepStrictEqual([q.mode(), q.pair({ code: stranger }).ok, q.pair({ code: machine }).ok], ['off', false, false], 'nor when nothing is paired again');

  const u = unit(t), { code } = u.p.newCode();
  fs.writeFileSync(u.file, '{"devices": [');
  const again = u.make();
  assert.deepStrictEqual([again.mode(), again.codeUntil(), again.pair({ code }).ok], ['on', null, false], 'a restart on a broken file');

  const v = unit(t), kept = v.p.newCode().code;
  fs.mkdirSync(v.file);
  assert.throws(() => v.p.pair({ code: kept }));
  assert.deepStrictEqual([v.p.mode(), v.p.devices()], ['off', []], 'a device that could not be saved is not paired');
  fs.rmdirSync(v.file);
  assert.deepStrictEqual([v.p.pair({ code: kept }).ok, v.p.pair({ code: kept }).ok, v.p.mode()], [true, false, 'warn']);
});

test('the local key works only from the machine itself, and goes only to a port its own user holds', t => {
  const { p, tokenFile } = unit(t);
  const local = bearer(fs.readFileSync(tokenFile, 'utf8').trim());
  paired(p); p.setRequire(true);
  assert.strictEqual(asked(p, local).ok, true);
  assert.strictEqual(asked(p, { ...local, 'x-forwarded-for': '100.64.0.9' }).ok, false, 'through the https proxy');
  assert.strictEqual(p.check({ ...req(local), socket: { remoteAddress: '100.64.0.9' } }, '/api/state').ok, false);
  const row = (at, state, uid) => `   0: ${at} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  ${uid}        0 1 1 0 100 0 0 10 0`;
  const table = ['  sl  local_address', row('0100007F:2252', '01', 5), row('6400A8C0:2253', '0A', 6), row('0100007F:2253', '0A', 1001)].join('\n');
  assert.deepStrictEqual([ownerOf(table, 8787), ownerOf(table, 8786)], [1001, null]);
});

test('thirty wrong codes in a minute stop the guessing for that minute', t => {
  const { p, clock } = unit(t);
  const { code } = p.newCode();
  for (let i = 0; i < 30; i++) assert.strictEqual(p.pair({ code: 'WRNG-WRNG' }).status, 400);
  assert.strictEqual(p.pair({ code }).status, 429);
  clock.t += 60e3;
  assert.strictEqual(p.pair({ code }).ok, true);
});

test('only hashes are kept, both files are private, and a restart keeps the devices and the local token', t => {
  const { p, file, tokenFile, make } = unit(t);
  const d = paired(p, 'My\nphone\u0000' + 'x'.repeat(200)), local = fs.readFileSync(tokenFile, 'utf8').trim();
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes(d.token) && !text.includes(local));
  for (const f of [file, tokenFile]) assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(p.devices()).includes(JSON.parse(text).devices[0].hash));
  assert.match(p.devices()[0].label, /^My phone x+$/);
  assert.strictEqual(p.devices()[0].label.length, 60);
  const again = make();
  assert.strictEqual(asked(again, bearer(d.token)).device.id, d.id);
  assert.strictEqual(asked(again, bearer(local)).device.local, true);
});

test('a broken device file lets nobody in but the machine itself', t => {
  for (const broken of ['{"devices": [', '[]', '{"devices": 5}', 'null']) {
    const { file, tokenFile, make } = unit(t);
    fs.writeFileSync(file, broken);
    const p = make();
    assert.deepStrictEqual([p.mode(), asked(p, {}).ok, asked(p, {}, '/api/pair/code', 'POST').ok], ['on', false, false], broken);
    assert.strictEqual(asked(p, bearer(fs.readFileSync(tokenFile, 'utf8').trim())).ok, true);
    const d = paired(p);
    assert.deepStrictEqual([d.ok, p.mode(), make().mode()], [true, 'on', 'on'], broken);
  }
});

test('any number of devices can pair, and the list of callers has an end', t => {
  const { p } = unit(t);
  for (let i = 0; i < 40; i++) assert.ok(paired(p).ok);
  assert.strictEqual(p.devices().length, 40);
  for (let i = 0; i < 80; i++) asked(p, { 'x-forwarded-for': `10.0.0.${i}` });
  assert.strictEqual(p.unpaired().length, 50);
  assert.strictEqual(p.unpaired()[0].ip, '10.0.0.79');
});

test('the cookie cannot be read by the page, and over https it is tied to this host', () => {
  assert.strictEqual(cookieOf(req(), 'T'), 'bd_device=T; Path=/; Max-Age=34560000; HttpOnly; SameSite=Strict');
  assert.strictEqual(cookieOf(req({ 'x-forwarded-proto': 'https' }), 'T'), '__Host-bd_device=T; Path=/; Max-Age=34560000; HttpOnly; SameSite=Strict; Secure');
  assert.match(cookieOf(req(), null), /^bd_device=; Path=\/; Max-Age=0;/);
});

const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const until = async (what, fn) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } throw new Error('timed out: ' + what); };

test('a running dashboard: every route, removing a device, being locked out and getting back in', async t => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-pairhttp-')));
  const app = path.join(tmp, 'app'), home = path.join(tmp, 'home'), bin = path.join(tmp, 'bin'), run = path.join(tmp, 'run');
  fs.cpSync(ROOT, app, { recursive: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  for (const d of [path.join(home, 'dev'), bin, run, path.join(app, 'state')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(bin, 'tmux'), '#!/bin/sh\ncase "$1" in display-message) echo claude-x;; esac\nexit 0\n', { mode: 0o755 });
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(bin, 'tailscale'), `#!/bin/sh\n[ "$1" = serve ] && echo '${JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { 'box.tail1.ts.net:443': { Handlers: { '/': { Proxy: base } } } } })}'\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(app, 'state', 'settings.json'), JSON.stringify({ port, autoExpose: false, devRoot: path.join(home, 'dev') }));
  const env = { ...process.env, BD_TEST: '1', HOME: home, XDG_RUNTIME_DIR: run, PATH: bin + ':' + process.env.PATH, BEAST_DASH_PORT: String(port) };
  const proc = spawn('node', ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  for (const out of [proc.stdout, proc.stderr]) out.on('data', d => { said += d; });
  t.after(() => { proc.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });
  await until('boot', () => fetch(`${base}/api/version`).then(r => r.ok, () => false));

  const call = async (method, route, headers = {}, body) => {
    const ctl = new AbortController();
    const r = await fetch(`${base}/api/${route}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body, signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(20000)]) });
    const stream = (r.headers.get('content-type') || '').startsWith('text/event-stream');
    const out = { status: r.status, cookie: r.headers.get('set-cookie'), body: stream ? null : await r.json().catch(() => null) };
    ctl.abort();
    return out;
  };
  const post = (route, body, headers) => call('POST', route, headers, JSON.stringify(body));
  const tool = (name, ...args) => new Promise(resolve => execFile(path.join(app, 'bin', name), args, { env, cwd: home }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })));
  const codes = [];
  const codeOf = async () => { const r = await tool('bd-pair'); assert.strictEqual(r.code, 0, r.stderr); codes.push(r.stdout.split('\n')[0]); return codes.at(-1); };
  const pairNow = async label => { const r = await post('pair', { code: await codeOf(), label }); assert.strictEqual(r.status, 200); return { id: r.body.id, cookie: r.cookie.split(';')[0], token: r.cookie.split(';')[0].split('=')[1], body: r.body }; };

  assert.deepStrictEqual((await call('GET', 'pair')).body, { mode: 'off', paired: false });
  assert.strictEqual((await call('GET', 'state')).status, 200);
  assert.strictEqual((await post('pair/require', { on: true })).status, 403);
  const firstCode = async () => { const r = await post('pair/code', {}); assert.strictEqual(r.status, 200); codes.push(r.body.code); return r.body.code; };
  const lost = await firstCode(), used = await firstCode();
  const slow = http.request(`${base}/api/pair/code`, { method: 'POST', headers: { 'content-type': 'application/json' } });
  const late = new Promise((resolve, reject) => slow.on('response', r => { r.resume(); resolve(r.statusCode); }).on('error', reject)).catch(e => e.code);
  await new Promise(resolve => slow.write('{', resolve));
  await call('GET', 'pair');
  const both = await Promise.all([lost, used].map(code => post('pair', { code, label: 'First' })));
  assert.deepStrictEqual(both.map(r => r.status), [400, 200], 'of two callers one gets in');
  const first = { cookie: both[1].cookie.split(';')[0] };
  assert.strictEqual((await call('GET', 'pair')).body.mode, 'warn');
  const early = await firstCode();
  assert.deepStrictEqual(await Promise.all([lost, used].map(async code => (await post('pair', { code })).status)), [400, 400]);
  assert.strictEqual((await post('pair/require', { on: true }, first)).body.mode, 'on');
  assert.strictEqual((await post('pair', { code: early })).status, 400, 'a code from before refusing went on is dead');
  assert.strictEqual((await post('pair/remove', { id: both[1].body.id })).status, 401, 'a stranger removes nothing while refusing is on');
  assert.strictEqual(await late, 'ECONNRESET', 'a request for a code that was still on its way is cut off');
  assert.deepStrictEqual([(await post('pair/code', {})).status, (await call('GET', 'state')).status, (await call('GET', 'pair/devices', first)).body.devices.length], [401, 401, 1], 'so nothing of a stranger is left when refusing goes on');
  await post('pair/require', { on: false }, first);
  const stale = (await post('pair/code', {}, first)).body.code; codes.push(stale);
  assert.strictEqual((await post('pair/remove', { id: both[1].body.id }, first)).status, 200);
  assert.deepStrictEqual([(await call('GET', 'pair')).body.mode, (await post('pair', { code: stale })).status], ['off', 400]);
  await firstCode();
  const raw = headers => new Promise((resolve, reject) => http.request(`${base}/api/pair/code`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, r => { let text = ''; r.on('data', d => { text += d; }); r.on('end', () => resolve([r.statusCode, /[2-9A-Z]{4}-[2-9A-Z]{4}/.test(text)])); }).on('error', reject).end('{}'));
  const strangers = async (mode, own) => {
    assert.strictEqual((await call('GET', 'pair')).body.mode, mode);
    assert.deepStrictEqual(await raw(own), [200, true], mode);
    for (const other of [{ origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { host: 'evil.example' }, { host: 'evil.example', origin: 'http://evil.example' }, { 'tailscale-funnel-request': '?1' }]) assert.deepStrictEqual(await raw({ ...own, ...other }), [403, false], `${mode} ${JSON.stringify(other)}`);
  };
  await strangers('off', {});
  await strangers('off', bearer(fs.readFileSync(path.join(app, 'state', 'local-token'), 'utf8').trim()));
  const phone = await pairNow('Phone'), laptop = await pairNow('Laptop');
  await strangers('warn', { cookie: phone.cookie });
  await strangers('warn', {});
  const shown = (await post('pair/code', {}, { cookie: phone.cookie })).body;
  assert.deepStrictEqual([shown.address, (await call('GET', 'pair/devices', { cookie: phone.cookie })).body.codeUntil], ['https://box.tail1.ts.net', shown.expiresAt]);
  assert.ok(!phone.body.token, 'a browser never sees its token');
  assert.strictEqual((await call('GET', 'state')).status, 200, 'still only a warning');
  assert.strictEqual((await post('pair/require', { on: true })).status, 403);
  const old = await pairNow('Old phone');
  assert.strictEqual((await post('pair/remove', { id: old.id })).status, 200, 'a computer that is not paired removes an old phone');
  assert.deepStrictEqual((await call('GET', 'pair/devices', { cookie: phone.cookie })).body.callers.map(c => c.ip), ['127.0.0.1']);

  const sub = { endpoint: 'https://web.push.apple.com/a', keys: { p256dh: 'x', auth: 'y' } };
  await post('push-subscribe', { subscription: sub, label: 'x' }, { cookie: phone.cookie });
  await post('push-subscribe', { subscription: { ...sub, endpoint: 'https://web.push.apple.com/b' }, label: 'x' });
  const stream = async headers => { const r = await fetch(`${base}/api/events`, { headers }); assert.strictEqual(r.status, 200); const reader = r.body.getReader(); return { ended: (async () => { try { while (!(await reader.read()).done); } catch {} return 'closed'; })() }; };
  const open = s => Promise.race([s.ended, new Promise(r => setTimeout(() => r('open'), 300))]);
  const [stranger, phoneLive, laptopLive] = await Promise.all([stream({}), stream({ cookie: phone.cookie }), stream({ cookie: laptop.cookie })]);

  assert.strictEqual((await post('pair/require', { on: true }, { cookie: phone.cookie })).body.mode, 'on');
  assert.deepStrictEqual([await open(stranger), await open(phoneLive), await open(laptopLive)], ['closed', 'open', 'open']);
  const devices = async () => (await call('GET', 'push/devices', { cookie: laptop.cookie })).body.devices.map(d => d.device);
  assert.deepStrictEqual(await devices(), [phone.id], 'a push registration without a paired device is gone');

  assert.strictEqual((await post('pair/remove', { id: phone.id }, { cookie: laptop.cookie })).status, 200);
  assert.deepStrictEqual([await open(phoneLive), await open(laptopLive)], ['closed', 'open']);
  assert.deepStrictEqual(await devices(), [], 'a removed phone gets no more notifications');

  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8').split('async function api(')[1].split('function pageCsp')[0];
  const names = [...new Set([...src.matchAll(/parts\[0\] === '([\w-]+)'/g)].map(m => m[1]))];
  const actions = [...new Set([...src.matchAll(/^ {4}case '([\w-]+)':/gm)].map(m => m[1]))];
  assert.ok(names.length > 30 && actions.length > 40, `${names.length} routes, ${actions.length} actions`);
  const free = new Set(['GET version', 'GET pair', 'POST pair']);
  const revoked = { cookie: phone.cookie }, revokedHeader = bearer(phone.token), good = { cookie: laptop.cookie };
  for (const name of [...names, ...actions, 'no-such-route']) for (const method of ['GET', 'POST']) for (const tail of ['', '/x', '/x/y']) {
    if (free.has(`${method} ${name}`) && !tail) continue;
    for (const headers of [{}, revoked, revokedHeader]) assert.strictEqual((await call(method, name + tail, headers, method === 'POST' ? '{' : undefined)).status, 401, `${method} ${name}${tail}`);
  }
  for (const route of ['/version', 'version/', 'x/../state', 'pair/', '%70air/devices']) assert.strictEqual((await call('GET', route)).status, 401, route);
  for (const name of names) assert.notStrictEqual((await call('GET', name, good)).status, 401, `GET ${name}`);
  for (const name of actions) assert.strictEqual((await call('POST', name, good, '{')).status, 400, `POST ${name}`);
  for (const p of ['/', '/app.js', '/sw.js']) assert.strictEqual((await fetch(base + p)).status, 200, p);
  assert.match((await fetch(base + '/', { headers: good })).headers.get('set-cookie'), /^bd_device=/, 'opening the page renews the cookie');
  assert.strictEqual((await fetch(base + '/', { headers: revoked })).headers.get('set-cookie'), null);
  assert.strictEqual((await fetch(`${base}/api/state`, { headers: { ...good, origin: 'http://evil.example' } })).status, 403, 'a cookie does not open the other guards');

  const hook = await new Promise(resolve => { const p = execFile(path.join(app, 'bin', 'claude-hook.sh'), [], { env: { ...env, TMUX_PANE: '%1' } }, resolve); p.stdin.end(JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's-1', cwd: home })); });
  assert.strictEqual(hook, null);
  await until('the hook sends its token', async () => (await call('GET', 'claude/sessions', good)).body['claude-x']?.sessionId === 's-1');
  const listed = await tool('bd-report', '--list');
  assert.strictEqual(listed.code, 0, listed.stderr);

  const key = p => new Promise(resolve => execFile(path.join(app, 'bin', 'local-key.sh'), [String(p)], (err, out) => resolve(out)));
  assert.match(await key(port), /^header = "Authorization: Bearer [\w-]{43}"\n$/);
  assert.strictEqual(await key(await freePort()), '', 'no key for a port nobody of ours holds');

  assert.strictEqual((await tool('bd-pair', 'remove', laptop.id)).code, 0);
  assert.strictEqual((await call('GET', 'state', good)).status, 401, 'locked out');
  assert.deepStrictEqual([(await call('GET', 'pair')).body.mode, ...await Promise.all([{}, good].map(async h => (await post('pair/code', {}, h)).status))], ['on', 401, 401], 'no code for a stranger, also without any device left');
  const back = await pairNow('Laptop again');
  assert.strictEqual((await call('GET', 'state', { cookie: back.cookie })).status, 200);
  const menubar = await post('pair', { code: await codeOf(), label: 'Menu bar', kind: 'tool' });
  assert.deepStrictEqual([menubar.cookie, (await call('GET', 'badge', bearer(menubar.body.token))).status], [null, 200]);
  assert.match((await tool('bd-pair', 'list')).stdout, /Laptop again[\s\S]*Menu bar/);
  assert.strictEqual((await tool('bd-pair', 'off')).code, 0);
  assert.strictEqual((await call('GET', 'state')).status, 200);
  const logged = fs.readFileSync(path.join(app, 'state', 'event-log.jsonl'), 'utf8');
  assert.ok(logged.includes('device-paired') && !logged.includes(menubar.body.token) && !logged.includes(back.token));
  const kept = fs.readdirSync(path.join(app, 'state'), { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n') + said;
  assert.ok(!codes.some(c => kept.includes(c)) && !kept.includes(shown.code) && !kept.includes('beastdash://'), 'a code is written nowhere');
});

test('one caller guessing codes does not lock out the others, is listed, and all together have a ceiling', t => {
  const { p, clock } = unit(t);
  paired(p);
  const at = ip => ({ ...req({ 'user-agent': 'curl/8' }, 'POST'), socket: { remoteAddress: ip } });
  const { code } = p.newCode();
  for (let i = 0; i < 30; i++) assert.strictEqual(p.pair({ code: 'WRNG-WRNG' }, at('100.64.0.9')).status, 400);
  assert.strictEqual(p.pair({ code }, at('100.64.0.9')).status, 429);
  assert.deepStrictEqual(p.unpaired().map(c => [c.who, c.ip, c.count]), [['curl', '100.64.0.9', 30]]);
  assert.strictEqual(p.pair({ code }, at('100.64.0.10')).ok, true);
  for (let i = 0; i < 970; i++) assert.strictEqual(p.pair({ code: 'WRNG-WRNG' }, at('100.65.' + (i >> 4) + '.1')).status, 400);
  assert.strictEqual(p.pair({ code: p.newCode().code }, at('100.64.0.11')).status, 429);
  clock.t += 60e3;
  assert.strictEqual(p.pair({ code: p.newCode().code }, at('100.64.0.11')).ok, true);
});

test('a device nobody used for 400 days has to pair again', t => {
  const { p, clock } = unit(t);
  const d = paired(p);
  clock.t += 399 * 86400e3;
  assert.strictEqual(asked(p, bearer(d.token)).device.id, d.id);
  clock.t += 401 * 86400e3;
  assert.strictEqual(asked(p, bearer(d.token)).device, null);
});
