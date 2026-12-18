const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const RUNNER = path.join(__dirname, '..', 'bin', 'codex-runner.js');
const FAKE = path.join(__dirname, 'fixtures', 'fake-codex.js');
const FAKE_RPC = path.join(__dirname, 'fixtures', 'fake-codex-rpc.js');
const FLOWS = path.join(__dirname, 'fixtures', 'codex');
const SID = '11111111-2222-4333-8444-555555555555';
const THREAD = '01a289eb-90f4-7811-b584-018d03bf3cdc';

const workdir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-cx-')));

function runner(t, flow, start = 'new', extraArgs = [], dir = workdir(), env = {}) {
  const sock = path.join(dir, 'run', 's.sock'), sent = path.join(dir, 'sent.jsonl'), home = path.join(dir, 'codex-home');
  const p = spawn(process.execPath, [RUNNER, '--sock', sock, '--cwd', dir, '--session-id', SID, '--start', start, '--account', 'cx', '--codex-home', home, '--codex', flow ? FAKE : FAKE_RPC, '--name', 'claude-test', ...extraArgs],
    { env: { ...process.env, ...(flow ? { FAKE_CODEX_FLOW: path.join(FLOWS, flow + '.jsonl') } : {}), FAKE_CODEX_LOG: sent, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; p.stdout.on('data', d => { log += d; });
  t.after(() => { try { p.kill('SIGKILL'); } catch {} });
  const transcript = () => {
    const file = path.join(dir, '.bd', 'conversations', SID + '.jsonl');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  };
  return { p, sock, dir, log: () => log, transcript, sent: () => fs.existsSync(sent) ? fs.readFileSync(sent, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [] };
}

async function client(t, sock) {
  for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await new Promise(r => setTimeout(r, 20));
  const c = net.connect(sock); await new Promise((r, j) => { c.once('connect', r); c.once('error', j); });
  t.after(() => c.destroy());
  const evs = []; const waiters = []; let buf = '', cid = 0;
  c.setEncoding('utf8');
  c.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const o = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); evs.push(o); for (const w of waiters.splice(0)) w(); } });
  const until = async (pred, ms = 4000) => {
    const end = Date.now() + ms;
    for (;;) { const hit = evs.find(pred); if (hit) return hit; if (Date.now() > end) throw new Error('timeout; got ' + JSON.stringify(evs.map(e => e.ev))); await new Promise(r => { waiters.push(r); setTimeout(r, 50); }); }
  };
  const op = o => { const id = 'c' + ++cid; c.write(JSON.stringify({ ...o, cid: id }) + '\n'); return until(e => (e.ev === 'ack' || e.ev === 'error') && e.cid === id); };
  const text = () => evs.filter(e => e.ev === 'delta').map(e => e.text).join('');
  return { c, evs, until, op, text, clear: () => evs.splice(0) };
}

test('hello answers a v4 snapshot of a Codex chat once the thread is started', async t => {
  const r = runner(t, 'turn-text'); const k = await client(t, r.sock);
  k.c.write('{"op":"hello"}\n');
  await k.until(e => (e.ev === 'state' || e.ev === 'snapshot') && e.state === 'idle');
  k.clear(); k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot');
  assert.strictEqual(snap.v, 4); assert.strictEqual(snap.provider, 'codex'); assert.strictEqual(snap.sessionId, SID);
  assert.strictEqual(snap.state, 'idle'); assert.strictEqual(snap.model, 'gpt-6-luna');
  const start = r.sent().find(m => m.method === 'thread/start');
  assert.strictEqual(start.params.cwd, r.dir); assert.strictEqual(start.params.approvalPolicy, 'untrusted');
  assert.deepStrictEqual(start.params.sandbox, 'danger-full-access');
  const thread = r.transcript().find(e => e.subtype === 'codex_thread');
  assert.strictEqual(thread.threadId, THREAD); assert.strictEqual(thread.sessionId, SID);
});

