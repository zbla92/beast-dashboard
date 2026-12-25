'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const welcome = require('../bin/welcome');

const ROOT = path.join(__dirname, '..');
const DOC = fs.readFileSync(path.join(ROOT, 'docs/guide/one-command-install.md'), 'utf8');
const SKIP = new Set(['.git', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);
const LINUX = { skip: process.platform !== 'linux' };
const TOOLS = ['sh', 'bash', 'env', 'cat', 'sed', 'awk', 'grep', 'head', 'tail', 'tr', 'cut', 'sort', 'find', 'dirname', 'basename', 'mkdir', 'rm', 'cp', 'mv', 'ln', 'chmod', 'touch', 'date', 'uname', 'id', 'sleep', 'setsid', 'git', 'ps'];
const DANGEROUS = ['systemctl', 'loginctl', 'launchctl', 'sudo', 'ufw', 'tmux', 'curl'];
const OPTIONAL = ['tailscale', 'cargo', 'python3', 'nvidia-smi', 'docker', 'socat'];
const FEATURES = Object.keys(welcome.FEATURES);
const UFW_LINE = "sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports'";
let tmp, app, home, port, installer;
const at = (...p) => path.join(tmp, ...p);
const stateFile = name => path.join(app, 'state', name);
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const calls = () => { try { return fs.readFileSync(at('calls'), 'utf8').trim().split('\n').filter(Boolean); } catch { return []; } };
const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port: p } = s.address(); s.close(() => resolve(p)); }); });
const script = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.rmSync(file, { force: true }); fs.writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 }); };
const realTool = name => process.env.PATH.split(':').map(d => path.join(d, name)).find(p => fs.existsSync(p));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

const TS = {
  up: { BackendState: 'Running', Self: { Online: true, DNSName: 'box.tail1.ts.net.', TailscaleIPs: ['100.64.0.9', 'fd7a::9'] } },
  down: { BackendState: 'NeedsLogin', Self: { DNSName: '', TailscaleIPs: null } },
};
const PRELOAD = `
const fs = require('fs'), cp = require('child_process');
const { readFileSync } = fs, { spawnSync } = cp;
fs.readFileSync = (p, ...a) => {
  if (p !== '/etc/ufw/ufw.conf') return readFileSync(p, ...a);
  if (!process.env.FAKE_UFW) throw Object.assign(new Error('no ufw'), { code: 'ENOENT' });
  return 'ENABLED=' + process.env.FAKE_UFW + '\\n';
};
if (process.env.FAKE_MAC) {
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  cp.spawnSync = (cmd, ...a) => cmd === '/usr/sbin/lsof' ? { status: 0 } : spawnSync(cmd, ...a);
}
if (process.env.FAKE_CLOCK) { const now = Date.now; let extra = 0; Date.now = () => now() + (extra += 20000); }
`;
const INSTALL = `
echo "install $(basename "$0") $*" >> "$CALLS"
[ -t 0 ] && echo "stdin is a terminal" >> "$CALLS"
[ -s state/settings.json ] && echo "settings already there" >> "$CALLS"
[ -z "$SLOW_INSTALL" ] || { echo $$ > "$SLOW_INSTALL"; sleep 60; }
[ -z "$FAIL_INSTALL" ] || { echo "node is too old"; exit 1; }
[ -z "$NO_SERVER" ] || exit 0
mkdir -p "$HOME/.config/systemd/user"
echo "WorkingDirectory=$PWD" > "$HOME/.config/systemd/user/beast-dash.service"
printf '\\033[1;36m==> linger\\033[0m\\n  run this yourself: sudo loginctl enable-linger me\\n  run this yourself: ${UFW_LINE.replace(/'/g, "'\\''")}\\n'
if ! kill -0 "$(cat "$SERVER_PID" 2>/dev/null)" 2>/dev/null; then
  PATH="$SERVER_PATH" setsid node server.js > "$SERVER_LOG" 2>&1 < /dev/null &
  echo $! > "$SERVER_PID"
fi
`;

function envFor(o = {}) {
  const dirs = [at('tools'), ...(o.has || ['python3', 'cargo', 'socat']).map(n => at('optional', n)), ...(o.ts ? [at('optional', 'tailscale')] : [])];
  return {
    HOME: home, USER: 'me', PATH: dirs.join(':'), LANG: 'C.UTF-8', BD_TEST: '1', BD_SKILLS_HOME: home, XDG_RUNTIME_DIR: at('run'), TMUX_TMPDIR: at('run'), DBUS_SESSION_BUS_ADDRESS: `unix:path=${at('run', 'none')}`,
    CALLS: at('calls'), SERVER_PID: at('server.pid'), SERVER_LOG: at('server.log'), SERVER_PATH: at('tools'), FAKE_TS: JSON.stringify(TS[o.ts] || {}), FAKE_SERVE: o.serve || '{}', FAKE_CARGO: '1.82.0', ...o.env,
  };
}
function run(args, o = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-r', at('preload.js'), o.file || path.join(app, 'bin/welcome.js'), ...args], { cwd: app, env: envFor(o), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, out, err }));
    child.stdin.on('error', () => {}); child.stdin.end(o.input || '');
  });
}
async function json(args, o) { const r = await run(args, o); try { return { code: r.code, ...JSON.parse(r.out) }; } catch { throw new Error(`not JSON: ${r.out}\n${r.err}`); } }
async function answers(o, list) { for (const [k, v] of Object.entries(list)) assert.strictEqual((await json(['set', k, v], o)).ok, true, `${k} ${v}`); }
const fresh = () => { fs.rmSync(stateFile('welcome.json'), { recursive: true, force: true }); fs.rmSync(at('calls'), { force: true }); };
const get = async p => (await fetch(`http://127.0.0.1:${port}${p}`)).json();
const featuresNow = async () => Object.fromEntries((await get('/api/setup')).features.map(f => [f.id, f.on]));
const docJson = heading => JSON.parse(DOC.slice(DOC.indexOf(`### ${heading}`)).match(/```json\n([\s\S]*?)\n```/)[1]);
const tree = dir => fs.readdirSync(dir, { recursive: true }).sort();
const SERVER = { env: { SSH_CONNECTION: '1 2 3 4' } };

