'use strict';
// Web Push without dependencies: VAPID (RFC 8292) + aes128gcm payload encryption (RFC 8291 / RFC 8188).
// Subscriptions come from public/sw.js on the phone/Mac; they only work when the dashboard is served over
// HTTPS (service workers need a secure origin) — see README "HTTPS".
const crypto = require('crypto');
const https = require('https');
const path = require('path');
const { readJson, writeJson, wasCorrupt, STATE } = require('./util');
const { mask } = require('./mask');
const { UNSHOWN } = require('./tooldesc');
const settings = require('./settings');
const apns = require('./apns');

const FILE = path.join(STATE, 'push.json');
const PUSH_HOSTS = /^(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/;
const MAX_SUBS = 20;
const FLUSH_MS = 60e3;
let st = null, flush = null;
function load() { if (!st) { st = readJson(FILE, { vapid: null, subs: [] }); if (!st.vapid && !wasCorrupt(FILE)) { st.vapid = genVapid(); writeJson(FILE, st); } } return st; }
function save() { if (st.vapid) writeJson(FILE, st); clearTimeout(flush); flush = null; }
function saveLater() {
  if (flush) return;
  flush = setTimeout(() => {
    flush = null;
    try { save(); } catch (e) { console.error('push:', e.message); }
  }, FLUSH_MS);
  flush.unref();
}
const deviceId = endpoint => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 16);

const b64u = b => Buffer.from(b).toString('base64url');
function genVapid() {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return { pub: b64u(ecdh.getPublicKey()), priv: b64u(ecdh.getPrivateKey()) };
}
function publicKey() { return load().vapid?.pub || null; }
function subscriptions() { return load().subs; }
function pushHost(endpoint) {
  let u; try { u = new URL(endpoint); } catch { return false; }
  return u.protocol === 'https:' && !u.port && PUSH_HOSTS.test(u.hostname);
}
function subscribe(sub, label, device) {
  if (!sub || typeof sub.endpoint !== 'string' || !sub.keys?.p256dh || !sub.keys?.auth) return { ok: false, error: 'bad subscription' };
  if ([[sub.endpoint, 2048], [sub.keys.p256dh, 200], [sub.keys.auth, 100]].some(([v, max]) => typeof v !== 'string' || v.length > max)) return { ok: false, error: 'bad subscription' };
  if (!pushHost(sub.endpoint)) return { ok: false, error: 'not a push service this dashboard knows' };
  const s = load(), old = s.subs.find(x => x.endpoint === sub.endpoint);
  if (!old && s.subs.length >= MAX_SUBS) return { ok: false, error: `already ${MAX_SUBS} devices, remove one first` };
  s.subs = s.subs.filter(x => x.endpoint !== sub.endpoint);
  s.subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, label: typeof label === 'string' ? label.slice(0, 60) : '', addedAt: old?.addedAt || Date.now(), deliveredAt: old?.deliveredAt, device: device || old?.device }); save();
  return { ok: true, count: s.subs.length };
}
function unsubscribe(endpoint) { const s = load(); s.subs = s.subs.filter(x => x.endpoint !== endpoint); save(); return { ok: true, count: s.subs.length }; }
function devices() { return [...load().subs.map(x => ({ id: deviceId(x.endpoint), kind: 'web', label: x.label, addedAt: x.addedAt, deliveredAt: x.deliveredAt, device: x.device })), ...apns.list()]; }
function remove(id) {
  const sub = load().subs.find(x => deviceId(x.endpoint) === id);
  if (!sub) return apns.remove(id);
  unsubscribe(sub.endpoint);
  return true;
}
function removeWhere(gone) { for (const d of devices()) if (gone(d.device)) remove(d.id); }

