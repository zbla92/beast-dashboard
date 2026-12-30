'use strict';
// Files tab: browse a project's tree, read a file, download it, save an edit. Everything is pinned inside the
// project directory (realpath check, so a symlink can't lead out) and skips the usual noise directories.
const fs = require('fs');
const path = require('path');
const thumbs = require('./thumbs');
const { gitRead } = require('./gitread');

const SKIP = new Set(['node_modules', '.git', '.next', '.venv', 'venv', '__pycache__', '.mypy_cache', '.ruff_cache', '.pytest_cache', '.cache', 'coverage', '.expo', '.turbo', 'Pods', 'DerivedData', '.gradle', 'build', 'dist', 'target', '.dart_tool']);
const MAX_READ = 2 * 1024 * 1024;
const MAX_PATHS = 20000;

function realOf(abs) {
  try { return fs.realpathSync(abs); } catch (e) { if (e.code !== 'ENOENT') return null; }
  try { fs.lstatSync(abs); return null; } catch {}
  const up = path.dirname(abs);
  const real = up === abs ? null : realOf(up);
  return real && path.join(real, path.basename(abs));
}

// Resolve `rel` inside `root`; null if it escapes.
function safe(root, rel) {
  if (String(rel || '').includes('\0') || String(rel || '').split('/').includes('..')) return null;
  const clean = path.normalize('/' + String(rel || '')).replace(/^\/+/, '');
  const abs = path.join(root, clean);
  const real = realOf(abs);
  const rootReal = fs.realpathSync(root);
  if (!real || (real !== rootReal && !real.startsWith(rootReal + path.sep))) return null;
  return { abs, rel: clean };
}

// One directory level. `changed` = { relPath: statusLetter } from git status; directories get the count under them.
function list(root, rel, changed) {
  const t = safe(root, rel); if (!t) return { error: 'bad path' };
  let ents; try { ents = fs.readdirSync(t.abs, { withFileTypes: true }); } catch (e) { return { error: e.message }; }
  const prefix = t.rel ? t.rel + '/' : '';
  const out = [];
  for (const e of ents) {
    if (e.name === '.git' || e.name === '.DS_Store') continue;
    const relp = prefix + e.name;
    const isDir = e.isDirectory() || (e.isSymbolicLink() && (() => { try { return fs.statSync(path.join(t.abs, e.name)).isDirectory(); } catch { return false; } })());
    if (isDir) {
      let n = 0; for (const k of Object.keys(changed)) if (k.startsWith(relp + '/')) n++;
      let mtime = 0; try { mtime = fs.statSync(path.join(t.abs, e.name)).mtimeMs; } catch {}
      out.push({ name: e.name, type: 'dir', path: relp, changed: n, skip: SKIP.has(e.name), mtime });
    } else {
      let size = 0, mtime = 0; try { const st = fs.statSync(path.join(t.abs, e.name)); size = st.size; mtime = st.mtimeMs; } catch {}
      out.push({ name: e.name, type: 'file', path: relp, size, mtime, status: changed[relp] || null });
    }
  }
  out.sort((a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1) || a.name.localeCompare(b.name));
  return { path: t.rel, entries: out };
}

function isBinary(buf) { const n = Math.min(buf.length, 8000); for (let i = 0; i < n; i++) if (buf[i] === 0) return true; return false; }

function info(root, rel) {
  const t = safe(root, rel); if (!t) return { error: 'bad path' };
  const st = fs.statSync(t.abs, { throwIfNoEntry: false });
  if (!st) return { error: 'this file no longer exists' };
  if (st.isDirectory()) return { error: 'is a directory' };
  return { path: t.rel, size: st.size, mtime: st.mtimeMs };
}

function read(root, rel) {
  const t = safe(root, rel); if (!t) return { error: 'bad path' };
  let st; try { st = fs.statSync(t.abs); } catch (e) { return { error: e.message }; }
  if (st.isDirectory()) return { error: 'is a directory' };
  if (!st.isFile()) return { error: 'not a regular file' };
  const fd = fs.openSync(t.abs, 'r'); const len = Math.min(st.size, MAX_READ); const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, 0); fs.closeSync(fd);
  const binary = isBinary(buf);
  return { path: t.rel, size: st.size, mtime: st.mtimeMs, binary, truncated: st.size > MAX_READ, text: binary ? null : buf.toString('utf8') };
}

function conflict(root, rel, error) { return { ...read(root, rel), ok: false, conflict: true, exists: true, error }; }

// Save only if the file is still the version the editor loaded (mtime match) — Claude sessions edit the same tree.
function save(root, rel, text, mtime, opts = {}) {
  const t = safe(root, rel); if (!t || !t.rel) return { ok: false, error: 'bad path' };
  const st = fs.statSync(t.abs, { throwIfNoEntry: false });
  if (st && st.isDirectory()) return { ok: false, error: 'is a directory' };
  if (st && !st.isFile()) return { ok: false, error: 'not a regular file' };
  if (!opts.force && st && opts.create) return conflict(root, t.rel, 'a file with this name already exists');
  if (!opts.force && !st && !opts.create) return { ok: false, conflict: true, exists: false, path: t.rel, mtime: 0, text: null, error: 'this file was deleted on disk since you opened it' };
  if (!opts.force && st && mtime && Math.abs(st.mtimeMs - mtime) > 1) return conflict(root, t.rel, 'file changed on disk since you opened it — reload and redo your edit');
  try {
    if (!st) fs.mkdirSync(path.dirname(t.abs), { recursive: true });
    fs.writeFileSync(t.abs, text, { flag: st ? 'w' : 'wx' });
  } catch (e) { return e.code === 'EEXIST' ? conflict(root, t.rel, 'a file with this name already exists') : { ok: false, error: e.message }; }
  const now = fs.statSync(t.abs);
  return { ok: true, path: t.rel, mtime: now.mtimeMs, size: now.size, created: !st };
}