test('a text turn streams the answer, ends with a result and writes the transcript', async t => {
  const r = runner(t, 'turn-text'); const k = await client(t, r.sock);
  assert.strictEqual((await k.op({ op: 'send', text: 'Reply with the word ok and nothing else.' })).ev, 'ack');
  await k.until(e => e.ev === 'state' && e.state === 'working');
  const res = await k.until(e => e.ev === 'result');
  assert.deepStrictEqual([res.subtype, res.isError, res.interrupted, res.text], ['success', false, false, 'ok']);
  assert.strictEqual(k.text(), 'ok');
  await k.until(e => e.ev === 'ctx' && e.ctx.window > 0);
  await k.until(e => e.ev === 'rate' && e.rate.sevenDay === 0 && e.rate.fiveHour === null);
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  const turn = r.sent().find(m => m.method === 'turn/start');
  assert.deepStrictEqual(turn.params.input, [{ type: 'text', text: 'Reply with the word ok and nothing else.' }]);
  const entries = r.transcript();
  assert.deepStrictEqual(entries.filter(e => e.type === 'user').map(e => e.message.content), ['Reply with the word ok and nothing else.']);
  const reply = entries.find(e => e.type === 'assistant');
  assert.deepStrictEqual(reply.message.content, [{ type: 'text', text: 'ok' }]);
  for (const e of entries) assert.deepStrictEqual([e.sessionId, e.cwd, typeof e.uuid, typeof e.timestamp], [SID, r.dir, 'string', 'string']);
  assert.ok(entries.some(e => e.type === 'system' && e.subtype === 'turn_duration'));
  assert.match(r.log(), /you: |> Reply with the word ok/);
});

test('git never sees the conversations in a project, and a .gitignore already in .bd is kept', async t => {
  const dir = workdir();
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const r = runner(t, 'turn-text', 'new', [], dir); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'result');
  assert.ok(r.transcript().length);
  assert.doesNotMatch(execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: dir, encoding: 'utf8' }), /\.bd/);
  const own = workdir();
  fs.mkdirSync(path.join(own, '.bd'));
  fs.writeFileSync(path.join(own, '.bd', '.gitignore'), 'conversations/\n');
  const q = runner(t, 'turn-text', 'new', [], own); const kq = await client(t, q.sock);
  await kq.op({ op: 'send', text: 'hi' });
  await kq.until(e => e.ev === 'result');
  assert.strictEqual(fs.readFileSync(path.join(own, '.bd', '.gitignore'), 'utf8'), 'conversations/\n');
});

test('an exec turn shows the command as a Bash tool and files its output as the tool result', async t => {
  const r = runner(t, 'turn-exec'); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'list the files' });
  const tool = await k.until(e => e.ev === 'tool');
  assert.strictEqual(tool.name, 'Bash'); assert.match(tool.what, /^ls\b/);
  const done = await k.until(e => e.ev === 'tool-done' && e.id === tool.id);
  assert.strictEqual(done.error, false);
  await k.until(e => e.ev === 'result');
  const entries = r.transcript();
  const use = entries.find(e => e.type === 'assistant' && e.message.content.some(c => c.type === 'tool_use'));
  const call = use.message.content.find(c => c.type === 'tool_use');
  assert.deepStrictEqual([call.id, call.name, call.input.command], [tool.id, 'Bash', 'ls']);
  const out = entries.find(e => e.type === 'user' && Array.isArray(e.message.content) && e.message.content[0].type === 'tool_result');
  assert.deepStrictEqual([out.message.content[0].tool_use_id, out.message.content[0].content, out.message.content[0].is_error], [tool.id, 'a.txt\nb.txt\nc.txt\n', false]);
});

test('interrupt sends turn/interrupt and ends the turn as interrupted', async t => {
  const r = runner(t, 'turn-interrupt'); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'Run the shell command `sleep 30 && echo done` and then reply done.' });
  await k.until(e => e.ev === 'tool');
  assert.strictEqual((await k.op({ op: 'interrupt' })).ev, 'ack');
  const res = await k.until(e => e.ev === 'result');
  assert.deepStrictEqual([res.interrupted, res.subtype], [true, 'error_during_execution']);
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  const sent = r.sent().find(m => m.method === 'turn/interrupt');
  assert.deepStrictEqual(Object.keys(sent.params).sort(), ['threadId', 'turnId']);
  assert.ok(r.transcript().some(e => e.type === 'user' && JSON.stringify(e.message.content).includes('[Request interrupted by user]')));
});

