const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http2 = require('node:http2');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createApns, payloadFor, MAX_PAYLOAD } = require('../lib/apns');

const realRequest = https.request;

const VECTOR = {
  key: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=',
  e: 'ZGVmZ2hpamtsbW5vMzmqDw2FM7wEQDuNtwpHnDKyJsg8TJ0XwrXfaIvG1yX9mjOpI3y5KN+RF1uEYPDtSS723QAkMUXahcmlm6FHCpystGXpa8uaH/vPbzP/Q4pGQj0bmLHotLLMVagaZio0oxX3EwRg2Q7D2PLn1mzfyhgJ43OgDN1Rnx323LWZabdCvbSKGlcxWKAmOCezoj/u97KZI30v4/9evB89kDOJ2PtYSTiy5sOQDirMnp8HyqH40+GLRNo8rB0jK3n1tin9+h822pglRDE/2hdowy+K4q/5nNkwBFkGhQ==',
  json: '{"title":"demo-app · needs permission","body":"Run: npm test — ok? 🔔","url":"/?term=claude-demo-app","tag":"claude-demo-app","session":"claude-demo-app","kind":"permission","since":1766300000000}',
};
const DATA = JSON.parse(VECTOR.json);
const TOKEN = 'a1'.repeat(32), OTHER = 'b2'.repeat(32);
const newKey = () => crypto.randomBytes(32).toString('base64');
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const KEY_B64 = Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64');
const ENV = `APNS_KEY_B64=${KEY_B64}\nAPNS_KEY_ID=TESTKEYID\nAPNS_TEAM_ID=TESTTEAM\nAPNS_TOPIC=com.example.app\n`;

function open(key, e) {
  const raw = Buffer.from(e, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(-16));
  return Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString('utf8');
}
function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-apns-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function apple(t, reply = () => [200], settings = {}) {
  const got = [], sessions = new Set(), server = http2.createServer({ settings });
  const rig = { got, sessions, connects: 0 };
  server.on('session', s => { rig.connects++; sessions.add(s); s.on('close', () => sessions.delete(s)); });
  server.on('stream', (stream, headers) => {
    let body = '';
    stream.on('error', () => {});
    stream.on('data', d => { body += d; });
    stream.on('end', () => {
      got.push({ headers, body });
      const out = reply(headers, stream);
      if (!out) return;
      stream.respond({ ':status': out[0] });
      stream.end(out[1] ? JSON.stringify({ reason: out[1] }) : '');
    });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => { for (const s of sessions) s.destroy(); server.close(); });
  rig.url = `http://127.0.0.1:${server.address().port}`;
  return rig;
}
function rig(t, url, { env = ENV, ...opts } = {}) {
  const dir = tmpDir(t), file = path.join(dir, 'push-ios.json'), envFile = path.join(dir, 'apns.env');
  if (env) fs.writeFileSync(envFile, env);
  const errors = [];
  t.mock.method(console, 'error', (...a) => errors.push(a.join(' ')));
  const make = () => createApns({ file, envFile, hosts: { sandbox: url, production: url }, ...opts });
  return { apns: make(), make, file, envFile, errors, stored: () => JSON.parse(fs.readFileSync(file, 'utf8')).devices };
}
const device = (extra = {}) => ({ token: TOKEN, key: newKey(), env: 'sandbox', label: 'Phone', ...extra });

test('the fixed vector for the iPhone app decrypts to its JSON', () => {
  assert.strictEqual(open(VECTOR.key, VECTOR.e), VECTOR.json);
});

test('a push arrives encrypted, with the headers Apple wants and nothing readable in it', async t => {
  const a = await apple(t), { apns } = rig(t, a.url), d = device();
  assert.deepStrictEqual(apns.subscribe(d), { ok: true, count: 1 });
  assert.deepStrictEqual(await apns.notify(DATA), { sent: 1, dropped: 0 });
  const [{ headers, body }] = a.got, p = JSON.parse(body);
  assert.deepStrictEqual(p.aps, { alert: { title: 'Beast Code', body: 'Open the app' }, sound: 'default', 'mutable-content': 1 });
  assert.deepStrictEqual(Object.keys(p), ['aps', 'e']);
  assert.strictEqual(open(d.key, p.e), JSON.stringify(DATA));
  assert.ok(!body.includes('demo-app'));
  assert.strictEqual(headers[':method'], 'POST');
  assert.strictEqual(headers[':path'], `/3/device/${TOKEN}`);
  assert.strictEqual(headers['apns-topic'], 'com.example.app');
  assert.strictEqual(headers['apns-push-type'], 'alert');
  assert.strictEqual(headers['apns-priority'], '10');
  assert.ok(Math.abs(headers['apns-expiration'] - Date.now() / 1000 - 600) < 5);
  assert.strictEqual(headers['apns-collapse-id'], crypto.createHash('sha256').update(DATA.tag).digest('hex'));
});

test('the provider token is a valid ES256 JWT, reused for 50 minutes and then renewed', async t => {
  const clock = { t: 1766300000000 }, a = await apple(t), { apns } = rig(t, a.url, { now: () => clock.t });
  apns.subscribe(device());
  await apns.notify(DATA);
  clock.t += 49 * 60e3; await apns.notify(DATA);
  clock.t += 60e3; await apns.notify(DATA);
  const tokens = a.got.map(g => g.headers.authorization.replace(/^bearer /, ''));
  assert.strictEqual(tokens[0], tokens[1]);
  assert.notStrictEqual(tokens[1], tokens[2]);
  const [head, claims, sig] = tokens[0].split('.');
  assert.deepStrictEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'ES256', kid: 'TESTKEYID' });
  assert.deepStrictEqual(JSON.parse(Buffer.from(claims, 'base64url')), { iss: 'TESTTEAM', iat: 1766300000 });
  assert.strictEqual(Buffer.from(sig, 'base64url').length, 64);
  assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  assert.strictEqual(a.connects, 1);
});

