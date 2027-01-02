'use strict';
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const HOME = process.env.HOME || require('os').homedir();
const ROOT = path.resolve(__dirname, '..');
const STATE = path.join(ROOT, 'state');
fs.mkdirSync(STATE, { recursive: true });

function lockDir(dir) {
  try {
    fs.chmodSync(dir, 0o700);
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile()) fs.chmodSync(path.join(dir, e.name), 0o600);
  } catch (e) { if (e.code !== 'ENOENT') console.error('cannot lock', dir, e.message); }
}

const gone = pid => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } };
function sweepState(dir = STATE) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const pid = /^.+\.tmp-(\d+)$/.exec(e.name)?.[1];
    if (e.isFile() ? !pid || !gone(+pid) : !e.isDirectory() || !['logs', 'cmds', 'exit'].includes(e.name)) continue;
    try { fs.rmSync(path.join(dir, e.name), { recursive: e.isDirectory(), force: true }); } catch (err) { console.error('cannot remove', e.name, err.message); }
  }
}

const BACKUPS = [[/^state-\d{4}-\d\d-\d\d\.tar\.gz$/, 7], [/^state-\d{4}-\d\d-\d\d-update-\d{6}\.tar\.gz$/, 3]];
function pruneBackups(dir) {
  const files = fs.readdirSync(dir).sort();
  for (const [kind, keep] of BACKUPS) for (const f of files.filter(n => kind.test(n)).slice(0, -keep)) { try { fs.unlinkSync(path.join(dir, f)); } catch {} }
}

function run(cmd, args = [], opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { signal: opts.signal, timeout: opts.timeout || 15000, maxBuffer: 16 * 1024 * 1024, cwd: opts.cwd, env: cmd === 'git' ? { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' } : opts.env || process.env }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, stdout: stdout || '', stderr: stderr || '', err });
    });
  });
}

function readBody(req, max = 1e6) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0, over = false;
    req.on('data', c => { if (over) return; size += c.length; if (size > max) { over = true; chunks.length = 0; reject(Object.assign(new Error('request body too large'), { status: 413 })); return; } chunks.push(c); });
    req.on('error', e => { if (!over) { over = true; reject(e); } });
    req.on('end', () => { if (over) return; const s = Buffer.concat(chunks).toString('utf8'); try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(Object.assign(e, { status: 400 })); } });
  });
}

const CORRUPT = [];
function readJson(file, fallback, quarantine = inside(file, STATE + '/')) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return fallback; }
  try { return JSON.parse(text); } catch (e) {
    if (!quarantine) return fallback;
    const savedAs = `${file}.corrupt-${Date.now()}`;
    try { fs.renameSync(file, savedAs); } catch {}
    const where = /position \d+/.exec(e.message); const error = 'not valid JSON' + (where ? ' at ' + where[0] : '');
    CORRUPT.push({ file, savedAs, error, at: Date.now() });
    console.error(`!!! ${file} is ${error}; moved it to ${savedAs} and continued with defaults`);
    return fallback;
  }
}
function corrupted() { return CORRUPT; }
let lastVersion = '';
const appVersion = () => (lastVersion = readJson(path.join(ROOT, 'package.json'), {}).version || lastVersion);
function wasCorrupt(file) {
  if (CORRUPT.some(c => c.file === file)) return true;
  try { return fs.readdirSync(path.dirname(file)).some(n => n.startsWith(path.basename(file) + '.corrupt-')); } catch { return false; }
}
function writeJson(file, data, indent = 2) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, JSON.stringify(data, null, indent)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

const CACHE_FIRST = 5000, CACHE_EVERY = 5 * 60e3;
const caches = new Set();
function cacheFile(file, data, every = CACHE_EVERY) {
  const tmp = `${file}.tmp-${process.pid}`;
  let timer = null, writing = null, dirty = false, at = 0, gen = 0;
  const plan = () => {
    if (timer || writing) return;
    timer = setTimeout(() => { timer = null; writing = write().finally(() => { writing = null; if (dirty) plan(); }); }, Math.max(Math.min(CACHE_FIRST, every), at + every - Date.now()));
    timer.unref();
  };
  const write = async () => {
    dirty = false; at = Date.now(); const mine = ++gen;
    try {
      await fs.promises.writeFile(tmp, JSON.stringify(data()), { mode: 0o600 });
      if (mine === gen) await fs.promises.rename(tmp, file); else await fs.promises.unlink(tmp);
    } catch (e) { if (mine === gen) dirty = true; console.error('cache save', path.basename(file), e.message); }
  };
  const store = {
    save() { dirty = true; plan(); },
    flush() {
      if (!dirty && !writing) return;
      clearTimeout(timer); timer = null; dirty = false; at = Date.now(); gen++;
      try { fs.writeFileSync(tmp + '-last', JSON.stringify(data()), { mode: 0o600 }); fs.renameSync(tmp + '-last', file); }
      catch (e) { console.error('cache save', path.basename(file), e.message); }
      if (writing) fs.rmSync(tmp, { force: true });
    },
    drop() { clearTimeout(timer); timer = null; dirty = false; gen++; caches.delete(store); },
  };
  caches.add(store);
  return store;
}
function flushCaches() { for (const c of caches) c.flush(); }

