'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { readJson, writeJson, wasCorrupt, STATE } = require('./util');
const localtoken = require('./localtoken');

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LEN = 8, CODE_MS = 5 * 60e3;
const MAX_TRIES = 30, MAX_TRIES_ALL = 1000, TRIES_MS = 60e3;
const MAX_DEVICES = 30, MAX_CALLERS = 50, LABEL_MAX = 60;
const SEEN_MS = 3600e3;
const COOKIE_AGE = 400 * 86400;
const COOKIES = ['__Host-bd_device', 'bd_device'];
const KINDS = ['web', 'app', 'tool'];
const OPEN = new Set(['GET /api/version', 'GET /api/pair', 'POST /api/pair']);

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const newToken = () => crypto.randomBytes(32).toString('base64url');
const cleanCode = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const cleanLabel = s => (typeof s === 'string' ? s : '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, LABEL_MAX);
const fromHere = req => /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(req.socket.remoteAddress || '') && !req.headers['x-forwarded-for'];
const secure = req => req.headers['x-forwarded-proto'] === 'https';

function tokensOf(req) {
  const auth = req.headers.authorization;
  if (auth !== undefined) return [(/^Bearer ([A-Za-z0-9_-]{43})$/.exec(auth) || [])[1]].filter(Boolean);
  const jar = new Map(String(req.headers.cookie || '').split(';').map(c => { const at = c.indexOf('='); return [c.slice(0, at).trim(), c.slice(at + 1).trim()]; }));
  return COOKIES.map(n => jar.get(n)).filter(t => t && localtoken.SHAPE.test(t));
}

function cookieOf(req, token) {
  const https = secure(req);
  return `${https ? COOKIES[0] : COOKIES[1]}=${token || ''}; Path=/; Max-Age=${token ? COOKIE_AGE : 0}; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`;
}

const PROGRAMS = [[/BeastDashApp|CFNetwork/, 'iPhone app'], [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Macintosh/, 'Mac'], [/Windows/, 'Windows'], [/Linux/, 'Linux'], [/^curl/, 'curl']];
function callerOf(req, route) {
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const who = route === '/api/hook' ? 'Claude hook' : (PROGRAMS.find(([re]) => re.test(req.headers['user-agent'] || '')) || [])[1] || 'A program';
  return { who, ip: (ip === '127.0.0.1' || ip === '::1') && require('net').isIP(forwarded) ? forwarded : ip };
}

function createPairing({ file = path.join(STATE, 'pairing.json'), tokenFile = localtoken.FILE, now = Date.now } = {}) {
  let st = null, local = null, code = null, tries = { all: 0, by: new Map(), since: 0 };
  const callers = new Map();

  function load() {
    if (st) return st;
    const saved = readJson(file, null);
    if (saved && Array.isArray(saved.devices)) st = { require: saved.require !== false, devices: saved.devices.filter(d => d && typeof d.hash === 'string') };
    else st = { require: saved !== null || fs.existsSync(file) || wasCorrupt(file), devices: [] };
    return st;
  }
  function save(next) { writeJson(file, next); st = next; }

  function boot() {
    let token = localtoken.read(tokenFile);
    if (!token) {
      token = newToken();
      fs.rmSync(tokenFile, { force: true });
      fs.writeFileSync(tokenFile, token + '\n', { mode: 0o600, flag: 'wx' });
    }
    local = sha(token);
    load();
  }

  const mode = () => load().require ? 'on' : load().devices.length ? 'warn' : 'off';

  function identify(req) {
    for (const token of tokensOf(req)) {
      const hash = sha(token);
      if (local && fromHere(req) && same(hash, local)) return { local: true };
      const d = load().devices.find(x => same(x.hash, hash) && now() - (x.seenAt || x.addedAt || 0) < COOKIE_AGE * 1e3);
      if (d) return { id: d.id, token };
    }
    return null;
  }

  function seen(id) {
    const d = load().devices.find(x => x.id === id);
    if (!d || now() - (d.seenAt || 0) < SEEN_MS) return;
    try { save({ ...st, devices: st.devices.map(x => x === d ? { ...x, seenAt: now() } : x) }); } catch (e) { console.error('pairing:', e.message); }
  }

  function check(req, route) {
    const device = identify(req);
    if (device) { if (device.id) seen(device.id); return { ok: true, device }; }
    if (!route.startsWith('/api/') || OPEN.has(`${req.method} ${route}`)) return { ok: true, device };
    const m = mode();
    if (m !== 'off') noteCaller(req, route);
    return { ok: m !== 'on', device };
  }

  function noteCaller(req, route) {
    const c = callerOf(req, route), key = c.who + ' ' + c.ip, old = callers.get(key);
    callers.delete(key);
    callers.set(key, { ...c, count: (old ? old.count : 0) + 1, last: now() });
    if (callers.size > MAX_CALLERS) callers.delete(callers.keys().next().value);
  }

  function newCode() {
    const text = Array.from({ length: CODE_LEN }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
    code = { hash: sha(text), expiresAt: now() + CODE_MS };
    return { ok: true, code: text.slice(0, 4) + '-' + text.slice(4), expiresAt: code.expiresAt, lastsMs: CODE_MS };
  }
  const codeUntil = () => code && now() < code.expiresAt ? code.expiresAt : null;

  function pair({ code: text, label, kind } = {}, req = null) {
    const from = req ? callerOf(req).ip : '';
    if (now() - tries.since >= TRIES_MS) tries = { all: 0, by: new Map(), since: now() };
    if (tries.all >= MAX_TRIES_ALL || tries.by.get(from) >= MAX_TRIES) return { ok: false, status: 429, error: 'Too many wrong codes, try again in a minute' };
    if (code && now() >= code.expiresAt) code = null;
    if (!code || !same(sha(cleanCode(text)), code.hash)) {
      tries.all++; tries.by.set(from, (tries.by.get(from) || 0) + 1);
      if (req && mode() !== 'off') noteCaller(req, '/api/pair');
      return { ok: false, status: 400, error: 'Wrong or expired code' };
    }
    const s = load();
    if (s.devices.length >= MAX_DEVICES) return { ok: false, status: 409, error: `Already ${MAX_DEVICES} devices, remove one first` };
    const token = newToken(), hash = sha(token), id = hash.slice(0, 16);
    save({ ...s, devices: [...s.devices, { id, hash, label: cleanLabel(label), kind: KINDS.includes(kind) ? kind : 'web', addedAt: now(), seenAt: now() }] });
    code = null; callers.clear();
    return { ok: true, id, token };
  }

  function remove(id) {
    const s = load(), devices = s.devices.filter(d => d.id !== id);
    if (devices.length === s.devices.length) return false;
    save({ ...s, devices });
    code = null;
    return true;
  }

  function setRequire(on) {
    const s = load();
    if (on && !s.devices.length) return { ok: false, status: 409, error: 'Pair a device first, or nothing could open the dashboard' };
    save({ ...s, require: on });
    return { ok: true, mode: mode() };
  }

  const devices = () => load().devices.map(({ hash, ...d }) => d);
  const unpaired = () => [...callers.values()].reverse();

  return { boot, mode, check, newCode, codeUntil, pair, remove, setRequire, devices, unpaired };
}

module.exports = { ...createPairing(), createPairing, cookieOf };