test('a long body is cut so the payload fits, also with multi-byte and escaped text', () => {
  const key = newKey();
  for (const ch of ['a', 'š', '🔔', '"', '\n', '\u0001']) {
    const body = ch.repeat(9000), payload = payloadFor(key, { ...DATA, body });
    const got = JSON.parse(open(key, JSON.parse(payload).e));
    assert.ok(Buffer.byteLength(payload) <= MAX_PAYLOAD && Buffer.byteLength(payload) > MAX_PAYLOAD - 20, `${JSON.stringify(ch)}: ${Buffer.byteLength(payload)}`);
    assert.ok(got.body.endsWith('…') && body.startsWith(got.body.slice(0, -1)) && got.body.isWellFormed());
    assert.deepStrictEqual({ ...got, body: '' }, { ...DATA, body: '' });
  }
});

test('a very long title is cut too', () => {
  const key = newKey(), payload = payloadFor(key, { ...DATA, title: '🔔'.repeat(4000) });
  assert.ok(Buffer.byteLength(payload) <= MAX_PAYLOAD);
  assert.strictEqual(JSON.parse(open(key, JSON.parse(payload).e)).title, '🔔'.repeat(200));
});

test('a device Apple calls dead is removed, any other error keeps it', async t => {
  let answer;
  const a = await apple(t, h => h[':path'].endsWith(OTHER) ? [200] : answer);
  const { apns, stored, errors } = rig(t, a.url);
  for (const [status, reason, gone] of [[410, 'Unregistered', true], [410, 'ExpiredToken', true], [400, 'BadDeviceToken', true], [400, 'DeviceTokenNotForTopic', true],
    [400, 'BadCollapseId', false], [403, 'InvalidProviderToken', false], [413, 'PayloadTooLarge', false], [429, 'TooManyRequests', false], [500, 'InternalServerError', false], [503, 'Shutdown', false]]) {
    answer = [status, reason];
    apns.subscribe(device()); apns.subscribe(device({ token: OTHER }));
    assert.deepStrictEqual(await apns.notify(DATA), { sent: 1, dropped: gone ? 1 : 0, failed: [{ unsent: false, why: `HTTP ${status}` }] }, reason);
    assert.deepStrictEqual(stored().map(d => d.token), gone ? [OTHER] : [TOKEN, OTHER], reason);
    assert.strictEqual(errors.pop(), `apns: ${status} ${reason}`);
  }
});

