#!/usr/bin/env node
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFile, spawn } = require('child_process');
const { dashPort, call } = require('./bd-ask');
const { unreadable } = require('./install-hooks');

const ROOT = fs.realpathSync(path.join(__dirname, '..'));
const STATE = path.join(ROOT, 'state');
const FILE = path.join(STATE, 'welcome.json');
const UFW_DONE = path.join(STATE, 'welcome-ufw-done');
const HOME = os.homedir();
const USER = os.userInfo().username;
const MAC = process.platform === 'darwin';
const INSTALLER = MAC ? ['install-mac.sh', []] : ['install.sh', ['--no-sudo']];

const USUAL = ['dev', 'projects', 'Projects', 'code', 'Code', 'src', 'repos', 'work', 'Developer'];
const SETS = ['dashboard', 'context', 'code'];
const FEATURES = {
  plans: { on: false, label: 'Plans for work with several steps' },
  autoResume: { on: false, label: 'Chats continue after a usage limit' },
  autoRestore: { on: false, label: 'Chats come back after a reboot' },
  pastedGuard: { on: true, label: 'Claude does not search your uploads of other projects' },
  claudeAutoUpdate: { on: true, label: 'Claude Code updates itself' },
  chatAutoUpgrade: { on: true, label: 'Open chats move to a new Claude Code' },
};
const COMMANDS = {
  'tailscale-install': 'curl -fsSL https://tailscale.com/install.sh | sh',
  'tailscale-up': 'sudo tailscale up --qr --timeout 300s',
  'ufw-tailnet': "sudo ufw allow in on tailscale0 comment 'tailnet: beast-dash + dev ports'",
  https: 'bin/enable-https.sh',
};
const HTTPS_ADMIN = 'turn on HTTPS Certificates at https://login.tailscale.com/admin/dns, then run bin/enable-https.sh';
const MANUAL = {
  'tailscale-app': f => (f.tailscale.installed ? 'Open Tailscale and sign in.' : 'Install Tailscale from the App Store, open it and sign in. The dashboard needs the tailscale command: check that it works in a terminal.'),
  https: () => `When Tailscale is connected, ${HTTPS_ADMIN}.`,
};

const VALUE_MAX = 1024;
const WAIT_MS = 60000;
const CHAT_MS = 540000;
const BUILD_MIN_MS = 30000;
const LOG_LINES = 20;
const USAGE = 'use facts, set <key> <value>, apply, report [--json] or plain';

const oneOf = (...list) => ({ ok: v => list.includes(v), hint: list.join(' or ') });
const isRules = v => v === 'none' || (sets => sets.every(s => SETS.includes(s)) && new Set(sets).size === sets.length)(v.split(','));
const isPath = v => v.length <= VALUE_MAX && (v.startsWith('/') || v.startsWith('~/')) && !/[\p{C}\p{Zl}\p{Zp}]/u.test(v);
const KEYS = {
  where: oneOf('server', 'own'),
  tailscale: oneOf('yes', 'no'),
  config: oneOf('minimal', 'recommended', 'custom'),
  devRoot: { ok: isPath, hint: 'a whole path, like ~/dev' },
  rules: { ok: isRules, hint: `none, or a comma list of ${SETS.join(', ')}` },
  voice: oneOf('yes', 'no'),
  fastparts: oneOf('yes', 'no'),
  https: oneOf('yes', 'no'),
  ...Object.fromEntries(Object.keys(FEATURES).map(id => [`feature.${id}`, oneOf('on', 'off')])),
};
const valid = (key, value) => Object.hasOwn(KEYS, key) && typeof value === 'string' && KEYS[key].ok(value);

