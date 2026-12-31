const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const gitinfo = require('../lib/gitinfo');
const files = require('../lib/files');
const wip = require('../lib/wip');
const gitops = require('../lib/gitops');
const ck = require('../lib/checkpoints');

const { gitRead } = require('../lib/gitread');
const { readSmall } = require('../lib/util');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
const tmpDir = t => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hostile-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

function hostile(t) {
  const dir = tmpDir(t), ran = path.join(dir, 'ran'), repo = path.join(dir, 'repo');
  fs.mkdirSync(ran); fs.mkdirSync(repo);
  const trap = (name, tail = 'cat') => { const p = path.join(dir, name + '.sh'); fs.writeFileSync(p, `#!/bin/sh\ntouch '${ran}/${name}'\n${tail}\n`, { mode: 0o755 }); return p; };
  git(repo, 'init', '-q', '-b', 'main');
  for (const f of ['a.flt', 'b.ext', 'c.txt', 'd.cnv']) fs.writeFileSync(path.join(repo, f), 'one\n');
  fs.writeFileSync(path.join(repo, '.gitattributes'), '*.flt filter=trap\n*.ext diff=trapext\n*.cnv diff=trapcnv\n');
  const sub = path.join(repo, 'sub'); fs.mkdirSync(sub);
  git(sub, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(sub, 's.txt'), 's\n'); git(sub, 'add', '-A'); git(sub, 'commit', '-qm', 's');
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', 'init');
  const signed = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: repo, encoding: 'utf8', input: git(repo, 'cat-file', 'commit', 'HEAD').replace(/\n\n/, '\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\n') }).trim();
  git(repo, 'update-ref', 'refs/heads/main', signed);
  const set = (at, k, v) => git(at, 'config', k, v);
  for (const k of ['clean', 'smudge']) set(repo, `filter.trap.${k}`, trap('filter-' + k));
  set(repo, 'filter.trap.required', 'true');
  set(repo, 'core.fsmonitor', trap('fsmonitor', 'exit 1'));
  set(sub, 'core.fsmonitor', trap('sub-fsmonitor', 'exit 1'));
  set(repo, 'diff.external', trap('external', 'true'));
  set(repo, 'diff.trapext.command', trap('driver', 'true'));
  set(repo, 'diff.trapcnv.textconv', trap('textconv', 'cat "$1"'));
  set(sub, 'diff.external', trap('sub-external', 'true'));
  set(repo, 'diff.submodule', 'diff');
  set(repo, 'log.showSignature', 'true');
  set(repo, 'gpg.program', trap('gpg', 'exit 1'));
  const hook = trap('hook', 'true');
  for (const h of ['post-index-change', 'pre-commit', 'reference-transaction']) fs.symlinkSync(hook, path.join(repo, '.git', 'hooks', h));
  for (const f of ['a.flt', 'b.ext', 'c.txt', 'd.cnv']) fs.writeFileSync(path.join(repo, f), 'two\n');
  fs.writeFileSync(path.join(sub, 's.txt'), 'changed\n');
  return { dir, repo, sub, ran: () => fs.readdirSync(ran).sort() };
}

test('the traps in the test repo do go off with plain git', t => {
  const { repo, ran } = hostile(t);
  git(repo, 'status'); git(repo, 'diff'); git(repo, 'diff', '--no-ext-diff'); git(repo, 'log', '-1', '-p', '--ext-diff', '--textconv');
  for (const name of ['driver', 'external', 'filter-clean', 'fsmonitor', 'gpg', 'hook', 'sub-external', 'sub-fsmonitor']) assert.ok(ran().includes(name), `${name} in ${ran()}`);
});

test('looking at a repo runs nothing its config or hooks name', async t => {
  const { repo, ran } = hostile(t);
  const head = git(repo, 'rev-parse', 'HEAD').trim();
  fs.readdirSync(path.join(repo, '..', 'ran')).forEach(f => fs.rmSync(path.join(repo, '..', 'ran', f)));
  const root = { path: repo, isGit: true };
  await gitops.branches(repo);
  for (const f of ['a.flt', 'b.ext', 'c.txt', 'd.cnv', 'sub']) { await gitinfo.fileDiff(repo, f); await gitinfo.commitFileDiff(repo, head, f); }
  await gitinfo.commit(repo, head); await gitinfo.headDiff(repo); await gitinfo.changedPaths(repo); await gitinfo.author(repo);
  await files.paths(root.path);
  wip.init({ projects: () => [{ id: 'p', name: 'r', path: repo, isGit: true }], sessions: () => [] }); await wip.sweep();
  assert.strictEqual(wip.gitStatus().p.branch, 'main');
  for (const args of [['status', '--porcelain'], ['diff'], ['diff', 'HEAD'], ['show', head], ['log', '-1', '-p']]) await gitRead(repo, args);
  assert.deepStrictEqual(ran(), []);
});

