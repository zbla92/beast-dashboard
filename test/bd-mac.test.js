const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawn } = require('node:child_process');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-mac-cli-')));
const at = (...p) => path.join(root, ...p);
for (const d of ['lib', 'bin', 'fake', 'home', 'state', 'here', 'tmp']) fs.mkdirSync(at(d));
for (const f of ['util.js', 'settings.js', 'accounts.js', 'gitread.js', 'macsync.js', 'macrun.pl', 'macdelete.js', 'localtoken.js']) fs.copyFileSync(path.join(__dirname, '..', 'lib', f), at('lib', f));
for (const f of ['bd-mac', 'bd-ask', 'bd-secret']) fs.copyFileSync(path.join(__dirname, '..', 'bin', f), at('bin', f));
const fake = (name, text) => fs.writeFileSync(at('fake', name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });
fake('ssh', `while [ "$1" = -o ]; do shift 2; done
[ -f "${root}/ssh-fail" ] && { cat "${root}/ssh-fail" >&2; exit 255; }
shift
cd "${root}/home" && HOME="${root}/home" SHELL="${root}/fake/login" TMPDIR="${root}/tmp" exec /bin/sh -c "$*"`);
fake('login', 'PATH="/from/login:$PATH" exec bash -c "$2"');
fake('caffeinate', 'shift; exec "$@"');
fake('ioreg', `cat "${root}/locked" 2>/dev/null; true`);
fake('launchctl', `[ "$1" = bootstrap ] || exit 0
[ -f "${root}/no-gui" ] && { echo "Bootstrap failed: 125: Domain does not support specified action"; exit 125; }
d=$(dirname "$3"); perl "$d/boot" "$d/args" >"$d/out" 2>"$d/err" </dev/null &`);
fake('xcrun', 'printf "PNG\\0data" > "${@: -1}"');
fs.writeFileSync(at('state', 'settings.json'), JSON.stringify({ mac: { host: 'me@mac' } }));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const env = { ...process.env, PATH: at('fake') + path.delimiter + process.env.PATH, HOME: at('here'), GIT_CONFIG_GLOBAL: '/dev/null' };
let n = 0;
function repo() {
  const top = at(`repo${++n}`); fs.mkdirSync(path.join(top, 'sub dir'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: top });
  fs.writeFileSync(path.join(top, 'a.txt'), 'one\n'); fs.writeFileSync(path.join(top, 'sub dir', 'b.txt'), 'bee\n'); fs.writeFileSync(path.join(top, '.gitignore'), 'build/\n');
  return top;
}
function mac(cwd, args, o = {}) {
  const ch = spawn(process.execPath, [at('bin', 'bd-mac'), ...args], { cwd, env: { ...env, ...o.env } });
  const r = { ch, out: '', err: '' };
  ch.stdout.on('data', d => { r.out += d; }); ch.stderr.on('data', d => { r.err += d; });
  r.end = new Promise(done => ch.on('close', (code, sig) => done({ code, sig, out: r.out, err: r.err })));
  return r;
}
const go = (...a) => mac(...a).end;
const until = async f => { for (let i = 0; i < 200; i++) { if (f()) return true; await new Promise(r => setTimeout(r, 25)); } return false; };
const gone = pid => { try { process.kill(pid, 0); return false; } catch { return true; } };

