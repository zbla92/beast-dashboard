const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SID = '11111111-2222-4333-8444-555555555555';
const SKIP = new Set(['.git', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);
const ROLLS = { 'cx-old': '33333333-2222-4333-8444-555555555555', 'cx-runs': '44444444-2222-4333-8444-555555555555', 'cx-empty': '55555555-2222-4333-8444-555555555555', 'cx-new': '66666666-2222-4333-8444-555555555555' };
let tmp, proc, base, home, one, two, tmuxLog, failRespawn;
const codexes = [];

const freePort = () => new Promise(resolve => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const post = async (route, body) => {
  const r = await fetch(`${base}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const get = async route => (await fetch(`${base}/api/${route}`)).json();

test.before(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-cxroutes-')));
  const app = path.join(tmp, 'app');
  fs.cpSync(ROOT, app, { recursive: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  home = path.join(tmp, 'home');
  one = path.join(home, 'dev', 'alpha', 'one'); two = path.join(home, 'dev', 'alpha', 'two');
  for (const d of [path.join(one, '.git'), path.join(two, '.git'), path.join(home, '.codex-cx')]) fs.mkdirSync(d, { recursive: true });
  const bin = path.join(tmp, 'bin'); fs.mkdirSync(bin);
  tmuxLog = path.join(tmp, 'tmux.log');
  const socks = path.join(tmp, 'run');
  fs.mkdirSync(socks);
  const port = await freePort();
  fs.copyFileSync(process.execPath, path.join(tmp, 'codex'));
  for (const name of Object.keys(ROLLS)) codexes.push(spawn(path.join(tmp, 'codex'), ['-e', `${name === 'cx-runs' ? "require('child_process').spawn('sleep', ['60']);" : ''}process.title = 'codex'; setInterval(() => {}, 1000)`], { stdio: 'ignore' }));
  const panes = Object.keys(ROLLS).map((name, i) => `${name}\\t${codexes[i].pid}\\t1\\t/\\tnode\\t0\\t1\\n`).join('');
  fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh
echo "$@" >> ${JSON.stringify(tmuxLog)}
case "$1" in
  has-session) exit 0 ;;
  list-panes) case "$*" in *session_created*) printf 'cx-chat\\t999999999\\t1\\t/\\tnode\\t0\\t1\\ncx-bot\\t999999999\\t1\\t/\\tnode\\t0\\t1\\n${panes}' ;; esac; exit 0 ;;
  respawn-pane)
    [ -e ${JSON.stringify(path.join(tmp, 'fail-respawn'))} ] && exit 1
    while [ $# -gt 0 ]; do [ "$1" = "-t" ] && n="$2"; shift; done
    n="\${n#=}"; n="\${n%:}"
    mkdir -p ${JSON.stringify(socks)}/beast-dash-test-${port}
    : > ${JSON.stringify(socks)}/beast-dash-test-${port}/"$n".sock
    exit 0 ;;
esac
exit 0
`, { mode: 0o755 });
  failRespawn = () => fs.writeFileSync(path.join(tmp, 'fail-respawn'), '');
  fs.mkdirSync(path.join(app, 'state'), { recursive: true });
  fs.writeFileSync(path.join(app, 'state', 'settings.json'), JSON.stringify({ port, autoExpose: false, devRoot: path.join(home, 'dev'), accounts: [{ id: 'cx', dir: path.join(home, '.codex-cx'), provider: 'codex' }] }));
  const record = (tmux, extra) => ({ tmux, mode: 'chat', account: 'cx', cwd: one, sessionId: SID, state: 'idle', since: Date.now(), firstSeen: Date.now(), firstPrompt: 'hello', lastEventAt: 0, runner: { provider: null }, ...extra });
  fs.writeFileSync(path.join(app, 'state', 'claude-sessions.json'), JSON.stringify({ 'cx-chat': record('cx-chat', { transcriptPath: path.join(one, '.bd', 'conversations', SID + '.jsonl') }), 'cx-bot': record('cx-bot', { sessionId: '22222222-2222-4333-8444-555555555555', specialist: 'writer' }) }));
  fs.mkdirSync(path.join(one, '.bd', 'conversations'), { recursive: true });
  const stateFile = path.join(app, 'state', 'claude-sessions.json'), records = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const [name, sessionId] of Object.entries(ROLLS)) {
    const transcriptPath = path.join(one, '.bd', 'conversations', sessionId + '.jsonl');
    fs.writeFileSync(transcriptPath, '{"type":"user","message":{"role":"user","content":"hello"}}\n' + (name === 'cx-empty' ? '' : '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"hi"}]}}\n'));
    records[name] = record(name, { sessionId, transcriptPath });
  }
  fs.writeFileSync(stateFile, JSON.stringify(records));
  fs.writeFileSync(path.join(one, '.bd', 'conversations', SID + '.jsonl'), '{"type":"user","message":{"role":"user","content":"hello"}}\n');
  base = `http://127.0.0.1:${port}`;
  proc = spawn('node', ['server.js'], { cwd: app, env: { ...process.env, BD_TEST: '1', HOME: home, XDG_RUNTIME_DIR: socks, PATH: bin + ':' + process.env.PATH }, stdio: 'ignore' });
  for (let i = 0; i < 120; i++) { if (await fetch(`${base}/api/version`).then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 250)); }
});
test.after(() => { if (proc) proc.kill('SIGKILL'); for (const c of codexes) c.kill('SIGKILL'); fs.rmSync(tmp, { recursive: true, force: true }); });