function vapidJwt(aud) {
  const v = load().vapid;
  const pub = Buffer.from(v.pub, 'base64url');           // 65 bytes, uncompressed point
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: v.priv, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: settings.get().pushContact || 'mailto:admin@example.com' }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64u(sig)}`;
}

function encrypt(sub, payload) {
  const uaPub = Buffer.from(sub.keys.p256dh, 'base64url'); const auth = Buffer.from(sub.keys.auth, 'base64url');
  const ecdh = crypto.createECDH('prime256v1'); const asPub = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPub);
  const salt = crypto.randomBytes(16);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, auth, info, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const record = Buffer.concat([Buffer.from(payload), Buffer.from([2])]);     // 0x02 = last record delimiter
  const ct = Buffer.concat([cipher.update(record), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, ct]);
}

function sendOne(sub, payload, ttl = 600) {
  return new Promise(resolve => {
    if (!pushHost(sub.endpoint)) return resolve({ ok: false, status: 0, error: 'bad endpoint' });
    const u = new URL(sub.endpoint);
    let body; try { body = encrypt(sub, payload); } catch (e) { return resolve({ ok: false, status: 0, error: e.message }); }
    const req = https.request({ method: 'POST', hostname: u.hostname, path: u.pathname + u.search, headers: {
      'content-type': 'application/octet-stream', 'content-encoding': 'aes128gcm', 'content-length': body.length, ttl, urgency: 'high',
      authorization: `vapid t=${vapidJwt(u.origin)}, k=${load().vapid.pub}` } }, res => { let b = ''; res.on('data', c => { if (b.length < 500) b += c; }); res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body: b.trim() || undefined })); });
    let opened = false;
    req.on('socket', s => { if (s.connecting) s.once('secureConnect', () => { opened = true; }); else opened = true; });
    req.on('error', e => resolve({ ok: false, status: 0, error: e.message, code: e.code, unsent: !opened }));
    req.setTimeout(8000, () => { req.destroy(Object.assign(new Error('timeout'), { code: 'timeout' })); });
    req.end(body);
  });
}

// Send to every subscriber; drop subscriptions the push service says are gone (404/410).
async function notifyWeb(data, only) {
  const s = load(), to = s.subs.filter(x => !only || deviceId(x.endpoint) === only); if (!to.length) return { sent: 0 };
  const payload = JSON.stringify(data);
  const results = await Promise.all(to.map(sub => sendOne(sub, payload)));
  const delivered = new Set(to.filter((sub, i) => results[i].ok).map(sub => sub.endpoint));
  for (const sub of s.subs) if (delivered.has(sub.endpoint)) { sub.deliveredAt = Date.now(); saveLater(); }
  const gone = new Set(to.filter((sub, i) => results[i].status === 404 || results[i].status === 410));
  if (gone.size) { s.subs = s.subs.filter(sub => !gone.has(sub)); save(); }
  const failed = results.filter(r => !r.ok).map(r => ({ unsent: !!r.unsent, why: r.status ? `HTTP ${r.status}` : r.code || 'error' }));
  return { sent: results.filter(r => r.ok).length, dropped: gone.size, results, failed };
}
async function notify(data, only) {
  const ios = apns.notify(data, only).catch(e => { console.error('apns:', e.message); return { sent: 0, failed: [{ unsent: false, why: e.code || 'error' }] }; });
  const web = await notifyWeb(data, only), app = await ios;
  const failed = [...(web.failed || []), ...(app.failed || [])];
  return { ...web, sent: web.sent + app.sent, ...(failed.length ? { failed } : {}) };
}

const ASK_MAX = 1200;
function askOf(req) {
  const [q, more] = req.questions || [];
  if (req.kind !== 'question' || !q || more || q.multiSelect) return {};
  const ask = { rid: req.rid, question: q.question, options: (q.options || []).map(o => o.label) };
  return Buffer.byteLength(JSON.stringify(ask)) <= ASK_MAX ? { ask } : {};
}

const LINE_MAX = 200;
function permissionOf(req) {
  const full = String(req.what || req.tool || 'a tool').trim().replace(/\s*\n\s*/g, ' ⏎ ').replace(/\s+/g, ' ');
  const text = mask(full);
  if (text === full && text.length <= LINE_MAX && !text.includes(UNSHOWN)) return { body: text, kind: 'permission' };
  return { body: text.length > LINE_MAX ? text.slice(0, LINE_MAX - 1) + '…' : text, kind: 'permission-open' };
}

module.exports = { publicKey, subscriptions, subscribe, unsubscribe, devices, remove, removeWhere, notify, askOf, permissionOf };