test.before(async () => {
  if (LINUX.skip) return;
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-welcome-')));
  app = at('app'); home = at('home');
  fs.cpSync(ROOT, app, { recursive: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  for (const d of ['home', 'run', 'tools', 'optional']) fs.mkdirSync(at(d));
  port = await freePort();
  for (const [file, from] of [['lib/settings.js', 'port: 8787'], ['bin/bd-ask', 'return 8787']]) {
    const src = fs.readFileSync(path.join(app, file), 'utf8');
    assert.strictEqual(src.split(from).length, 2, file);
    fs.writeFileSync(path.join(app, file), src.replace(from, from.replace('8787', port)));
  }
  for (const t of TOOLS) { const p = realTool(t); if (p) fs.symlinkSync(p, at('tools', t)); }
  fs.symlinkSync(process.execPath, at('tools', 'node'));
  for (const t of DANGEROUS) script(at('tools', t), `echo "${t} $*" >> "$CALLS"; exit 0`);
  script(at('tools', 'claude'), 'exit ${FAKE_SIGNED_OUT:-0}');
  for (const t of OPTIONAL) script(at('optional', t, t), 'exit 0');
  script(at('optional', 'tailscale', 'tailscale'), `case "$1 $2" in "status --json") echo "$FAKE_TS";; "serve status") echo "$FAKE_SERVE";; *) echo "tailscale $*" >> "$CALLS";; esac`);
  script(at('optional', 'cargo', 'cargo'), 'echo "cargo $FAKE_CARGO (abc 2024-10-15)"');
  installer = path.join(app, 'install.sh');
  for (const f of ['install.sh', 'install-mac.sh']) script(path.join(app, f), INSTALL);
  script(path.join(app, 'bin/setup-whisper.sh'), 'echo "voice" >> "$CALLS"; [ -z "$SLOW_BUILD" ] || sleep 60; [ -z "$FAIL_BUILD" ] || { echo "no virtual environment"; exit 1; }; mkdir -p whisper/.venv/bin; printf "#!/bin/sh\\n" > whisper/.venv/bin/python; chmod +x whisper/.venv/bin/python; touch whisper/whisper.env');
  script(path.join(app, 'bin/probe-mode.sh'), 'echo "probe $*" >> "$CALLS"; [ -z "$FAIL_BUILD" ] || { echo "no linker"; exit 1; }');
  script(path.join(app, 'bin/recall-build.sh'), 'echo "recall $*" >> "$CALLS"');
  fs.writeFileSync(at('preload.js'), PRELOAD);
});
test.after(async () => {
  if (LINUX.skip) return;
  let pid = 0;
  try { pid = +fs.readFileSync(at('server.pid'), 'utf8'); } catch {}
  if (pid) { try { process.kill(pid, 'SIGKILL'); } catch {} }
  for (let i = 0; pid && alive(pid) && i < 50; i++) await new Promise(r => setTimeout(r, 50));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test('no real system tool, installer or live port can be reached from these tests', LINUX, () => {
  const dirs = envFor({ has: OPTIONAL, ts: 'up' }).PATH.split(':');
  for (const d of dirs) assert.ok(d.startsWith(tmp + '/'), d);
  for (const t of [...DANGEROUS, ...OPTIONAL]) {
    const hit = dirs.map(d => path.join(d, t)).find(p => fs.existsSync(p));
    assert.ok(hit && fs.realpathSync(hit).startsWith(tmp + '/'), `${t} is not a fake`);
  }
  for (const f of ['install.sh', 'install-mac.sh', 'bin/setup-whisper.sh', 'bin/probe-mode.sh', 'bin/recall-build.sh']) assert.match(fs.readFileSync(path.join(app, f), 'utf8'), /\$CALLS/, f);
  assert.notStrictEqual(port, 8787);
  assert.doesNotMatch(fs.readFileSync(path.join(app, 'lib/settings.js'), 'utf8'), /port: 8787/);
  assert.ok(!envFor().DBUS_SESSION_BUS_ADDRESS.includes('/run/user/'));
});

test('the lists are the ones the dashboard and the contract use', LINUX, () => {
  const usual = fs.readFileSync(path.join(ROOT, 'lib/firstrun.js'), 'utf8').match(/const USUAL = \[(.*)\]/)[1];
  assert.strictEqual(welcome.USUAL.map(x => `'${x}'`).join(', '), usual);
  const { FEATURES: known } = require('../lib/setup');
  assert.deepStrictEqual([...FEATURES].sort(), known.map(f => f.id).sort());
  const { DEFAULTS } = require('../lib/settings');
  for (const id of FEATURES) assert.strictEqual(welcome.FEATURES[id].on, DEFAULTS[id], id);
  assert.deepStrictEqual(welcome.SETS, require('../bin/agent-rules').parseSets());
  for (const [id, command] of Object.entries(welcome.COMMANDS)) assert.ok(DOC.includes(`| \`${id}\` | \`${command.replace(/\|/g, '\\|')}\``), id);
});

test('facts reads the machine, has the shape of the contract and changes nothing', LINUX, async () => {
  fs.mkdirSync(path.join(home, 'work')); fs.mkdirSync(path.join(home, 'projects'));
  const before = [tree(app), tree(home)];
  const f = await json(['facts'], { ...SERVER, ts: 'down', has: ['python3', 'cargo', 'docker', 'nvidia-smi'], env: { ...SERVER.env, FAKE_UFW: 'yes' } });
  assert.deepStrictEqual([tree(app), tree(home)], before);
  const { code, ...body } = f, example = docJson('`facts`');
  assert.strictEqual(code, 0);
  assert.deepStrictEqual(Object.keys(body), Object.keys(example));
  for (const k of ['tailscale', 'ufw', 'cargo', 'service', 'defaults', 'welcome']) assert.deepStrictEqual(Object.keys(body[k]), Object.keys(example[k]), k);
  assert.deepStrictEqual([f.os, f.ssh, f.home, f.port, f.docker, f.socat, f.python3, f.nvidia], ['linux', true, home, port, true, false, true, true]);
  assert.deepStrictEqual(f.tailscale, { installed: true, up: false, ip: null, name: null });
  assert.deepStrictEqual([f.ufw, f.cargo, f.folders], [{ installed: true, on: true }, { installed: true, version: '1.82.0', ok: true }, ['~/projects', '~/work']]);
  assert.deepStrictEqual(f.service, { installed: false, running: false, dir: null });
  assert.deepStrictEqual(f.defaults, { where: 'server', tailscale: 'yes', config: 'recommended', devRoot: '~/projects', rules: 'none', voice: 'no', fastparts: 'no', https: 'no' });
  assert.deepStrictEqual(f.offered, Object.keys(f.defaults));
  const own = await json(['facts'], { has: ['cargo'], env: { FAKE_CARGO: '1.81.0' } });
  assert.deepStrictEqual([own.defaults.where, own.defaults.tailscale, own.cargo.ok, own.ufw.on], ['own', 'no', false, false]);
  assert.deepStrictEqual(own.offered, ['where', 'tailscale', 'config', 'devRoot', 'rules']);
  const up = await json(['facts'], { ts: 'up', has: [] });
  assert.deepStrictEqual(up.tailscale, { installed: true, up: true, ip: '100.64.0.9', name: 'box.tail1.ts.net' });
  assert.deepStrictEqual([up.defaults.tailscale, up.offered.includes('tailscale'), up.offered.includes('https')], ['yes', false, true]);
  assert.deepStrictEqual(calls(), []);
});

test('set stores every value of the key table and nothing else', LINUX, async () => {
  fresh();
  const good = { where: ['server', 'own'], tailscale: ['no', 'yes'], config: ['minimal', 'recommended', 'custom'], devRoot: [at('run'), '~/dev'], rules: ['none', 'dashboard', 'dashboard,context,code'], voice: ['yes', 'no'], fastparts: ['yes', 'no'], https: ['yes', 'no'], ...Object.fromEntries(FEATURES.map(id => [`feature.${id}`, ['on', 'off']])) };
  assert.deepStrictEqual(Object.keys(good).sort(), Object.keys(welcome.KEYS).sort());
  const last = {};
  for (const [key, values] of Object.entries(good)) for (const value of values) {
    const r = await json(['set', key, value]);
    assert.deepStrictEqual([r.code, r.ok, r.key, r.value, r.defaults[key]], [0, true, key, value, key.startsWith('feature.') && last.config !== 'custom' ? undefined : value], key);
    last[key] = value;
    assert.deepStrictEqual(read(stateFile('welcome.json')), { version: 1, answers: last, appliedAt: null, pending: [], manual: [], failed: [] });
  }
  assert.strictEqual(fs.statSync(stateFile('welcome.json')).mode & 0o777, 0o600);
  assert.deepStrictEqual(fs.readdirSync(path.join(app, 'state')), ['welcome.json']);
});

test('an unknown command, key or value is refused with exit 2 and stores nothing', LINUX, async () => {
  fresh();
  await answers({}, { where: 'own' });
  const kept = fs.readFileSync(stateFile('welcome.json'), 'utf8');
  const bad = [
    [], ['nope'], ['facts', 'x'], ['facts', '--json'], ['apply', '--force'], ['plain', 'x'], ['report', '--html'], ['report', '--json', 'x'], ['--help'], ['constructor'], ['set'], ['set', 'where'], ['set', 'where', 'own', 'x'],
    ...['port', 'allowedPrefixes', 'allowedHosts', 'publicHost', 'sshHost', 'accounts', 'answers', 'pending', 'appliedAt', '__proto__', 'constructor', 'toString', 'feature', 'feature.', 'feature.__proto__', 'feature.shutdownButton', 'Where', ' where', '../settings', ''].map(k => ['set', k, 'yes']),
    ['set', 'where', ''], ['set', 'where', 'OWN'], ['set', 'where', 'own '], ['set', 'where', 'own\n'], ['set', 'where', 'server;id'], ['set', 'tailscale', 'true'], ['set', 'config', 'all'], ['set', 'feature.plans', 'yes'],
    ['set', 'rules', ''], ['set', 'rules', 'none,code'], ['set', 'rules', 'code,code'], ['set', 'rules', 'code,'], ['set', 'rules', 'prefs'], ['set', 'rules', 'code, context'],
    ['set', 'devRoot', ''], ['set', 'devRoot', 'dev'], ['set', 'devRoot', '~'], ['set', 'devRoot', '~other/dev'], ['set', 'devRoot', '$HOME/dev'], ['set', 'devRoot', '-rf'], ['set', 'devRoot', '/a\nb'], ['set', 'devRoot', '/a\x1b[2J'], ['set', 'devRoot', '/a\u202eb'], ['set', 'devRoot', '/a\u2028b'], ['set', 'devRoot', '/' + 'a'.repeat(1024)],
    ['set', 'devRoot', at('not-there')], ['set', 'devRoot', '~/../not-there'], ['set', 'devRoot', path.join(app, 'server.js')],
  ];
  const results = [];
  for (let i = 0; i < bad.length; i += 6) results.push(...await Promise.all(bad.slice(i, i + 6).map(args => json(args))));
  results.forEach((r, i) => {
    assert.deepStrictEqual([r.code, r.ok, Object.keys(r)], [2, false, ['code', 'ok', 'error']], JSON.stringify(bad[i]));
  });
  assert.strictEqual(fs.readFileSync(stateFile('welcome.json'), 'utf8'), kept);
  assert.deepStrictEqual(fs.readdirSync(path.join(app, 'state')), ['welcome.json']);
  assert.deepStrictEqual(calls(), []);
});

test('links in state/ never lead a write elsewhere, and a damaged file counts as empty', LINUX, async () => {
  fresh();
  const outside = at('outside.txt'); fs.writeFileSync(outside, 'mine');
  fs.symlinkSync(outside, stateFile('welcome.json'));
  await answers({}, { where: 'own' });
  assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'mine');
  assert.strictEqual(fs.lstatSync(stateFile('welcome.json')).isSymbolicLink(), false);
  const away = at('away'); fs.mkdirSync(away);
  fs.renameSync(path.join(app, 'state'), at('state-kept')); fs.symlinkSync(away, path.join(app, 'state'));
  const r = await json(['set', 'where', 'own']);
  assert.deepStrictEqual([r.code, r.ok, fs.readdirSync(away)], [1, false, []]);
  fs.unlinkSync(path.join(app, 'state')); fs.renameSync(at('state-kept'), path.join(app, 'state'));
  for (const text of ['{', 'null', '[]', '"x"', '{"answers":"x","pending":5}']) {
    fs.writeFileSync(stateFile('welcome.json'), text);
    assert.deepStrictEqual((await json(['facts'])).welcome, { version: 1, answers: {}, appliedAt: null, pending: [], manual: [], failed: [] }, text);
  }
  fs.writeFileSync(stateFile('welcome.json'), JSON.stringify({ answers: { where: 'moon', port: 1, devRoot: '/a\nb', voice: 'yes' }, pending: ['rm -rf /', 'https'], manual: ['x'], failed: [{ key: 'port', error: 'x' }, null] }));
  const w = (await json(['facts'])).welcome;
  assert.deepStrictEqual([w.answers, w.pending, w.manual, w.failed], [{ voice: 'yes' }, ['https'], [], []]);
});

test('before the install the report says that nothing is there', LINUX, async () => {
  fresh();
  const r = await json(['report', '--json'], SERVER);
  assert.deepStrictEqual(r.dashboard, { local: null, tailnet: null, tunnel: null });
  assert.deepStrictEqual([r.done, r.pending, r.manual], [[], [], []]);
  assert.match(r.next[0], /Nothing is installed yet/);
  assert.match((await run(['report'], SERVER)).out, /^Your dashboard\n {2}Nothing\.\n\nSet up\n {2}Nothing\.\n\nWaiting for your password\n {2}Nothing\.\n\nStill missing\n/);
});

test('apply says which step failed and leaves the answers', LINUX, async () => {
  fresh();
  await answers({}, { where: 'own' });
  const install = await json(['apply'], { env: { FAIL_INSTALL: '1' } });
  assert.deepStrictEqual([install.code, install.ok, install.step, install.log], [1, false, 'install', ['node is too old']]);
  const wait = await json(['apply'], { env: { NO_SERVER: '1', FAKE_CLOCK: '1' } });
  assert.deepStrictEqual([wait.code, wait.ok, wait.step], [1, false, 'wait']);
  const w = read(stateFile('welcome.json'));
  assert.deepStrictEqual([w.answers, w.appliedAt], [{ where: 'own' }, null]);
  fresh();
  await json(['apply'], { env: { FAIL_INSTALL: '1' } });
  assert.strictEqual(read(stateFile('welcome.json')).appliedAt, null);
});

test('another dashboard on the port, or one named in the environment, never gets the answers', LINUX, async t => {
  fresh();
  const seen = [];
  const other = http.createServer((req, res) => { seen.push(`${req.method} ${req.url}`); res.writeHead(req.method === 'GET' ? 200 : 403, { 'content-type': 'application/json' }); res.end('{"settings":{},"host":{}}'); });
  t.after(() => { other.closeAllConnections(); other.close(); });
  await new Promise(r => other.listen(port, '127.0.0.1', r));
  const r = await json(['apply'], { env: { NO_SERVER: '1', FAKE_CLOCK: '1' } });
  assert.deepStrictEqual([r.ok, r.step], [false, 'wait']);
  assert.ok(seen.length);
  assert.ok(seen.every(x => ['GET /api/state', 'POST /api/pair/require'].includes(x)), seen.join());
  assert.strictEqual((await json(['report', '--json'])).dashboard.local, null);
  assert.strictEqual((await json(['facts'], { env: { BEAST_DASH_PORT: '1' } })).port, port);
});

test('a dashboard that runs from another folder is left alone', LINUX, async () => {
  fresh();
  const unit = path.join(home, '.config/systemd/user/beast-dash.service'), dir = at('other'); fs.mkdirSync(dir);
  fs.mkdirSync(path.dirname(unit), { recursive: true }); fs.writeFileSync(unit, `[Service]\nWorkingDirectory=${dir}\n`);
  const r = await json(['apply']);
  assert.deepStrictEqual([r.ok, r.step, calls().filter(c => c.startsWith('install'))], [false, 'install', []]);
  assert.match(r.error, /already runs from/);
  fs.rmSync(unit);
});

test('apply on a server: installs without sudo, turns on what is recommended and keeps the first-run card', LINUX, async () => {
  fresh();
  const o = { ...SERVER, ts: 'down', env: { ...SERVER.env, FAKE_UFW: 'yes' } };
  await answers(o, { devRoot: '~/my code' });
  const r = await json(['apply'], o);
  const { code, ...body } = r;
  assert.strictEqual(code, 0, JSON.stringify(r));
  assert.deepStrictEqual(Object.keys(body), Object.keys(docJson('`apply`')));
  assert.deepStrictEqual(body, { ok: true, url: `http://127.0.0.1:${port}`, applied: ['devRoot', 'feature.plans', 'feature.autoResume', 'feature.autoRestore'], pending: ['tailscale-up', 'ufw-tailnet'], manual: [], failed: [], runYourself: ['sudo loginctl enable-linger me'] });
  assert.deepStrictEqual(calls().filter(c => !/^(systemctl --user is-active|tmux) /.test(c)), ['install install.sh --no-sudo']);
  const w = read(stateFile('welcome.json'));
  assert.deepStrictEqual(Object.keys(w), Object.keys(docJson('`state/welcome.json`')));
  assert.deepStrictEqual([w.pending, w.answers], [body.pending, { devRoot: '~/my code' }]);
  assert.ok(Date.parse(w.appliedAt));
  const s = await get('/api/state');
  assert.strictEqual(s.settings.devRoot, path.join(home, 'my code'));
  assert.deepStrictEqual(s.host.firstRun, { chat: false, phone: false, suggest: path.join(home, 'my code') });
  const on = await featuresNow();
  assert.deepStrictEqual([on.plans, on.autoResume, on.autoRestore], [true, true, true]);
  assert.strictEqual(fs.existsSync(path.join(home, '.claude/CLAUDE.md')), false);
  for (const k of ['allowedPrefixes', 'allowedHosts', 'accounts']) assert.deepStrictEqual(s.settings[k], [], k);
  assert.deepStrictEqual([s.settings.publicHost, s.settings.sshHost, s.settings.port], ['', '', port]);
});

test('apply twice gives the same result', LINUX, async () => {
  const o = { ...SERVER, ts: 'down', env: { ...SERVER.env, FAKE_UFW: 'yes' } };
  const settings = fs.readFileSync(stateFile('settings.json'), 'utf8');
  const [a, b] = [await json(['apply'], o), await json(['apply'], o)];
  assert.strictEqual(a.ok, true);
  assert.deepStrictEqual(a, b);
  assert.strictEqual(fs.readFileSync(stateFile('settings.json'), 'utf8'), settings);
});

test('a path with shell characters is a folder name and never a command', LINUX, async () => {
  fresh();
  const name = "a $(touch pwned) `touch pwned`; touch pwned & 'q' \"d\" | x";
  await answers({}, { devRoot: `~/${name}`, config: 'minimal' });
  const r = await json(['apply']);
  assert.deepStrictEqual([r.ok, r.applied], [true, ['devRoot']]);
  assert.strictEqual((await get('/api/state')).settings.devRoot, path.join(home, name));
  assert.ok(fs.statSync(path.join(home, name)).isDirectory());
  assert.deepStrictEqual([...tree(app), ...tree(home)].filter(f => path.basename(f) === 'pwned'), []);
});

test('set refuses a code folder for the same reason as the dashboard', LINUX, async () => {
  fresh();
  const folder = async p => (await fetch(`http://127.0.0.1:${port}/api/first-run/folder`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: p }) })).json();
  fs.mkdirSync(home + '-other');
  for (const p of [at('not-there'), '~/../not-there', home + '-not-there', path.join(app, 'server.js'), home, home + '-other', '~/new folder/deep', '~/dev ']) {
    const mine = await json(['set', 'devRoot', p]), theirs = await folder(p);
    assert.deepStrictEqual([mine.ok, mine.error, mine.code], [theirs.ok, theirs.error, theirs.ok ? 0 : 2], p);
  }
});

