'use strict';
// Full-text search across every Claude conversation (every login). grep does the heavy lifting (it only prints
// file:line:match, never whole lines — transcript lines can be megabytes), then we read just those lines for a
// snippet and skip tool results / meta lines. Results carry enough to open the conversation or resume it.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { run } = require('./util');
const accounts = require('./accounts');
const settings = require('./settings');

const roots = () => Object.fromEntries(accounts.list(settings.get()).map(a => [a.id, path.join(a.dir, 'projects')]));
const MAX_FILES = 40, MAX_HITS = 80;

let rgBin;
function findRg() {
  if (rgBin === undefined) rgBin = (process.env.PATH || '').split(':').filter(Boolean).map(d => path.join(d, 'rg')).find(f => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } }) || null;
  return rgBin;
}
async function grep(flags, q, paths, { signal, until }, rg = process.env.BD_SEARCH === 'grep' ? null : findRg()) {
  const reach = rg ? ['--no-config', '--no-heading', '--hidden', '--no-ignore', '--glob', '*.jsonl', '--glob', '!subagents'] : ['-r', '--include=*.jsonl', '--exclude-dir=subagents'];
  const g = await run(rg || 'grep', [...reach, '-a', '-i', '-F', ...flags, '--', q, ...paths], { timeout: Math.max(1, until - Date.now()), signal });
  const broken = rg && !g.stdout && !g.ok && g.code !== 1 && !g.err.killed && !(signal && signal.aborted);
  return broken ? grep(flags, q, paths, { signal, until }, null) : g.stdout.split('\n');
}

async function search(q, opts = {}) {
  q = String(q || '').trim(); if (q.length < 3) return { hits: [], error: 'type at least 3 characters' };
  const hits = [];
  const limit = { signal: opts.signal, until: Date.now() + 20000 };
  const logins = Object.entries(roots()).filter(([, root]) => fs.existsSync(root));
  const matching = await Promise.all(logins.map(async ([account, root]) => (await grep(['-l'], q, [root], limit)).filter(f => f.endsWith('.jsonl')).map(file => ({ account, file }))));
  // newest transcripts first
  const files = matching.flat().map(f => { let mtime = 0; try { mtime = fs.statSync(f.file).mtimeMs; } catch {} return { ...f, lines: new Set(), mtime }; }).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_FILES);
  const perFile = new Map(files.map(f => [f.file, f]));
  // -o prints only the matched text, -n the line number, -H the file: tiny output even for huge lines
  const lines = files.length ? await grep(['-n', '-o', '-H', '-m', '300'], q, [...perFile.keys()], limit) : [];
  if (opts.signal && opts.signal.aborted) return { q, hits: [], files: 0 };
  for (const l of lines) {
    const m = l.match(/^(.*?\.jsonl):(\d+):/);
    if (m && perFile.has(m[1])) perFile.get(m[1]).lines.add(+m[2]);
  }
  const lq = q.toLowerCase();
  for (const f of files) {
    const want = f.lines; let title = null, cwd = null; const sessionId = path.basename(f.file, '.jsonl');
    const rl = readline.createInterface({ input: fs.createReadStream(f.file, { encoding: 'utf8' }), crlfDelay: Infinity });
    let n = 0; const found = [];
    for await (const line of rl) {
      n++;
      if (line.includes('"type":"ai-title"')) { try { title = JSON.parse(line).aiTitle || title; } catch {} }
      if (!want.has(n)) continue;
      if (line.length > 400000) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      if (o.cwd && !cwd) cwd = o.cwd;
      if (o.type !== 'user' && o.type !== 'assistant') continue;
      if (o.isMeta || o.isSidechain) continue;
      const c = o.message?.content; let text = '';
      const sh = o.type === 'user' && Array.isArray(c) ? require('./transcript').splitShell(c) : null;
      if (typeof c === 'string') text = c; else if (Array.isArray(c)) text = sh ? sh.text : c.filter(b => b.type === 'text').map(b => b.text).join('\n');
      let role = o.type;
      if (sh && sh.shells.length && !text.toLowerCase().includes(lq)) { const st = sh.shells.map(x => '$ ' + x.cmd + '\n' + x.out).join('\n'); if (st.toLowerCase().includes(lq)) { text = st; role = 'event'; } }
      if (!text || /<local-command-caveat>|<command-name>/.test(text)) continue;
      if (o.type === 'user' && role === 'user') { const k = require('./transcript').classifyUser(o, text); if (k.kind === 'skip') continue; if (k.kind !== 'prompt') role = 'event'; text = k.body || k.text || text; }
      const i = text.toLowerCase().indexOf(lq); if (i < 0) continue;
      const start = Math.max(0, i - 80); const snippet = (start ? '…' : '') + text.slice(start, i + q.length + 120).replace(/\s+/g, ' ') + (i + q.length + 120 < text.length ? '…' : '');
      found.push({ role, ts: o.timestamp ? Date.parse(o.timestamp) : null, snippet });
      if (found.length >= 5) break;
    }
    rl.close();
    if (!cwd) { try { const fd = fs.openSync(f.file, 'r'); const buf = Buffer.alloc(20000); try { const got = fs.readSync(fd, buf, 0, buf.length, 0); const m = buf.toString('utf8', 0, got).match(/"cwd":"([^"]+)"/); if (m) cwd = m[1]; } finally { fs.closeSync(fd); } } catch {} }
    for (const h of found) hits.push({ account: f.account, sessionId, file: f.file, cwd, title, mtime: f.mtime, ...h });
    if (hits.length >= MAX_HITS) break;
  }
  hits.sort((a, b) => (b.ts || b.mtime) - (a.ts || a.mtime));
  return { q, hits: hits.slice(0, MAX_HITS), files: files.length };
}

// Is this path one of our transcript files? (for /api/transcript?file=)
function isTranscript(file) { const r = path.resolve(String(file || '')); return Object.values(roots()).some(root => r.startsWith(root + path.sep)) && r.endsWith('.jsonl') && fs.existsSync(r); }

module.exports = { search, isTranscript, roots };
