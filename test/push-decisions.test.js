const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { freePort } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['.git', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);
const CHAT = 'claude-pushtest';
const NOTE = '<task-notification><task-id>b1</task-id></task-notification>';
let tmp, app, proc, base, env, at;

const until = async (what, fn) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } throw new Error('timed out: ' + what); };
const rows = () => { try { return fs.readFileSync(path.join(app, 'state', 'event-log.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => x.kind === 'push'); } catch { return []; } };
const patch = (file, from, to) => {
  const f = path.join(app, file), text = fs.readFileSync(f, 'utf8');
  assert.ok(text.includes(from), `${file} has ${from}`);
  fs.writeFileSync(f, text.replace(from, to));
};
const hook = async (after, body) => {
  at += after * 1000;
  const r = await fetch(`${base}/api/hook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tmux-session': CHAT, 'x-ts': String(at) }, body: JSON.stringify({ session_id: 's1', cwd: tmp, ...body }) });
  assert.strictEqual(r.status, 200);
};
const prompt = (after, text) => hook(after, { hook_event_name: 'UserPromptSubmit', prompt: text });
const stop = (after, tasks = []) => hook(after, { hook_event_name: 'Stop', background_tasks: tasks, last_assistant_message: 'ok' });
const boot = async () => {
  proc = spawn('node', ['server.js'], { cwd: app, env, stdio: 'ignore' });
  await until('boot', () => fetch(`${base}/api/version`).then(r => r.ok, () => false));
  await until('first tick', () => fetch(`${base}/api/state`).then(r => r.json()).then(s => (s.runtime.sessions || []).some(x => x.name === CHAT), () => false));
};
const nextRow = async (n, wanted) => until(`push row ${n} ${wanted}`, () => rows().slice(n).find(x => x.decision === wanted));

test.before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-pushes-')));
  app = path.join(tmp, 'app');
  fs.cpSync(ROOT, app, { recursive: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  patch('lib/donepush.js', 'const SETTLE = 60000;', 'const SETTLE = 1500;');
  patch('lib/pushgate.js', 'done: 30000', 'done: 0');
  const home = path.join(tmp, 'home'), bin = path.join(tmp, 'bin'), run = path.join(tmp, 'run');
  for (const d of [path.join(home, 'dev'), bin, run, path.join(app, 'state')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh\n[ "$1" = list-panes ] && printf '${CHAT}\\t99999999\\t1\\t${tmp}\\tclaude\\t0\\t1\\n'\nexit 0\n`, { mode: 0o755 });
  const port = await freePort();
  fs.writeFileSync(path.join(app, 'state', 'settings.json'), JSON.stringify({ port, autoExpose: false, devRoot: path.join(home, 'dev') }));
  base = `http://127.0.0.1:${port}`;
  env = { ...process.env, BD_TEST: '1', HOME: home, XDG_RUNTIME_DIR: run, PATH: bin + ':' + process.env.PATH };
  at = Date.now() - 3600e3;
  await boot();
});
test.after(() => { if (proc) proc.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });

test('no ding and no push while an agent runs, one of each when the chat really finishes', async t => {
  const dings = [];
  const stream = new AbortController();
  t.after(() => stream.abort());
  const res = await fetch(`${base}/api/events`, { signal: stream.signal });
  (async () => { const text = new TextDecoder(); for await (const chunk of res.body) for (const m of text.decode(chunk).matchAll(/event: ding\ndata: (.*)/g)) dings.push(JSON.parse(m[1]).state); })().catch(() => {});
  await prompt(0, 'do the work');
  await stop(60, [{ id: 'a1', type: 'subagent', status: 'running', description: 'review' }]);
  await new Promise(r => setTimeout(r, 2500));
  assert.deepStrictEqual([dings, rows()], [[], []]);
  await prompt(300, NOTE);
  await stop(5);
  const row = await nextRow(0, 'not delivered');
  assert.deepStrictEqual([row.tmux, row.event, row.sent], [CHAT, 'done', 0]);
  assert.deepStrictEqual(dings, ['needs-you']);
});

test('after a push, a short follow-up stays quiet and a real one pushes again', async () => {
  const before = rows().length;
  await prompt(60, NOTE);
  await stop(5);
  assert.strictEqual((await nextRow(before, 'dropped')).why, 'already sent for this message');
  const n = rows().length;
  await prompt(60, NOTE);
  await stop(90);
  await nextRow(n, 'not delivered');
});

test('the last of several follow-ups pushes even when it is short: after one cut off while waiting, and after an agent', async () => {
  const n = rows().length;
  await prompt(60, NOTE);
  await stop(90);
  await prompt(5, NOTE);
  await stop(5);
  await nextRow(n, 'not delivered');
  const m = rows().length;
  await prompt(60, NOTE);
  await stop(10, [{ id: 'a2', type: 'subagent', status: 'running', description: 'review' }]);
  await prompt(600, NOTE);
  await stop(5);
  await nextRow(m, 'not delivered');
});

test('a turn that ends right after an approved permission pushes', async () => {
  await prompt(60, 'deploy it');
  await hook(5, { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'deploy' } });
  const n = rows().length;
  await stop(600);
  await until('done row', () => rows().slice(n).find(x => x.event === 'done' && x.decision === 'not delivered'));
});

test('a push that was waiting its minute still goes out after a restart', async () => {
  const n = rows().length;
  await prompt(60, 'one more thing');
  await stop(60);
  await until('chat saved', () => JSON.parse(fs.readFileSync(path.join(app, 'state', 'claude-sessions.json'), 'utf8'))[CHAT].stopAt === at);
  proc.kill('SIGKILL');
  await new Promise(r => proc.once('exit', r));
  assert.strictEqual(rows().length, n);
  await boot();
  await nextRow(n, 'not delivered');
  await until('push remembered', () => JSON.parse(fs.readFileSync(path.join(app, 'state', 'held-push.json'), 'utf8')).sent.some(x => x.name === CHAT && x.askedAt === at - 60000));
  proc.kill('SIGKILL');
  await new Promise(r => proc.once('exit', r));
  await boot();
  const m = rows().length;
  await prompt(60, NOTE);
  await stop(5);
  assert.strictEqual((await nextRow(m, 'dropped')).why, 'already sent for this message');
});

test('a stopped test copy takes its empty socket folder with it, one with a socket in it stays, and the next start sweeps the state folder', async () => {
  const dir = path.join(env.XDG_RUNTIME_DIR, `beast-dash-test-${new URL(base).port}`), left = path.join(app, 'state', `x.json.tmp-${proc.pid}`);
  const end = async () => { proc.kill('SIGTERM'); await new Promise(r => proc.once('exit', r)); };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.sock'), '');
  await end();
  assert.deepStrictEqual(fs.readdirSync(dir), ['a.sock']);
  fs.rmSync(path.join(dir, 'a.sock'));
  fs.writeFileSync(left, 'x');
  await boot();
  assert.ok(!fs.existsSync(left));
  fs.mkdirSync(dir, { recursive: true });
  await end();
  assert.ok(!fs.existsSync(dir));
});
