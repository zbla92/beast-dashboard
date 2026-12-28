'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { STATE } = require('./util');
const { OFF } = require('./gitread');
const { checkMac } = require('./settings');

const SSH = ['BatchMode=yes', 'ConnectTimeout=8', 'ServerAliveInterval=15', 'ServerAliveCountMax=3'].flatMap(x => ['-o', x]);
const NO_MAC = 90, OFFLINE = 91, EDITED = 92;
const WHO = { GIT_AUTHOR_NAME: 'beast-dash', GIT_AUTHOR_EMAIL: 'beast-dash@localhost', GIT_AUTHOR_DATE: '@0 +0000', GIT_COMMITTER_NAME: 'beast-dash', GIT_COMMITTER_EMAIL: 'beast-dash@localhost', GIT_COMMITTER_DATE: '@0 +0000' };
const LOCK_WAIT = 10 * 60e3, LOCK_BEAT = 5000, LOCK_STALE = 2 * 60e3;
const DOWN = /timed out|timeout, server|connection (closed|reset|refused)|closed by remote host|could not resolve|no route to host|network is unreachable|host is down|broken pipe/i;
const DENIED = /permission denied|host key verification failed|identification has changed/i;
const LINK = '160000';

// refs/bd/seen is read back from the disk after a sync: a case-insensitive disk can hold less than was sent.
const REMOTE = `
export LC_ALL=C GIT_OPTIONAL_LOCKS=0 GIT_LFS_SKIP_SMUDGE=1 ${Object.entries(WHO).map(([k, v]) => `${k}='${v}'`).join(' ')}
fail() { echo "bd:fail $1"; exit 0; }
ref() { git rev-parse -q --verify "refs/bd/$1"; }
names() { git diff-tree -r --name-only --no-renames "$1" "$2"; }
claim() {
  tries=0
  until (set -C; echo $$ >.git/bd-busy) 2>/dev/null; do
    if ! kill -0 "$(cat .git/bd-busy 2>/dev/null)" 2>/dev/null || [ -n "$(find .git/bd-busy -mmin +30 2>/dev/null)" ]; then rm -f .git/bd-busy .git/index.lock; continue; fi
    tries=$((tries + 1)); [ $tries -lt 60 ] || fail "another sync is still running in the copy on the Mac; try again"
    sleep 1
  done
  trap 'rm -f .git/bd-busy' EXIT
  rm -f .git/bd-index.lock .git/bd-graft.lock; find .git/index.lock -mmin +5 -exec rm -f {} + 2>/dev/null
}
late() {
  names "$1" "$2" >.git/bd-late
  [ -s .git/bd-late ] || { echo "$2"; return; }
  { cat .git/bd-late; git ls-tree -r --name-only "$1"; } | perl -e 'my (%n, %seen); while (<STDIN>) { chomp; $n{lc $_}++ unless $seen{$_}++ } open(my $h, "<", ".git/bd-late") or die; my @l = <$h>; open($h, ">", ".git/bd-late") or die; for (@l) { chomp; print $h "$_\n" if $n{lc $_} < 2 }' || return 1
  graft "$2" "$2" "$1" .git/bd-late
}
halves() {
  git diff-tree -r --no-renames "$next" "$now" | perl -e 'open(my $h, "<", ".git/bd-edits") or die; my %e = map { chomp; $_ => 1 } <$h>; while (<STDIN>) { chomp; my ($i, $p) = split(/\t/, $_, 2); my @i = split(/ /, $i); next unless $e{$p}; if ($i[3] !~ /^0+$/) { my $is = qx(git cat-file blob $i[3]); my $full = qx(git cat-file blob $i[2]); next if index($full, $is) != 0 } delete $e{$p} } open($h, ">", ".git/bd-edits") or die; print $h "$_\n" for sort keys %e'
}
snap() {
  cp -p .git/index .git/bd-index 2>/dev/null || rm -f .git/bd-index
  GIT_INDEX_FILE=.git/bd-index git add -A && GIT_INDEX_FILE=.git/bd-index git write-tree
}
graft() {
  rm -f .git/bd-graft
  GIT_INDEX_FILE=.git/bd-graft git read-tree "$1" || return 1
  git diff-tree -r --no-renames "$2" "$3" | perl -e 'my %w; my $f = shift; if ($f) { open(my $h, "<", $f) or die; while (<$h>) { chomp; $w{$_} = 1 } } while (<STDIN>) { chomp; my ($i, $p) = split(/\\t/, $_, 2); my @i = split(/ /, $i); print "$i[1] $i[3]\\t$p\\n" if !$f || $w{$p} }' "$4" | GIT_INDEX_FILE=.git/bd-graft git update-index --replace --index-info || return 1
  GIT_INDEX_FILE=.git/bd-graft git write-tree
}
enter() {
  cd "$HOME" && mkdir -p "$copy" && cd "$copy" || fail "cannot open $copy on the Mac"
  [ -d .git ] || git init -q . || fail "git init failed on the Mac"
  export GIT_DIR=.git GIT_WORK_TREE=.
  claim
  if ! ref seen >/dev/null; then
    git config core.excludesFile /dev/null && git config core.hooksPath /dev/null && git config core.fsmonitor false && git config core.quotePath false && git config receive.shallowUpdate true && git config advice.addEmbeddedRepo false || fail "git config failed on the Mac"
    mkdir -p .git/info && echo '* -text -filter -ident -working-tree-encoding' >.git/info/attributes || fail "cannot prepare the copy on the Mac"
    empty=$(git hash-object -w -t tree /dev/null) && first=$(git commit-tree "$empty" -m empty) && git update-ref refs/bd/base "$first" && git update-ref refs/bd/seen "$empty" || fail "cannot prepare the copy on the Mac"
  fi
}
move() {
  git read-tree --reset refs/bd/base && git update-ref --no-deref HEAD refs/bd/base || return 1
  git update-index -q --refresh >/dev/null
  git checkout -q "$2" --detach "$1" 2>.git/bd-err || { cat .git/bd-err >&2; return 1; }
  git update-ref refs/bd/base "$1" && now=$(snap) && kept=$(late "$1" "$now") && git update-ref refs/bd/seen "$kept" && git update-ref -d refs/bd/next
}
settle() {
  now=$(snap) || fail "cannot read the copy on the Mac"
  seen=$(ref seen)
  next=$(ref next) || return 0
  names "$seen" "$now" | sort >.git/bd-a
  names "$next" "$now" | sort >.git/bd-b
  comm -12 .git/bd-a .git/bd-b >.git/bd-edits
  halves || fail "cannot read the interrupted sync on the Mac"
  if [ -s .git/bd-edits ]; then
    seen=$(graft "$now" "$now" "$seen" .git/bd-edits) && base=$(git commit-tree "$seen" -m base) && git update-ref refs/bd/base "$base" && git update-ref refs/bd/seen "$seen" && git update-ref -d refs/bd/next || fail "cannot repair the interrupted sync on the Mac"
  else
    move "$next" -f || fail "cannot finish the interrupted sync on the Mac"
    seen=$(ref seen)
  fi
}
edited() { [ "$seen" = "$now" ] || { echo bd:edited; names "$seen" "$now"; exit 0; }; }
`;

