'use strict';
const { run } = require('./util');
const { gitRead } = require('./gitread');

const MAX_DIFF = 400 * 1024;
const diffOpts = { timeout: 10000, env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' } };
const wsArgs = ws => ws ? ['-w'] : [];
// kind: staged | unstaged | untracked. --no-index exits 1 whenever there IS a diff, so trust stdout.
async function fileDiff(dir, file, kind, ws) {
  const r = kind === 'untracked'
    ? await gitRead(dir, ['diff', '--no-color', ...wsArgs(ws), '--no-index', '--', '/dev/null', file], diffOpts)
    : await gitRead(dir, ['diff', '--no-color', ...wsArgs(ws), ...(kind === 'staged' ? ['--cached'] : []), '--', file], diffOpts);
  const text = r.stdout || '';
  if (!text && !r.ok && r.stderr) return { error: r.stderr.trim().split('\n')[0] };
  return { text: text.length > MAX_DIFF ? text.slice(0, MAX_DIFF) + '\n… (truncated)' : text };
}

// One commit expanded: message + files with +/- (numstat) and status letters (name-status).
async function showCommit(dir, hash) {
  if (!/^[0-9a-f]{4,40}$/i.test(hash)) return { error: 'bad hash' };
  const head = await gitRead(dir, ['show', '-s', '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%cr%x1f%ci%x1f%s%x1f%b', hash], { timeout: 8000 });
  if (!head.ok) return { error: (head.stderr || 'git show failed').trim().split('\n')[0] };
  const [full, short, author, email, rel, date, subject, body] = head.stdout.split('\x1f');
  const num = await gitRead(dir, ['show', '--numstat', '--format=', '-M', hash], { timeout: 10000 });
  const ns = await gitRead(dir, ['show', '--name-status', '--format=', '-M', hash], { timeout: 10000 });
  const status = {}; for (const l of ns.stdout.split('\n')) { if (!l) continue; const [st, ...rest] = l.split('\t'); status[rest[rest.length - 1]] = { s: st[0], from: st[0] === 'R' || st[0] === 'C' ? rest[0] : null }; }
  const files = num.stdout.split('\n').filter(Boolean).map(l => { const [a, d, ...rest] = l.split('\t'); let f = rest.join('\t'); let from = null;
    const m = f.match(/^(.*)\{(.*) => (.*)\}(.*)$/); if (m) { from = m[1] + m[2] + m[4]; f = m[1] + m[3] + m[4]; } else if (f.includes(' => ')) { [from, f] = f.split(' => '); }
    return { path: f, from: from || status[f]?.from || null, s: status[f]?.s || 'M', add: a === '-' ? null : +a, del: d === '-' ? null : +d }; });
  return { hash: full, short, author, email, rel, date, subject, body: (body || '').trim(), files };
}
async function commitFileDiff(dir, hash, file, ws) {
  if (!/^[0-9a-f]{4,40}$/i.test(hash)) return { error: 'bad hash' };
  const r = await gitRead(dir, ['show', '--no-color', ...wsArgs(ws), '-M', '--format=', hash, '--', file], diffOpts);
  const text = r.stdout || ''; if (!text && !r.ok && r.stderr) return { error: r.stderr.trim().split('\n')[0] };
  return { text: text.length > MAX_DIFF ? text.slice(0, MAX_DIFF) + '\n… (truncated)' : text };
}
// Diff of a working-tree file against HEAD (staged + unstaged together) — what the Files tab shows for a changed file.
async function headDiff(dir, file, untracked, ws) {
  if (untracked) return fileDiff(dir, file, 'untracked', ws);
  const r = await gitRead(dir, ['diff', '--no-color', ...wsArgs(ws), 'HEAD', '--', file], diffOpts);
  const text = r.stdout || ''; if (!text && !r.ok && r.stderr) return { error: r.stderr.trim().split('\n')[0] };
  return { text: text.length > MAX_DIFF ? text.slice(0, MAX_DIFF) + '\n… (truncated)' : text };
}
// Paths with any change (index or working tree), for marking the file tree. Map path -> status letter.
async function changedPaths(dir) {
  const r = await gitRead(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], { timeout: 12000 });
  const map = {}; if (!r.ok) return map;
  const items = r.stdout.split('\0');
  for (let i = 0; i < items.length; i++) { const l = items[i]; if (l.length < 4) continue; const xy = l.slice(0, 2); let p = l.slice(3); if (xy[0] === 'R' || xy[0] === 'C') { i++; } map[p] = xy === '??' ? '?' : (xy[1] !== ' ' ? xy[1] : xy[0]); }
  return map;
}

let AUTHOR = null;
async function author() { if (AUTHOR != null) return AUTHOR; const e = await run('git', ['config', '--global', 'user.email']); const n = await run('git', ['config', '--global', 'user.name']); AUTHOR = n.stdout.trim() || e.stdout.trim() || process.env.USER || ''; return AUTHOR; }

module.exports = { author, fileDiff, commit: showCommit, commitFileDiff, headDiff, changedPaths };