test('a phone that registers again while the old answer is on its way stays registered', async t => {
  const fresh = device();
  const a = await apple(t, () => { r.apns.subscribe(fresh); return [410, 'Unregistered']; });
  const r = rig(t, a.url);
  r.apns.subscribe(device());
  await r.apns.notify(DATA);
  assert.deepStrictEqual(r.stored().map(d => d.key), [fresh.key]);
});

test('without complete credentials everything is off', async t => {
  const a = await apple(t), r = rig(t, a.url, { env: '' });
  for (const env of ['', ENV.replace(/APNS_TOPIC=.*\n/, ''), ENV.replace(KEY_B64, 'bm90IGEga2V5')]) {
    fs.writeFileSync(r.envFile, env);
    assert.strictEqual(r.apns.subscribe(device()).status, 409);
    assert.deepStrictEqual(await r.apns.notify(DATA), { sent: 0 });
  }
  assert.ok(!fs.existsSync(r.file));
  fs.writeFileSync(r.envFile, ENV);
  assert.strictEqual(r.apns.subscribe(device()).ok, true);
  fs.rmSync(r.envFile);
  assert.deepStrictEqual(await r.apns.notify(DATA), { sent: 0 });
  assert.strictEqual(a.got.length, 0);
});

test('the same token replaces its entry, survives a restart in a private file, and can be removed', t => {
  const r = rig(t, 'http://127.0.0.1:1'), second = device({ token: TOKEN.toUpperCase(), env: 'production', label: 'x'.repeat(500) });
  r.apns.subscribe(device());
  assert.deepStrictEqual(r.apns.subscribe(second), { ok: true, count: 1 });
  const [d] = r.stored();
  assert.deepStrictEqual([d.token, d.key, d.env, d.label.length], [TOKEN, second.key, 'production', 80]);
  assert.strictEqual(fs.statSync(r.file).mode & 0o777, 0o600);
  const again = r.make();
  assert.deepStrictEqual(again.subscribe(device({ token: OTHER })), { ok: true, count: 2 });
  assert.deepStrictEqual(again.unsubscribe(TOKEN), { ok: true, count: 1 });
  for (const bad of [undefined, null, { toString: 1 }]) assert.deepStrictEqual(again.unsubscribe(bad), { ok: true, count: 1 });
  assert.deepStrictEqual(r.stored().map(x => x.token), [OTHER]);
});

test('bad input is a 400 and stores nothing', t => {
  const r = rig(t, 'http://127.0.0.1:1');
  for (const bad of [{ token: undefined }, { token: 5 }, { token: 'zz'.repeat(32) }, { token: 'a1' }, { token: TOKEN + '/x' }, { key: undefined }, { key: 'c2hvcnQ=' }, { key: '!' + newKey() }, { env: 'dev' }, { env: undefined }])
    assert.strictEqual(r.apns.subscribe(device(bad)).status, 400, JSON.stringify(bad));
  assert.ok(!fs.existsSync(r.file));
});

test('an answer that never comes ends in a timeout, and the next push uses a new connection', async t => {
  let silent = true;
  const a = await apple(t, () => silent ? null : [200]), { apns, stored, errors } = rig(t, a.url, { timeoutMs: 100 });
  const d = device();
  apns.subscribe(d);
  assert.deepStrictEqual(await apns.notify(DATA), { sent: 0, dropped: 0, failed: [{ unsent: false, why: 'timeout' }] });
  silent = false;
  assert.deepStrictEqual(await apns.notify(DATA), { sent: 1, dropped: 0 });
  assert.strictEqual(a.connects, 2);
  assert.strictEqual(stored().length, 1);
  assert.deepStrictEqual(errors, ['apns: no answer timeout']);
});

test('a new connection sends one push until Apple has accepted the token, so none is refused', async t => {
  const a = await apple(t, () => [200], { maxConcurrentStreams: 1 }), { apns } = rig(t, a.url);
  for (const token of [TOKEN, OTHER, 'c3'.repeat(32)]) apns.subscribe(device({ token }));
  assert.deepStrictEqual(await Promise.all([apns.notify(DATA), apns.notify(DATA)]), [{ sent: 3, dropped: 0 }, { sent: 3, dropped: 0 }]);
  assert.strictEqual(a.connects, 1);
});