const CHECK = `
  enter; settle; edited
  [ "$(ref base)" = "$commit" ] && { echo bd:same; exit 0; }
  echo bd:ready`;

const CHECKOUT = `
  enter; settle; edited
  before=$(ref base)
  mkdir -p .git/info && printf '%s\\n' "$ignore" >.git/info/exclude
  git update-ref refs/bd/next "$commit" || fail "cannot start the checkout on the Mac"
  if ! move "$commit" --no-overwrite-ignore; then
    grep -qE 'would (be overwritten|lose)' .git/bd-err || fail "the checkout on the Mac failed"
    git update-ref -d refs/bd/next
    echo bd:blocked; sed -n 's/^\t//p' .git/bd-err; exit 0
  fi
  echo bd:done; names "$before" "$commit"`;

const OFFER = `
  [ -d "$HOME/$copy/.git" ] || { echo bd:none; exit 0; }
  enter; settle
  [ "$seen" = "$now" ] && { echo bd:clean; exit 0; }
  git update-ref refs/bd/now "$now" || fail "cannot save the changes on the Mac"
  echo "bd:trees $seen $now"`;

const SEAL = `
  enter
  [ "$(ref seen)" = "$old" ] || fail "the copy on the Mac was synced by someone else"
  tree=$(graft "$(ref base)" "$old" "$new" "") && base=$(git commit-tree "$tree" -m base) && git update-ref refs/bd/base "$base" && git update-ref refs/bd/seen "$new" && git update-ref -d refs/bd/now || fail "cannot mark the changes as pulled on the Mac"
  echo bd:done`;

const quote = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