test('a folder the dashboard refuses stops apply with its reason', LINUX, async () => {
  fresh();
  fs.mkdirSync(at('not-there'));
  await answers({}, { devRoot: at('not-there') });
  fs.rmdirSync(at('not-there'));
  assert.strictEqual((await json(['facts'])).defaults.devRoot, at('not-there'));
  const r = await json(['apply']);
  assert.deepStrictEqual([r.code, r.ok, r.step], [1, false, 'answers']);
  assert.match(r.error, /does not exist/);
  assert.strictEqual(read(stateFile('welcome.json')).appliedAt, null);
});

test('one by one sets each feature on and off, minimal sets none', LINUX, async () => {
  fresh();
  for (const value of ['on', 'off']) {
    await answers({}, { config: 'custom', ...Object.fromEntries(FEATURES.map(id => [`feature.${id}`, value])) });
    const r = await json(['apply']);
    assert.deepStrictEqual(r.applied, ['devRoot', ...FEATURES.map(id => `feature.${id}`)]);
    assert.deepStrictEqual(await featuresNow(), Object.fromEntries(Object.keys(await featuresNow()).map(id => [id, value === 'on'])));
  }
  await answers({}, { config: 'minimal', 'feature.plans': 'on' });
  assert.deepStrictEqual((await json(['apply'])).applied, ['devRoot']);
  assert.strictEqual((await featuresNow()).plans, false);
  await answers({}, { config: 'recommended', where: 'own' });
  assert.deepStrictEqual((await json(['apply'])).applied, ['devRoot', 'feature.plans', 'feature.autoResume']);
  assert.strictEqual((await featuresNow()).autoRestore, false);
});

