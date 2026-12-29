const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { createOnce, createTaken, valid } = require('../lib/msgid');
const schedule = require('../lib/schedule');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['.git', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);
const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const REAL = { skip: process.platform !== 'linux' ? 'the server test needs Linux' : spawnSync('tmux', ['-V']).status !== 0 ? 'tmux is not installed' : false };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, ms = 15000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`waited for ${what}`); await sleep(30); } };
const temp = (t, name) => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name))); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })); return dir; };

test('an id is short and has safe characters', () => {
  for (const id of ['a', 'mc3x9k2f-1', '0A1B2C3D-4E5F-6789-ABCD-EF0123456789', 'x.1']) assert.ok(valid(id), id);
  for (const id of ['', 'a b', 'a/b', 'a|b', 'x'.repeat(81), 5, null, undefined, {}]) assert.ok(!valid(id), String(id));
});

test('the runner keeps the last 500 ids and forgets one that was dropped', () => {
  const taken = createTaken();
  for (let i = 0; i < 501; i++) taken.add('id' + i, 'm-' + i);
  assert.deepStrictEqual([taken.of('id0'), taken.of('id1'), taken.of('id500')], [undefined, 'm-1', 'm-500']);
  taken.drop('id1');
  assert.strictEqual(taken.of('id1'), undefined);
  taken.add(undefined, 'm-x');
  assert.strictEqual(taken.of(undefined), undefined);
});

test('a repeat waits for the first send, a taken one is known for a short while, a refused one is not', async () => {
  const once = createOnce({ repeatMs: 40 }), calls = [];
  const send = (key, reply, keeps = true) => once(key, () => { calls.push(key); return sleep(10).then(() => reply); }, () => keeps);
  const ok = { ok: true, id: 'm-1' };
  assert.deepStrictEqual(await Promise.all([send('a', ok), send('a', ok)]), [ok, ok]);
  assert.deepStrictEqual(await send('a', { ok: false }), ok);
  await send('b', { ok: false, error: 'busy' });
  await send('b', ok);
  await send('c', ok, false);
  await send('c', ok, false);
  await send('d', { ok: false, error: 'runner did not answer' });
  await send('d', ok);
  assert.deepStrictEqual(calls, ['a', 'b', 'b', 'c', 'c', 'd']);
  await sleep(60);
  await send('a', ok);
  await send('d', ok);
  assert.deepStrictEqual(calls.slice(6), ['a', 'd']);
});

test('the queue takes one id once: while it waits, after it went out and after it was sent now', async t => {
  schedule.useFile(path.join(temp(t, 'bd-msgid-'), 'schedule.json'));
  const sent = [], send = async (session, text, msgId) => { sent.push([text, msgId]); return { ok: true }; };
  const add = (text, msgId) => schedule.add('claude-a', Date.now() - 1, [].concat(text), { whenFree: true, msgId });
  const run = () => schedule.runOnce(() => false, send, async () => true);
  const first = add('one', 'q1').job;
  assert.strictEqual(add('one', 'q1').job, first);
  assert.strictEqual(schedule.all().length, 1);
  await run();
  assert.strictEqual(add('one', 'q1').job, first);
  await run();
  assert.deepStrictEqual(sent, [['one', 'q1']]);
  const now = add('two', 'q2').job;
  assert.strictEqual(schedule.take(now.id).job, now);
  assert.strictEqual(add('two', 'q2').job, now);
  assert.ok(!schedule.all().includes(now));
  assert.notStrictEqual(add('same', 'q3').job, add('same', 'q4').job);
  assert.strictEqual(add('three', 'a b').error, 'bad message id');
  assert.strictEqual(schedule.add('claude-b', Date.now(), ['one'], { msgId: 'q1' }).job.session, 'claude-b');
});

test('a queued message that could not be sent now is back in its place, and an unclear one keeps the id it was sent with', t => {
  schedule.useFile(path.join(temp(t, 'bd-msgid-'), 'schedule.json'));
  const add = (msgId, ...prompts) => schedule.add('claude-a', Date.now() + 60000, prompts, { whenFree: true, msgId }).job;
  const long = 'i'.repeat(80), [first, job, last] = [add('q1', 'one'), add(long, 'a', 'b', 'c'), add('q3', 'three')];
  job.idx = 1;
  const id = schedule.sendId(job), taken = createTaken();
  taken.add(id, 'm-1');
  assert.strictEqual(taken.of(id), 'm-1');
  schedule.putBack(job, schedule.take(job.id).at);
  assert.deepStrictEqual([schedule.all(), job.prompts], [[first, job, last], ['a', 'b', 'c']]);
  schedule.putBack(job, schedule.take(job.id).at, 'b\n\nc');
  assert.deepStrictEqual([schedule.all(), job.prompts, schedule.sendId(job)], [[first, job, last], ['a', 'b\n\nc'], id]);
});

