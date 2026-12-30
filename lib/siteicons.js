'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { STATE } = require('./util');
const { iconHost } = require('../public/shared-chat');

const ASK = 'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&nfrp=2&size=64&url=';
const MAX = 64 * 1024;
const TIMEOUT = 5000;
const DAY = 86400000;
const KEEP_ICON = 30 * DAY;
const KEEP_MISS = DAY;
const KEEP_COUNT = 2000;
const AT_ONCE = 4;
const WAITING = 60;

let dir, ask, now, nameOf, running, queue, asked;
function init(opts = {}) {
  dir = opts.dir || path.join(STATE, 'site-icons');
  ask = opts.ask || fetch;
  now = opts.now || Date.now;
  nameOf = opts.nameOf || iconHost;
  running = 0; queue = []; asked = new Map();
}
init();

function typeOf(b) {
  if (b.length < 16) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (b.readUIntBE(0, 3) === 0xffd8ff) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return b.readUInt32BE(0) === 0x00000100 ? 'image/x-icon' : null;
}

const fileOf = host => path.join(dir, crypto.createHash('sha256').update(host).digest('hex'));
const answer = body => body.length ? { status: 200, type: typeOf(body), body } : { status: 404, error: 'no icon' };

function kept(host) {
  try {
    const file = fileOf(host), body = fs.readFileSync(file), age = now() - fs.statSync(file).mtimeMs;
    if (body.length && !typeOf(body)) return null;
    return { ...answer(body), fresh: age < (body.length ? KEEP_ICON : KEEP_MISS) };
  } catch { return null; }
}

function prune() {
  const files = fs.readdirSync(dir).map(name => path.join(dir, name));
  if (files.length <= KEEP_COUNT) return;
  const byAge = files.map(file => ({ file, at: fs.statSync(file).mtimeMs })).sort((a, b) => a.at - b.at);
  for (const { file } of byAge.slice(0, files.length - KEEP_COUNT + 100)) fs.rmSync(file, { force: true });
}

function keep(host, body) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = fileOf(host);
    fs.writeFileSync(file + '.tmp', body);
    fs.renameSync(file + '.tmp', file);
    prune();
  } catch (e) { console.error('site icon not kept:', e.message); }
}

async function readBody(res) {
  const parts = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > MAX) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function download(host) {
  const res = await ask(ASK + encodeURIComponent('http://' + host), { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) });
  if (res.status !== 200 && res.status !== 404 && res.status !== 400) throw new Error('HTTP ' + res.status);
  const body = res.status === 200 ? await readBody(res) : null;
  if (res.status !== 200) await res.body?.cancel();
  return body && typeOf(body) ? body : Buffer.alloc(0);
}

async function slot(work) {
  if (running >= AT_ONCE) {
    if (queue.length >= WAITING) throw new Error('too many at once');
    await new Promise(go => queue.push(go));
  } else running++;
  try { return await work(); } finally {
    const next = queue.shift();
    if (next) next(); else running--;
  }
}

async function get(raw) {
  const host = nameOf(raw);
  if (!host) return { status: 400, error: 'not a site with an icon' };
  const old = kept(host);
  if (old?.fresh) return old;
  if (!asked.has(host)) {
    const work = slot(() => download(host)).then(body => { keep(host, body); return answer(body); }).finally(() => asked.delete(host));
    asked.set(host, work);
  }
  try { return await asked.get(host); } catch { return old || { status: 503, error: 'no answer about this icon' }; }
}

module.exports = { init, get };