test('the rules go into CLAUDE.md once, and a file that cannot be written is named', LINUX, async () => {
  fresh();
  const file = path.join(home, '.claude/CLAUDE.md');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'my own rules\n', { mode: 0o444 });
  await answers({}, { rules: 'code,dashboard', config: 'minimal' });
  const refused = await json(['apply']);
  assert.deepStrictEqual([refused.ok, refused.applied, refused.failed.map(f => f.key)], [true, ['devRoot'], ['rules']]);
  assert.match((await json(['report', '--json'])).next[0], /rules are not in/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'my own rules\n');
  fs.chmodSync(file, 0o644);
  for (let i = 0; i < 2; i++) {
    const r = await json(['apply']);
    assert.deepStrictEqual([r.applied, r.failed], [['devRoot', 'rules'], []]);
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.startsWith('my own rules\n'));
    assert.deepStrictEqual(['code', 'agent', 'context'].map(s => text.split(`<!-- beast-dash ${s} rules -->`).length - 1), [1, 1, 0]);
  }
  assert.ok((await json(['report', '--json'])).done.includes('Agent rules in your CLAUDE.md: dashboard, code'));
});

test('voice and the faster parts are built on a yes only, and a failed build is a missing item', LINUX, async () => {
  fresh();
  const builds = () => calls().filter(c => /^(voice|probe|recall)/.test(c));
  await json(['apply']);
  assert.deepStrictEqual(builds(), []);
  await answers({}, { voice: 'yes', fastparts: 'yes' });
  const bad = await json(['apply'], { env: { FAIL_BUILD: '1' } });
  assert.deepStrictEqual([bad.ok, bad.failed], [true, [{ key: 'voice', error: 'no virtual environment' }, { key: 'fastparts', error: 'no linker' }]]);
  const { missing } = await json(['report', '--json']);
  assert.match(missing.find(m => m.id === 'python3').lose, /no virtual environment/);
  assert.match(missing.find(m => m.id === 'cargo').lose, /no linker/);
  const none = await json(['apply'], { has: [] });
  assert.deepStrictEqual(none.failed.map(f => f.error), ['python3 is not installed', 'cargo 1.82 or newer is not installed']);
  fs.rmSync(at('calls'), { force: true });
  const good = await json(['apply']);
  assert.deepStrictEqual([good.applied.slice(-2), good.failed, builds()], [['voice', 'fastparts'], [], ['voice', 'probe build', 'recall']]);
  assert.deepStrictEqual((await json(['apply'])).applied, good.applied);
  assert.strictEqual(builds().filter(c => c === 'voice').length, 1);
  assert.ok(!(await json(['report', '--json'])).missing.some(m => m.id === 'python3'));
  fs.rmSync(path.join(app, 'whisper/.venv'), { recursive: true }); fs.rmSync(path.join(app, 'whisper/whisper.env'));
});