test('resume reads the thread id from the transcript and calls thread/resume with excludeTurns', async t => {
  const dir = workdir(), conversations = path.join(dir, '.bd', 'conversations');
  fs.mkdirSync(conversations, { recursive: true });
  fs.writeFileSync(path.join(conversations, SID + '.jsonl'), JSON.stringify({ type: 'system', subtype: 'codex_thread', threadId: THREAD, version: '0.164.0', sessionId: SID, cwd: dir, uuid: 'u1', timestamp: new Date().toISOString() }) + '\n');
  const r = runner(t, 'thread-resume', 'resume', [], dir); const k = await client(t, r.sock);
  k.c.write('{"op":"hello"}\n');
  await k.until(e => (e.ev === 'state' || e.ev === 'snapshot') && e.state === 'idle');
  const resume = r.sent().find(m => m.method === 'thread/resume');
  assert.strictEqual(resume.params.threadId, THREAD); assert.strictEqual(resume.params.excludeTurns, true);
  assert.ok(!r.sent().some(m => m.method === 'thread/start'));
  await k.op({ op: 'send', text: 'What single word did you reply with in your previous answer? Reply with just that word.' });
  const res = await k.until(e => e.ev === 'result');
  assert.strictEqual(res.text, 'ok');
  assert.strictEqual(r.sent().find(m => m.method === 'turn/start').params.threadId, THREAD);
});

test('thread/start carries the chat prompt as developerInstructions, with the plan question and a bot access prompt when asked for', async t => {
  const bare = runner(t, 'turn-text'); const kb = await client(t, bare.sock);
  kb.c.write('{"op":"hello"}\n');
  await kb.until(e => (e.ev === 'state' || e.ev === 'snapshot') && e.state === 'idle');
  const plain = bare.sent().find(m => m.method === 'thread/start').params.developerInstructions;
  assert.match(plain, /bd-secret/); assert.match(plain, /bd-wait/); assert.match(plain, /bd-chat/);
  assert.doesNotMatch(plain, /Make a plan/); assert.doesNotMatch(plain, /Accesses, as environment variables/);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-acc-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  require('../lib/accesses').set(profile, { name: 'SHOP_KEY', value: 'x', note: 'the shop' });
  const full = runner(t, 'turn-text', 'new', ['--accesses', profile, '--plan-ask', 'on']); const kf = await client(t, full.sock);
  kf.c.write('{"op":"hello"}\n');
  await kf.until(e => (e.ev === 'state' || e.ev === 'snapshot') && e.state === 'idle');
  const text = full.sent().find(m => m.method === 'thread/start').params.developerInstructions;
  assert.ok(text.startsWith(plain));
  assert.match(text, /Make a plan/); assert.match(text, /Accesses, as environment variables: SHOP_KEY \(the shop\)/);
  assert.ok(!full.sent().some(m => m.method === 'turn/start'));
});

test('thread/resume carries the same developerInstructions, and a turn never sends additionalContext', async t => {
  const dir = workdir(), conversations = path.join(dir, '.bd', 'conversations');
  fs.mkdirSync(conversations, { recursive: true });
  fs.writeFileSync(path.join(conversations, SID + '.jsonl'), JSON.stringify({ type: 'system', subtype: 'codex_thread', threadId: THREAD, version: '0.164.0', sessionId: SID, cwd: dir, uuid: 'u1', timestamp: new Date().toISOString() }) + '\n');
  const r = runner(t, 'thread-resume', 'resume', ['--plan-ask', 'on'], dir); const k = await client(t, r.sock);
  k.c.write('{"op":"hello"}\n');
  await k.until(e => (e.ev === 'state' || e.ev === 'snapshot') && e.state === 'idle');
  const resume = r.sent().find(m => m.method === 'thread/resume');
  assert.match(resume.params.developerInstructions, /bd-secret/); assert.match(resume.params.developerInstructions, /Make a plan/);
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'result');
  assert.ok(!('additionalContext' in r.sent().find(m => m.method === 'turn/start').params));
});

test('a resume with no recorded thread ends in the exited state with the reason', async t => {
  const r = runner(t, 'thread-resume', 'resume'); const k = await client(t, r.sock);
  k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot' && e.state === 'exited');
  assert.match(snap.error, /no Codex conversation to resume/);
  assert.strictEqual((await k.op({ op: 'send', text: 'hi' })).ev, 'error');
});