test('a queued message with a compact before it has an id for each prompt, and a failed one can be queued again', async t => {
  schedule.useFile(path.join(temp(t, 'bd-msgid-'), 'schedule.json'));
  const ids = [], add = () => schedule.add('claude-a', Date.now() - 1, ['/compact', 'go on'], { whenFree: true, msgId: 'q1' }).job;
  const job = add();
  const run = ok => schedule.runOnce(() => false, async (session, text, msgId) => { ids.push(msgId); return ok ? { ok } : { ok: false, refused: true, error: 'no' }; }, async () => true);
  await run(true);
  job.lastSentAt -= 60000;
  await run(false);
  assert.deepStrictEqual([ids, job.state], [['q1', 'q1.1'], 'failed']);
  assert.notStrictEqual(add(), job);
});

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

test('the server passes a repeat on to the runner that knows it, and remembers it itself for an old runner', REAL, async t => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-msgid-')));
  const app = path.join(tmp, 'app'), home = path.join(tmp, 'home'), shop = path.join(home, 'dev', 'shop'), run = path.join(tmp, 'run');
  const tmuxSock = path.join(run, `tmux-${process.getuid()}`, 'default');
  const tmux = (...args) => execFileSync('tmux', ['-S', tmuxSock, ...args], { env: { ...process.env, HOME: home, TMUX: '', TMUX_PANE: '' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const ended = p => new Promise(r => { if (!p || p.exitCode !== null || p.signalCode) return r(); p.once('exit', r); p.kill('SIGKILL'); });
  let proc, runner, old;
  t.after(async () => {
    await ended(proc);
    await ended(runner);
    old?.close();
    if (fs.existsSync(tmuxSock)) try { for (const name of tmux('list-sessions', '-F', '#{session_name}').split('\n').filter(Boolean)) tmux('kill-session', '-t', '=' + name); } catch {}
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  fs.cpSync(ROOT, app, { recursive: true, verbatimSymlinks: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  const port = await freePort(), socks = path.join(run, `beast-dash-test-${port}`), base = `http://127.0.0.1:${port}`;
  for (const dir of [shop, path.join(app, 'state'), path.join(tmp, 'bin'), path.join(home, '.claude')]) fs.mkdirSync(dir, { recursive: true });
  for (const dir of [socks, path.dirname(tmuxSock)]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const write = (name, value) => fs.writeFileSync(path.join(app, 'state', name), JSON.stringify(value));
  const record = (tmux, n) => ({ tmux, account: 'personal', sessionId: uuid(n), cwd: shop, transcriptPath: null, state: 'idle', since: Date.now(), firstSeen: Date.now(), mode: 'chat', specialist: null });
  write('settings.json', { port, autoExpose: false, devRoot: path.join(home, 'dev') });
  write('claude-sessions.json', { 'claude-new': record('claude-new', 1), 'claude-old': record('claude-old', 2), 'claude-side': { ...record('claude-side', 3), side: 'claude-gone' } });

  const env = { ...process.env, HOME: home, PATH: path.join(tmp, 'bin') + ':' + process.env.PATH, TMUX_TMPDIR: run, XDG_RUNTIME_DIR: run, BD_TEST: '1', BD_PROBE: 'node', BD_FAKE_CLAUDE: FAKE, BEAST_PLANS_DIR: path.join(tmp, 'plans'), BD_SPECIALISTS_DIR: path.join(tmp, 'bots'), BD_SKILLS_HOME: home, BD_PROVIDERS_FILE: path.join(tmp, 'providers.json') };
  for (const k of ['TMUX', 'TMUX_PANE', 'CLAUDE_CONFIG_DIR', 'BD_CODEX']) delete env[k];
  for (const name of ['tailscale', 'docker', 'gh', 'systemctl', 'loginctl']) fs.writeFileSync(path.join(tmp, 'bin', name), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const realTmux = execFileSync('which', ['tmux'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(tmp, 'bin', 'tmux'), `#!/bin/sh\nexec ${realTmux} -S ${tmuxSock} "$@"\n`, { mode: 0o755 });
  for (const name of ['claude-new', 'claude-old', 'claude-side']) tmux('-f', '/dev/null', 'new-session', '-d', '-s', name, '-c', shop, 'sleep 600');
  assert.strictEqual(tmux('display-message', '-p', '#{socket_path}').trim(), tmuxSock);

  const took = [];
  let hold = 0;
  old = net.createServer(s => {
    s.on('error', () => {});
    s.on('data', d => { for (const l of String(d).split('\n').filter(Boolean)) {
      const m = JSON.parse(l);
      if (m.op === 'hello') s.write(JSON.stringify({ ev: 'snapshot', v: 4, sessionId: uuid(2), state: 'idle', since: Date.now(), turn: null, pending: [], inbox: [], error: null, shells: [], tasks: [] }) + '\n');
      if (m.op === 'send') { took.push(m.text); setTimeout(() => s.write(JSON.stringify({ ev: 'ack', cid: m.cid, id: 'm-' + took.length }) + '\n'), hold); }
    } });
  }).listen(path.join(socks, 'claude-old.sock'));
  const seen = path.join(tmp, 'args');
  runner = spawn(process.execPath, [path.join(app, 'bin', 'headless-runner.js'), '--sock', path.join(socks, 'claude-new.sock'), '--cwd', shop, '--session-id', uuid(1), '--start', 'new', '--claude', FAKE, '--name', 'claude-new'], { env: { ...env, FAKE_ARGS: seen }, stdio: ['ignore', 'pipe', 'ignore'] });
  let said = '';
  runner.stdout.on('data', d => { said += d; });

  let log = '';
  const start = async () => {
    proc = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const out of [proc.stdout, proc.stderr]) out.on('data', d => { log += d; });
    await until('the server: ' + log.slice(-500), () => fetch(`${base}/api/version`).then(r => r.ok, () => false));
  };
  const post = async (route, body) => { const r = await fetch(`${base}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return [r.status, await r.json()]; };
  const send = (session, text, msgId) => post('send', { session, text, msgId });
  const heard = text => said.split('\n').filter(l => /\byou\b.*: /.test(l) && l.endsWith(text)).length;
  await start();

  const first = await send('claude-new', 'hello', 'one');
  assert.deepStrictEqual(first, [200, { ok: true, id: 'm-1' }]);
  assert.deepStrictEqual(await Promise.all([send('claude-new', 'hello', 'one'), send('claude-new', 'hello', 'one')]), [first, first]);
  hold = 200;
  const [a, b] = await Promise.all([send('claude-old', 'hello', 'one'), send('claude-old', 'hello', 'one')]);
  assert.deepStrictEqual([a, b, await send('claude-old', 'hello', 'one'), took], [[200, { ok: true, id: 'm-1' }], a, a, ['hello']]);
  hold = 0;
  await send('claude-old', 'hello', 'two');
  await send('claude-old', 'hello');
  assert.deepStrictEqual(took, ['hello', 'hello', 'hello']);
  assert.deepStrictEqual(await send('claude-old', 'hello', 'a b'), [400, { ok: false, error: 'bad message id' }]);

  await ended(proc);
  await start();
  assert.deepStrictEqual(await send('claude-new', 'hello', 'one'), first);
  assert.strictEqual(heard('hello'), 1);
  assert.deepStrictEqual(await send('claude-new', 'hello', 'two'), [200, { ok: true, id: 'm-2' }]);
  await until('the second message', () => heard('hello') === 2);

  const [, { job }] = await post('schedule', { session: 'claude-old', prompts: ['queued'], whenFree: true, msgId: 'three' });
  assert.strictEqual((await post('schedule', { session: 'claude-old', prompts: ['queued'], whenFree: true, msgId: 'three' }))[1].job.id, job.id);
  await until('the queued message', () => took.includes('queued'));
  assert.strictEqual((await post('schedule', { session: 'claude-old', prompts: ['queued'], whenFree: true, msgId: 'three' }))[1].job.id, job.id);
  await sleep(600);
  assert.strictEqual(took.filter(x => x === 'queued').length, 1);

  const halves = ['x'.repeat(60000), 'y'.repeat(60000)];
  const [, { job: big }] = await post('schedule', { session: 'claude-old', prompts: halves, at: Date.now() + 3600e3 });
  assert.match((await post('schedule-now', { id: big.id }))[1].error, /too long/);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(app, 'state', 'schedule.json'), 'utf8')).find(j => j.id === big.id)?.prompts, halves);
  assert.match(tmux('list-sessions', '-F', '#{session_name}'), /^claude-side$/m);
});