const BLOCK = 1 << 20, SLICE = 8;
async function eachLine(file, from, to, fn, { keep, half = false } = {}) {
  const fh = await fs.promises.open(file, 'r');
  let at = from, start = from, parts = [];
  const give = () => {
    const line = parts.length > 1 ? Buffer.concat(parts) : parts[0];
    if (!keep || keep(line)) fn(line.toString('utf8'), start);
    parts = [];
  };
  try {
    while (at < to) {
      const buf = Buffer.allocUnsafe(Math.min(BLOCK, to - at));
      const { bytesRead } = await fh.read(buf, 0, buf.length, at);
      if (!bytesRead) break;
      const got = buf.subarray(0, bytesRead);
      let pos = 0, since = performance.now();
      for (let nl; (nl = got.indexOf(10, pos)) >= 0; pos = nl + 1) {
        parts.push(got.subarray(pos, nl));
        give(); start = at + nl + 1;
        if (performance.now() - since > SLICE) { await new Promise(setImmediate); since = performance.now(); }
      }
      if (pos < bytesRead) parts.push(got.subarray(pos));
      at += bytesRead;
    }
    if (half && parts.length) give();
  } finally { await fh.close(); }
  return start;
}
function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } }
function readSmall(p, max = 4e6) {
  try { const st = fs.statSync(p); return !st.isFile() || st.size > max ? null : st.size ? fs.readFileSync(p, 'utf8') : ''; } catch { return null; }
}
function readSmallJson(p) { try { return JSON.parse(readSmall(p)); } catch { return null; } }

function slugify(rel) { return rel.split('/').filter(Boolean).map(x => x.replace(/[^a-zA-Z0-9_-]+/g, '-')).join('--'); }
function shq(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }
const tdir = d => String(d).replace(/#/g, '##');
function inside(child, parent) { return child === parent || child.startsWith(parent.endsWith('/') ? parent : parent + '/'); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function spawnDetached(cmd, args, opts = {}) {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', cwd: opts.cwd, env: opts.env || process.env });
  child.unref();
  return child;
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx], idx); }
  }));
  return out;
}

function titleFromPrompt(text) {
  const plain = text.replace(/(^|\s)\S*\/\.pasted\/\S+/g, ' ').replace(/📎/gu, '').replace(/\s+/g, ' ').trim();
  if (plain) return plain;
  const names = [...text.matchAll(/\/\.pasted\/(?:\S*\/)?([^\s/]+)/g)].map(m => m[1]);
  return names.length ? '📎 ' + names.join(' ') : '';
}

const PEER = /^(?:Another Claude session sent a message:\s*)?<((?:cross-session|agent)-message)\b([^>]*)>([\s\S]*)<\/\1>\s*(?:$|This came from another Claude session)/;
function peerMessage(text) {
  const m = String(text || '').trim().match(PEER);
  return m && { from: (m[2].match(/ from-name="([^"]+)"/) || [])[1] || null, body: m[3].trim() };
}

const pad = n => String(n).padStart(2, '0');
function dayWindow(offset) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - offset); const start = d.getTime(); const e = new Date(d); e.setDate(e.getDate() + 1); return { start, end: e.getTime(), key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }; }

module.exports = { dayWindow, titleFromPrompt, peerMessage, run, readBody, readJson, writeJson, lockDir, sweepState, pruneBackups, cacheFile, flushCaches, eachLine, corrupted, wasCorrupt, exists, readText, readSmall, readSmallJson, slugify, shq, tdir, inside, sleep, spawnDetached, mapLimit, HOME, ROOT, STATE, appVersion };