const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const folderError = value => {
  const p = value.trim(), dir = path.resolve(p.startsWith('~/') ? path.join(HOME, p.slice(2)) : p);
  if (isDir(dir)) return null;
  if (fs.existsSync(dir)) return `${p} is a file, not a folder`;
  return dir.startsWith(HOME + '/') ? null : `${p} does not exist, and a new folder is only made inside your home folder`;
};
const isProgram = p => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };
const text = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const real = p => { try { return fs.realpathSync(p); } catch { return p; } };
const which = name => (process.env.PATH || '').split(path.delimiter).filter(d => path.isAbsolute(d)).map(d => path.join(d, name)).find(isProgram) || null;
const local = (name, ...dir) => which(name) || [path.join(HOME, ...dir, name)].find(isProgram) || null;
const short = p => (p === HOME || p.startsWith(HOME + '/') ? '~' + p.slice(HOME.length) : p);
const clean = s => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[^\P{C}\n]/gu, ' ');
const lastLines = (s, n) => clean(s).split('\n').map(l => l.trimEnd()).filter(Boolean).slice(-n);

function look(program, args) {
  return new Promise(resolve => {
    if (!program) { resolve({ ok: false, out: '' }); return; }
    execFile(program, args, { cwd: ROOT, timeout: 5000 }, (err, stdout) => resolve({ ok: !err, out: stdout || '' })).stdin.end();
  });
}
async function lookJson(program, args) {
  try { return JSON.parse((await look(program, args)).out) || {}; } catch { return {}; }
}

function load() {
  const empty = { version: 1, answers: {}, appliedAt: null, pending: [], manual: [], failed: [] };
  let w;
  try { w = fs.lstatSync(FILE).isFile() && JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return empty; }
  if (!w || typeof w !== 'object') return empty;
  const list = v => (Array.isArray(v) ? v : []);
  return {
    version: 1,
    answers: Object.fromEntries(Object.entries(w.answers || {}).filter(([k, v]) => valid(k, v))),
    appliedAt: typeof w.appliedAt === 'string' ? w.appliedAt : null,
    pending: Object.keys(COMMANDS).filter(id => list(w.pending).includes(id)),
    manual: Object.keys(MANUAL).filter(id => list(w.manual).includes(id)),
    failed: list(w.failed).filter(x => x && Object.hasOwn(KEYS, x.key) && typeof x.error === 'string').map(({ key, error }) => ({ key, error })),
  };
}

