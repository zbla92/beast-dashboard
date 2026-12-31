'use strict';
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CONTRACT = fs.readFileSync(path.join(ROOT, 'docs/guide/one-command-install.md'), 'utf8');
const BOOTSTRAP = path.join(ROOT, 'bootstrap.sh');
const PTY = process.platform === 'linux' && ['/usr/bin/script', '/bin/script'].find(p => fs.existsSync(p));
const skip = PTY ? false : 'needs script from util-linux';
const TOOLS = ['bash', 'sh', 'basename', 'cat', 'chmod', 'cp', 'dirname', 'env', 'git', 'grep', 'gzip', 'head', 'mkdir', 'mktemp', 'mv', 'rm', 'sed', 'stty', 'tar'];
const GUARDED = ['sudo', 'systemctl', 'loginctl', 'ufw', 'tailscale', 'apt', 'apt-get', 'apt-cache', 'dnf', 'pacman', 'brew', 'claude', 'curl', 'wget', 'launchctl', 'plutil', 'tmux', 'ssh'];

const AGAIN = 'It stopped before it was done. Running this command again is safe and goes on from here.';
const BY_HAND = 'Run the commands above yourself, then run this command again.';
const INSTALL = 'Install what is missing? [y/N]';
const CLAUDE_FAKE = `case "$1 $2" in
  "auth status") [ -f "$HOME/signed-in" ] ;;
  "auth login") [ -z "$LOGIN_FAILS" ] && : > "$HOME/signed-in" ;;
  *) printf 'argument:%s\\n' "$@"; [ -z "$CHAT_APPLIES" ] || node bin/welcome.js apply ;;
esac`;
const FAKES = {
  uname: '[ "$1" = -m ] && echo x86_64 || echo "${FAKE_OS:-Linux}"',
  id: '[ "$1" = -un ] && echo tester || echo "${FAKE_UID:-1000}"',
  systemctl: 'case "$*" in is-system-running) echo "${SYSTEM:-running}" ;; "--user show-environment") [ -z "$NO_BUS" ] ;; *) exit 9 ;; esac',
  loginctl: 'case "$1" in show-user) [ -f "$HOME/lingers" ] && echo yes || echo no ;; enable-linger) : > "$HOME/lingers" ;; esac',
  sudo: '[ -z "$SUDO_FAILS" ] || exit 1; "$@"',
  'apt-get': 'case "$*" in "install -y "*) for p; do case "$p" in tmux|curl) printf "#!/bin/sh\\n" > "@FAKES@/$p"; chmod +x "@FAKES@/$p" ;; esac; done ;; esac',
  'apt-cache': 'printf "nodejs:\\n  Candidate: %s\\n" "${APT_NODE:-12.22.9~dfsg-1ubuntu3}"',
  tmux: '',
  claude: CLAUDE_FAKE,
  ufw: '',
  tailscale: 'case "$1" in ip) echo 100.64.0.1 ;; up) [ -z "$UP_FAILS" ] ;; esac',
  curl: `out="" url="" https=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; --proto) https="$2"; shift ;; --proto-redir|--retry|--max-time) shift ;; http*) url="$1" ;; esac; shift; done
case "$url" in http://100.64.0.1:4999/) exit 0 ;; https://*) ;; *) exit 3 ;; esac
[ "$https" = "=https" ] || exit 3
cp "@SERVED@/$(basename "$url")" "$out"`,
};

const WELCOME = `const fs = require('fs'), path = require('path');
const [cmd, as] = process.argv.slice(2);
fs.appendFileSync(process.env.CALLS, 'welcome.js ' + process.argv.slice(2).join(' ') + '\\n');
if (as === '--json') console.log(JSON.stringify({ pending: JSON.parse(fs.readFileSync('state/welcome.json', 'utf8')).pending.filter(id => id !== 'ufw-tailnet' || !fs.existsSync('state/welcome-ufw-done')).map(id => ({ id })) }, null, 2));
else if (cmd === 'report') console.log('THE REPORT');
if (cmd === 'plain') { if (!process.stdin.isTTY) process.exit(1); console.log('PLAIN QUESTIONS'); }
if (cmd === 'plain' && process.env.PLAIN_EXIT) process.exit(+process.env.PLAIN_EXIT);
if (cmd === 'plain' || cmd === 'apply') {
  const units = path.join(process.env.HOME, '.config/systemd/user');
  fs.mkdirSync(units, { recursive: true });
  fs.writeFileSync(path.join(units, 'beast-dash.service'), 'WorkingDirectory=' + process.cwd() + '\\n');
  fs.mkdirSync('state', { recursive: true });
  fs.writeFileSync('state/welcome.json', JSON.stringify({ version: 1, answers: {}, appliedAt: process.env.APPLY_FAILS ? null : '2026-01-31T12:00:00.000Z', pending: (process.env.PENDING || '').split(',').filter(Boolean), manual: [], failed: [] }, null, 2));
  if (process.env.APPLY_FAILS) process.exitCode = 1;
}
`;