test('a command approval in manual mode becomes a pending request and deny answers decline', async t => {
  const r = runner(t, 'turn-approval', 'new', ['--permission-mode', 'manual']); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'Run exactly this shell command once: `touch made-by-codex.txt`.' });
  const pending = await k.until(e => e.ev === 'pending');
  assert.strictEqual(pending.req.rid, 'codex-0'); assert.match(pending.req.what, /touch made-by-codex\.txt/);
  assert.doesNotMatch(pending.req.what, /bin\/bash/);
  assert.strictEqual((await k.op({ op: 'answer', rid: 'codex-0', decision: 'deny' })).ev, 'ack');
  await k.until(e => e.ev === 'resolved' && e.rid === 'codex-0');
  const res = await k.until(e => e.ev === 'result');
  assert.strictEqual(res.text.trim().endsWith('declined'), true);
  assert.deepStrictEqual(r.sent().find(m => m.id === 0 && !m.method).result, { decision: 'decline' });
  assert.strictEqual((await k.op({ op: 'answer', rid: 'codex-0', decision: 'allow' })).ev, 'error');
});

test('in manual mode allow answers accept, in dontAsk mode a write command is declined without asking', async t => {
  const r = runner(t, 'turn-approval', 'new', ['--permission-mode', 'manual']); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'go' });
  await k.until(e => e.ev === 'pending');
  await k.op({ op: 'answer', rid: 'codex-0', decision: 'allow' });
  await k.until(e => e.ev === 'resolved');
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(r.sent().find(m => m.id === 0 && !m.method).result, { decision: 'accept' });
  const q = runner(t, 'turn-approval', 'new', ['--permission-mode', 'dontAsk']); const kq = await client(t, q.sock);
  await kq.op({ op: 'send', text: 'go' });
  await kq.until(e => e.ev === 'result');
  assert.ok(!kq.evs.some(e => e.ev === 'pending'));
  assert.deepStrictEqual(q.sent().find(m => m.id === 0 && !m.method).result, { decision: 'decline' });
  assert.strictEqual(q.sent().find(m => m.method === 'thread/start').params.sandbox, 'read-only');
});

test('workspace-write modes send the writable roots of the folder and the added folders', async t => {
  const extra = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-cx-extra-')));
  const r = runner(t, 'turn-text', 'new', ['--permission-mode', 'acceptEdits', '--add-dir', extra]); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'result');
  const turn = r.sent().find(m => m.method === 'turn/start');
  assert.deepStrictEqual(turn.params.sandboxPolicy, { type: 'workspaceWrite', writableRoots: [r.dir, extra], networkAccess: true });
});

const idle = async (k, op = 'hello') => { k.c.write(`{"op":"${op}"}\n`); await k.until(e => (e.ev === 'state' || e.ev === 'snapshot') && e.state === 'idle'); };
const exited = (k, p) => new Promise(resolve => { p.once('exit', resolve); setTimeout(() => resolve(null), 5000); });

test('a send to a chat whose app-server exited starts it again and resumes the thread', async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'crash' });
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  assert.strictEqual((await k.op({ op: 'send', text: 'again' })).ev, 'ack');
  const res = await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.strictEqual(res.text, 'ok');
  assert.strictEqual(r.sent().find(m => m.method === 'thread/resume').params.threadId, THREAD);
  assert.strictEqual(r.sent().filter(m => m.method === 'turn/start').pop().params.input[0].text, 'again');
});

test('a restart reports starting until the thread is back, not exited with a fresh childAt', async t => {
  const r = runner(t, null, 'new', [], workdir(), { FAKE_CODEX_INIT_DELAY_MS: '600' }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'crash' });
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  assert.strictEqual((await k.op({ op: 'restart' })).ev, 'ack');
  k.clear(); k.c.write('{"op":"hello"}\n');
  assert.strictEqual((await k.until(e => e.ev === 'snapshot')).state, 'starting');
  await k.until(e => e.ev === 'state' && e.state === 'idle');
});

test('a message of an unexpected shape is logged and the runner carries on', async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'bad-usage' });
  assert.strictEqual((await k.until(e => e.ev === 'result')).subtype, 'success');
  assert.strictEqual(r.p.exitCode, null);
  assert.match(r.log(), /tokenUsage/);
  await k.op({ op: 'send', text: 'next' });
  await k.until(e => e.ev === 'result' && e.text === 'ok');
});