test('a phone that never answers does not take down another push on the same connection', async t => {
  const a = await apple(t, (h, stream) => {
    if (h[':path'].endsWith(TOKEN)) setTimeout(() => { stream.respond({ ':status': 200 }); stream.end(); }, 300);
    return null;
  });
  const { apns } = rig(t, a.url, { timeoutMs: 600 });
  apns.subscribe(device()); apns.subscribe(device({ token: OTHER }));
  const first = apns.notify(DATA);
  await new Promise(ok => setTimeout(ok, 750));
  const second = apns.notify(DATA);
  for (const r of await Promise.all([first, second])) assert.deepStrictEqual(r, { sent: 1, dropped: 0, failed: [{ unsent: false, why: 'timeout' }] });
});

test('a host that is down or does not speak HTTP/2 keeps the device and leaks nothing into the log', async t => {
  const mute = net.createServer(s => s.on('error', () => {})), socks = new Set();
  mute.on('connection', s => socks.add(s));
  await new Promise(ok => mute.listen(0, '127.0.0.1', ok));
  t.after(() => { for (const s of socks) s.destroy(); mute.close(); });
  for (const [url, unsent, why] of [['http://127.0.0.1:1', true, 'ECONNREFUSED'], [`http://127.0.0.1:${mute.address().port}`, false, 'timeout']]) {
    const { apns, stored, errors } = rig(t, url, { timeoutMs: 200 }), d = device();
    apns.subscribe(d);
    assert.deepStrictEqual(await apns.notify(DATA), { sent: 0, dropped: 0, failed: [{ unsent, why }] });
    assert.strictEqual(stored().length, 1);
    assert.strictEqual(errors.length, 1);
    for (const secret of [TOKEN, d.key, KEY_B64, 'TESTKEYID', 'TESTTEAM', 'demo-app']) assert.ok(!errors[0].includes(secret));
    t.mock.restoreAll();
  }
});

test('after a goaway or a lost connection the next push connects again', async t => {
  const a = await apple(t), { apns } = rig(t, a.url);
  apns.subscribe(device());
  await apns.notify(DATA);
  for (const end of [s => s.goaway(), s => s.destroy()]) {
    for (const s of a.sessions) end(s);
    await new Promise(ok => setTimeout(ok, 50));
    assert.deepStrictEqual(await apns.notify(DATA), { sent: 1, dropped: 0 });
  }
  assert.strictEqual(a.connects, 3);
});

test('push.notify reaches iPhones without web subscriptions, and a failing APNs leaves web push alone', async t => {
  const dir = tmpDir(t);
  fs.cpSync(path.join(__dirname, '..', 'lib'), path.join(dir, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'public'));
  for (const f of ['key-shapes.js', 'shared-chat.js']) fs.copyFileSync(path.join(__dirname, '..', 'public', f), path.join(dir, 'public', f));
  const push = require(path.join(dir, 'lib', 'push.js')), apns = require(path.join(dir, 'lib', 'apns.js')), seen = [];
  t.mock.method(console, 'error', () => {});
  assert.deepStrictEqual(await push.notify(DATA), { sent: 0 });
  apns.notify = async d => { seen.push(d); return { sent: 2, dropped: 0 }; };
  assert.deepStrictEqual(await push.notify(DATA), { sent: 2 });
  assert.deepStrictEqual(seen, [DATA]);
  let hits = 0, release;
  const web = net.createServer(s => { hits++; s.destroy(); if (release) release(); });
  await new Promise(ok => web.listen(0, '127.0.0.1', ok));
  t.after(() => web.close());
  const ecdh = crypto.createECDH('prime256v1');
  push.subscribe({ endpoint: 'https://web.push.apple.com/x', keys: { p256dh: ecdh.generateKeys('base64url'), auth: crypto.randomBytes(16).toString('base64url') } });
  t.mock.method(https, 'request', (o, cb) => realRequest({ ...o, hostname: '127.0.0.1', port: web.address().port }, cb));
  apns.notify = async () => { throw new Error('broken'); };
  assert.deepStrictEqual((await push.notify(DATA)).failed.map(f => f.unsent), [true, false]);
  assert.strictEqual(hits, 1);
  apns.notify = () => new Promise(ok => { release = () => ok({ sent: 1 }); });
  assert.strictEqual((await push.notify(DATA)).sent, 1);
  assert.strictEqual(hits, 2);
});