for (const gui of [[], ['--gui']]) {
  const how = gui.length ? ' through a launch agent' : '';
  test(`run sends the tree and passes output, arguments and the exit code${how}`, async () => {
    const top = repo();
    const odd = ['two words', "it's", '"q"', '$HOME `id` \\n', 'line\nbreak', '-x', '', '*', 'š<&>'];
    const args = await go(top, ['run', ...gui, '--', 'printf', '[%s]', ...odd]);
    assert.deepStrictEqual([args.code, args.out, args.err], [0, odd.map(a => `[${a}]`).join(''), '']);
    const r = await go(path.join(top, 'sub dir'), ['run', ...gui, '--', 'bash', '-c', 'cat b.txt; pwd; echo "$PATH"; echo bad >&2; exit 7']);
    const [text, dir, where] = r.out.split('\n');
    assert.deepStrictEqual([r.code, text, r.err], [7, 'bee', 'bad\n']);
    assert.match(dir, new RegExp(`/home/beast-mac/repo${n}-[0-9a-f]{8}/sub dir$`));
    assert.match(where, /^\/from\/login:.*:\/opt\/homebrew\/bin:\/usr\/local\/bin:/);
    const own = await go(top, ['run', ...gui, '--no-sync', '--', 'bash', '-c', 'exit 255']);
    assert.deepStrictEqual([own.code, own.err], [255, 'bd-mac: the command itself ended with 255\n']);
    assert.deepStrictEqual(fs.readdirSync(at('tmp')), []);
  });

  test(`stopping bd-mac stops the command and its children, also one that ignores the signal${how}`, async () => {
    await Promise.all(['SIGTERM', 'SIGKILL'].map(async sig => {
      const top = repo(), pids = `${top}.pids`;
      const r = mac(top, ['run', ...gui, '--', 'bash', '-c', `bash -c 'trap "" TERM; echo $$ >> "${pids}"; while :; do sleep 0.2; done' & echo $$ >> "${pids}"; echo up; wait`]);
      assert.ok(await until(() => r.out.includes('up') && fs.readFileSync(pids, 'utf8').trim().split('\n').length === 2));
      r.ch.kill(sig);
      const end = await r.end;
      if (sig === 'SIGTERM') assert.strictEqual(end.code, 143);
      const list = fs.readFileSync(pids, 'utf8').trim().split('\n').map(Number);
      assert.ok(await until(() => list.every(gone)), `${sig}: still running`);
      assert.ok(await until(() => !fs.readdirSync(at('tmp')).length));
    }));
  });
}

test('output of a launch agent arrives while it runs, and a locked screen or nobody logged in is said', async t => {
  const top = repo();
  const r = mac(top, ['run', '--gui', '--', 'bash', '-c', `echo first; until [ -f "${root}/go" ]; do sleep 0.05; done; echo last`]);
  assert.ok(await until(() => r.out === 'first\n'));
  fs.writeFileSync(at('go'), '');
  assert.strictEqual((await r.end).out, 'first\nlast\n');
  t.after(() => { fs.rmSync(at('locked'), { force: true }); fs.rmSync(at('no-gui'), { force: true }); });
  fs.writeFileSync(at('locked'), '<key>CGSSessionScreenIsLocked</key>\n<true/>');
  const locked = await go(top, ['run', '--gui', '--', 'true']);
  assert.strictEqual(locked.code, 0); assert.match(locked.err, /^bd-mac: the screen of the Mac is locked/);
  fs.writeFileSync(at('no-gui'), '');
  const none = await go(top, ['run', '--gui', '--', 'true']);
  assert.strictEqual(none.code, 1); assert.match(none.err, /--gui needs someone logged in/);
});

test('an edited copy ends run with 92 and its files, and pull brings them here', async () => {
  const top = repo();
  assert.strictEqual((await go(top, ['run', '--', 'bash', '-c', 'echo mac > made.txt; mkdir build; echo o > build/o'])).code, 0);
  const no = await go(top, ['run', '--', 'touch', 'never']);
  assert.strictEqual(no.code, 92); assert.match(no.err, /^bd-mac: the copy on the Mac was edited; run bd-mac pull.*\n {2}made\.txt\n$/);
  assert.strictEqual((await go(top, ['run', '--no-sync', '--', 'test', '-e', 'never'])).code, 1);
  const p = await go(top, ['pull']);
  assert.deepStrictEqual([p.code, p.out], [0, 'made.txt\n']);
  assert.strictEqual(fs.readFileSync(path.join(top, 'made.txt'), 'utf8'), 'mac\n');
  assert.deepStrictEqual((await go(top, ['run', '--', 'cat', 'build/o'])).out, 'o\n');
  assert.strictEqual((await go(top, ['pull'])).out, 'nothing was changed on the Mac\n');
});