function save(w) {
  fs.mkdirSync(STATE, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(STATE).isDirectory()) throw new Error('state/ is a link, not a folder: nothing was saved');
  const tmp = `${FILE}.tmp-${process.pid}`;
  fs.rmSync(tmp, { force: true });
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try { fs.writeSync(fd, JSON.stringify(w, null, 2) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try { fs.renameSync(tmp, FILE); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

async function tailscale() {
  const program = which('tailscale');
  const s = await lookJson(program, ['status', '--json']);
  const self = s.Self || {};
  const ip = (self.TailscaleIPs || []).find(x => /^[\d.]+$/.test(x)) || null;
  const up = s.BackendState === 'Running' && !!ip;
  return { installed: !!program, up, ip: up ? ip : null, name: up && self.DNSName ? self.DNSName.replace(/\.$/, '') : null };
}

async function service() {
  const file = MAC ? 'Library/LaunchAgents/com.beastdash.dash.plist' : '.config/systemd/user/beast-dash.service';
  const unit = text(path.join(HOME, file));
  const dir = unit.match(MAC ? /<key>WorkingDirectory<\/key>\s*<string>(.*?)<\/string>/ : /^WorkingDirectory=(.+)$/m);
  const running = !!unit && (await (MAC ? look(which('launchctl'), ['print', `gui/${process.getuid()}/com.beastdash.dash`]) : look(which('systemctl'), ['--user', 'is-active', '--quiet', 'beast-dash']))).ok;
  return { installed: !!unit, running, dir: dir ? dir[1] : null };
}

async function cargo() {
  const program = local('cargo', '.cargo', 'bin');
  const [, version = null] = (await look(program, ['--version'])).out.match(/^cargo (\d+\.\d+\.\d+)/) || [];
  const [major, minor] = (version || '0.0').split('.').map(Number);
  return { installed: !!program, version, ok: major > 1 || (major === 1 && minor >= 82) };
}

function folders() {
  const seen = new Set();
  return USUAL.filter(d => {
    if (!isDir(path.join(HOME, d))) return false;
    const { dev, ino } = fs.statSync(path.join(HOME, d));
    return !seen.has(`${dev}:${ino}`) && seen.add(`${dev}:${ino}`);
  }).map(d => `~/${d}`);
}

function choices(f, a) {
  const where = a.where || (f.ssh ? 'server' : 'own');
  const config = a.config || 'recommended';
  return {
    where,
    tailscale: f.tailscale.up ? 'yes' : a.tailscale || (where === 'server' ? 'yes' : 'no'),
    config,
    devRoot: a.devRoot || f.folders[0] || '~/dev',
    rules: a.rules || 'none',
    voice: a.voice || 'no',
    fastparts: a.fastparts || 'no',
    https: a.https || 'no',
    ...(config === 'custom' ? Object.fromEntries(Object.entries(FEATURES).map(([id, x]) => [`feature.${id}`, a[`feature.${id}`] || (x.on ? 'on' : 'off')])) : {}),
  };
}

function offered(f, c) {
  const skip = { tailscale: f.tailscale.up, voice: !f.python3, fastparts: !f.cargo.ok, https: c.tailscale !== 'yes' };
  return Object.keys(c).filter(key => !skip[key]);
}

async function facts() {
  const ufw = text('/etc/ufw/ufw.conf');
  const [ts, unit, rust, gpu] = await Promise.all([tailscale(), service(), cargo(), look(which('nvidia-smi'), ['-L'])]);
  const f = {
    ok: true,
    os: MAC ? 'macos' : 'linux',
    ssh: !!process.env.SSH_CONNECTION,
    user: USER,
    home: HOME,
    port: dashPort({}),
    tailscale: ts,
    ufw: { installed: !!ufw, on: /^ENABLED=yes\s*$/m.test(ufw) },
    docker: !!which('docker'),
    socat: !!which('socat'),
    cargo: rust,
    python3: !!which('python3'),
    nvidia: gpu.ok,
    folders: folders(),
    service: unit,
  };
  const welcome = load();
  const defaults = choices(f, welcome.answers);
  return { ...f, defaults, offered: offered(f, defaults), welcome };
}

async function set(key, value) {
  if (!Object.hasOwn(KEYS, key)) return { code: 2, body: { ok: false, error: `unknown key; the keys are ${Object.keys(KEYS).join(', ')}` } };
  if (!valid(key, value)) return { code: 2, body: { ok: false, error: `${key} takes ${KEYS[key].hint}` } };
  const error = key === 'devRoot' && folderError(value);
  if (error) return { code: 2, body: { ok: false, error } };
  const w = load();
  save({ ...w, answers: { ...w.answers, [key]: value } });
  const f = await facts();
  return { code: 0, body: { ok: true, key, value, defaults: f.defaults, offered: f.offered } };
}

function runScript(file, args, limit) {
  return new Promise(resolve => {
    const child = spawn(path.join(ROOT, file), args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '', late = false;
    const kill = signal => { try { process.kill(-child.pid, signal); } catch {} };
    const stops = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
    const handlers = Object.entries(stops).map(([signal, code]) => [signal, () => { kill('SIGTERM'); process.exit(code); }]);
    const timer = limit && setTimeout(() => { late = true; kill('SIGKILL'); }, limit);
    const end = (code, error) => {
      clearTimeout(timer);
      for (const [signal, stop] of handlers) process.off(signal, stop);
      resolve({ ok: code === 0, out, error: late ? `it took too long; run ${file} yourself` : error || lastLines(out, 1)[0] || `${file} stopped with exit code ${code}`, code });
    };
    for (const [signal, stop] of handlers) process.on(signal, stop);
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', d => { out += d; });
    child.on('error', e => end(1, `${file} did not start (${e.code})`));
    child.on('close', code => end(code));
  });
}

async function ourState(port) {
  const ask = (...request) => call(port, ...request, 5000).catch(() => ({}));
  const state = await ask('GET', '/api/state', undefined);
  if (state.status !== 200) return null;
  const known = await ask('POST', '/api/pair/require', {});
  return known.status === 400 ? state.body : null;
}

async function waitForDashboard(port) {
  for (const until = Date.now() + WAIT_MS; Date.now() < until;) {
    if (await ourState(port)) return true;
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
}

function features(c) {
  if (c.config === 'custom') return Object.keys(FEATURES).map(id => [id, c[`feature.${id}`]]);
  return c.config === 'recommended' ? ['plans', 'autoResume', ...(c.where === 'server' ? ['autoRestore'] : [])].map(id => [id, 'on']) : [];
}

const missingRules = (sets, rules) => sets.filter(s => !rules.length || rules.some(r => r.sets?.[s] !== 'current'));

async function answer(port, c) {
  const applied = [], failed = [];
  const post = async (route, body, also) => {
    const r = await call(port, 'POST', route, body, 30000);
    if (r.status !== 200 && r.status !== also) throw new Error(r.body.error || `the dashboard answered ${r.status}`);
    return r;
  };
  if ((await post('/api/first-run/folder', { path: c.devRoot }, 409)).status === 200) applied.push('devRoot');
  for (const [id, value] of features(c)) {
    await post('/api/setup/apply', { action: `feature:${id}:${value}` });
    applied.push(`feature.${id}`);
  }
  const sets = c.rules === 'none' ? [] : c.rules.split(',');
  const log = [];
  let rules = [];
  for (const s of sets) {
    const { body } = await post('/api/setup/apply', { action: `rules:${s}:install` });
    rules = body.rules;
    log.push(...body.log);
  }
  const left = sets.length ? missingRules(sets, rules) : [];
  if (left.length) failed.push({ key: 'rules', error: clean(`${left.join(', ')}: ${log.join('; ') || 'no Claude Code folder yet'}`) });
  else if (sets.length) applied.push('rules');
  return { applied, failed };
}

async function servedUrl(port) {
  const web = (await lookJson(which('tailscale'), ['serve', 'status', '--json'])).Web || {};
  const hit = Object.entries(web).find(([, site]) => site?.Handlers?.['/']?.Proxy === `http://127.0.0.1:${port}`);
  return hit ? `https://${hit[0].replace(/:443$/, '')}/` : null;
}

function steps(f, c, served) {
  const { installed, up } = f.tailscale;
  const wanted = c.tailscale === 'yes', https = wanted && c.https === 'yes' && !served;
  const pending = { 'tailscale-install': wanted && !MAC && !installed, 'tailscale-up': wanted && !MAC && !up, 'ufw-tailnet': wanted && f.ufw.on && !fs.existsSync(UFW_DONE), https: https && (up || !MAC) };
  const manual = { 'tailscale-app': wanted && MAC && !up, https: https && MAC && !up };
  const ids = o => Object.keys(o).filter(id => o[id]);
  return { pending: ids(pending), manual: ids(manual) };
}

const hasVoice = () => isProgram(path.join(ROOT, 'whisper/.venv/bin/python')) && fs.existsSync(path.join(ROOT, 'whisper/whisper.env'));
const hasFastparts = () => ['probe/target/release/beast-probe', 'recall/target/release/beast-recall'].every(p => isProgram(path.join(ROOT, p)));

async function build(f, c, limit) {
  const jobs = [
    { key: 'voice', can: f.python3, needs: 'python3 is not installed', done: hasVoice(), scripts: [['bin/setup-whisper.sh', []]] },
    { key: 'fastparts', can: f.cargo.ok, needs: 'cargo 1.82 or newer is not installed', scripts: [['bin/probe-mode.sh', ['build']], ['bin/recall-build.sh', []]] },
  ];
  const applied = [], failed = [];
  for (const job of jobs.filter(j => c[j.key] === 'yes')) {
    let error = job.can || job.done ? null : job.needs;
    for (const [file, args] of error || job.done ? [] : job.scripts) {
      const r = await runScript(file, args, limit && limit());
      if (!r.ok) { error = r.error; break; }
    }
    if (error) failed.push({ key: job.key, error }); else applied.push(job.key);
  }
  return { applied, failed };
}

async function apply({ limited = true } = {}) {
  const started = Date.now();
  const fail = (step, error, log = []) => ({ code: 1, body: { ok: false, error, step, log } });
  const before = await facts();
  const { dir } = before.service;
  if (dir && isDir(dir) && real(dir) !== ROOT) return fail('install', `The dashboard already runs from ${dir}. Update it in that folder.`);
  const [installer, args] = INSTALLER;
  save(load());
  const install = await runScript(installer, args);
  const log = lastLines(install.out, LOG_LINES);
  if (!install.ok) return fail('install', `./${installer} did not finish: ${install.error}`, log);
  const port = dashPort({});
  if (!await waitForDashboard(port)) return fail('wait', `This dashboard did not answer on port ${port} in ${WAIT_MS / 1000} seconds.`, log);
  const f = await facts(), c = f.defaults;
  let answered;
  try { answered = await answer(port, c); } catch (e) { return fail('answers', e.message, log); }
  const { pending, manual } = steps(f, c, await servedUrl(port));
  save({ ...load(), appliedAt: new Date().toISOString(), pending, manual, failed: answered.failed });
  const built = await build(f, c, limited && (() => Math.max(BUILD_MIN_MS, started + CHAT_MS - Date.now())));
  const applied = [...answered.applied, ...built.applied], failed = [...answered.failed, ...built.failed];
  save({ ...load(), failed });
  const covered = [...pending, ...(fs.existsSync(UFW_DONE) ? ['ufw-tailnet'] : [])].map(id => COMMANDS[id]);
  const runYourself = [...clean(install.out).matchAll(/^\s*run this yourself: (.+)$/gm)].map(m => m[1].trim()).filter(cmd => !covered.includes(cmd));
  return { code: 0, body: { ok: true, url: `http://127.0.0.1:${port}`, applied, pending, manual, failed, runYourself } };
}

function claudeOnPath() {
  if (!isProgram(path.join(HOME, '.local/bin/claude'))) return true;
  const found = which('claude');
  if (found && path.dirname(found) !== path.join(HOME, '.local/bin')) return true;
  return ['.profile', '.bash_profile', '.bash_login', '.bashrc', '.zshenv', '.zprofile', '.zshrc', '.config/fish/config.fish', '.config/fish/fish_variables'].some(p => text(path.join(HOME, p)).includes('.local/bin'));
}

function missing(f, c, m) {
  const error = key => { const x = f.welcome.failed.find(e => e.key === key); return x ? ` (the setup failed: ${x.error})` : ''; };
  const ts = f.tailscale;
  const connect = MAC ? MANUAL['tailscale-app'](f) : ts.installed ? 'sudo tailscale up' : 'curl -fsSL https://tailscale.com/install.sh | sh, then sudo tailscale up';
  const pack = name => (MAC ? `brew install ${name}` : `install the ${name} package`);
  const hooksBin = path.join(ROOT, 'bin/install-hooks.js');
  const rows = [
    ['hooks', f.service.installed && m.unreadable.length, `the dashboard does not learn the state of your chats. ${m.unreadable.map(x => `${short(x.file)} could not be read (${x.error}) and was left untouched`).join('. ')}`, `fix the file, then run: node ${/\s/.test(hooksBin) ? `"${hooksBin}"` : short(hooksBin)}`],
    ['tailscale', !ts.up, ts.installed ? 'no phone: Tailscale is installed but not connected' : 'no phone, and no other device without an SSH tunnel', connect],
    ['https', !m.served, 'no push notifications', `${ts.up ? '' : 'connect Tailscale first; '}${HTTPS_ADMIN}`],
    ['socat', !f.socat, 'dev servers are not reachable from other devices', pack('socat')],
    ['docker', !f.docker, 'no container list', 'install Docker: https://docs.docker.com/get-docker/'],
    ['python3', !hasVoice(), `no voice input on this machine${error('voice')}`, `${f.python3 ? '' : `${pack('python3')}, then `}bin/setup-whisper.sh`],
    ['cargo', !hasFastparts(), `a slower process list and search${error('fastparts')}`, `${f.cargo.ok ? '' : 'install Rust 1.82 or newer from https://rustup.rs, then '}bin/probe-mode.sh build and bin/recall-build.sh, and restart the dashboard`],
    ['path', !claudeOnPath(), 'claude is not found in new terminals', 'add this to your shell profile: export PATH="$HOME/.local/bin:$PATH"'],
    ['signin', !m.signedIn, 'no chats until you sign in to Claude', 'the first screen of the dashboard, or claude auth login'],
    ['phone', !m.phone, 'the dashboard is not on your phone yet', 'the phone step and device pairing, both in the dashboard'],
    ['sleep', c.where === 'own' && !m.sleep, 'no Sleep button', `a sudoers line, see ${MAC ? 'docs/guide/macos.md' : 'docs/guide/configuration.md'}`],
  ];
  return rows.filter(r => r[1]).map(([id, , lose, add]) => ({ id, lose, add }));
}

function done(f, state, setup, m) {
  if (!state) return [];
  const on = (setup.features || []).filter(x => x.on && Object.hasOwn(FEATURES, x.id)).map(x => FEATURES[x.id].label);
  const sets = SETS.filter(s => !missingRules([s], setup.rules || []).length);
  return [
    `The dashboard, in ${short(ROOT)}`,
    `Projects folder: ${short(state.settings.devRoot)}`,
    ...on,
    sets.length && `Agent rules in your CLAUDE.md: ${sets.join(', ')}`,
    f.tailscale.up && 'Tailscale is connected',
    m.served && 'HTTPS on your tailnet',
    hasVoice() && 'Voice input on this machine',
    hasFastparts() && 'The faster process list and search',
  ].filter(Boolean);
}

function next(f, state) {
  const rules = f.welcome.failed.find(x => x.key === 'rules');
  const notes = rules ? [`The agent rules are not in: ${rules.error}. Try again in the dashboard's settings.`] : [];
  if (state) return [...notes, `Open the link.${state.host.firstRun ? ' The dashboard goes through sign-in, projects, first chat and phone.' : ''}`];
  if (!f.service.installed) return ['Nothing is installed yet. Run the install command again; your answers are kept.'];
  return [`The dashboard does not answer on port ${f.port}. ${MAC ? 'Its log is ~/Library/Logs/beast-dash/dash.log' : 'Its log: journalctl --user -u beast-dash -n 50'}`];
}

async function report() {
  const f = await facts(), c = f.defaults, { port } = f;
  const [state, served, auth] = await Promise.all([ourState(port), servedUrl(port), look(local('claude', '.local', 'bin'), ['auth', 'status'])]);
  const setup = state ? (await call(port, 'GET', '/api/setup', undefined, 10000).catch(() => ({ body: {} }))).body : {};
  const first = state && state.host.firstRun;
  const m = { served, signedIn: auth.ok, phone: !!state && (!first || first.phone), sleep: !!state && state.settings.sleepButton, unreadable: unreadable(HOME, state ? state.settings : {}) };
  const still = steps(f, { ...c, tailscale: 'yes', https: 'yes' }, served);
  const manual = f.welcome.manual.filter(id => (id === 'https' ? !served : still.manual.includes(id)));
  return {
    ok: true,
    dashboard: {
      local: state ? `http://127.0.0.1:${port}` : null,
      tailnet: state && f.tailscale.up ? served || `http://${f.tailscale.ip}:${port}` : null,
      tunnel: state && !f.tailscale.up && c.where === 'server' ? `ssh -L ${port}:localhost:${port} ${USER}@<this server>` : null,
    },
    done: done(f, state, setup, m),
    pending: f.welcome.pending.filter(id => still.pending.includes(id)).map(id => ({ id, command: COMMANDS[id] })),
    missing: missing(f, c, m),
    manual: manual.map(id => ({ id, text: MANUAL[id](f) })),
    next: next(f, state),
  };
}

function reportText(r) {
  const { local: here, tailnet, tunnel } = r.dashboard;
  const port = here && new URL(here).port;
  const parts = [
    ['Your dashboard', [
      here && `On this machine: ${here}`,
      tailnet && `On your other devices with Tailscale: ${tailnet}`,
      tunnel && `From your own computer: run ${tunnel} there, then open http://localhost:${port}`,
    ].filter(Boolean)],
    ['Set up', r.done],
    ['Waiting for your password', r.pending.map(p => p.command)],
    ['Still missing', r.missing.map(x => `${x.id}: ${x.lose}. To add it: ${x.add}`)],
    ['Next', [...r.manual.map(x => x.text), ...r.next]],
  ];
  return parts.map(([title, lines]) => [title, ...(lines.length ? lines : ['Nothing.']).map(l => `  ${clean(l).replace(/\n/g, ' ')}`)].join('\n')).join('\n\n');
}

function terminal() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  const lines = [], waiting = [];
  let closed = false;
  rl.on('SIGINT', () => { rl.close(); process.exit(130); });
  rl.on('line', l => { if (waiting.length) waiting.shift()(l); else lines.push(l); });
  rl.on('close', () => { closed = true; for (const w of waiting.splice(0)) w(null); });
  const prompt = question => {
    if (closed) process.stdout.write(question); else { rl.setPrompt(question); rl.prompt(); }
    return lines.length ? Promise.resolve(lines.shift()) : closed ? Promise.resolve(null) : new Promise(resolve => waiting.push(resolve));
  };
  return { prompt, close: () => rl.close() };
}

async function ask(io, question, fallback, read) {
  for (;;) {
    const raw = await io.prompt(question);
    if (raw === null) throw new Error('No more answers: nothing was installed. The answers so far are kept.');
    const value = read(raw.trim() || fallback);
    if (value !== null) return value;
    io.out('  That answer does not fit. Try again.');
  }
}
const starts = list => raw => (hits => (hits.length === 1 ? hits[0] : null))(list.filter(x => x.startsWith(raw.toLowerCase())));
const pick = (io, question, list, fallback) => ask(io, `${question} (${list.join(', ')}) [${fallback}] `, fallback, starts(list));
const yes = (io, question, fallback) => ask(io, `${question} ${fallback === 'yes' ? '[Y/n]' : '[y/N]'} `, fallback, starts(['yes', 'no']));

async function askRules(io, stored) {
  if (await yes(io, 'Add the agent rules to your CLAUDE.md?', stored === 'none' ? 'no' : 'yes') === 'no') return 'none';
  const all = SETS.join(',');
  return ask(io, `Which ones? A comma list of ${SETS.join(', ')} [${stored === 'none' ? all : stored}] `, stored === 'none' ? all : stored, raw => (v => (v !== 'none' && isRules(v) ? v : null))(raw.replace(/\s+/g, '')));
}

const readFolder = io => raw => {
  if (!isPath(raw)) return null;
  const error = folderError(raw);
  if (error) io.out(`  ${error}.`);
  return error ? null : raw;
};

async function questions(io) {
  let f = await facts();
  const put = async (key, value) => { save((w => ({ ...w, answers: { ...w.answers, [key]: value } }))(load())); f = await facts(); };
  const has = key => f.offered.includes(key);
  io.out(`This is ${MAC ? 'a Mac' : 'Linux'}${f.ssh ? ', over SSH' : ''}. Tailscale is ${f.tailscale.up ? 'connected' : f.tailscale.installed ? 'installed but not connected' : 'not installed'}.`);
  io.out(`Projects folders found: ${f.folders.join(', ') || 'none'}.\n`);
  await put('where', await pick(io, 'Is this a server you reach from other devices, or the computer you sit at?', ['server', 'own'], f.defaults.where));
  if (has('tailscale')) {
    io.out(`Without it the dashboard opens ${f.defaults.where === 'server' ? 'only through an SSH tunnel' : 'only on this machine'}, and not on a phone.`);
    await put('tailscale', await yes(io, 'Do you want Tailscale, so your phone and laptop can reach the dashboard?', f.defaults.tailscale));
  }
  io.out(`Recommended turns on: ${features({ config: 'recommended', where: f.defaults.where }).map(([id]) => FEATURES[id].label).join('; ')}.`);
  await put('config', await pick(io, 'Which setup: minimal, recommended, or one by one?', ['minimal', 'recommended', 'custom'], f.defaults.config));
  for (const key of f.offered.filter(k => k.startsWith('feature.'))) {
    await put(key, await yes(io, `${FEATURES[key.slice(8)].label}?`, f.defaults[key] === 'on' ? 'yes' : 'no') === 'yes' ? 'on' : 'off');
  }
  await put('devRoot', await ask(io, `Where is your code? [${f.defaults.devRoot}] `, f.defaults.devRoot, readFolder(io)));
  await put('rules', await askRules(io, f.defaults.rules));
  if (has('voice')) await put('voice', await yes(io, 'Set up voice input on this machine? It downloads a speech model.', f.defaults.voice));
  if (has('fastparts')) await put('fastparts', await yes(io, 'Build the faster process list and search? It takes a few minutes.', f.defaults.fastparts));
  if (has('https')) await put('https', await yes(io, 'Set up HTTPS on your tailnet, for push notifications?', f.defaults.https));
  io.out('\nYour choices:');
  for (const key of [...new Set(['tailscale', ...f.offered])]) io.out(`  ${key}: ${f.defaults[key]}`);
  if (MAC) io.out('A sleeping MacBook stops the chats: keep it open or on a display while they work.');
  return await yes(io, 'Install now?', 'yes') === 'yes';
}

async function plain(out, err) {
  const t = terminal();
  let go;
  try { go = await questions({ out, prompt: t.prompt }); } finally { t.close(); }
  if (!go) { out('Nothing was installed. Your answers are kept.'); return 1; }
  out('Installing. This can take a few minutes.');
  const { code, body } = await apply({ limited: false });
  if (code) { err([...body.log, body.error].join('\n')); return code; }
  for (const cmd of body.runYourself) out(`Run this yourself: ${cmd}`);
  out('\n' + reportText(await report()));
  return 0;
}

async function main(argv, out, err) {
  const [cmd, ...rest] = argv;
  const json = ({ code, body }) => { out(JSON.stringify(body, null, 2)); return code; };
  const wrong = error => json({ code: 2, body: { ok: false, error } });
  if (cmd === 'set') return rest.length === 2 ? json(await set(...rest)) : wrong('set takes one key and one value');
  if (cmd === 'report' && rest.length === 1 && rest[0] === '--json') return json({ code: 0, body: await report() });
  if (!['facts', 'apply', 'report', 'plain'].includes(cmd) || rest.length) return wrong(`unknown command; ${USAGE}`);
  if (cmd === 'facts') return json({ code: 0, body: await facts() });
  if (cmd === 'apply') return json(await apply());
  if (cmd === 'plain') return plain(out, err);
  out(reportText(await report()));
  return 0;
}

module.exports = { USUAL, SETS, FEATURES, KEYS, COMMANDS };

if (require.main === module) {
  const argv = process.argv.slice(2);
  main(argv, s => console.log(s), s => console.error(s)).then(code => { process.exitCode = code; }, e => {
    const asText = argv[0] === 'plain' || (argv[0] === 'report' && argv.length === 1);
    if (asText) console.error(e.message); else console.log(JSON.stringify({ ok: false, error: e.message }, null, 2));
    process.exitCode = 1;
  });
}