function walk(root) {
  const out = [], dirs = [''];
  while (dirs.length && out.length <= MAX_PATHS) {
    const rel = dirs.shift();
    let ents; try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (e.name === '.git' || e.name === '.DS_Store' || SKIP.has(e.name)) continue;
      const relp = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) dirs.push(relp); else if (e.isFile()) out.push(relp);
    }
  }
  return { paths: out.sort().slice(0, MAX_PATHS), truncated: out.length > MAX_PATHS || dirs.length > 0, git: false };
}

async function paths(root) {
  const [all, gone] = await Promise.all([gitRead(root, ['ls-files', '-co', '--exclude-standard', '-z'], { timeout: 12000 }), gitRead(root, ['ls-files', '-d', '-z'], { timeout: 12000 })]);
  const deleted = new Set(gone.stdout.split('\0'));
  const out = all.ok ? [...new Set(all.stdout.split('\0'))].filter(p => p && !deleted.has(p)).sort() : [];
  if (!out.length) return walk(root);
  return { paths: out.slice(0, MAX_PATHS), truncated: out.length > MAX_PATHS, git: true };
}

// inline = show it in the browser (image / PDF preview, "open in a tab") instead of saving it
const INLINE = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.json': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg' };
const PICTURE = /^image\/(png|jpeg|gif|webp)$/;
function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? +m[1] : Math.max(0, size - +m[2]);
  const end = m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
  return start > end ? { invalid: true } : { start, end };
}

async function thumb(root, rel, res, noneMatch) {
  const t = safe(root, rel); if (!t) { res.writeHead(400); return res.end('bad path'); }
  const small = await thumbs.of(t.abs);
  const headers = { 'if-none-match': noneMatch };
  if (res.destroyed) return;
  return small ? stream(path.dirname(small), path.basename(small), res, true, headers) : stream(root, rel, res, true, headers);
}

function stream(root, rel, res, inline, reqHeaders = {}) {
  const t = safe(root, rel); if (!t) { res.writeHead(400); return res.end('bad path'); }
  let st; try { st = fs.statSync(t.abs); } catch { res.writeHead(404); return res.end('missing'); }
  if (st.isDirectory()) { res.writeHead(400); return res.end('directory'); }
  if (!st.isFile()) { res.writeHead(400); return res.end('not a regular file'); }
  const type = inline && INLINE[path.extname(t.abs).toLowerCase()];
  const etag = PICTURE.test(type || '') ? `W/"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"` : null;
  const cache = etag ? { 'cache-control': 'private, no-cache', etag } : { 'cache-control': 'no-store' };
  if (etag && reqHeaders['if-none-match'] === etag) { res.writeHead(304, cache); return res.end(); }
  const range = byteRange(reqHeaders.range, st.size);
  if (range?.invalid) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
  // an inline .svg can carry script: sandbox it so it can't act as the dashboard's origin
  res.writeHead(range ? 206 : 200, { ...(/html|svg/.test(type || '') ? { 'content-security-policy': 'sandbox', 'referrer-policy': 'no-referrer' } : {}), 'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${range.start}-${range.end}/${st.size}` } : {}), 'content-type': type || 'application/octet-stream', 'content-length': range ? range.end - range.start + 1 : st.size, 'content-disposition': `${type ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(t.abs))}`, ...cache });
  if (!st.size) return res.end();
  const { start, end } = range || { start: 0, end: st.size - 1 };
  const file = fs.createReadStream(t.abs, { start, end });
  res.on('close', () => file.destroy());
  file.on('error', () => res.destroy()).on('end', () => { if (file.bytesRead <= end - start) res.destroy(); }).pipe(res);
}

// Several files / folders in one go: a zip streamed straight from `zip -r -` (nothing written to disk).
function zip(root, rels, res, name) {
  const ok = []; for (const r of rels) { const t = safe(root, r); if (t && t.rel) ok.push(t.rel); }
  if (!ok.length) { res.writeHead(400); return res.end('nothing to zip'); }
  const p = require('child_process').spawn('zip', ['-r', '-q', '-y', '-', '--', ...ok], { cwd: fs.realpathSync(root) });
  res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'cache-control': 'no-store' });
  p.stdout.pipe(res); p.on('error', () => res.end()); res.on('close', () => { try { p.kill(); } catch {} });
}

// Delete files / folders (folders recursively). Never the root itself.
function remove(root, rels) {
  const done = [], failed = [];
  for (const r of rels) { const t = safe(root, r); if (!t || !t.rel) { failed.push(r); continue; } try { fs.rmSync(t.abs, { recursive: true, force: false }); done.push(t.rel); } catch (e) { failed.push(r + ': ' + e.message); } }
  return { ok: !failed.length, done, failed };
}

module.exports = { info, list, paths, read, save, stream, thumb, zip, remove };