test('a changed file in a submodule does not start the filter that its own config names', async t => {
  const { dir, repo, sub, ran } = hostile(t);
  const trap = path.join(dir, 'sub-clean.sh');
  fs.writeFileSync(trap, `#!/bin/sh\ntouch '${dir}/ran/sub-clean'\ncat\n`, { mode: 0o755 });
  git(sub, 'config', 'filter.subtrap.clean', trap);
  fs.writeFileSync(path.join(sub, '.git', 'info', 'attributes'), '*.txt filter=subtrap\n');
  fs.writeFileSync(path.join(sub, 's.txt'), 'z\n');
  for (const args of [['status', '--porcelain'], ['diff'], ['diff', 'HEAD'], ['show', 'HEAD']]) { assert.strictEqual((await gitRead(repo, args)).ok, true); assert.ok(!ran().includes('sub-clean'), args.join(' ')); }
  git(repo, 'status');
  assert.ok(ran().includes('sub-clean'));
});

test('the diff of a hostile repo still shows what changed', async t => {
  const { repo } = hostile(t);
  const r = await gitRead(repo, ['diff', '--', 'a.flt', 'b.ext', 'd.cnv']);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.stdout.match(/^\+two$/gm).length, 3);
});

test('a checkpoint runs no hook, fsmonitor or diff program, and its index lies in a private folder', async t => {
  const { dir, repo, ran } = hostile(t);
  git(repo, 'config', '--remove-section', 'filter.trap');
  fs.readdirSync(path.join(dir, 'ran')).forEach(f => fs.rmSync(path.join(dir, 'ran', f)));
  ck.init({ file: path.join(dir, 'checkpoints.json') });
  const sess = { tmux: 'claude-t', cwd: repo, touched: [], lastPrompt: 'x' };
  await ck.begin(sess);
  fs.writeFileSync(path.join(repo, 'c.txt'), 'three\n');
  await ck.end('claude-t', sess);
  const [e] = ck.items('claude-t');
  assert.ok(e);
  for (const f of ['c.txt', 'sub']) assert.ok(await ck.diff('claude-t', e.id, repo, f));
  assert.deepStrictEqual(ran(), []);
});

test('a link to an endless device or a pipe in place of a file is not read', async t => {
  const dir = tmpDir(t), app = path.join(dir, 'app'), pipe = path.join(dir, 'pipe');
  fs.mkdirSync(app);
  execFileSync('mkfifo', [pipe]);
  fs.symlinkSync('/dev/zero', path.join(app, 'package.json'));
  fs.symlinkSync(pipe, path.join(app, 'Makefile'));
  fs.symlinkSync(pipe, path.join(app, 'pyproject.toml'));
  fs.symlinkSync(pipe, path.join(app, '.git'));
  for (const f of ['package.json', 'Makefile', '.git']) assert.strictEqual(readSmall(path.join(app, f)), null, f);
  execFileSync('mkfifo', [path.join(app, 'in')]);
  assert.strictEqual(files.read(app, 'in').error, 'not a regular file');
});

test('when the filters of a repo cannot be read, git is not started on it', async t => {
  const { repo, ran } = hostile(t);
  fs.appendFileSync(path.join(repo, '.git', 'config'), '\n[filter "big"]\n' + ('\tclean = ' + 'x'.repeat(9e5) + '\n').repeat(19));
  fs.readdirSync(path.join(repo, '..', 'ran')).forEach(f => fs.rmSync(path.join(repo, '..', 'ran', f)));
  assert.strictEqual((await gitRead(repo, ['status', '--porcelain'])).ok, false);
  assert.deepStrictEqual(ran(), []);
});

test('a pipe among the worktrees of a repo does not stop the server', t => {
  const { repo } = hostile(t), at = path.join(repo, '.git', 'worktrees', 'x');
  fs.mkdirSync(at, { recursive: true });
  execFileSync('mkfifo', [path.join(at, 'gitdir')]);
  const script = "const cp = require('node:child_process'), { execFile } = cp; cp.execFile = (cmd, args, opts, done) => execFile(cmd, args, { ...opts, timeout: 1000 }, done); let last = Date.now(), late = 0; setInterval(() => { late = Math.max(late, Date.now() - last); last = Date.now(); }, 100); require('./lib/worktrees').summary([{ id: 'p', name: 'r', path: process.argv[1], isGit: true }], []).then(() => process.exit(late > 1500 ? 1 : 0))";
  execFileSync(process.execPath, ['-e', script, repo], { cwd: path.join(__dirname, '..'), timeout: 40000 });
});