test('a build that takes too long is stopped and named, the install stands', LINUX, async () => {
  fresh();
  const quick = path.join(app, 'bin/welcome-quick.js');
  fs.writeFileSync(quick, fs.readFileSync(path.join(app, 'bin/welcome.js'), 'utf8').replace('CHAT_MS = 540000', 'CHAT_MS = 0').replace('BUILD_MIN_MS = 30000', 'BUILD_MIN_MS = 200'));
  await answers({}, { voice: 'yes' });
  const r = await json(['apply'], { file: quick, env: { SLOW_BUILD: '1' } });
  fs.rmSync(quick);
  assert.deepStrictEqual([r.ok, r.failed], [true, [{ key: 'voice', error: 'it took too long; run bin/setup-whisper.sh yourself' }]]);
});

const applying = env => {
  const child = spawn(process.execPath, ['-r', at('preload.js'), 'bin/welcome.js', 'apply'], { cwd: app, env: envFor({ env }), stdio: 'ignore' });
  return { child, ended: new Promise(r => child.on('close', r)) };
};
const until = async ok => { for (let i = 0; i < 100 && !ok(); i++) await new Promise(r => setTimeout(r, 50)); assert.ok(ok()); };

test('an apply that is stopped during a build has recorded the install and its steps', LINUX, async () => {
  fresh();
  await answers({}, { voice: 'yes', tailscale: 'yes' });
  const { child, ended } = applying({ SLOW_BUILD: '1' });
  await until(() => calls().includes('voice'));
  child.kill('SIGHUP');
  assert.strictEqual(await ended, 129);
  const w = read(stateFile('welcome.json'));
  assert.ok(Date.parse(w.appliedAt));
  assert.deepStrictEqual([w.pending, w.failed], [['tailscale-install', 'tailscale-up'], []]);
});