test('a push carries what is needed to answer only for a single question with one choice', () => {
  const { askOf } = require('../lib/push');
  const one = { question: 'Which database?', options: [{ label: 'Postgres', description: 'x' }, { label: 'SQLite' }] };
  const req = { kind: 'question', rid: 'r1', questions: [one] };
  assert.deepStrictEqual(askOf(req), { ask: { rid: 'r1', question: 'Which database?', options: ['Postgres', 'SQLite'] } });
  assert.deepStrictEqual(askOf({ ...req, questions: [{ question: 'Name it' }] }), { ask: { rid: 'r1', question: 'Name it', options: [] } });
  for (const x of [{ kind: 'permission' }, { questions: undefined }, { questions: [] }, { questions: [one, one] }, { questions: [{ ...one, multiSelect: true }] }, { questions: [{ ...one, question: 'č'.repeat(700) }] }])
    assert.deepStrictEqual(askOf({ ...req, ...x }), {});
});

const ids = list => list.map(d => d.id);
const hashId = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

test('a new token for the same app install replaces the old one and keeps its date', t => {
  const clock = { t: 1000 }, r = rig(t, 'http://127.0.0.1:1', { now: () => clock.t }), d = device();
  r.apns.subscribe(d);
  clock.t = 2000;
  assert.deepStrictEqual(r.apns.subscribe({ ...d, token: OTHER }), { ok: true, count: 1 });
  assert.deepStrictEqual(r.stored().map(x => [x.token, x.addedAt]), [[OTHER, 1000]]);
});

test('entries stored twice for one key become one on load, entries without a key stay', t => {
  const r = rig(t, 'http://127.0.0.1:1'), key = newKey(), [c, d, e] = ['c3', 'd4', 'e5'].map(x => x.repeat(32));
  const entry = (token, extra) => ({ token, env: 'sandbox', label: 'Phone', addedAt: 1, ...extra });
  fs.writeFileSync(r.file, JSON.stringify({ devices: [entry(TOKEN, { key }), entry(c), entry(OTHER, { key }), entry(d)] }));
  assert.deepStrictEqual(ids(r.apns.list()), [c, OTHER, d].map(hashId));
  r.apns.subscribe(device({ token: e }));
  assert.deepStrictEqual(r.stored().map(x => x.token), [c, OTHER, d, e]);
});

test('a write that fails leaves the registered devices as they were', t => {
  const r = rig(t, 'http://127.0.0.1:1'), d = device();
  r.apns.subscribe(d);
  t.mock.method(fs, 'renameSync', () => { throw new Error('disk full'); });
  assert.throws(() => r.apns.subscribe({ ...d, token: OTHER }), /disk full/);
  assert.throws(() => r.apns.remove(hashId(TOKEN)), /disk full/);
  assert.deepStrictEqual(ids(r.apns.list()), [hashId(TOKEN)]);
  assert.deepStrictEqual(r.stored().map(x => x.token), [TOKEN]);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(r.file)).sort(), ['apns.env', 'push-ios.json']);
});

test('one device is removed or tested by its id, and the list shows no token or key', async t => {
  const a = await apple(t), r = rig(t, a.url), one = device(), two = device({ token: OTHER });
  r.apns.subscribe(one); r.apns.subscribe(two);
  const seen = JSON.stringify(r.apns.list());
  for (const secret of [TOKEN, OTHER, one.key, two.key]) assert.ok(!seen.includes(secret));
  assert.deepStrictEqual(await r.apns.notify(DATA, hashId(OTHER)), { sent: 1, dropped: 0 });
  assert.deepStrictEqual(a.got.map(g => g.headers[':path']), ['/3/device/' + OTHER]);
  assert.strictEqual(r.apns.remove('nope'), false);
  assert.strictEqual(r.apns.remove(hashId(TOKEN)), true);
  assert.deepStrictEqual(r.stored().map(x => x.token), [OTHER]);
});