function start(cmd, args, o = {}) {
  return new Promise(resolve => {
    const out = [], err = [];
    const ch = spawn(cmd, args, { cwd: o.cwd, env: { ...process.env, ...o.env }, timeout: o.timeout, killSignal: 'SIGKILL' });
    ch.stdout.on('data', d => out.push(d));
    ch.stderr.on('data', d => err.push(d));
    ch.stdin.on('error', () => {});
    ch.on('error', e => resolve({ ok: false, code: -1, out: Buffer.alloc(0), err: e.message }));
    ch.on('close', code => resolve({ ok: code === 0, code, out: Buffer.concat(out), err: Buffer.concat(err).toString('utf8').trim() }));
    ch.stdin.end(o.input);
  });
}
const git = (top, args, o = {}) => start('git', [...OFF, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '--literal-pathspecs', ...args], { ...o, cwd: top, env: { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'ssh', GIT_SSH_COMMAND: ['ssh', ...SSH].join(' '), GIT_SSH_VARIANT: 'ssh', ...o.env } });
const must = async (top, args, o) => {
  const r = await git(top, args, o);
  if (!r.ok) throw new Error(`git ${args[0]}: ${r.err || `exit ${r.code}`}`);
  return r.out;
};
const line = b => b.toString('utf8').trim();
const lines = s => s.split('\n').filter(Boolean);
const fail = (code, error, files = []) => ({ ok: false, code, error, files });
const lstat = f => { try { return fs.lstatSync(f); } catch { return null; } };

function sshArgs(mac) { return [...SSH, mac.host]; }

function problem(mac) {
  if (!mac || !mac.host) return fail(NO_MAC, 'no Mac is connected');
  const bad = checkMac({ mac });
  return bad ? fail(NO_MAC, bad) : null;
}

function unreachable(err, code) {
  const why = err.split('\n').pop();
  if (DENIED.test(err)) return fail(1, `the Mac refused the ssh connection: ${why}`);
  return code === 255 || DOWN.test(err) ? fail(OFFLINE, `the Mac does not answer (asleep or offline)${why ? `: ${why}` : ''}`) : null;
}

function copyDir(top, mac) {
  const at = fs.realpathSync(top);
  const dot = lstat(path.join(at, '.git'));
  const main = dot && dot.isFile() && /^gitdir: (.+)\/\.git\/worktrees\/[^/]+\s*$/.exec(fs.readFileSync(path.join(at, '.git'), 'utf8'));
  const name = path.basename(main ? main[1] : at).replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '') || 'repo';
  return `${mac.dir || 'beast-mac'}/${name}-${crypto.createHash('sha256').update(at).digest('hex').slice(0, 8)}`;
}

async function remote(mac, vars, body) {
  const set = Object.entries(vars).map(([k, v]) => `${k}=${quote(v)}`).join('\n');
  const r = await start('ssh', [...sshArgs(mac), '/bin/sh'], { input: `${set}\n${REMOTE}\nmain() {${body}\n}\nmain </dev/null\nexit\n` });
  const text = r.out.toString('utf8'), at = text.search(/^bd:/m);
  if (at < 0) return { bad: unreachable(r.err, r.code) || fail(1, r.err || `the Mac answered with exit ${r.code}`) };
  const [head, ...rest] = lines(text.slice(at));
  const [word, ...args] = head.slice(3).split(' ');
  if (word === 'fail') return { bad: fail(1, [args.join(' '), r.err].filter(Boolean).join(': ')) };
  return { word, args, files: rest };
}

