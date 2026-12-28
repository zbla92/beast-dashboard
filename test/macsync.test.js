const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-macsync-'));
fs.mkdirSync(path.join(root, 'lib')); fs.mkdirSync(path.join(root, 'bin')); fs.mkdirSync(path.join(root, 'home'));
for (const f of ['util.js', 'settings.js', 'accounts.js', 'gitread.js', 'macsync.js']) fs.copyFileSync(path.join(__dirname, '..', 'lib', f), path.join(root, 'lib', f));
fs.writeFileSync(path.join(root, 'bin', 'ssh'), `#!/bin/bash
while [ "$1" = -o ]; do shift 2; done
echo "$*" >> "${root}/ssh.log"
[ -f "${root}/ssh-fail" ] && { cat "${root}/ssh-fail" >&2; exit 255; }
shift
cd "${root}/home" && HOME="${root}/home" exec /bin/sh -c "$*"
`, { mode: 0o755 });
process.env.PATH = path.join(root, 'bin') + path.delimiter + process.env.PATH;
process.env.XDG_CONFIG_HOME = path.join(root, 'config');
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const { copyDir, push, pull, sshArgs, status } = require(path.join(root, 'lib', 'macsync.js'));
const MAC = { host: 'me@mac', dir: 'beast-mac' };
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
let n = 0;

function setup({ commit = true } = {}) {
  const top = path.join(root, `r${++n}`, 'my app'); fs.mkdirSync(top, { recursive: true });
  const at = (dir, f) => path.join(dir, f);
  const mac = path.join(root, 'home', copyDir(top, MAC));
  const put = dir => (f, text) => { fs.mkdirSync(path.dirname(at(dir, f)), { recursive: true }); fs.writeFileSync(at(dir, f), text); };
  const get = dir => f => { try { return fs.readFileSync(at(dir, f), 'utf8'); } catch { return null; } };
  const r = { top, mac, put: put(top), get: get(top), macPut: put(mac), macGet: get(mac) };
  sh(top, 'init', '-q', '-b', 'main');
  r.put('a.txt', 'one\ntwo\nthree\nfour\nfive\n'); r.put('b.txt', 'bee\n'); r.put('dir/c.txt', 'sea\n'); r.put('.gitignore', 'build/\nsecret.env\n');
  if (commit) { sh(top, 'add', '-A'); sh(top, 'commit', '-q', '-m', 'init'); }
  return r;
}
const state = top => {
  const f = path.join(top, '.git', 'index');
  return [fs.existsSync(f) && fs.readFileSync(f).toString('hex') + fs.statSync(f).mtimeMs, sh(top, 'status', '--porcelain'), sh(top, 'for-each-ref'), sh(top, 'symbolic-ref', 'HEAD'), sh(top, 'stash', 'list'), fs.existsSync(path.join(top, '.git', 'FETCH_HEAD'))].join('|');
};
const okPush = async r => { const p = await push(r.top, MAC); assert.deepStrictEqual([p.ok, p.code, p.error], [true, 0, null]); return p; };

test('push carries new, edited, deleted and renamed files and leaves the source as it was', async () => {
  const r = setup();
  await okPush(r);
  assert.strictEqual(r.macGet('dir/c.txt'), 'sea\n');
  r.put('a.txt', 'edited\n'); r.put("it's $new [x].txt", 'fresh\n'); fs.unlinkSync(path.join(r.top, 'b.txt')); sh(r.top, 'mv', 'dir/c.txt', 'moved.txt'); r.put('staged.txt', 's\n'); sh(r.top, 'add', 'staged.txt');
  fs.writeFileSync(path.join(r.top, 'run.sh'), 'x\n', { mode: 0o755 }); fs.symlinkSync('a.txt', path.join(r.top, 'link'));
  const before = state(r.top);
  const p = await okPush(r);
  assert.strictEqual(state(r.top), before);
  assert.deepStrictEqual([r.macGet('a.txt'), r.macGet("it's $new [x].txt"), r.macGet('b.txt'), r.macGet('dir/c.txt'), r.macGet('moved.txt'), r.macGet('staged.txt')], ['edited\n', 'fresh\n', null, null, 'sea\n', 's\n']);
  assert.ok(fs.statSync(path.join(r.mac, 'run.sh')).mode & 0o100);
  assert.strictEqual(fs.readlinkSync(path.join(r.mac, 'link')), 'a.txt');
  assert.ok(p.files.includes('b.txt') && p.files.includes('moved.txt'));
});