test('last delivered is recorded only on success and written once, later', async t => {
  const clock = { t: 5000 }, a = await apple(t, h => h[':path'].endsWith(OTHER) ? [500, 'InternalServerError'] : [200]);
  const r = rig(t, a.url, { now: () => clock.t, flushMs: 200 });
  r.apns.subscribe(device()); r.apns.subscribe(device({ token: OTHER }));
  const writes = t.mock.method(fs, 'renameSync');
  await r.apns.notify(DATA); clock.t = 6000; await r.apns.notify(DATA);
  assert.strictEqual(writes.mock.callCount(), 0);
  assert.deepStrictEqual(r.apns.list().map(d => d.deliveredAt), [6000, undefined]);
  await new Promise(ok => setTimeout(ok, 400));
  assert.strictEqual(writes.mock.callCount(), 1);
  assert.deepStrictEqual(r.stored().map(d => d.deliveredAt), [6000, undefined]);
});

test('web and app devices are listed without endpoints, and only a delivered web push is dated', async t => {
  const dir = tmpDir(t);
  fs.cpSync(path.join(__dirname, '..', 'lib'), path.join(dir, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'public'));
  for (const f of ['key-shapes.js', 'shared-chat.js']) fs.copyFileSync(path.join(__dirname, '..', 'public', f), path.join(dir, 'public', f));
  const push = require(path.join(dir, 'lib', 'push.js'));
  const keys = () => ({ p256dh: crypto.createECDH('prime256v1').generateKeys('base64url'), auth: crypto.randomBytes(16).toString('base64url') });
  const good = { endpoint: 'https://fcm.googleapis.com/good-secret', keys: keys() }, bad = { endpoint: 'https://fcm.googleapis.com/bad-secret', keys: keys() };
  push.subscribe(good, 'iPhone'); push.subscribe(bad, 'Mac');
  t.mock.method(https, 'request', (o, cb) => ({
    on() {}, setTimeout() {},
    end() { cb({ statusCode: o.path === '/good-secret' ? 201 : 500, on(e, f) { if (e === 'end') queueMicrotask(f); } }); },
  }));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await push.notify(DATA);
  const seen = JSON.stringify(push.devices());
  for (const secret of ['secret', good.keys.auth, good.keys.p256dh]) assert.ok(!seen.includes(secret));
  assert.deepStrictEqual(push.devices().map(d => [d.id, d.kind, d.label, typeof d.deliveredAt]), [[hashId(good.endpoint), 'web', 'iPhone', 'number'], [hashId(bad.endpoint), 'web', 'Mac', 'undefined']]);
  const stored = () => JSON.parse(fs.readFileSync(path.join(dir, 'state', 'push.json'), 'utf8')).subs;
  assert.strictEqual(stored()[0].deliveredAt, undefined);
  t.mock.timers.tick(60e3);
  assert.strictEqual(stored()[0].deliveredAt, push.devices()[0].deliveredAt);
  assert.strictEqual(push.remove('nope'), false);
  assert.strictEqual(push.remove(hashId(good.endpoint)), true);
  assert.deepStrictEqual(stored().map(x => x.endpoint), [bad.endpoint]);
});

test('a web push is unsent only when the connection never opened, and the reason names no endpoint', async t => {
  const dir = tmpDir(t), key = path.join(dir, 'a.key'), cert = path.join(dir, 'a.crt');
  fs.cpSync(path.join(__dirname, '..', 'lib'), path.join(dir, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'public'));
  for (const f of ['key-shapes.js', 'shared-chat.js']) fs.copyFileSync(path.join(__dirname, '..', 'public', f), path.join(dir, 'public', f));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, req => { req.resume(); req.on('end', () => req.socket.destroy()); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const push = require(path.join(dir, 'lib', 'push.js')), ecdh = crypto.createECDH('prime256v1');
  push.subscribe({ endpoint: 'https://web.push.apple.com/private-part', keys: { p256dh: ecdh.generateKeys('base64url'), auth: crypto.randomBytes(16).toString('base64url') } });
  let port = 1;
  t.mock.method(https, 'request', (o, cb) => realRequest({ ...o, hostname: '127.0.0.1', port, rejectUnauthorized: false }, cb));
  assert.deepStrictEqual((await push.notify(DATA)).failed, [{ unsent: true, why: 'ECONNREFUSED' }]);
  port = server.address().port;
  assert.deepStrictEqual((await push.notify(DATA)).failed, [{ unsent: false, why: 'ECONNRESET' }]);
});