test('get copies a file or a folder here and never over something', async () => {
  const top = repo();
  await go(top, ['run', '--', 'bash', '-c', 'mkdir -p "build/my out/x"; echo deep > "build/my out/x/y"; echo f > ~/"in home.txt"']);
  const dir = await go(top, ['get', 'build/my out']);
  assert.deepStrictEqual([dir.code, dir.out], [0, `${path.join(top, 'my out')}\n`]);
  assert.strictEqual(fs.readFileSync(path.join(top, 'my out/x/y'), 'utf8'), 'deep\n');
  assert.strictEqual((await go(top, ['get', 'build/my out'])).code, 1);
  assert.strictEqual((await go(top, ['get', '~/in home.txt', 'new/name.txt'])).code, 0);
  assert.strictEqual(fs.readFileSync(path.join(top, 'new/name.txt'), 'utf8'), 'f\n');
  const none = await go(top, ['get', 'nope']);
  assert.strictEqual(none.code, 1); assert.match(none.err, /^bd-mac: nope is not on the Mac/);
  assert.deepStrictEqual(fs.readdirSync(top).filter(f => f.startsWith('.bd-mac')), []);
});

test('shot saves the picture of the simulator and prints its path', async () => {
  const top = repo();
  const r = await go(top, ['shot', 'one.png']);
  assert.deepStrictEqual([r.code, r.out], [0, `${path.join(top, 'one.png')}\n`]);
  assert.strictEqual(fs.readFileSync(path.join(top, 'one.png'), 'utf8'), 'PNG\0data');
  fs.mkdirSync(at('here', 'Downloads'), { recursive: true });
  assert.match((await go(top, ['shot'])).out, /\/here\/Downloads\/mac-shot-[\d-]+\.png\n$/);
});

test('no Mac, an offline Mac, a folder outside git and wrong use', async t => {
  const top = repo(), down = at('ssh-fail'), conf = at('state', 'settings.json'), text = fs.readFileSync(conf, 'utf8');
  t.after(() => { fs.rmSync(down, { force: true }); fs.writeFileSync(conf, text); });
  assert.match((await go(top, ['status'])).out, /^the Mac answers\ncopy of this working tree: ~\/beast-mac\/repo/);
  assert.strictEqual((await go(root, ['run', '--', 'true'])).code, 1);
  assert.strictEqual((await go(root, ['run', '--no-sync', '--', 'pwd'])).out, `${at('home')}\n`);
  for (const bad of [[], ['nope'], ['run'], ['run', '--'], ['run', '--bogus', 'x'], ['run', '--note'], ['get'], ['pull', 'x'], ['toString']]) assert.strictEqual((await go(top, bad)).code, 2, bad.join(' '));
  fs.writeFileSync(down, 'ssh: connect to host mac port 22: Operation timed out\n');
  for (const args of [['run', '--', 'true'], ['run', '--no-sync', '--', 'true'], ['pull'], ['status'], ['shot'], ['get', 'x']]) {
    const r = await go(top, args);
    assert.strictEqual(r.code, 91, args.join(' ')); assert.match(r.err, /^bd-mac: the Mac does not answer/m);
  }
  fs.writeFileSync(down, 'me@mac: Permission denied (publickey).\n');
  assert.strictEqual((await go(top, ['wait'])).code, 1);
  fs.rmSync(down);
  assert.strictEqual((await go(top, ['wait'])).out, 'the Mac answers\n');
  fs.writeFileSync(conf, '{}');
  assert.strictEqual((await go(top, ['run', '--', 'true'])).code, 90);
});