test('ignored files stay where they are and untouched files keep their time', async () => {
  const r = setup();
  r.put('secret.env', 'here\n'); r.put('private.txt', 'x\n'); fs.appendFileSync(path.join(r.top, '.git/info/exclude'), 'private.txt\n');
  await okPush(r);
  assert.strictEqual(r.macGet('secret.env'), null); assert.strictEqual(r.macGet('private.txt'), null);
  r.macPut('build/out.o', 'obj'); r.macPut('secret.env', 'mac\n'); r.macPut('private.txt', 'mac\n'); r.macPut('.DS_Store', 'x');
  const time = fs.statSync(path.join(r.mac, 'b.txt')).mtimeMs;
  r.put('a.txt', 'again\n');
  await okPush(r);
  assert.deepStrictEqual([r.macGet('build/out.o'), r.macGet('secret.env'), r.macGet('private.txt'), r.get('secret.env')], ['obj', 'mac\n', 'mac\n', 'here\n']);
  assert.strictEqual(fs.statSync(path.join(r.mac, 'b.txt')).mtimeMs, time);
});

test('a second push without changes sends nothing', async () => {
  const r = setup();
  await okPush(r);
  fs.writeFileSync(path.join(root, 'ssh.log'), '');
  assert.deepStrictEqual((await okPush(r)).files, []);
  assert.strictEqual(fs.readFileSync(path.join(root, 'ssh.log'), 'utf8'), 'me@mac /bin/sh\n');
});

test('an edited copy is never overwritten: tracked, new, deleted, staged and committed there', async () => {
  const edits = [r => r.macPut('a.txt', 'mac\n'), r => r.macPut('new.txt', 'mac\n'), r => fs.unlinkSync(path.join(r.mac, 'a.txt')), r => { r.macPut('a.txt', 'mac\n'); sh(r.mac, 'add', '-A'); }, r => { r.macPut('a.txt', 'mac\n'); sh(r.mac, 'commit', '-qam', 'x'); }];
  for (const edit of edits) {
    const r = setup();
    await okPush(r);
    edit(r); const was = [r.macGet('a.txt'), r.macGet('new.txt')];
    r.put('a.txt', 'here\n');
    const p = await push(r.top, MAC);
    assert.deepStrictEqual([p.ok, p.code, p.files.length], [false, 92, 1]);
    assert.deepStrictEqual([r.macGet('a.txt'), r.macGet('new.txt')], was);
  }
});

test('a file put in the copy by hand and ignored there is not replaced when the source starts to track it', async () => {
  const r = setup();
  await okPush(r);
  r.macPut('secret.env', 'mac\n');
  r.put('.gitignore', 'build/\n'); r.put('secret.env', 'here\n'); r.put('a.txt', 'here\n');
  const p = await push(r.top, MAC);
  assert.deepStrictEqual([p.code, p.files], [92, ['secret.env']]);
  assert.strictEqual(r.macGet('secret.env'), 'mac\n');
  fs.unlinkSync(path.join(r.mac, 'secret.env'));
  await okPush(r);
  assert.deepStrictEqual([r.macGet('secret.env'), r.macGet('a.txt')], ['here\n', 'here\n']);
});