test('stopping apply stops the installer with it', LINUX, async () => {
  fresh();
  const pidFile = at('slow.pid');
  const { child, ended } = applying({ SLOW_INSTALL: pidFile });
  await until(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim());
  child.kill('SIGTERM');
  assert.strictEqual(await ended, 143);
  await until(() => !alive(+fs.readFileSync(pidFile, 'utf8')));
});

test('Tailscale, ufw and HTTPS become steps only when they are wanted and not done', LINUX, async () => {
  fresh();
  const pending = async (o, list) => { fresh(); await answers(o, list); const r = await json(['apply'], o); return [r.pending, r.manual, r.runYourself.includes(UFW_LINE)]; };
  const ufw = { FAKE_UFW: 'yes' };
  assert.deepStrictEqual(await pending({ env: ufw }, { tailscale: 'yes', https: 'yes' }), [['tailscale-install', 'tailscale-up', 'ufw-tailnet', 'https'], [], false]);
  assert.deepStrictEqual(await pending({ env: ufw }, { tailscale: 'no', https: 'yes' }), [[], [], true]);
  assert.deepStrictEqual(await pending({ ts: 'up', env: ufw }, { tailscale: 'no', https: 'yes' }), [['ufw-tailnet', 'https'], [], false]);
  const serve = JSON.stringify({ Web: { 'box.tail1.ts.net:443': { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } });
  assert.deepStrictEqual(await pending({ ts: 'up', serve }, { https: 'yes' }), [[], [], true]);
  await pending({ ts: 'down', env: ufw }, { tailscale: 'yes', https: 'yes' });
  assert.deepStrictEqual((await json(['report', '--json'], { ts: 'down', env: ufw })).pending.map(p => p.id), ['tailscale-up', 'ufw-tailnet', 'https']);
  const after = await json(['report', '--json'], { ts: 'up', serve, env: ufw });
  assert.deepStrictEqual(after.pending, [{ id: 'ufw-tailnet', command: UFW_LINE }]);
  assert.strictEqual(after.dashboard.tailnet, 'https://box.tail1.ts.net/');
  fs.writeFileSync(stateFile('welcome-ufw-done'), '');
  try {
    assert.deepStrictEqual((await json(['report', '--json'], { ts: 'up', serve, env: ufw })).pending, []);
    assert.deepStrictEqual(await pending({ ts: 'up', serve, env: ufw }, { https: 'yes' }), [[], [], false]);
  } finally { fs.rmSync(stateFile('welcome-ufw-done')); }
});

test('the report for each kind of machine', LINUX, async () => {
  fresh();
  const report = async o => { const r = await json(['report', '--json'], o), t = await run(['report'], o); assert.strictEqual(t.code, 0); assert.doesNotMatch(t.out + JSON.stringify(r), /allowedPrefixes|undefined|\[object/); return { r, text: t.out, ids: r.missing.map(m => m.id) }; };
  const here = `http://127.0.0.1:${port}`;
  await json(['apply']);
  const own = await report({});
  assert.deepStrictEqual(Object.keys(own.r).slice(1), ['ok', 'dashboard', 'done', 'pending', 'missing', 'manual', 'next']);
  assert.deepStrictEqual(own.r.dashboard, { local: here, tailnet: null, tunnel: null });
  assert.deepStrictEqual(own.text.split('\n').filter(l => /^\S/.test(l)), ['Your dashboard', 'Set up', 'Waiting for your password', 'Still missing', 'Next']);
  assert.deepStrictEqual(own.ids, ['tailscale', 'https', 'docker', 'python3', 'cargo', 'phone', 'sleep']);
  assert.match(own.r.next[0], /sign-in, projects, first chat and phone/);
  const up = await report({ ...SERVER, ts: 'up' });
  assert.deepStrictEqual(up.r.dashboard, { local: here, tailnet: `http://100.64.0.9:${port}`, tunnel: null });
  assert.ok(!up.ids.includes('tailscale'));
  const down = await report({ ...SERVER, ts: 'down' });
  assert.deepStrictEqual(down.r.dashboard, { local: here, tailnet: null, tunnel: `ssh -L ${port}:localhost:${port} ${os.userInfo().username}@<this server>` });
  assert.match(down.r.missing[0].lose, /installed but not connected/);
  const none = await report(SERVER);
  assert.match(none.text, /ssh -L \d+:localhost:\d+ \S+@<this server>/);
  assert.doesNotMatch(none.r.missing[0].lose, /not connected/);
  const bare = await report({ has: [], env: { FAKE_SIGNED_OUT: '1' } });
  for (const id of ['python3', 'cargo', 'socat', 'signin']) assert.ok(bare.ids.includes(id), id);
  assert.match(bare.r.missing.find(m => m.id === 'python3').add, /python3/);
  assert.match(bare.r.missing.find(m => m.id === 'cargo').add, /rustup/);
  fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true }); fs.renameSync(at('tools/claude'), path.join(home, '.local/bin/claude'));
  assert.ok((await report({})).ids.includes('path'));
  fs.writeFileSync(path.join(home, '.profile'), 'PATH="$HOME/.local/bin:$PATH"\n');
  assert.ok(!(await report({})).ids.includes('path'));
  fs.renameSync(path.join(home, '.local/bin/claude'), at('tools/claude'));
});