let shared, origin;
const executable = (file, body) => fs.writeFileSync(file, body, { mode: 0o755 });
const asleep = pid => {
  try {
    const children = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').split(' ').filter(Boolean);
    return children.length ? children.some(asleep) : /\) S /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch { return false; }
};

before(() => {
  shared = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-boot-origin-')));
  origin = path.join(shared, 'origin');
  for (const d of ['bin', 'lib']) fs.mkdirSync(path.join(origin, d), { recursive: true });
  const logged = '#!/bin/sh\necho "$(basename "$0") $*" >> "$CALLS"\n[ -z "$UPDATE_FAILS" ]\n';
  for (const f of ['install.sh', 'install-mac.sh', 'bin/enable-https.sh']) executable(path.join(origin, f), logged);
  fs.writeFileSync(path.join(origin, 'beast-dash.service'), '');
  fs.writeFileSync(path.join(origin, 'bin/welcome.js'), WELCOME);
  fs.writeFileSync(path.join(origin, 'lib/settings.js'), 'exports.get = () => ({ port: 4999 });\n');
  fs.copyFileSync(path.join(ROOT, 'bin/welcome-finish.sh'), path.join(origin, 'bin/welcome-finish.sh'));
  const git = (...args) => execFileSync('git', ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'core.hooksPath=/dev/null', ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, stdio: 'ignore' });
  git('init', '-b', 'main');
  git('add', '.');
  git('commit', '-m', 'one');
  git('commit', '--allow-empty', '-m', 'two');
});
after(() => fs.rmSync(shared, { recursive: true, force: true }));