test('pull merges both sides without touching the index and the next push goes through', async () => {
  const r = setup();
  await okPush(r);
  r.macPut('a.txt', 'ONE\ntwo\nthree\nfour\nfive\n'); r.macPut('made/on mac.txt', 'new\n'); fs.unlinkSync(path.join(r.mac, 'dir/c.txt'));
  r.put('a.txt', 'one\ntwo\nthree\nfour\nFIVE\n'); r.put('here.txt', 'h\n'); sh(r.top, 'add', 'here.txt');
  const index = fs.readFileSync(path.join(r.top, '.git/index')).toString('hex'), refs = sh(r.top, 'for-each-ref');
  const p = await pull(r.top, MAC);
  assert.deepStrictEqual([p.ok, p.code, p.error, p.files.sort()], [true, 0, null, ['a.txt', 'dir/c.txt', 'made/on mac.txt']]);
  assert.deepStrictEqual([r.get('a.txt'), r.get('made/on mac.txt'), r.get('dir/c.txt'), r.get('here.txt')], ['ONE\ntwo\nthree\nfour\nFIVE\n', 'new\n', null, 'h\n']);
  assert.ok(!fs.existsSync(path.join(r.top, 'dir')));
  assert.strictEqual(fs.readFileSync(path.join(r.top, '.git/index')).toString('hex'), index);
  assert.strictEqual(sh(r.top, 'for-each-ref'), refs);
  assert.ok(!fs.existsSync(path.join(r.top, '.git/FETCH_HEAD')));
  assert.deepStrictEqual((await pull(r.top, MAC)).files, []);
  await okPush(r);
  assert.deepStrictEqual([r.macGet('a.txt'), r.macGet('here.txt'), r.macGet('made/on mac.txt')], ['ONE\ntwo\nthree\nfour\nFIVE\n', 'h\n', 'new\n']);
});

test('pull with a conflict changes nothing on either side', async () => {
  const cases = [
    r => { r.macPut('a.txt', 'mac\n'); r.put('a.txt', 'here\n'); return 'a.txt'; },
    r => { r.macPut('a.txt', 'mac\n'); fs.unlinkSync(path.join(r.top, 'a.txt')); return 'a.txt'; },
    r => { fs.unlinkSync(path.join(r.mac, 'a.txt')); r.put('a.txt', 'here\n'); return 'a.txt'; },
    r => { r.macPut('new.txt', 'mac\n'); r.put('new.txt', 'here\n'); return 'new.txt'; },
    r => { r.macPut('own.log', 'mac\n'); r.put('own.log', 'here\n'); r.put('.gitignore', 'build/\nsecret.env\n*.log\n'); return 'own.log'; },
    r => { r.macPut('b.txt', 'a\0b'); r.put('b.txt', 'a\0c'); return 'b.txt'; }
  ];
  for (const make of cases) {
    const r = setup();
    await okPush(r);
    const file = make(r); r.macPut('clean.txt', 'mac\n');
    const before = [state(r.top), r.get(file), r.macGet(file)];
    const p = await pull(r.top, MAC);
    assert.deepStrictEqual([p.ok, p.code, p.files], [false, 92, [file]]);
    assert.deepStrictEqual([state(r.top), r.get(file), r.macGet(file)], before);
    assert.strictEqual(r.get('clean.txt'), null);
    assert.strictEqual((await push(r.top, MAC)).code, 92);
  }
});

test('a pull never writes through a link that stands where a folder was', async () => {
  const r = setup();
  await okPush(r);
  r.macPut('out/x.txt', 'mac\n');
  const away = path.join(root, `away${n}`); fs.mkdirSync(away);
  fs.symlinkSync(away, path.join(r.top, 'out'));
  assert.deepStrictEqual([(await pull(r.top, MAC)).code, fs.readdirSync(away)], [92, []]);
});