test('a failed start with a queued message ends the runner under --exit-after-result and reports the message as failed', async t => {
  const r = runner(t, null, 'new', ['--exit-after-result'], workdir(), { FAKE_CODEX_FAIL_START: '1', FAKE_CODEX_INIT_DELAY_MS: '300', BD_HL_EXIT_MS: '100' });
  const k = await client(t, r.sock); const gone = exited(k, r.p);
  assert.strictEqual((await k.op({ op: 'send', text: 'hi' })).ev, 'ack');
  assert.strictEqual(await gone, 0);
  const res = await k.until(e => e.ev === 'result');
  assert.deepStrictEqual([res.isError, res.reason], [true, 'thread/start refused']);
  assert.deepStrictEqual((await k.until(e => e.ev === 'inbox' && !e.inbox.length)).inbox, []);
  assert.strictEqual(r.sent().filter(m => m.method === 'thread/start').length, 1);
});

test('a send after a failed first start is refused, not restarted in a loop', async t => {
  const r = runner(t, null, 'new', [], workdir(), { FAKE_CODEX_FAIL_START: '1' }); const k = await client(t, r.sock);
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  const failed = await k.op({ op: 'send', text: 'hi' });
  assert.deepStrictEqual([failed.ev, failed.error], ['error', 'thread/start refused']);
  assert.strictEqual(r.sent().filter(m => m.method === 'thread/start').length, 1);
});

test('stop pressed before the turn id is known interrupts as soon as it arrives', async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: 'slow' });
  assert.strictEqual((await k.op({ op: 'interrupt' })).ev, 'ack');
  const res = await k.until(e => e.ev === 'result');
  assert.deepStrictEqual([res.interrupted, res.reason], [true, 'interrupted']);
  assert.deepStrictEqual(r.sent().find(m => m.method === 'turn/interrupt').params, { threadId: THREAD, turnId: 't1' });
});

test('/clear keeps the session id and transcript when the new thread cannot start', async t => {
  const r = runner(t, null, 'new', [], workdir(), { FAKE_CODEX_FAIL_START_AFTER: '1' }); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: '/clear' });
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  k.clear(); k.c.write('{"op":"hello"}\n');
  assert.strictEqual((await k.until(e => e.ev === 'snapshot')).sessionId, SID);
  assert.deepStrictEqual(fs.readdirSync(path.join(r.dir, '.bd', 'conversations')), [SID + '.jsonl']);
});

test('/clear moves to the new session id once its thread has started', async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await idle(k);
  k.clear();
  await k.op({ op: 'send', text: '/clear' });
  const snap = await k.until(e => e.ev === 'snapshot' && e.sessionId !== SID);
  assert.ok(fs.existsSync(path.join(r.dir, '.bd', 'conversations', snap.sessionId + '.jsonl')));
});

test('changing the model falls back to its default effort when the old effort is not supported', async t => {
  const r = runner(t, null, 'new', ['--model', 'm-a', '--effort', 'xhigh']); const k = await client(t, r.sock);
  await idle(k);
  assert.strictEqual((await k.op({ op: 'model', model: 'm-b' })).ev, 'ack');
  k.clear(); k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot');
  assert.deepStrictEqual([snap.model, snap.effort], ['m-b', 'medium']);
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'result');
  const turn = r.sent().find(m => m.method === 'turn/start');
  assert.deepStrictEqual([turn.params.model, turn.params.effort], ['m-b', 'medium']);
});

test('a command wrapped in any shell with -c or -lc is unwrapped, and one that cannot be unwrapped safely is kept whole', async t => {
  const r = runner(t, null, 'new', ['--permission-mode', 'manual']); const k = await client(t, r.sock);
  await idle(k);
  const cases = [
    ["/bin/zsh -lc 'ls -la'", 'ls -la'],
    ["/usr/bin/bash -c 'echo '\\''hi'\\'''", "echo 'hi'"],
    ['sh -lc "echo \\"a b\\""', 'echo "a b"'],
    ["/bin/zsh -lc 'a' 'b'", "/bin/zsh -lc 'a' 'b'"],
    ['/bin/bash -lc "echo $HOME"', '/bin/bash -lc "echo $HOME"'],
    ['/bin/fish -c ls', '/bin/fish -c ls'],
  ];
  for (const [wrapped, command] of cases) {
    k.clear();
    await k.op({ op: 'send', text: 'approve:' + wrapped });
    const pending = await k.until(e => e.ev === 'pending');
    assert.strictEqual(pending.req.input.command, command, wrapped);
    await k.op({ op: 'answer', rid: pending.req.rid, decision: 'allow' });
    await k.until(e => e.ev === 'result');
  }
});