function breakLock(file, seen) {
  const aside = `${file}.${process.pid}`;
  try { fs.renameSync(file, aside); } catch { return; }
  if (fs.readFileSync(aside, 'utf8') !== seen) try { fs.linkSync(aside, file); } catch {}
  fs.rmSync(aside, { force: true });
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

async function locked(copy, fn) {
  const file = path.join(STATE, 'mac', `${copy.replace(/\//g, '+')}.lock`);
  const mine = `${process.pid} ${crypto.randomBytes(8).toString('hex')}`;
  const until = Date.now() + LOCK_WAIT;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (;;) {
    try { fs.writeFileSync(file, mine, { flag: 'wx', mode: 0o600 }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const st = lstat(file), held = (() => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } })();
    const pid = parseInt(held, 10);
    if (st && (Date.now() - st.mtimeMs > LOCK_STALE || (pid && !alive(pid)))) { breakLock(file, held); continue; }
    if (Date.now() > until) return fail(1, 'another sync of this folder is still running; try again');
    await new Promise(r => setTimeout(r, 50));
  }
  const beat = setInterval(() => { try { const now = new Date(); fs.utimesSync(file, now, now); } catch {} }, LOCK_BEAT);
  try { return await fn(); } finally {
    clearInterval(beat);
    try { if (fs.readFileSync(file, 'utf8') === mine) fs.unlinkSync(file); } catch {}
  }
}

const tempDir = async fn => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-mac-'));
  try { return await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

const snapshot = top => tempDir(async dir => {
  const index = line(await must(top, ['rev-parse', '--path-format=absolute', '--git-path', 'index']));
  const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
  const st = lstat(index);
  if (st) {
    fs.copyFileSync(index, env.GIT_INDEX_FILE);
    // git compares the content of a file changed in the same second as the index, so the copy keeps the time
    fs.utimesSync(env.GIT_INDEX_FILE, st.atime, Math.floor(st.mtimeMs) / 1000);
  }
  const hidden = (await must(top, ['ls-files', '-v', '-z'], { env })).toString('utf8').split('\0').filter(l => /^[a-zS] /.test(l) && lstat(path.join(top, l.slice(2)))).map(l => l.slice(2));
  for (const flag of hidden.length ? ['--no-skip-worktree', '--no-assume-unchanged'] : []) await must(top, ['update-index', flag, '-z', '--stdin'], { env, input: hidden.join('\0') });
  await must(top, ['add', '-u'], { env });
  const others = (await must(top, ['ls-files', '--others', '--exclude-standard', '-z'])).toString('utf8').split('\0').filter(f => {
    const st = f && !f.endsWith('/') && lstat(path.join(top, f));
    return st && (st.isFile() || st.isSymbolicLink());
  });
  if (others.length) await must(top, ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: others.join('\0') });
  return line(await must(top, ['write-tree'], { env }));
});

async function ignoreRules(top) {
  const read = f => { try { return fs.readFileSync(f, 'utf8').trimEnd(); } catch { return ''; } };
  const set = await git(top, ['config', '--path', 'core.excludesFile']);
  const own = line(await must(top, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']));
  return ['.DS_Store', read(set.ok ? line(set.out) : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'git', 'ignore')), read(own)].filter(Boolean).join('\n');
}

const guarded = (top, mac, fn) => {
  const bad = problem(mac);
  if (bad) return Promise.resolve(bad);
  const work = async () => { const copy = copyDir(top, mac); return locked(copy, () => fn(copy)); };
  return work().catch(e => fail(1, e.message));
};

const refused = files => fail(EDITED, 'the copy on the Mac was edited; run bd-mac pull to bring the changes here first', files);

function push(top, mac) {
  return guarded(top, mac, async copy => {
    const tree = await snapshot(top);
    const head = await git(top, ['rev-parse', '-q', '--verify', 'HEAD^{commit}']);
    const commit = line(await must(top, ['commit-tree', '--no-gpg-sign', tree, ...(head.ok ? ['-p', line(head.out)] : []), '-m', 'bd-mac sync'], { env: WHO }));
    const check = await remote(mac, { copy, commit }, CHECK);
    if (check.bad) return check.bad;
    if (check.word === 'edited') return refused(check.files);
    if (check.word === 'same') return { ok: true, code: 0, error: null, files: [] };
    const sent = await git(top, ['push', '-q', '-f', '--no-signed', '--no-follow-tags', '--no-recurse-submodules', `${mac.host}:${copy}`, `${commit}:refs/bd/sync`]);
    if (!sent.ok) return unreachable(sent.err) || fail(1, `git push to the Mac: ${sent.err}`);
    const done = await remote(mac, { copy, commit, ignore: await ignoreRules(top) }, CHECKOUT);
    if (done.bad) return done.bad;
    if (done.word === 'edited') return refused(done.files);
    if (done.word === 'blocked') return fail(EDITED, 'the copy on the Mac has its own files where the sync wants to write; move them away on the Mac first', done.files);
    return { ok: true, code: 0, error: null, files: done.files };
  });
}

const same = (a, b) => (a && a.sha) === (b && b.sha) && (a && a.mode) === (b && b.mode);
const entry = (mode, sha) => (/^0+$/.test(mode) ? null : { mode, sha });
const isFile = e => !!e && e.mode.startsWith('100');

async function changes(top, from, to) {
  const a = (await must(top, ['diff-tree', '-r', '-z', '--no-renames', from, to])).toString('utf8').split('\0');
  const list = [];
  for (let i = 0; i + 1 < a.length; i += 2) {
    const [was, want, wasSha, wantSha] = a[i].slice(1).split(' ');
    if (was !== LINK && want !== LINK) list.push({ path: a[i + 1], was: entry(was, wasSha), want: entry(want, wantSha) });
  }
  return list;
}

const mergeFile = (top, cur, was, want) => tempDir(async dir => {
  const at = n => path.join(dir, n);
  for (const [name, e] of [['here', cur], ['base', was], ['mac', want]]) fs.writeFileSync(at(name), await must(top, ['cat-file', 'blob', e.sha]));
  const r = await git(top, ['merge-file', '-p', '-q', at('here'), at('base'), at('mac')]);
  if (!r.ok) return null;
  return { mode: cur.mode === was.mode ? want.mode : cur.mode, sha: line(await must(top, ['hash-object', '-w', '--stdin'], { input: r.out })) };
});

function inTheWay(top, file, gone) {
  if (lstat(path.join(top, file))) return true;
  for (let d = path.dirname(file); d !== '.'; d = path.dirname(d)) {
    const st = lstat(path.join(top, d));
    if (st && !st.isDirectory() && !gone.has(d)) return true;
  }
  return false;
}

async function merge(top, ours, list) {
  const here = new Map((await must(top, ['ls-tree', '-r', '-z', ours])).toString('utf8').split('\0').filter(Boolean).map(l => {
    const at = l.indexOf('\t'), [mode, , sha] = l.slice(0, at).split(' ');
    return [l.slice(at + 1), { mode, sha }];
  }));
  const gone = new Set(list.filter(c => !c.want).map(c => c.path));
  const take = [], conflicts = [];
  for (const c of list) {
    const cur = here.get(c.path) || null;
    if (same(cur, c.want)) continue;
    if (!cur && inTheWay(top, c.path, gone)) { conflicts.push(c.path); continue; }
    if (same(cur, c.was)) { take.push({ path: c.path, want: c.want }); continue; }
    const merged = isFile(cur) && isFile(c.was) && isFile(c.want) ? await mergeFile(top, cur, c.was, c.want) : null;
    if (!merged) conflicts.push(c.path);
    else if (!same(cur, merged)) take.push({ path: c.path, want: merged });
  }
  return { take, conflicts };
}

const apply = (top, ours, take) => tempDir(async dir => {
  const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
  const write = take.filter(t => t.want);
  await must(top, ['read-tree', ours], { env });
  await must(top, ['update-index', '--replace', '-z', '--index-info'], { env, input: take.map(t => (t.want ? `${t.want.mode} ${t.want.sha}\t${t.path}\0` : `0 ${'0'.repeat(ours.length)}\t${t.path}\0`)).join('') });
  if (await snapshot(top) !== ours) throw new Error('the files here changed during the pull; run it again');
  for (const t of take.filter(x => !x.want)) {
    fs.unlinkSync(path.join(top, t.path));
    try { for (let d = path.dirname(t.path); d !== '.'; d = path.dirname(d)) fs.rmdirSync(path.join(top, d)); } catch {}
  }
  if (write.length) await must(top, ['checkout-index', '-f', '-z', '--stdin'], { env, input: write.map(t => t.path + '\0').join('') });
});

function pull(top, mac) {
  return guarded(top, mac, async copy => {
    const offer = await remote(mac, { copy }, OFFER);
    if (offer.bad) return offer.bad;
    if (offer.word === 'none') return fail(1, 'this folder has no copy on the Mac yet');
    if (offer.word === 'clean') return { ok: true, code: 0, error: null, files: [] };
    const [old, now] = offer.args;
    const got = await git(top, ['fetch', '-q', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', `${mac.host}:${copy}`, 'refs/bd/seen', 'refs/bd/now']);
    if (!got.ok) return unreachable(got.err) || fail(1, `git fetch from the Mac: ${got.err}`);
    const ours = await snapshot(top);
    const { take, conflicts } = await merge(top, ours, await changes(top, old, now));
    if (conflicts.length) return fail(EDITED, 'these files were changed both here and on the Mac; nothing was pulled', conflicts);
    if (take.length) await apply(top, ours, take);
    const files = take.map(t => t.path);
    const seal = await remote(mac, { copy, old, new: now }, SEAL);
    return seal.bad ? { ...seal.bad, files } : { ok: true, code: 0, error: null, files };
  });
}

async function status(mac) {
  const bad = problem(mac);
  if (bad) return { ok: false, code: bad.code, error: bad.error };
  const r = await start('ssh', [...sshArgs(mac), 'exit 0']);
  if (r.ok) return { ok: true, code: 0, error: null };
  const why = unreachable(r.err, r.code) || fail(1, r.err || `the Mac answered with exit ${r.code}`);
  return { ok: false, code: why.code, error: why.error };
}

module.exports = { copyDir, push, pull, sshArgs, status, unreachable, start };