test('connect says what is ready and what is missing, and hands out the line to paste', async t => {
  const conf = at('state', 'settings.json'), text = fs.readFileSync(conf, 'utf8'), seen = [], answer = {};
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { seen.push([req.url, JSON.parse(body)]); res.writeHead(answer.status || 200); res.end(JSON.stringify(answer.body)); });
  });
  await new Promise(done => srv.listen(0, '127.0.0.1', done));
  t.after(() => { srv.close(); fs.writeFileSync(conf, text); });
  const o = { env: { BEAST_DASH_PORT: String(srv.address().port) } };
  answer.body = { ok: true, name: 'My Mac', checks: [{ ok: true, label: 'git', text: '2.50' }, { ok: false, label: 'Xcode', text: 'Install Xcode' }] };
  const good = await go(root, ['connect'], o);
  assert.deepStrictEqual([good.code, good.out], [0, 'ready    git: 2.50\nmissing  Xcode: Install Xcode\nMy Mac is connected\n']);
  fs.writeFileSync(conf, '{}');
  assert.strictEqual((await go(root, ['connect'], o)).code, 90);
  answer.body = { ok: false, error: 'It does not know this machine yet.', command: 'echo key' };
  const key = await go(root, ['connect', 'you@mac'], o);
  assert.strictEqual(key.code, 1);
  assert.match(key.err, /does not know this machine/);
  assert.match(key.out, /^echo key && id -un \| pbcopy$/m);
  assert.deepStrictEqual(seen, [['/api/mac/connect', { host: 'me@mac' }], ['/api/mac/connect', { host: 'you@mac' }]]);
  Object.assign(answer, { status: 403, body: { error: 'only the chat' } });
  assert.match((await go(root, ['connect', 'you@mac'], o)).err, /only the chat/);
});

test('chats hear about the Mac only when one is connected', () => {
  const { chatPrompt } = require('../lib/chatprompt');
  assert.doesNotMatch(chatPrompt('', true), /bd-mac/);
  assert.match(chatPrompt('', false, undefined, true), /bd-mac run -- <command>/);
});

test('a launch agent ended from outside ends the run with an error', async () => {
  const top = repo(), file = `${top}.pid`;
  const r = mac(top, ['run', '--gui', '--', 'bash', '-c', `ps -o ppid= -p $PPID > "${file}"; ps -o ppid= -p $$ >> "${file}"; echo up; sleep 30`]);
  assert.ok(await until(() => r.out === 'up\n'));
  const job = fs.readdirSync(at('tmp')).map(d => at('tmp', d, 'pid')).find(f => fs.existsSync(f));
  process.kill(Number(fs.readFileSync(job, 'utf8')), 'SIGKILL');
  const end = await r.end;
  assert.strictEqual(end.code, 1); assert.match(end.err, /ended from outside/);
  assert.ok(await until(() => !fs.readdirSync(at('tmp')).length));
});

test('a delete outside the copy runs only after the user allowed it', async t => {
  const top = repo(), keep = at('home', 'keep'), seen = [], answer = {};
  const srv = http.createServer((req, res) => {
    let text = '';
    req.on('data', c => { text += c; });
    req.on('end', () => { seen.push(JSON.parse(text)); res.writeHead(answer.status || 200); res.end(answer.lines.map(l => JSON.stringify(l) + '\n').join('')); });
  });
  await new Promise(done => srv.listen(0, '127.0.0.1', done));
  t.after(() => srv.close());
  const o = { env: { BEAST_DASH_PORT: String(srv.address().port) } };
  const del = ['run', '--note', 'old', '--', 'bash', '-c', 'rm ~/keep'];
  fs.writeFileSync(keep, '');
  for (const [lines, status, said] of [
    [[{ state: 'pending', id: 'x' }, { state: 'declined' }], 200, /the user declined, nothing was run\n {2}~\/keep\n$/],
    [[{ state: 'timeout' }], 200, /no answer in 10 minutes/],
    [[{ ok: false, error: 'a bot may not' }], 403, /could not be asked, nothing was run: a bot may not/],
  ]) {
    Object.assign(answer, { lines, status });
    const r = await go(top, del, o);
    assert.strictEqual(r.code, 93); assert.match(r.err, said); assert.ok(fs.existsSync(keep));
  }
  const { cwd, ...body } = seen[0];
  assert.deepStrictEqual(body, { kind: 'mac', argv: del.slice(4), paths: ['~/keep'], note: 'old' });
  assert.match(cwd, /^~\/beast-mac\/repo/);
  Object.assign(answer, { lines: [{ state: 'allowed' }], status: 200 });
  assert.strictEqual((await go(top, del, o)).code, 0);
  assert.ok(!fs.existsSync(keep));
  assert.strictEqual((await go(top, ['run', '--', 'rm', '-rf', 'build'], o)).code, 0);
  assert.strictEqual(seen.length, 4);
  assert.strictEqual((await go(top, del, { env: { BEAST_DASH_PORT: '1' } })).code, 93);
});