function sandbox(t, { without = [], node = true, linger = true, signedIn = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-boot-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [home, fakes, tools, served, tmp] = ['home', 'fakes', 'tools', 'served', 'tmp'].map(d => path.join(dir, d));
  for (const d of [home, fakes, tools, served, tmp]) fs.mkdirSync(d);
  const calls = path.join(dir, 'calls');
  fs.writeFileSync(calls, '');
  for (const [name, body] of Object.entries(FAKES)) {
    if (without.includes(name)) continue;
    executable(path.join(fakes, name), `#!/bin/sh\necho "$(basename "$0") $*" >> "${calls}"\n${body.replaceAll('@FAKES@', fakes).replaceAll('@SERVED@', served)}\n`);
  }
  for (const name of TOOLS) {
    const real = ['/usr/bin', '/bin'].map(d => path.join(d, name)).find(p => fs.existsSync(p));
    assert.ok(real, `${name} not found on this machine`);
    fs.symlinkSync(real, path.join(tools, name));
  }
  const sums = ['/usr/bin/sha256sum', '/usr/bin/shasum'].find(p => fs.existsSync(p));
  fs.symlinkSync(sums, path.join(tools, path.basename(sums)));
  if (node) fs.symlinkSync(process.execPath, path.join(tools, 'node'));
  if (linger) fs.writeFileSync(path.join(home, 'lingers'), '');
  if (signedIn) fs.writeFileSync(path.join(home, 'signed-in'), '');

  const env = { HOME: home, PATH: `${fakes}:${tools}`, TMPDIR: tmp, TERM: 'xterm', CALLS: calls, BD_REPO_URL: origin, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const bash = path.join(tools, 'bash');
  for (const name of GUARDED) {
    const found = spawnSync(bash, ['-c', `command -v ${name}`], { env, encoding: 'utf8' }).stdout.trim();
    assert.ok(!found || found === path.join(fakes, name), `the real ${name} can be reached: ${found}`);
  }

  const run = ({ file = BOOTSTRAP, command = `cat '${file}' | bash`, tty = true, answers = [], ...extra } = {}) => new Promise((resolve, reject) => {
    fs.writeFileSync(calls, '');
    const options = { cwd: home, env: { ...env, SHELL: bash, ...extra }, detached: !tty };
    const child = tty ? spawn(PTY, ['-qec', command, '/dev/null'], options) : spawn(bash, ['-c', command], options);
    const left = [...answers];
    let out = '', from = 0;
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`no end after 30 seconds:\n${out}`)); }, 30000);
    const interrupt = () => {
      if (asleep(child.pid)) child.stdin.write('\x03');
      else if (child.exitCode === null && child.signalCode === null) setTimeout(interrupt, 5);
    };
    const read = data => {
      out += data;
      while (left.length && out.indexOf(left[0][0], from) >= 0) {
        const [question, answer] = left.shift();
        from = out.indexOf(question, from) + question.length;
        if (answer === '\x03') interrupt(); else child.stdin.write(answer + '\n');
      }
    };
    child.stdout.setEncoding('utf8').on('data', read);
    child.stderr.setEncoding('utf8').on('data', read);
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(timer);
      const lines = out.replaceAll('\r', '').split('\n').filter(Boolean);
      const called = fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean);
      resolve({ code, out: lines.join('\n'), lines, last: lines.at(-1), calls: called, called: name => called.filter(c => c.startsWith(`${name} `)), left: left.length });
    });
  });
  const unit = folder => {
    fs.mkdirSync(path.join(home, '.config/systemd/user'), { recursive: true });
    fs.writeFileSync(path.join(home, '.config/systemd/user/beast-dash.service'), `[Service]\nWorkingDirectory=${folder}\n`);
  };
  const cloned = folder => execFileSync('git', ['clone', '-q', origin, folder], { stdio: 'ignore' });
  const serveNode = ({ damaged = false } = {}) => {
    const name = 'node-v26.1.2-linux-x64', tree = path.join(dir, name);
    fs.mkdirSync(path.join(tree, 'bin'), { recursive: true });
    executable(path.join(tree, 'bin/node'), `#!/bin/sh\nexec "${process.execPath}" "$@"\n`);
    const archive = path.join(served, `${name}.tar.gz`);
    execFileSync('tar', ['-czf', archive, '-C', dir, name]);
    const sum = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    fs.writeFileSync(path.join(served, 'SHASUMS256.txt'), `${'a'.repeat(64)}  node-v26.1.2-linux-arm64.tar.gz\n${sum}  ${name}.tar.gz\n`);
    if (damaged) fs.appendFileSync(archive, 'x');
  };
  const leftovers = () => [...fs.readdirSync(tmp), ...fs.readdirSync(home).filter(n => n.startsWith('.beast-dash.'))];
  return { dir, home, fakes, served, folder: path.join(home, 'beast-dash'), run, unit, cloned, serveNode, leftovers, files: () => fs.readdirSync(home) };
}
const inside = (r, text) => assert.ok(r.out.includes(text), `not printed: ${text}\n${r.out}`);
const ended = (r, code, last) => { assert.equal(r.code, code, r.out); assert.equal(r.last, last, r.out); };