test('on a Mac Tailscale is a manual step from the App Store, never a pending one', LINUX, async () => {
  fresh();
  const mac = { env: { FAKE_MAC: '1' } };
  const plist = path.join(home, 'Library/LaunchAgents/com.beastdash.dash.plist');
  fs.mkdirSync(path.dirname(plist), { recursive: true }); fs.writeFileSync(plist, `<key>WorkingDirectory</key><string>${app}</string>`);
  await answers(mac, { tailscale: 'yes', https: 'yes' });
  const r = await json(['apply'], mac);
  assert.deepStrictEqual([r.ok, r.pending, r.manual], [true, [], ['tailscale-app', 'https']]);
  assert.ok(calls().includes('install install-mac.sh '));
  assert.deepStrictEqual(read(stateFile('welcome.json')).manual, r.manual);
  const before = await json(['report', '--json'], mac);
  assert.deepStrictEqual([before.pending, before.manual.map(m => m.id)], [[], ['tailscale-app', 'https']]);
  assert.match(before.manual[0].text, /App Store.*sign in/);
  assert.match((await run(['report'], mac)).out, /\nNext\n {2}Install Tailscale from the App Store/);
  assert.doesNotMatch(JSON.stringify(before), /tailscale\.com\/install\.sh|sudo tailscale/);
  const after = await json(['report', '--json'], { ...mac, ts: 'up' });
  assert.deepStrictEqual(after.manual.map(m => m.id), ['https']);
  assert.deepStrictEqual((await json(['apply'], { ...mac, ts: 'up' })).pending, ['https']);
});