test('an interrupted checkout is finished by the next push, and an edit made after it is kept', async () => {
  for (const edited of [false, true]) {
    const r = setup();
    await okPush(r);
    r.put('a.txt', 'v2\n'); r.put('new.txt', 'v2\n'); fs.unlinkSync(path.join(r.top, 'b.txt'));
    await okPush(r);
    const sync = sh(r.mac, 'rev-parse', 'refs/bd/sync').trim(), first = sh(r.top, 'rev-parse', 'HEAD^{tree}').trim();
    const old = sh(r.mac, 'commit-tree', first, '-m', 'old').trim();
    for (const [ref, v] of [['base', old], ['seen', first], ['next', sync]]) sh(r.mac, 'update-ref', `refs/bd/${ref}`, v);
    r.macPut('b.txt', 'bee\n');
    if (edited) r.macPut('dir/c.txt', 'mac\n');
    r.put('a.txt', 'v3\n');
    const p = await push(r.top, MAC);
    if (edited) {
      assert.deepStrictEqual([p.code, p.files], [92, ['dir/c.txt']]);
      assert.deepStrictEqual((await pull(r.top, MAC)).files, ['dir/c.txt']);
      await okPush(r);
    } else assert.strictEqual(p.error, null);
    assert.deepStrictEqual([r.macGet('a.txt'), r.macGet('new.txt'), r.macGet('b.txt'), r.macGet('dir/c.txt')], ['v3\n', 'v2\n', null, edited ? 'mac\n' : 'sea\n']);
  }
});

test('an edit of the same size in the same second as the last git write is still seen, here and in the copy', async () => {
  const second = () => new Promise(done => setTimeout(done, 1005 - Date.now() % 1000));
  const r = setup();
  await second();
  r.put('dir/c.txt', 'one\n'); sh(r.top, 'add', '-A'); r.put('dir/c.txt', 'two\n');
  await second();
  await okPush(r);
  assert.strictEqual(r.macGet('dir/c.txt'), 'two\n');
  r.put('dir/c.txt', 'six\n');
  await second();
  await okPush(r); r.macPut('dir/c.txt', 'mac\n');
  await second();
  assert.deepStrictEqual((await push(r.top, MAC)).files, ['dir/c.txt']);
});

test('a file half-written when the Mac died is written again, not taken for an edit', async () => {
  const r = setup(), long = Array.from({ length: 200 }, (_, i) => `line ${i}\n`).join('');
  r.put('a.txt', long);
  await okPush(r);
  const old = sh(r.mac, 'rev-parse', 'refs/bd/base').trim(), seen = sh(r.mac, 'rev-parse', 'refs/bd/seen').trim();
  r.put('a.txt', `new ${long}`);
  await okPush(r);
  const next = sh(r.mac, 'rev-parse', 'refs/bd/sync').trim();
  for (const [ref, v] of [['base', old], ['seen', seen], ['next', next]]) sh(r.mac, 'update-ref', `refs/bd/${ref}`, v);
  r.macPut('a.txt', `new ${long}`.slice(0, 700)); fs.unlinkSync(path.join(r.mac, 'b.txt'));
  fs.writeFileSync(path.join(r.mac, '.git/bd-busy'), '999999999'); fs.writeFileSync(path.join(r.mac, '.git/index.lock'), '');
  assert.deepStrictEqual((await pull(r.top, MAC)).files, []);
  await okPush(r);
  assert.deepStrictEqual([r.get('a.txt'), r.macGet('a.txt'), r.macGet('b.txt')], [`new ${long}`, `new ${long}`, 'bee\n']);
});

test('an edit made in the copy while a push writes there is offered to the next pull', async t => {
  const r = setup();
  await okPush(r);
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), shim = path.join(root, 'bin', 'git');
  fs.writeFileSync(shim, `#!/bin/bash\n"${real}" "$@"; c=$?\n[ "$1 $2 $3" = "checkout -q --no-overwrite-ignore" ] && echo mac > "${r.mac}/b.txt"\nexit $c\n`, { mode: 0o755 });
  t.after(() => fs.rmSync(shim, { force: true }));
  r.put('a.txt', 'v2\n');
  await okPush(r);
  fs.rmSync(shim);
  assert.deepStrictEqual([(await pull(r.top, MAC)).files, r.get('b.txt'), r.get('a.txt')], [['b.txt'], 'mac\n', 'v2\n']);
  await okPush(r);
});

