'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http2 = require('http2');
const path = require('path');
const { readJson, readText, STATE } = require('./util');

const HOSTS = { sandbox: 'https://api.sandbox.push.apple.com', production: 'https://api.push.apple.com' };
const NAMES = ['APNS_KEY_B64', 'APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_TOPIC'];
const TOKEN = /^(?:[0-9a-f]{2}){32,100}$/;
const DEAD = new Set(['BadDeviceToken', 'DeviceTokenNotForTopic']);
const MAX_PAYLOAD = 4096, JWT_MS = 50 * 60e3, TTL = 600, LABEL_MAX = 80, TITLE_MAX = 200;

const b64u = b => Buffer.from(b).toString('base64url');
const bytes = s => Buffer.byteLength(s, 'utf8');
const wrap = e => JSON.stringify({ aps: { alert: { title: 'Beast Dash', body: 'Open the app' }, sound: 'default', 'mutable-content': 1 }, e });
const MAX_JSON = Math.floor((MAX_PAYLOAD - bytes(wrap(''))) / 4) * 3 - 28;

function encrypt(key, text) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), nonce);
  return Buffer.concat([nonce, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

function fit(data) {
  const whole = JSON.stringify(data);
  if (bytes(whole) <= MAX_JSON) return whole;
  const chars = [...String(data.body || '')], title = [...String(data.title || '')].slice(0, TITLE_MAX).join('');
  const cut = n => JSON.stringify({ ...data, title, body: n ? chars.slice(0, n).join('') + '…' : '' });
  let lo = 0, hi = chars.length;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (bytes(cut(mid)) <= MAX_JSON) lo = mid; else hi = mid - 1; }
  return cut(lo);
}
const payloadFor = (key, data) => wrap(encrypt(key, fit(data)));

function parseCreds(text) {
  const env = Object.fromEntries([...text.matchAll(/^[ \t]*(\w+)[ \t]*=[ \t]*(.*?)\s*$/gm)].map(m => [m[1], m[2]]));
  if (NAMES.some(n => !env[n])) return null;
  try {
    const key = crypto.createPrivateKey(Buffer.from(env.APNS_KEY_B64, 'base64'));
    if (key.asymmetricKeyDetails?.namedCurve === 'prime256v1') return { key, keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID, topic: env.APNS_TOPIC };
  } catch {}
  console.error('apns: APNS_KEY_B64 is not a usable key, pushes to iPhones stay off');
  return null;
}

function reasonOf(text) { try { return JSON.parse(text).reason || null; } catch { return null; } }

function createApns({ file = path.join(STATE, 'push-ios.json'), envFile = path.join(STATE, 'apns.env'), hosts = HOSTS, timeoutMs = 8000, idleMs = 60e3, now = Date.now } = {}) {
  let list = null, creds = { text: null, value: null }, jwt = null;
  const sessions = new Map();

  function devices() { if (!list) list = readJson(file, {})?.devices || []; return list; }
  function save(next) {
    const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try { fs.writeSync(fd, JSON.stringify({ devices: next }, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
    list = next;
  }
  function credentials() {
    const text = readText(envFile) || '';
    if (text !== creds.text) { creds = { text, value: parseCreds(text) }; jwt = null; }
    return creds.value;
  }

  function subscribe({ token, key, env, label }) {
    if (!credentials()) return { ok: false, status: 409, error: 'Apple push is not configured on this dashboard' };
    const id = typeof token === 'string' ? token.toLowerCase() : '';
    if (!TOKEN.test(id)) return { ok: false, status: 400, error: 'bad token' };
    if (typeof key !== 'string' || Buffer.from(key, 'base64').length !== 32 || Buffer.from(key, 'base64').toString('base64') !== key) return { ok: false, status: 400, error: 'bad key' };
    if (env !== 'sandbox' && env !== 'production') return { ok: false, status: 400, error: 'env must be sandbox or production' };
    save([...devices().filter(d => d.token !== id), { token: id, key, env, label: typeof label === 'string' ? label.slice(0, LABEL_MAX) : '', addedAt: now() }]);
    return { ok: true, count: list.length };
  }
  function unsubscribe(token) {
    const id = typeof token === 'string' ? token.toLowerCase() : '';
    if (devices().some(d => d.token === id)) save(devices().filter(d => d.token !== id));
    return { ok: true, count: list.length };
  }

  function bearer(c) {
    if (jwt && now() - jwt.at < JWT_MS) return jwt.token;
    const at = now();
    const text = `${b64u(JSON.stringify({ alg: 'ES256', kid: c.keyId }))}.${b64u(JSON.stringify({ iss: c.teamId, iat: Math.floor(at / 1000) }))}`;
    jwt = { at, token: `${text}.${b64u(crypto.sign('sha256', Buffer.from(text), { key: c.key, dsaEncoding: 'ieee-p1363' }))}` };
    return jwt.token;
  }

  function sessionFor(env) {
    const open = sessions.get(env);
    if (open && !open.s.closed && !open.s.destroyed) return open;
    const s = http2.connect(hosts[env]), conn = { s, first: null, accepted: false, drop: () => { if (sessions.get(env) === conn) sessions.delete(env); } };
    s.on('error', conn.drop); s.on('goaway', conn.drop); s.on('close', conn.drop);
    s.setTimeout(idleMs, () => { conn.drop(); s.close(); });
    s.unref();
    sessions.set(env, conn);
    return conn;
  }

  // Apple allows one request on a new connection until it has accepted the provider token
  async function sendOne(c, device, data) {
    let conn = sessionFor(device.env);
    while (conn.first) { await conn.first; conn = sessionFor(device.env); }
    return new Promise(resolve => {
      const body = payloadFor(device.key, data);
      const headers = {
        ':method': 'POST', ':path': `/3/device/${device.token}`, authorization: `bearer ${bearer(c)}`,
        'apns-topic': c.topic, 'apns-push-type': 'alert', 'apns-priority': '10', 'apns-expiration': String(Math.floor(now() / 1000) + TTL),
      };
      if (data.tag) headers['apns-collapse-id'] = crypto.createHash('sha256').update(data.tag).digest('hex');
      const { s } = conn, req = s.request(headers);
      let status = 0, text = '', error = null, next = () => {};
      if (!conn.accepted) conn.first = new Promise(ok => { next = () => { conn.first = null; ok(); }; });
      const timer = setTimeout(() => {
        resolve({ status: 0, error: 'timeout' });
        conn.drop(); next();
        req.close(http2.constants.NGHTTP2_CANCEL); s.close();
        setTimeout(() => s.destroy(), timeoutMs).unref();
      }, timeoutMs);
      req.setEncoding('utf8');
      req.on('response', h => { status = h[':status']; conn.accepted = true; next(); });
      req.on('data', d => { if (text.length < 500) text += d; });
      req.on('error', e => { error = e.message; });
      req.on('close', () => { clearTimeout(timer); next(); resolve({ status, reason: reasonOf(text), error }); });
      req.end(body);
    });
  }

  async function notify(data) {
    const c = credentials(), to = c ? devices() : [];
    if (!to.length) return { sent: 0 };
    const results = await Promise.all(to.map(d => sendOne(c, d, data).catch(e => ({ status: 0, error: e.message }))));
    for (const r of results) if (r.status !== 200) console.error(`apns: ${r.status || 'no answer'} ${r.reason || r.error || ''}`.trim());
    const dead = new Set(to.filter((d, i) => results[i].status === 410 || (results[i].status === 400 && DEAD.has(results[i].reason))));
    if (dead.size) save(devices().filter(d => !dead.has(d)));
    return { sent: results.filter(r => r.status === 200).length, dropped: dead.size };
  }

  return { subscribe, unsubscribe, notify };
}

module.exports = { createApns, payloadFor, MAX_PAYLOAD, ...createApns() };
