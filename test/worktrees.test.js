const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const roots = require('../lib/roots');
const wip = require('../lib/wip');
const wt = require('../lib/worktrees');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

function repo(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-wt-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}

const commit = (cwd, m) => git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', m);

function quiet(dir) {
  const old = new Date(Date.now() - 3600e3);
  const gitDir = path.resolve(dir, fs.readFileSync(path.join(dir, '.git'), 'utf8').replace(/^gitdir:\s*/, '').trim());
  for (const f of [dir, path.join(gitDir, 'index'), path.join(gitDir, 'HEAD')]) fs.utimesSync(f, old, old);
}

async function summarySetup(t) {
  const dir = repo(t);
  const away = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-wt-away-')));
  t.after(() => fs.rmSync(away, { recursive: true, force: true }));
  const at = n => path.join(away, n);
  for (const n of ['merged', 'dirty', 'ahead', 'gone']) git(dir, 'worktree', 'add', '-q', '-b', n, at(n));
  git(dir, 'worktree', 'add', '-q', '--detach', at('detached'));
  fs.writeFileSync(path.join(at('dirty'), 'new.txt'), 'n\n');
  commit(at('ahead'), 'more');
  fs.rmSync(at('gone'), { recursive: true });
  for (const n of ['merged', 'dirty', 'ahead', 'detached']) quiet(at(n));
  const projects = [{ id: 'p--r', name: 'r', path: dir, isGit: true }];
  roots.init({ projects: () => projects });
  wip.init({ projects: () => projects, sessions: () => [] });
  await wt.prune(repo(t));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-wt-bin-'));
  const log = path.join(bin, 'log');
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "$*" | sed 's/^-c .* -C [^ ]* //' >> '${log}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = bin + path.delimiter + before;
  t.after(() => { process.env.PATH = before; fs.rmSync(bin, { recursive: true, force: true }); });
  const next = async (sessions = [], ms = 61e3) => {
    t.mock.timers.tick(ms);
    fs.writeFileSync(log, '');
    const val = (await wt.summary(projects, sessions))['p--r'];
    return { val, calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) };
  };
  return { dir, at, next };
}

test('summary: counts dirty and stale worktrees, merged branches come from one git call', async t => {
  const { at, next } = await summarySetup(t);
  const r = await next();
  assert.deepStrictEqual(r.val, { count: 5, dirty: 1, stale: 3 });
  assert.strictEqual(r.calls.filter(c => c.startsWith('for-each-ref')).length, 1);
  assert.strictEqual(r.calls.filter(c => c.startsWith('merge-base')).length, 1);
  const withSession = await next([{ name: 's', cwd: at('merged') }]);
  assert.deepStrictEqual(withSession.val, { count: 5, dirty: 1, stale: 2 });
  assert.deepStrictEqual(withSession.calls, []);
});

test('summary: an unchanged repo starts no git process until the five minute recount', async t => {
  const { next } = await summarySetup(t);
  const first = await next();
  const second = await next();
  assert.deepStrictEqual(second.calls, []);
  assert.deepStrictEqual(second.val, first.val);
  const recount = await next([], 301e3);
  assert.ok(recount.calls.length > 0);
  assert.deepStrictEqual(recount.val, first.val);
});

test('summary: a commit, a merge, a switch, a removed folder and a new worktree are seen without a bust', async t => {
  const { dir, at, next } = await summarySetup(t);
  assert.deepStrictEqual((await next()).val, { count: 5, dirty: 1, stale: 3 });
  commit(at('merged'), 'work'); quiet(at('merged'));
  assert.deepStrictEqual((await next()).val, { count: 5, dirty: 1, stale: 2 });
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-edit', 'ahead');
  assert.deepStrictEqual((await next()).val, { count: 5, dirty: 1, stale: 3 });
  git(at('detached'), 'switch', '-q', '-c', 'feat/deep');
  commit(at('detached'), 'deep'); quiet(at('detached'));
  assert.deepStrictEqual((await next()).val, { count: 5, dirty: 1, stale: 2 });
  commit(at('detached'), 'deeper'); git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'merge', '-q', '--no-edit', 'feat/deep'); quiet(at('detached'));
  assert.deepStrictEqual((await next()).val, { count: 5, dirty: 1, stale: 3 });
  git(dir, 'worktree', 'move', at('dirty'), at('moved')); quiet(at('moved'));
  assert.deepStrictEqual((await next()).val, { count: 5, dirty: 1, stale: 3 });
  fs.rmSync(at('moved'), { recursive: true });
  assert.deepStrictEqual((await next()).val, { count: 5, dirty: 0, stale: 4 });
  git(dir, 'worktree', 'add', '-q', '-b', 'extra', at('extra'));
  assert.deepStrictEqual((await next()).val, { count: 6, dirty: 0, stale: 4 });
  git(dir, 'worktree', 'prune');
  assert.deepStrictEqual((await next()).val, { count: 4, dirty: 0, stale: 2 });
});

test('summary: the dirty flag comes from the wip cache, and from git again after a bust', async t => {
  const { dir, at, next } = await summarySetup(t);
  await wip.sweep();
  const r = await next();
  assert.deepStrictEqual(r.val, { count: 5, dirty: 1, stale: 3 });
  assert.strictEqual(r.calls.filter(c => c.startsWith('status')).length, 0);
  fs.writeFileSync(path.join(at('ahead'), 'new.txt'), 'n\n');
  await wt.prune(dir);
  const busted = await next();
  assert.deepStrictEqual(busted.val, { count: 4, dirty: 2, stale: 2 });
  assert.strictEqual(busted.calls.filter(c => c.startsWith('status')).length, 4);
  const again = await next();
  assert.deepStrictEqual(again.val, busted.val);
  assert.deepStrictEqual(again.calls, []);
  fs.rmSync(path.join(at('ahead'), 'new.txt'));
  await wip.sweep();
  assert.deepStrictEqual((await next()).val, { count: 4, dirty: 1, stale: 2 });
});

test('validName: accepts plain names, rejects shell and ref tricks', () => {
  for (const ok of ['feat-login', 'a', 'v1.2_x', 'A9']) assert.strictEqual(wt.validName(ok), true, ok);
  for (const bad of ['', '-x', '.x', 'a b', 'a/b', '../x', 'a..b', 'x.lock', 'x.', '$(id)', 'a;b', 'x'.repeat(41), null, undefined, 5]) assert.strictEqual(wt.validName(bad), false, String(bad));
});

test('create: worktree under .claude/worktrees with a worktree-<name> branch, reused on a second call', async t => {
  const dir = repo(t);
  const r = await wt.create(dir, 'feat-x');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.path, path.join(dir, '.claude', 'worktrees', 'feat-x'));
  assert.strictEqual(r.branch, 'worktree-feat-x');
  assert.strictEqual(git(r.path, 'branch', '--show-current').trim(), 'worktree-feat-x');
  const again = await wt.create(dir, 'feat-x');
  assert.strictEqual(again.ok, true);
  assert.strictEqual(again.existed, true);
  const l = await wt.list(dir, []);
  assert.deepStrictEqual(l.worktrees.map(w => w.name), ['feat-x']);
});

test('create: bad names and non-repos are refused, an existing branch is reused', async t => {
  const dir = repo(t);
  assert.ok((await wt.create(dir, '../evil')).error);
  assert.ok((await wt.create(dir, 'a b')).error);
  assert.ok((await wt.create(os.tmpdir(), 'ok')).error);
  git(dir, 'branch', 'worktree-old');
  const r = await wt.create(dir, 'old');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(git(r.path, 'branch', '--show-current').trim(), 'worktree-old');
});