describe('bootstrap.sh without a terminal', { concurrency: 4 }, () => {
  it('stops with 2 and changes nothing', async t => {
    const s = sandbox(t);
    const r = await s.run({ tty: false, BD_REPO_URL: 'https://example.invalid/repo.git' });
    ended(r, 2, 'No terminal to ask in. By hand: git clone https://example.invalid/repo.git ~/beast-dash && cd ~/beast-dash && ./install.sh');
    assert.deepEqual(s.files().sort(), ['lingers', 'signed-in']);
  });

  it('runs nothing when the download was cut off', async t => {
    const s = sandbox(t), whole = fs.readFileSync(BOOTSTRAP, 'utf8');
    assert.ok(whole.endsWith('\n}\nmain "$@"\n'));
    const cuts = [0.1, 0.5, 0.9].map(part => Math.floor(whole.length * part)).concat(whole.length - 'main "$@"\n'.length);
    for (const cut of cuts) {
      const file = path.join(s.dir, 'half.sh');
      fs.writeFileSync(file, whole.slice(0, cut));
      const r = await s.run({ file, tty: false });
      assert.deepEqual(r.calls, [], `cut at ${cut}`);
      assert.deepEqual(s.files().sort(), ['lingers', 'signed-in']);
    }
  });

  it('has the launch line, the finish commands and no comments besides the header', () => {
    const line = CONTRACT.match(/^claude (--model .*<\/dev\/tty)$/m)[1].replace('<product>', '$PRODUCT');
    const source = fs.readFileSync(BOOTSTRAP, 'utf8'), finish = fs.readFileSync(path.join(ROOT, 'bin/welcome-finish.sh'), 'utf8');
    assert.ok(source.includes(`"$CLAUDE" ${line}`));
    const hint = CONTRACT.match(/^\| Before the chat \| `(.+?)`/m)[1];
    assert.match(hint, /choose Yes/);
    assert.ok(source.includes(`echo "${hint}"`), hint);
    const table = CONTRACT.split('## Stage 3')[1].split('## `install.sh')[0];
    const commands = [...table.matchAll(/^\| `[a-z-]+` \| `(.+?)`[ ;,]/gm)].map(m => m[1].replaceAll('\\|', '|'));
    assert.equal(commands.length, 4);
    for (const command of commands) assert.ok(finish.includes(`offer "${command}"`), command);
    for (const text of [source, finish]) {
      const body = text.slice(text.indexOf('main() {'));
      assert.doesNotMatch(body, /^\s*#/m);
      assert.doesNotMatch(body, /\beval\b/);
      assert.match(body, /^main\(\) \{\n {2}set -euo pipefail\n {2}PRODUCT="[^"]+"\n/);
    }
  });
});

describe('bootstrap.sh', { concurrency: 4, skip }, () => {
  it('stops with 3 for root, for no service bus, for no systemd and for a Mac without Homebrew', async t => {
    const s = sandbox(t);
    ended(await s.run({ FAKE_UID: '0' }), 3, 'Run this as a normal user: adduser <name>, log in as that user over SSH, then run this command again.');
    ended(await s.run({ NO_BUS: '1' }), 3, 'Log in directly as tester, over SSH or on the machine and not with su, then run this command again.');
    const system = 'This needs Linux with systemd, or macOS. On WSL, turn systemd on first, then run this command again.';
    ended(await s.run({ SYSTEM: 'offline' }), 3, system);
    ended(await s.run({ FAKE_OS: 'FreeBSD' }), 3, system);
    ended(await s.run({ FAKE_OS: 'Darwin' }), 3, 'Install Homebrew with the command above, then run this command again.');
    assert.deepEqual(s.files().sort(), ['lingers', 'signed-in']);
  });

  it('offers the update of an existing install and never the welcome', async t => {
    const s = sandbox(t), folder = path.join(s.home, 'elsewhere');
    s.cloned(folder);
    s.unit(folder);
    const yes = await s.run({ answers: [['Update now? [Y/n]', '']] });
    assert.equal(yes.code, 0, yes.out);
    inside(yes, `Beast Code is already installed in ${folder}.`);
    assert.deepEqual(yes.called('install.sh'), ['install.sh --update']);
    const no = await s.run({ answers: [['Update now? [Y/n]', 'n']] });
    ended(no, 0, `To update later: cd ${folder} && ./install.sh --update`);
    assert.deepEqual(no.called('install.sh'), []);
    for (const r of [yes, no]) assert.deepEqual([...r.called('claude'), ...r.called('welcome.js')], []);
    assert.ok(!fs.existsSync(s.folder) && !fs.existsSync(path.join(folder, 'state')));
    ended(await s.run({ UPDATE_FAILS: '1', answers: [['Update now? [Y/n]', 'y']] }), 1, AGAIN);
  });

  it('goes on with the welcome after an install that stopped before the answers were applied', async t => {
    const s = sandbox(t), question = 'The welcome stopped before the setup was done. Answer the questions here instead? [Y/n]';
    ended(await s.run({ CHAT_APPLIES: '1', APPLY_FAILS: '1', answers: [[question, 'n']] }), 1, AGAIN);
    const plain = await s.run({ BD_NO_CLAUDE: '1', APPLY_FAILS: '1' });
    ended(plain, 1, AGAIN);
    const r = await s.run({ CHAT_APPLIES: '1', BD_DIR: '~/another', PENDING: 'tailscale-up', answers: [['Run it? [y/N]', 'y']] });
    ended(r, 0, 'THE REPORT');
    for (const again of [plain, r]) {
      inside(again, `The setup in ${s.folder} was not finished. Going on with it.`);
      assert.ok(!again.out.includes('Update now?') && !again.out.includes('Downloading to'), again.out);
      assert.deepEqual(again.called('install.sh'), []);
    }
    assert.deepEqual(r.called('sudo'), ['sudo tailscale up --qr --timeout 300s']);
    assert.ok(!fs.existsSync(path.join(s.home, 'another')));
    const done = await s.run({ answers: [['Update now? [Y/n]', 'y'], ['Run it? [y/N]', 'n']] });
    ended(done, 0, 'THE REPORT');
    assert.deepEqual([done.called('install.sh'), done.called('claude')], [['install.sh --update'], []]);
  });

  it('runs the finish step after the update when steps are still pending, and never the ones that are done', async t => {
    const s = sandbox(t), update = 'Update now? [Y/n]', step = 'Run it? [y/N]';
    const first = await s.run({ BD_NO_CLAUDE: '1', PENDING: 'ufw-tailnet', answers: [[step, '\x03']] });
    assert.equal(first.code, 130, first.out);
    for (const answer of ['n', 'y']) {
      const r = await s.run({ answers: [[update, answer], [step, 'n']] });
      ended(r, 0, 'THE REPORT');
      assert.deepEqual([r.left, r.called('install.sh').length, r.called('sudo')], [0, answer === 'y' ? 1 : 0, []]);
    }
    const failed = await s.run({ SUDO_FAILS: '1', answers: [[update, 'n'], [step, 'y']] });
    inside(failed, 'That did not finish. To run it later:');
    assert.ok(!fs.existsSync(path.join(s.folder, 'state/welcome-ufw-done')));
    const ran = await s.run({ answers: [[update, 'n'], [step, 'y']] });
    assert.deepEqual(ran.called('sudo'), ['sudo ufw allow in on tailscale0 comment tailnet: beast-dash + dev ports']);
    assert.equal(fs.readFileSync(path.join(s.folder, 'state/welcome-ufw-done'), 'utf8'), '');
    const last = await s.run({ answers: [[update, 'n']] });
    ended(last, 0, `To update later: cd ${s.folder} && ./install.sh --update`);
  });

  it('uses the Mac installer for an existing install on a Mac', async t => {
    const s = sandbox(t), agents = path.join(s.home, 'Library/LaunchAgents');
    executable(path.join(s.fakes, 'brew'), '#!/bin/sh\n');
    s.cloned(s.folder);
    fs.mkdirSync(agents, { recursive: true });
    fs.writeFileSync(path.join(agents, 'com.beastdash.dash.plist'), `<dict>\n  <key>WorkingDirectory</key><string>${s.folder}</string>\n</dict>\n`);
    const r = await s.run({ FAKE_OS: 'Darwin', answers: [['Update now?', 'y']] });
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.called('install-mac.sh'), ['install-mac.sh --update']);
  });

  it('stops with 4 when the folder is taken or cannot hold the service', async t => {
    const s = sandbox(t);
    fs.mkdirSync(s.folder);
    fs.writeFileSync(path.join(s.folder, 'mine'), 'x');
    ended(await s.run(), 4, '~/beast-dash already has something else in it. Pick another folder: BD_DIR=~/another-folder, then run this command again.');
    assert.deepEqual(fs.readdirSync(s.folder), ['mine']);
    const odd = await s.run({ BD_DIR: '~/my folder' });
    assert.equal(odd.code, 4, odd.out);
    assert.match(odd.last, /then run this command again\.$/);
  });

  it('stops with 5 and prints the commands after a no', async t => {
    const s = sandbox(t, { without: ['tmux', 'claude'], node: false, linger: false });
    const r = await s.run({ answers: [[INSTALL, '']] });
    ended(r, 5, BY_HAND);
    for (const line of ['  git           found', '  tmux          missing   sudo apt-get install -y tmux', '  after logout  off       sudo loginctl enable-linger tester']) assert.ok(r.lines.includes(line), `${line}\n${r.out}`);
    const hand = r.lines.slice(r.lines.indexOf('The commands to run by hand:') + 1, -1);
    assert.deepEqual(hand, ['  sudo apt-get update', '  sudo apt-get install -y tmux', '  install Node 18 or newer: https://nodejs.org/en/download', '  curl -fsSL https://claude.ai/install.sh | bash', '  sudo loginctl enable-linger tester']);
    assert.deepEqual([...r.called('sudo'), ...r.called('curl')], []);
    assert.ok(!fs.existsSync(s.folder));
  });

  it('stops with 5 when sudo fails or is not there', async t => {
    const failing = sandbox(t, { without: ['tmux'] });
    const r = await failing.run({ SUDO_FAILS: '1', answers: [[INSTALL, 'y']] });
    ended(r, 5, BY_HAND);
    assert.ok(r.lines.indexOf('  sudo apt-get install -y tmux') > 0);
    assert.deepEqual(failing.leftovers(), []);
    const none = await sandbox(t, { without: ['sudo'], linger: false }).run();
    ended(none, 5, BY_HAND);
    assert.ok(!none.out.includes(INSTALL));
  });

  it('installs what is missing, finds the new Claude Code and gets to the welcome', async t => {
    const s = sandbox(t, { without: ['tmux', 'claude'], node: false, linger: false });
    s.serveNode();
    fs.writeFileSync(path.join(s.served, 'install.sh'), `mkdir -p "$HOME/.local/bin"\ncp "${path.join(s.dir, 'claude')}" "$HOME/.local/bin/claude"\n`);
    executable(path.join(s.dir, 'claude'), `#!/bin/sh\n${CLAUDE_FAKE}\n`);
    const r = await s.run({ CHAT_APPLIES: '1', answers: [[INSTALL, 'y']] });
    ended(r, 0, 'To use claude and the bd-* commands in new terminals, add this to your shell profile: export PATH="$HOME/.local/bin:$HOME/.local/share/beast-dash/node/bin:$PATH"');
    assert.deepEqual(r.called('sudo'), ['sudo apt-get update', 'sudo apt-get install -y tmux', 'sudo loginctl enable-linger tester']);
    for (const c of r.called('sudo')) assert.ok(r.lines.includes(`  ${c}`), `${c} was not shown`);
    assert.ok(fs.existsSync(path.join(s.home, '.local/share/beast-dash/node/bin/node')));
    assert.deepEqual(fs.readdirSync(path.join(s.home, '.local/share/beast-dash')), ['node']);
    inside(r, 'Downloading to ~/beast-dash');
    const said = r.lines.filter(l => l.startsWith('argument:')).map(l => l.slice(9));
    assert.deepEqual(said, ['--model', 'sonnet', '--permission-mode', 'default', '--system-prompt-file', 'bin/welcome-prompt.md', '--allowedTools', 'Bash(node bin/welcome.js:*)', '--', 'Start the Beast Code welcome.']);
    assert.deepEqual(r.called('welcome.js'), ['welcome.js apply', 'welcome.js report', 'welcome.js report --json']);
    assert.equal(execFileSync('git', ['-C', s.folder, 'rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim(), '2');
    assert.deepEqual(s.leftovers(), []);
  });

  it('names only the folder that new terminals miss', async t => {
    const own = sandbox(t, { node: false });
    own.serveNode();
    const node = await own.run({ CHAT_APPLIES: '1', answers: [[INSTALL, 'y']] });
    ended(node, 0, 'To use the bd-* commands in new terminals, add this to your shell profile: export PATH="$HOME/.local/share/beast-dash/node/bin:$PATH"');
    const s = sandbox(t);
    fs.mkdirSync(path.join(s.home, '.local/bin'), { recursive: true });
    executable(path.join(s.home, '.local/bin/claude'), `#!/bin/sh\n${CLAUDE_FAKE}\n`);
    ended(await s.run({ CHAT_APPLIES: '1' }), 0, 'To use claude in new terminals, add this to your shell profile: export PATH="$HOME/.local/bin:$PATH"');
  });

  it('takes Node from the distro when it is new enough', async t => {
    const r = await sandbox(t, { node: false }).run({ APT_NODE: '1:20.19.2+dfsg-1', answers: [[INSTALL, 'n']] });
    ended(r, 5, BY_HAND);
    assert.ok(r.lines.includes('  Node 18+      missing   sudo apt-get install -y nodejs'), r.out);
  });

  it('does not unpack a Node download with the wrong checksum', async t => {
    const s = sandbox(t, { node: false });
    s.serveNode({ damaged: true });
    const r = await s.run({ answers: [[INSTALL, 'y']] });
    ended(r, 5, BY_HAND);
    inside(r, 'The checksum of the Node download is wrong, so it was not unpacked.');
    assert.ok(!fs.existsSync(path.join(s.home, '.local')));
    assert.deepEqual(s.leftovers(), []);
  });

  it('stops with 1 when the clone fails, and goes on in the next run', async t => {
    const s = sandbox(t);
    ended(await s.run({ BD_REF: 'no-such-branch' }), 1, AGAIN);
    assert.ok(!fs.existsSync(s.folder));
    assert.deepEqual(s.leftovers(), []);
    ended(await s.run({ answers: [['Answer the questions here instead? [Y/n]', 'n']] }), 1, AGAIN);
    fs.writeFileSync(path.join(s.folder, 'kept'), '');
    const r = await s.run({ CHAT_APPLIES: '1' });
    ended(r, 0, 'THE REPORT');
    assert.ok(!r.out.includes('Downloading to') && fs.existsSync(path.join(s.folder, 'kept')));
  });

  it('asks the plain questions with BD_NO_CLAUDE=1, after a failed sign-in and after a chat that never applied', async t => {
    const s = sandbox(t, { signedIn: false });
    const none = await s.run({ BD_NO_CLAUDE: '1', PLAIN_EXIT: '1' });
    ended(none, 1, AGAIN);
    assert.deepEqual([none.called('claude'), none.called('welcome.js')], [[], ['welcome.js plain']]);
    const failed = await s.run({ LOGIN_FAILS: '1', PLAIN_EXIT: '1' });
    ended(failed, 1, AGAIN);
    inside(failed, 'It needs a paid Claude plan or an Anthropic Console account; the free plan does not work.');
    inside(failed, 'Not signed in. Going on with plain questions; the dashboard offers the sign-in again.');
    assert.deepEqual(failed.called('claude'), ['claude auth status', 'claude auth login', 'claude auth status']);
    const stopped = await s.run({ answers: [['Answer the questions here instead? [Y/n]', '']] });
    assert.equal(stopped.code, 0, stopped.out);
    assert.deepEqual(stopped.called('welcome.js'), ['welcome.js report', 'welcome.js plain', 'welcome.js report --json']);
  });

  it('runs the finish step when steps are pending', async t => {
    const r = await sandbox(t).run({ BD_NO_CLAUDE: '1', PENDING: 'tailscale-up', answers: [['Run it? [y/N]', 'y']] });
    ended(r, 0, 'THE REPORT');
    assert.deepEqual(r.called('sudo'), ['sudo tailscale up --qr --timeout 300s']);
  });

  it('ends with 130 and a next step after Ctrl+C', async t => {
    const s = sandbox(t, { without: ['tmux'] });
    ended(await s.run({ answers: [[INSTALL, '\x03']] }), 130, AGAIN);
    assert.deepEqual(s.leftovers(), []);
    const later = await sandbox(t).run({ BD_NO_CLAUDE: '1', PENDING: 'tailscale-up', answers: [['Run it? [y/N]', '\x03']] });
    assert.equal(later.code, 130, later.out);
    assert.match(later.last, /^To go on with these steps later: cd .+\/beast-dash && bin\/welcome-finish\.sh$/);
    assert.ok(!later.out.includes(AGAIN));
  });
});

describe('welcome-finish.sh', { concurrency: 4, skip }, () => {
  const finish = (t, pending) => {
    const s = sandbox(t);
    s.cloned(s.folder);
    fs.mkdirSync(path.join(s.folder, 'state'));
    fs.writeFileSync(path.join(s.folder, 'state/welcome.json'), JSON.stringify({ pending }));
    return { ...s, finish: extra => s.run({ command: `'${s.folder}/bin/welcome-finish.sh'`, ...extra }) };
  };

  it('ignores an unknown id and runs only what was confirmed', async t => {
    const s = finish(t, ['tailscale-install', '$(touch pwned); sudo reboot', 'tailscale-up', 'ufw-tailnet', 'https']);
    fs.writeFileSync(path.join(s.served, 'install.sh'), 'echo "tailscale-installer" >> "$CALLS"\n');
    const r = await s.finish({ answers: [['Run it? [y/N]', 'y'], ['Run it? [y/N]', ''], ['Run it? [y/N]', 'yes'], ['Run it? [y/N]', 'n']] });
    ended(r, 0, 'THE REPORT');
    inside(r, 'These steps need your password. Each command is shown first.');
    assert.match(r.out, /Skipped an unknown step: \?/);
    assert.ok(r.calls.includes('tailscale-installer'));
    assert.deepEqual(r.called('sudo'), ['sudo ufw allow in on tailscale0 comment tailnet: beast-dash + dev ports']);
    assert.deepEqual(r.called('enable-https.sh'), []);
    assert.deepEqual([s.leftovers(), fs.existsSync(path.join(s.folder, 'pwned'))], [[], false]);
  });

  it('goes on after a step that failed and says how to run it later', async t => {
    const r = await finish(t, ['tailscale-up', 'https']).finish({ UP_FAILS: '1', answers: [['Run it? [y/N]', 'y'], ['Run it? [y/N]', 'y']] });
    ended(r, 0, 'THE REPORT');
    inside(r, 'That did not finish. To run it later:\n  sudo tailscale up --qr --timeout 300s');
    assert.equal(r.called('enable-https.sh').length, 1);
  });

  it('runs no Tailscale step on a Mac and asks nothing when nothing is pending', async t => {
    const mac = await finish(t, ['tailscale-install', 'tailscale-up']).finish({ FAKE_OS: 'Darwin' });
    ended(mac, 0, 'THE REPORT');
    assert.deepEqual([...mac.called('sudo'), ...mac.called('curl').filter(c => c.includes('install.sh'))], []);
    const none = await finish(t, []).finish();
    ended(none, 0, 'THE REPORT');
    assert.ok(!none.out.includes('password'));
  });

  it('works in its own folder when CDPATH leads elsewhere', async t => {
    const s = finish(t, ['tailscale-up']), decoy = path.join(s.dir, 'decoy');
    fs.mkdirSync(path.join(decoy, 'bin'), { recursive: true });
    const r = await s.finish({ command: `cd '${s.folder}' && bash bin/welcome-finish.sh`, CDPATH: decoy, answers: [['Run it? [y/N]', 'n']] });
    ended(r, 0, 'THE REPORT');
    assert.equal(r.left, 0);
  });
});

describe('enable-https.sh', { concurrency: 4, skip: skip || (fs.existsSync('/usr/bin/python3') ? false : 'needs python3') }, () => {
  it('serves the port of the settings, and 8787 without one', async t => {
    const s = sandbox(t), app = path.join(s.dir, 'app'), web = proxy => JSON.stringify({ Web: { 'box.tail1.ts.net:8443': { Handlers: { '/': { Proxy: proxy } } } } });
    for (const d of ['bin', 'state']) fs.mkdirSync(path.join(app, d), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'bin/enable-https.sh'), path.join(app, 'bin/enable-https.sh'));
    fs.symlinkSync('/usr/bin/python3', path.join(s.fakes, 'python3'));
    executable(path.join(s.fakes, 'tailscale'), '#!/bin/sh\necho "tailscale $*" >> "$CALLS"\ncase "$*" in "status --json") echo \'{"Self":{"DNSName":"box.tail1.ts.net."}}\' ;; "serve status --json") echo "$SERVED" ;; esac\n');
    const enable = extra => s.run({ command: `bash '${app}/bin/enable-https.sh'`, SERVED: '{}', ...extra });
    const target = r => r.called('tailscale').filter(c => c.includes('--bg')).map(c => c.split(' ').at(-1));
    for (const [settings, port] of [[null, 8787], ['{', 8787], ['{"devRoot":"/x"}', 8787], ['{"port":4999}', 4999]]) {
      if (settings) fs.writeFileSync(path.join(app, 'state/settings.json'), settings);
      const r = await enable();
      assert.equal(r.code, 0, r.out);
      assert.deepEqual(target(r), [`http://127.0.0.1:${port}`], settings);
    }
    const again = await enable({ FAKE_OS: 'Darwin', SERVED: web('http://127.0.0.1:4999') });
    assert.deepEqual([again.code, target(again)], [0, ['http://127.0.0.1:4999']], again.out);
    const taken = await enable({ FAKE_OS: 'Darwin', SERVED: web('http://127.0.0.1:3000') });
    assert.deepEqual([taken.code, target(taken)], [1, []], taken.out);
  });
});
