'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const TOOLS = ['bash', 'basename', 'dirname', 'sed', 'head', 'find', 'mkdir', 'rm', 'grep'];
const LINGER = '  run this yourself: sudo loginctl enable-linger tester';
const UFW = "  run this yourself: sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports'";
const LINK = /Beast Code: http:\/\/100\.64\.0\.1:4999/;

const FAKES = {
  sudo: '[ -z "$SUDO_FAILS" ] || { echo "sudo: a password is required" >&2; exit 1; }',
  systemctl: '',
  loginctl: '[ "$1" != show-user ] || echo "${LINGER:-no}"',
  tmux: '',
  node: 'case "$*" in *versions.node*) echo "${NODE_MAJOR:-20}" ;; *".port)"*) echo 4999 ;; esac',
  git: 'case "$*" in "rev-parse"*) echo origin/main ;; esac',
  tailscale: '[ "$1" != ip ] || echo 100.64.0.1',
  ufw: '',
  sleep: '',
  uname: 'echo Darwin',
};

function sandbox(t, { without = [] } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-nosudo-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [repo, home, fakes, tools] = ['repo', 'home', 'fakes', 'tools'].map(d => path.join(dir, d));
  for (const d of [path.join(repo, 'bin'), path.join(repo, 'mac'), home, fakes, tools]) fs.mkdirSync(d, { recursive: true });
  const calls = path.join(dir, 'calls');
  fs.writeFileSync(calls, '');
  const script = (file, body) => fs.writeFileSync(file, `#!/bin/sh\necho "$(basename "$0") $*" >> "${calls}"\n${body}\n`, { mode: 0o755 });

  for (const f of ['install.sh', 'install-mac.sh', 'beast-dash.service']) fs.copyFileSync(path.join(ROOT, f), path.join(repo, f));
  fs.chmodSync(path.join(repo, 'install.sh'), 0o755);
  script(path.join(repo, 'bin', 'whisper-unit.sh'), '');
  script(path.join(repo, 'mac', 'agent.sh'), '');
  const names = Object.keys(FAKES).filter(n => !without.includes(n));
  for (const n of names) script(path.join(fakes, n), FAKES[n]);
  for (const n of TOOLS) {
    const real = ['/usr/bin', '/bin'].map(d => path.join(d, n)).find(p => fs.existsSync(p));
    assert.ok(real, `${n} not found on this machine`);
    fs.symlinkSync(real, path.join(tools, n));
  }

  const env = { HOME: home, USER: 'tester', PATH: `${fakes}:${tools}` };
  const bash = path.join(tools, 'bash');
  for (const n of names) {
    const found = spawnSync(bash, ['-c', `command -v ${n}`], { env, encoding: 'utf8' }).stdout.trim();
    assert.equal(found, path.join(fakes, n), `${n} must resolve to the fake`);
  }
  const run = (args, extra = {}, file = path.join(repo, 'install.sh')) => {
    fs.writeFileSync(calls, '');
    const r = spawnSync(bash, [file, ...args], { cwd: dir, env: { ...env, ...extra }, encoding: 'utf8', timeout: 20000 });
    return { code: r.status, out: r.stdout, err: r.stderr, calls: fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
  };
  return { run, dir, home, script };
}
const sudos = r => r.calls.filter(c => c.startsWith('sudo '));
const told = r => r.out.split('\n').filter(l => l.includes('run this yourself:'));

test('without the flag a sudo that cannot ask for a password stops the install before the link', t => {
  const r = sandbox(t).run([], { SUDO_FAILS: '1' });
  assert.equal(r.code, 1, r.err);
  assert.match(r.err, /a password is required/);
  assert.doesNotMatch(r.out, LINK);
  assert.deepEqual(sudos(r), ['sudo loginctl enable-linger tester']);
});

test('--no-sudo prints both commands, never calls sudo and reaches the link', t => {
  const r = sandbox(t).run(['--no-sudo'], { SUDO_FAILS: '1' });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(told(r), [LINGER, UFW]);
  assert.match(r.out, LINK);
  assert.deepEqual(sudos(r), []);
});

test('the flag changes nothing in the output but the two lines', t => {
  const s = sandbox(t);
  const plain = s.run([]);
  const flagged = s.run(['--no-sudo']);
  assert.equal(plain.code, 0, plain.err);
  assert.deepEqual(told(plain), []);
  assert.deepEqual(sudos(plain), [
    'sudo loginctl enable-linger tester',
    'sudo ufw allow in on tailscale0 comment tailnet: beast-dash + dev ports',
    'sudo ufw status',
  ]);
  assert.equal(flagged.out.split('\n').filter(l => !l.includes('run this yourself:')).join('\n'), plain.out);
});

test('--no-sudo leaves out the lines for steps that are not needed', t => {
  const linger = sandbox(t).run(['--no-sudo'], { LINGER: 'yes' });
  assert.equal(linger.code, 0, linger.err);
  assert.deepEqual(told(linger), [UFW]);

  const noUfw = sandbox(t, { without: ['ufw'] }).run(['--no-sudo']);
  assert.equal(noUfw.code, 0, noUfw.err);
  assert.deepEqual(told(noUfw), [LINGER]);
});

test('--no-sudo works with --update in either order and survives the second run', t => {
  const s = sandbox(t);
  for (const args of [['--update', '--no-sudo'], ['--no-sudo', '--update']]) {
    const r = s.run(args, { SUDO_FAILS: '1' });
    assert.equal(r.code, 0, r.err);
    assert.ok(r.calls.includes('git pull --ff-only'));
    assert.deepEqual(told(r), [LINGER]);
    assert.match(r.out, LINK);
    assert.match(r.out, /Updated\./);
    assert.deepEqual(sudos(r), []);
  }
});

test('an update typed by hand finds the Node of the one-command install when node is missing or too old', t => {
  for (const [without, extra] of [[['node'], {}], [[], { NODE_MAJOR: '12' }]]) {
    const s = sandbox(t, { without }), own = path.join(s.home, '.local/share/beast-dash/node/bin');
    const bare = s.run(['--no-sudo'], extra);
    assert.equal(bare.code, 1);
    assert.match(bare.out, /node not found|too old/);
    fs.mkdirSync(own, { recursive: true });
    s.script(path.join(own, 'node'), FAKES.node.replace('"${NODE_MAJOR:-20}"', '24'));
    const r = s.run(['--update', '--no-sudo'], extra);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /Updated\./);
    assert.ok(r.out.includes(`(node: ${own}/node,`), r.out);
  }
});

test('the installers work in their own folder when CDPATH leads elsewhere', t => {
  const s = sandbox(t), CDPATH = path.join(s.dir, 'decoy');
  fs.mkdirSync(path.join(CDPATH, 'repo'), { recursive: true });
  const linux = s.run(['--no-sudo'], { CDPATH }, 'repo/install.sh');
  assert.equal(linux.code, 0, linux.err);
  assert.ok(linux.out.includes(`repo: ${path.join(s.dir, 'repo')})`), linux.out);
  const mac = s.run(['--uninstall'], { CDPATH }, 'repo/install-mac.sh');
  assert.equal(mac.code, 0, mac.err);
});

test('the macOS installer accepts --no-sudo and ignores it', t => {
  const r = sandbox(t).run(['--no-sudo', '--uninstall'], {}, 'repo/install-mac.sh');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^removed\./);
  assert.ok(r.calls.includes('agent.sh unload com.beastdash.dash'));
});