const REFUSALS = [
  ['restart', 'claude-restart', { session: 'cx-chat' }, /Restart on a new version is not available in Codex chats/],
  ['hand-off', 'handoff', { session: 'cx-chat' }, /Hand off is not available in Codex chats/],
  ['fork', 'chat-fork', { session: 'cx-chat' }, /Fork chat is not available in Codex chats/],
  ['side chat', 'side-open', { session: 'cx-chat' }, /Side chat is not available in Codex chats/],
  ['changes by turn', 'checkpoint-restore', { session: 'cx-chat', id: 'abc', dry: true }, /Changes by turn is not available in Codex chats/],
  ['direct compact', 'send', { session: 'cx-chat', text: '/compact' }, /Compact is not available in Codex chats/],
  ['scheduled compact', 'schedule', { session: 'cx-chat', prompts: ['/compact'] }, /Compact is not available in Codex chats/],
];
for (const [what, route, body, message] of REFUSALS) {
  test(`${what} on a Codex chat is refused with 400`, async () => {
    const r = await post(route, body);
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, message);
  });
}

test('a chat queues its own clear with the note behind it, and a bot, an unknown chat or an empty note is refused', async () => {
  const r = await post('chat-clear', { session: 'cx-chat', text: ' Next: T2 ' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual([r.body.job.prompts, r.body.job.whenFree, r.body.job.own], [['/clear', 'Next: T2'], true, true]);
  assert.strictEqual((await post('schedule-remove', { id: r.body.job.id })).status, 200);
  assert.strictEqual((await post('chat-clear', { session: 'cx-bot', text: 'x' })).status, 409);
  assert.strictEqual((await post('chat-clear', { session: 'nope', text: 'x' })).status, 404);
  assert.strictEqual((await post('chat-clear', { session: 'cx-chat', text: ' ' })).status, 400);
});

test('a ! command reaches the runner of a Codex chat, and one from before they existed asks for a new chat', async t => {
  const dir = path.join(tmp, 'run', `beast-dash-test-${new URL(base).port}`), got = [];
  fs.mkdirSync(dir, { recursive: true });
  const replies = [{ ev: 'ack', id: 's-1' }, { ev: 'ack' }, { ev: 'error', error: '! commands are not available in Codex chats' }];
  const socks = new Set();
  const srv = net.createServer(c => {
    socks.add(c);
    c.on('error', () => {});
    c.setEncoding('utf8').on('data', d => {
      for (const m of d.split('\n').filter(Boolean).map(l => JSON.parse(l))) {
        if (m.op === 'hello') { c.write(JSON.stringify({ ev: 'snapshot', v: 4, provider: 'codex', state: 'idle', sessionId: SID, pending: [], inbox: [], shells: [], tasks: [] }) + '\n'); continue; }
        const { cid, ...op } = m;
        got.push(op);
        c.write(JSON.stringify({ ...replies.shift(), cid }) + '\n');
      }
    });
  });
  const sock = path.join(dir, 'cx-chat.sock');
  await new Promise(resolve => srv.listen(sock, resolve));
  t.after(() => { for (const c of socks) c.destroy(); srv.close(); fs.rmSync(sock, { force: true }); });
  const ran = await post('hl-shell', { session: 'cx-chat', cmd: ' echo hi ' });
  assert.deepStrictEqual([ran.status, ran.body], [200, { ok: true, id: 's-1' }]);
  assert.strictEqual((await post('hl-shell-input', { session: 'cx-chat', id: 's-1', text: 'yes' })).status, 200);
  const old = await post('hl-shell', { session: 'cx-chat', cmd: 'echo hi' });
  assert.strictEqual(old.status, 409);
  assert.match(old.body.error, /this chat started before ! commands existed/);
  assert.deepStrictEqual(got, [{ op: 'shell', cmd: 'echo hi' }, { op: 'shell-input', id: 's-1', text: 'yes' }, { op: 'shell', cmd: 'echo hi' }]);
});

test('moving a Codex chat takes its conversation file along and leaves the old folder usable when the respawn fails', async () => {
  const target = (await get('state')).projects.find(p => p.path === two);
  assert.ok(target, 'project two discovered');
  failRespawn();
  const failed = await post('chat-move', { session: 'cx-chat', target: { kind: 'project', id: target.id } });
  assert.strictEqual(failed.status, 500, JSON.stringify(failed.body));
  assert.ok(fs.existsSync(path.join(one, '.bd', 'conversations', SID + '.jsonl')));
  assert.ok(!fs.existsSync(path.join(two, '.bd', 'conversations', SID + '.jsonl')));
  fs.rmSync(path.join(tmp, 'fail-respawn'));
  fs.mkdirSync(path.join(two, '.bd', 'conversations'), { recursive: true });
  fs.writeFileSync(path.join(two, '.bd', 'conversations', SID + '.jsonl'), 'keep me\n');
  const clash = await post('chat-move', { session: 'cx-chat', target: { kind: 'project', id: target.id } });
  assert.strictEqual(clash.status, 409, JSON.stringify(clash.body));
  assert.strictEqual(fs.readFileSync(path.join(two, '.bd', 'conversations', SID + '.jsonl'), 'utf8'), 'keep me\n');
  fs.rmSync(path.join(two, '.bd'), { recursive: true });
  const moved = await post('chat-move', { session: 'cx-chat', target: { kind: 'project', id: target.id } });
  assert.strictEqual(moved.status, 200, JSON.stringify(moved.body));
  assert.ok(fs.existsSync(path.join(two, '.bd', 'conversations', SID + '.jsonl')));
  assert.strictEqual(fs.readFileSync(path.join(two, '.bd', '.gitignore'), 'utf8'), '*\n');
  assert.ok(!fs.existsSync(path.join(one, '.bd', 'conversations', SID + '.jsonl')));
});

test('a quiet Codex chat on the runner of an earlier version moves to the current one with its model, and one that still runs something, has no answer yet or is current stays', async t => {
  const dir = path.join(tmp, 'run', `beast-dash-test-${new URL(base).port}`), socks = new Set();
  const { version } = require('../package.json');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, sessionId] of Object.entries(ROLLS)) {
    const srv = net.createServer(c => {
      socks.add(c);
      c.on('error', () => {});
      c.write(JSON.stringify({ ev: 'snapshot', v: 4, provider: 'codex', state: 'idle', sessionId, model: 'm-b', effort: 'low', pending: [], inbox: [], shells: [], tasks: [], ...(name === 'cx-new' ? { app: version } : {}) }) + '\n');
    });
    await new Promise(resolve => srv.listen(path.join(dir, name + '.sock'), resolve));
    t.after(() => srv.close());
  }
  t.after(() => { for (const c of socks) c.destroy(); });
  const moved = () => fs.readFileSync(tmuxLog, 'utf8').split('\n').filter(l => l.startsWith('respawn-pane') && /=cx-(old|runs|empty|new):/.test(l));
  for (let i = 0; i < 120 && !moved().length; i++) await new Promise(r => setTimeout(r, 250));
  assert.strictEqual(moved().length, 1);
  assert.match(moved()[0], /=cx-old:/); assert.match(moved()[0], new RegExp(ROLLS['cx-old']));
  assert.match(moved()[0], /codex-runner\.js/); assert.match(moved()[0], /--start\W+resume/); assert.match(moved()[0], /--model\W+m-b/); assert.match(moved()[0], /--effort\W+low/);
  await new Promise(r => setTimeout(r, 6000));
  assert.strictEqual(moved().length, 1);
});