test('files git was told not to look at are sent, and a pull does not write over them', async () => {
  const r = setup();
  sh(r.top, 'update-index', '--skip-worktree', 'a.txt'); sh(r.top, 'update-index', '--assume-unchanged', 'b.txt');
  r.put('a.txt', 'here\n'); r.put('b.txt', 'here\n');
  await okPush(r);
  assert.deepStrictEqual([r.macGet('a.txt'), r.macGet('b.txt')], ['here\n', 'here\n']);
  r.put('a.txt', 'again\n'); r.macPut('a.txt', 'mac\n');
  assert.deepStrictEqual([(await pull(r.top, MAC)).files, r.get('a.txt'), sh(r.top, 'ls-files', '-v', 'a.txt', 'b.txt')], [['a.txt'], 'again\n', 'S a.txt\nh b.txt\n']);
});

test('two pushes at once both succeed and leave no lock', async () => {
  const r = setup();
  const both = await Promise.all([push(r.top, MAC), push(r.top, MAC)]);
  assert.deepStrictEqual(both.map(p => p.error), [null, null]);
  assert.strictEqual(r.macGet('a.txt'), r.get('a.txt'));
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'state', 'mac')), []);
});

test('the lock of a process that died is taken over', async () => {
  const r = setup();
  fs.writeFileSync(path.join(root, 'state', 'mac', `${copyDir(r.top, MAC).replace(/\//g, '+')}.lock`), '999999999 x');
  await okPush(r);
});

test('a repo with no commit yet, and one with another repo inside it', async () => {
  const r = setup({ commit: false });
  fs.mkdirSync(path.join(r.top, 'inner')); sh(path.join(r.top, 'inner'), 'init', '-q'); r.put('inner/x.txt', 'x\n');
  await okPush(r);
  assert.deepStrictEqual([r.macGet('a.txt'), r.macGet('inner/x.txt')], ['one\ntwo\nthree\nfour\nfive\n', null]);
  r.put('b.txt', 'again\n');
  await okPush(r);
  assert.strictEqual(r.macGet('b.txt'), 'again\n');
});

test('each worktree has its own copy, named after the repo', () => {
  const r = setup();
  const wt = path.join(root, `wt${n}`);
  sh(r.top, 'worktree', 'add', '-q', '-b', 'side', wt);
  assert.match(copyDir(r.top, MAC), /^beast-mac\/my-app-[0-9a-f]{8}$/);
  assert.match(copyDir(wt, MAC), /^beast-mac\/my-app-[0-9a-f]{8}$/);
  assert.notStrictEqual(copyDir(wt, MAC), copyDir(r.top, MAC));
});

test('no Mac, a bad host, a Mac that is offline and one that refuses the key', async t => {
  const r = setup();
  assert.strictEqual((await push(r.top, { host: '', dir: 'beast-mac' })).code, 90);
  for (const host of ['-oProxyCommand=x', 'a b', 'me@-x', 'a;b']) assert.strictEqual((await push(r.top, { host, dir: 'beast-mac' })).code, 90);
  for (const dir of ['../x', '/etc', "a'b", 'a/../b', '-x']) assert.strictEqual((await push(r.top, { host: 'mac', dir })).code, 90);
  assert.deepStrictEqual(sshArgs(MAC), ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', 'me@mac']);
  assert.deepStrictEqual(await status(MAC), { ok: true, code: 0, error: null });
  assert.strictEqual((await pull(r.top, MAC)).code, 1);
  const down = path.join(root, 'ssh-fail');
  t.after(() => fs.rmSync(down, { force: true }));
  fs.writeFileSync(down, 'ssh: connect to host mac port 22: Connection timed out\n');
  assert.deepStrictEqual([(await push(r.top, MAC)).code, (await pull(r.top, MAC)).code, (await status(MAC)).code], [91, 91, 91]);
  fs.writeFileSync(down, 'me@mac: Permission denied (publickey).\n');
  assert.deepStrictEqual([(await push(r.top, MAC)).code, (await status(MAC)).code], [1, 1]);
});