test('plain asks the same questions, stores the same keys and installs', LINUX, async () => {
  fresh();
  const input = ['server', '', 'perhaps', 'minimal', 'dev', '/not-there/code', '~/plain', 'y', 'context', 'n', 'n', 'n', 'y', ''].join('\n');
  const r = await run(['plain'], { ...SERVER, input });
  assert.strictEqual(r.code, 0, r.out + r.err);
  for (const q of ['Is this a server you reach from other devices, or the computer you sit at?', 'Do you want Tailscale, so your phone and laptop can reach the dashboard?', 'Which setup: minimal, recommended, or one by one?', 'Where is your code?', 'Add the agent rules to your CLAUDE.md?']) { assert.ok(r.out.includes(q), q); assert.ok(DOC.includes(q), q); }
  assert.match(r.out, /\/not-there\/code does not exist, and a new folder is only made inside your home folder\./);
  const w = read(stateFile('welcome.json'));
  assert.deepStrictEqual(w.answers, { where: 'server', tailscale: 'yes', config: 'minimal', devRoot: '~/plain', rules: 'context', voice: 'no', fastparts: 'no', https: 'no' });
  assert.deepStrictEqual(w.pending, ['tailscale-install', 'tailscale-up']);
  assert.match(r.out, /Run this yourself: sudo loginctl enable-linger me/);
  assert.match(r.out, /Your dashboard\n {2}On this machine/);
});

test('a Claude Code settings file that is not JSON is named on screen and in the report, and stays as it was', LINUX, async () => {
  fresh();
  const file = path.join(home, '.claude/settings.json');
  const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{ "token": secret-value');
  const plain = await run(['plain'], { ...SERVER, input: ['server', 'n', 'minimal', '~/plain', 'n', 'n', 'n', 'y', ''].join('\n') });
  assert.strictEqual(plain.code, 0, plain.out + plain.err);
  const line = `  hooks: the dashboard does not learn the state of your chats. ~/.claude/settings.json could not be read (not valid JSON) and was left untouched. To add it: fix the file, then run: node ${path.join(app, 'bin/install-hooks.js')}`;
  assert.ok(plain.out.split('\n').includes(line), plain.out);
  const hooks = async () => (await json(['report', '--json'], SERVER)).missing.filter(m => m.id === 'hooks');
  assert.strictEqual((await hooks()).length, 1);
  assert.doesNotMatch(plain.out, /secret-value/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ "token": secret-value');
  fs.writeFileSync(file, '{}');
  assert.deepStrictEqual(await hooks(), []);
  if (before) fs.writeFileSync(file, before); else fs.rmSync(file);
});

test('plain installs nothing when the answers stop or the last one is no', LINUX, async () => {
  for (const input of ['server\n', `${'\n'.repeat(7)}n\n`]) {
    fresh();
    const r = await run(['plain'], { input });
    assert.deepStrictEqual([r.code, calls().filter(c => c.startsWith('install'))], [1, []], r.out + r.err);
    assert.match(r.out + r.err, /othing was installed/);
  }
});

test('after the first-run card is finished the chosen folder stays and apply still works', LINUX, async () => {
  fresh();
  const { settings } = await get('/api/state');
  await fetch(`http://127.0.0.1:${port}/api/first-run/finish`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  await answers({}, { devRoot: '~/later' });
  const r = await json(['apply']);
  assert.deepStrictEqual([r.ok, r.applied.includes('devRoot'), (await get('/api/state')).settings.devRoot], [true, false, settings.devRoot]);
  assert.ok(!calls().some(c => /^(sudo|loginctl|ufw|curl|tailscale) /.test(c)), calls().join('\n'));
});
