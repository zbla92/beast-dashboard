const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { tail } = require('../lib/transcript');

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
    { env: { ...process.env, HOME: dir, ...(flow ? { FAKE_CODEX_FLOW: path.join(FLOWS, flow + '.jsonl') } : {}), FAKE_CODEX_LOG: sent, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; p.stdout.on('data', d => { log += d; });
  t.after(() => { try { p.kill('SIGKILL'); } catch {} });
  const transcript = () => {
    const file = path.join(dir, '.bd', 'conversations', SID + '.jsonl');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).filter(Boolean).map(l => JSON.parse(l)) : [];
  };
  return { p, sock, dir, log: () => log, transcript, sent: () => fs.existsSync(sent) ? fs.readFileSync(sent, 'utf8').split('\n').slice(0, -1).filter(Boolean).map(l => JSON.parse(l)) : [] };
}

async function eventually(read, ok) {
  for (let i = 0; i < 200 && !ok(read()); i++) await new Promise(r => setTimeout(r, 20));
  return read();
}

async function client(t, sock) {
  for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await new Promise(r => setTimeout(r, 20));
  const dial = () => new Promise(r => { const c = net.connect(sock); c.once('connect', () => r(c)); c.once('error', () => r(null)); });
  let c; for (let i = 0; i < 100 && !(c = await dial()); i++) await new Promise(r => setTimeout(r, 20));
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
  assert.strictEqual(snap.v, 4); assert.strictEqual(snap.provider, 'codex'); assert.strictEqual(snap.app, require('../package.json').version); assert.strictEqual(snap.sessionId, SID);
  assert.strictEqual(snap.state, 'idle'); assert.strictEqual(snap.model, 'gpt-6-luna');
  const start = r.sent().find(m => m.method === 'thread/start');
  assert.strictEqual(start.params.cwd, r.dir); assert.strictEqual(start.params.approvalPolicy, 'untrusted');
  assert.deepStrictEqual(start.params.sandbox, 'read-only');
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
  const { rate } = await k.until(e => e.ev === 'rate' && e.subscription && e.rate.sevenDay === 0 && e.rate.fiveHour === null);
  assert.deepStrictEqual([rate.fiveHourResetsAt, rate.sevenDayResetsAt], [null, 1798215048]);
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  const turn = r.sent().find(m => m.method === 'turn/start');
  assert.deepStrictEqual(turn.params.input, [{ type: 'text', text: 'Reply with the word ok and nothing else.' }]);
  const entries = r.transcript();
  assert.deepStrictEqual(entries.filter(e => e.type === 'user').map(e => e.message.content), ['Reply with the word ok and nothing else.']);
  const reply = entries.find(e => e.type === 'assistant');
  assert.deepStrictEqual(reply.message.content, [{ type: 'text', text: 'ok' }]);
  for (const e of entries) assert.deepStrictEqual([e.sessionId, e.cwd, typeof e.uuid, typeof e.timestamp], [SID, r.dir, 'string', 'string']);
  assert.ok(entries.some(e => e.type === 'system' && e.subtype === 'turn_duration'));
  assert.match(await eventually(r.log, log => log.includes('Reply with')), /you: |> Reply with the word ok/);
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
  assert.match(plain, /bd-secret/); assert.doesNotMatch(plain, /bd-wait/); assert.match(plain, /bd-chat/);
  assert.doesNotMatch(plain, /Make a plan/); assert.doesNotMatch(plain, /Accesses, as environment variables/);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-acc-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  require('../lib/accesses').set(profile, { name: 'SHOP_KEY', value: 'x', note: 'the shop' });
  const full = runner(t, 'turn-text', 'new', ['--accesses', profile, '--plan-ask', 'on']); const kf = await client(t, full.sock);
  kf.c.write('{"op":"hello"}\n');
  await kf.until(e => (e.ev === 'state' || e.ev === 'snapshot') && e.state === 'idle');
  const text = full.sent().find(m => m.method === 'thread/start').params.developerInstructions;
  assert.ok(text.startsWith(plain));
  assert.match(text, /ask with request_user_input "Make a plan\?"/); assert.doesNotMatch(text, /AskUserQuestion/); assert.match(text, /Accesses, as environment variables: SHOP_KEY \(the shop\)/);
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
const exited = (k, p) => new Promise(resolve => { p.once('exit', resolve); setTimeout(() => resolve(null), 5000).unref(); });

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
  assert.match(await eventually(r.log, log => log.includes('tokenUsage')), /tokenUsage/);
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

test('dropped: a message waiting when Codex exits is told with the reason, and the same id sends it once', async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: 'crash' });
  const ack = await k.op({ op: 'send', text: 'lost one', msgId: 'one' });
  const told = await k.until(e => e.ev === 'inbox' && e.dropped.length);
  const { at, ...rest } = told.dropped[0];
  assert.deepStrictEqual(rest, { id: ack.id, msgId: 'one', text: 'lost one', why: 'codex exited' });
  assert.deepStrictEqual(told.inbox, []);
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  k.clear(); k.c.write('{"op":"hello"}\n');
  assert.deepStrictEqual((await k.until(e => e.ev === 'snapshot')).dropped, told.dropped);
  k.clear();
  const again = await k.op({ op: 'send', text: 'lost one', msgId: 'one' });
  assert.strictEqual(again.repeat, undefined);
  assert.deepStrictEqual(k.evs.find(e => e.ev === 'inbox').dropped, []);
  await k.until(e => e.ev === 'result' && e.text === 'ok');
  assert.strictEqual((await k.op({ op: 'send', text: 'lost one', msgId: 'one' })).repeat, true);
  assert.strictEqual(r.sent().filter(m => m.method === 'turn/start' && m.params.input[0].text === 'lost one').length, 1);
});

test('dropped: an automatic message leaves the notice, a new one of yours removes it', async t => {
  const r = runner(t, null, 'new', [], workdir(), { BD_HL_SEEN_MS: '1' }); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: 'crash' }); await k.op({ op: 'send', text: 'lost one', msgId: 'one' });
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  await new Promise(res => setTimeout(res, 20));
  const say = async more => {
    k.clear(); await k.op({ op: 'send', text: 'next', ...more }); await k.until(e => e.ev === 'result');
    k.clear(); k.c.write('{"op":"hello"}\n'); return (await k.until(e => e.ev === 'snapshot')).dropped.map(d => d.msgId);
  };
  assert.deepStrictEqual(await say({ msgId: 'job', steer: false }), ['one']);
  assert.deepStrictEqual(await say({ msgId: 'two' }), []);
});

test('dropped: a message waiting for a first start that fails is told', async t => {
  const r = runner(t, null, 'new', [], workdir(), { FAKE_CODEX_FAIL_START: '1', FAKE_CODEX_INIT_DELAY_MS: '300' }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi', msgId: 'one' });
  const told = await k.until(e => e.ev === 'inbox' && e.dropped.length);
  assert.deepStrictEqual(told.dropped.map(d => [d.msgId, d.text, d.why]), [['one', 'hi', 'thread/start refused']]);
});

test('a send after a failed first start is refused, not restarted in a loop', async t => {
  const r = runner(t, null, 'new', [], workdir(), { FAKE_CODEX_FAIL_START: '1' }); const k = await client(t, r.sock);
  k.c.write('{"op":"hello"}\n');
  await k.until(e => (e.ev === 'state' || e.ev === 'snapshot') && e.state === 'exited');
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

test('/clear shows as the first message of the new conversation, and Codex does not get it', async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await idle(k);
  k.clear();
  await k.op({ op: 'send', text: '/clear' });
  const { sessionId } = await k.until(e => e.ev === 'snapshot' && e.sessionId !== SID);
  const shown = tail(path.join(r.dir, '.bd', 'conversations', sessionId + '.jsonl'), 10).turns;
  assert.deepStrictEqual(shown.map(x => [x.role, x.text]), [['user', '/clear']]);
  assert.deepStrictEqual(turns(r), []);
});

const shellEnd = async (k, id) => (await k.until(e => e.ev === 'shell' && e.shell.id === id && e.shell.state !== 'running')).shell;
const turns = r => r.sent().filter(m => m.method === 'turn/start').map(m => m.params.input);
const bash = (cmd, out, err = '') => [{ type: 'text', text: `<bash-input>${cmd}</bash-input>` }, { type: 'text', text: `<bash-stdout>${out}</bash-stdout><bash-stderr>${err}</bash-stderr>` }];
const snapshot = async k => { k.clear(); k.c.write('{"op":"hello"}\n'); return k.until(e => e.ev === 'snapshot'); };

test('a ! command runs in the chat folder without a turn, and the next message carries it and its output', async t => {
  const r = runner(t, null, 'new', [], workdir(), { SHELL: '/bin/sh', CLAUDE_SECRET: 'leak' }); const k = await client(t, r.sock);
  await idle(k);
  const cmd = 'pwd; echo "$CODEX_HOME|$CLAUDE_SECRET"; echo err >&2; exit 3';
  const ack = await k.op({ op: 'shell', cmd });
  assert.strictEqual(ack.ev, 'ack');
  const end = await shellEnd(k, ack.id);
  assert.deepStrictEqual([end.state, end.code], ['done', 3]);
  assert.deepStrictEqual((await snapshot(k)).shells, [end]);
  assert.deepStrictEqual(turns(r), []);
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'shells' && !e.shells.length);
  await k.until(e => e.ev === 'result');
  const sent = [...bash(cmd, `${r.dir}\n${path.join(r.dir, 'codex-home')}|\n`, 'err\n\nExit code 3'), { type: 'text', text: 'hi' }];
  assert.deepStrictEqual(turns(r), [sent]);
  k.clear();
  await k.op({ op: 'send', text: 'plain' });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(turns(r)[1], [{ type: 'text', text: 'plain' }]);
  assert.deepStrictEqual(r.transcript().filter(e => e.type === 'user').map(e => e.message.content), [sent, 'plain']);
});

test('a ! command runs while Codex works, and a message queued behind that turn keeps its output', async t => {
  const r = runner(t, null, 'new', [], workdir(), { SHELL: '/bin/sh' }); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: 'hang' });
  await k.until(e => e.ev === 'state' && e.state === 'working');
  await shellEnd(k, (await k.op({ op: 'shell', cmd: 'echo kept' })).id);
  await k.op({ op: 'send', text: 'queued' });
  await k.until(e => e.ev === 'inbox' && e.inbox.length === 1);
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.deepStrictEqual(turns(r)[1], [...bash('echo kept', 'kept\n'), { type: 'text', text: 'queued' }]);
});

test('/clear takes no ! output with it, the message after it does', async t => {
  const r = runner(t, null, 'new', [], workdir(), { SHELL: '/bin/sh' }); const k = await client(t, r.sock);
  await idle(k);
  await shellEnd(k, (await k.op({ op: 'shell', cmd: 'echo waits' })).id);
  await k.op({ op: 'send', text: '/clear' });
  await k.until(e => e.ev === 'snapshot' && e.sessionId !== SID && e.shells.length === 1);
  await k.op({ op: 'send', text: 'real' });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(turns(r), [[...bash('echo waits', 'waits\n'), { type: 'text', text: 'real' }]]);
});

test('a ! command takes input, one runs at a time, and it can be stopped and dropped', async t => {
  const r = runner(t, null, 'new', [], workdir(), { SHELL: '/bin/sh' }); const k = await client(t, r.sock);
  await idle(k);
  const ask = await k.op({ op: 'shell', cmd: 'read x; echo "got:$x"' });
  assert.strictEqual((await k.op({ op: 'shell', cmd: 'echo two' })).error, 'a command is still running');
  assert.strictEqual((await k.op({ op: 'shell-input', id: ask.id, text: 'abc' })).ev, 'ack');
  assert.strictEqual((await shellEnd(k, ask.id)).out, 'abc\ngot:abc\n');
  assert.strictEqual((await k.op({ op: 'shell-drop', id: ask.id })).ev, 'ack');
  const long = await k.op({ op: 'shell', cmd: 'sleep 60' });
  assert.strictEqual((await k.op({ op: 'shell-stop', id: long.id })).ev, 'ack');
  assert.strictEqual((await shellEnd(k, long.id)).state, 'stopped');
  assert.deepStrictEqual((await snapshot(k)).shells.map(s => s.cmd), ['sleep 60']);
  assert.deepStrictEqual(turns(r), []);
});

test('ending the runner ends a ! command still running', async t => {
  const r = runner(t, null, 'new', [], workdir(), { SHELL: '/bin/sh' }); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'shell', cmd: 'echo "pid:$$"; sleep 60; true' });
  const pid = +/pid:(\d+)/.exec((await k.until(e => e.ev === 'shell-out')).chunk)[1];
  const gone = exited(k, r.p);
  r.p.kill('SIGTERM');
  assert.strictEqual(await gone, 0);
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 100 && alive(); i++) await new Promise(res => setTimeout(res, 20));
  assert.ok(!alive());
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
    assert.strictEqual(!!pending.req.reason, wrapped === command, wrapped);
    await k.op({ op: 'answer', rid: pending.req.rid, decision: 'allow' });
    await k.until(e => e.ev === 'result');
  }
});

test('a file change of a subagent comes with its diff, and a request without readable content never passes for a whole one', async t => {
  const { showsWhole } = require('../public/shared-chat');
  const r = runner(t, null, 'new', ['--permission-mode', 'manual']); const k = await client(t, r.sock);
  await idle(k);
  for (const [text, input, whole] of [
    ['subagent edit', { file_path: '/w/a.js', changes: [{ path: '/w/a.js', kind: { type: 'update' }, diff: '-1\n+2' }] }, true],
    ['unknown edit', { file_path: '' }, false],
    ['stdin', { command: 'input for a running command' }, false],
  ]) {
    k.clear();
    await k.op({ op: 'send', text });
    const { req } = await k.until(e => e.ev === 'pending');
    assert.deepStrictEqual(req.input, input);
    assert.strictEqual(showsWhole(req.tool, req.input), whole, text);
    await k.op({ op: 'answer', rid: req.rid, decision: 'deny' });
    await k.until(e => e.ev === 'result');
  }
  assert.deepStrictEqual(decisions(r), ['decline', 'decline', 'decline']);
});

test('a network request shows the host, the protocol and the reason, and can be allowed', async t => {
  const r = runner(t, null, 'new', ['--permission-mode', 'manual']); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: 'network' });
  const { req } = await k.until(e => e.ev === 'pending');
  assert.deepStrictEqual([req.tool, req.input, req.reason], ['Network', { host: 'example.com:8443', protocol: 'https' }, 'to install']);
  await k.op({ op: 'answer', rid: req.rid, decision: 'allow' });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(decisions(r), ['accept']);
});

function guarded(hook) {
  const dir = workdir();
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.writeFileSync(path.join(dir, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: hook, timeout: 5 }] }] } }));
  return dir;
}
const decisions = r => r.sent().filter(m => m.id === 100 && !m.method).map(m => m.result.decision);

test('a guard that blocks declines the command under full access, files the reason as its result and tells the model', async t => {
  const dir = guarded('cat > payload.json; echo "use another file" >&2; exit 2');
  const r = runner(t, null, 'new', [], dir); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: "approve:/bin/bash -lc 'touch x'" });
  await k.until(e => e.ev === 'result');
  assert.ok(!k.evs.some(e => e.ev === 'pending'));
  assert.deepStrictEqual(decisions(r), ['decline']);
  const steer = r.sent().find(m => m.method === 'turn/steer').params;
  assert.deepStrictEqual([steer.threadId, steer.expectedTurnId], [THREAD, 't1']);
  assert.match(steer.input[0].text, /`touch x` was blocked before it ran, by a guard and not by the user\. use another file/);
  assert.ok(r.sent().findIndex(m => m.method === 'turn/steer') < r.sent().findIndex(m => m.id === 100 && !m.method));
  const result = r.transcript().flatMap(e => Array.isArray(e.message && e.message.content) ? e.message.content : []).find(c => c.type === 'tool_result');
  assert.deepStrictEqual([result.content, result.is_error], ['use another file', true]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'payload.json'), 'utf8')), { session_id: SID, transcript_path: path.join(dir, '.bd', 'conversations', SID + '.jsonl'), cwd: dir,
    hook_event_name: 'PreToolUse', permission_mode: 'bypassPermissions', tool_name: 'Bash', tool_input: { command: 'touch x' }, tool_use_id: 'i1' });
});

test('a guard that asks shows the card with its reason under full access, and a guard with nothing to say lets the command run', async t => {
  const verdict = JSON.stringify({ hookSpecificOutput: { permissionDecision: 'ask', permissionDecisionReason: 'writes to production' } });
  const r = runner(t, null, 'new', [], guarded(`grep -q deploy && echo '${verdict}'; exit 0`)); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: "approve:/bin/bash -lc 'deploy now'" });
  const pending = await k.until(e => e.ev === 'pending');
  assert.deepStrictEqual([pending.req.reason, pending.req.input.command], ['writes to production', 'deploy now']);
  await k.op({ op: 'answer', rid: pending.req.rid, decision: 'deny' });
  await k.until(e => e.ev === 'result');
  k.clear();
  await k.op({ op: 'send', text: "approve:/bin/bash -lc 'ls'" });
  await k.until(e => e.ev === 'result');
  assert.ok(!k.evs.some(e => e.ev === 'pending'));
  assert.deepStrictEqual(decisions(r), ['decline', 'accept']);
});

for (const [how, note] of [['steers it into the turn', 'use pnpm'], ['sends it as the next message when the turn takes no steer', 'Refused']]) test('a note with Deny reaches Codex after the decline: the runner ' + how, async t => {
  const r = runner(t, null, 'new', ['--permission-mode', 'manual']); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: "approve:/bin/bash -lc 'touch x'" });
  const { req } = await k.until(e => e.ev === 'pending');
  assert.strictEqual((await k.op({ op: 'answer', rid: req.rid, decision: 'deny', message: `  ${note} ` })).ev, 'ack');
  const text = `Denied: touch x\n\n${note}`, by = note === 'Refused' ? 'turn/start' : 'turn/steer';
  const sent = await eventually(r.sent, all => all.some(m => m.method === by && m.params.input[0].text === text));
  const at = sent.findIndex(m => m.method === by && m.params.input[0].text === text);
  assert.ok(at > sent.findIndex(m => m.id === 100 && !m.method) && at > 0);
  assert.deepStrictEqual(decisions(r), ['decline']);
  const said = () => r.transcript().filter(e => e.type === 'user' && e.message.content === text).length;
  assert.strictEqual(await eventually(said, n => n > 0), 1);
});

test('the fixed text of a plain Deny is not sent to Codex as a message', async t => {
  const r = runner(t, null, 'new', ['--permission-mode', 'manual']); const k = await client(t, r.sock);
  await idle(k);
  for (const message of ['The user denied this.', '  ', undefined]) {
    k.clear();
    await k.op({ op: 'send', text: "approve:/bin/bash -lc 'touch x'" });
    const { req } = await k.until(e => e.ev === 'pending');
    await k.op({ op: 'answer', rid: req.rid, decision: 'deny', message });
    await k.until(e => e.ev === 'result');
  }
  assert.deepStrictEqual(r.sent().filter(m => m.method === 'turn/steer' || m.method === 'turn/start').map(m => m.method), ['turn/start', 'turn/start', 'turn/start']);
});

test('a command of a subagent goes through the guards with its agent id, and the main thread hears why it was blocked',async t => {
  const dir = guarded('cat > payload.json; echo no >&2; exit 2');
  const r = runner(t, null, 'new', [], dir); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: "subagent:/bin/bash -lc 'touch x'" });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(decisions(r), ['decline']);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'payload.json'), 'utf8')).agent_id, 'sub-thread');
  const steer = r.sent().find(m => m.method === 'turn/steer').params;
  assert.strictEqual(steer.threadId, THREAD);
  assert.match(steer.input[0].text, /of a subagent was blocked/);
});

test('stop while a guard is still checking declines the command at once, and its late answer is dropped', async t => {
  const r = runner(t, null, 'new', [], guarded('sleep 0.6; exit 0')); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: "approve:/bin/bash -lc 'touch x'" });
  await k.until(e => e.ev === 'tool');
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'result');
  await new Promise(done => setTimeout(done, 900));
  assert.deepStrictEqual(decisions(r), ['decline']);
});

test('a command Codex asks about after the stop is declined', async t => {
  const r = runner(t, null, 'new', [], guarded('exit 0')); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: "late:/bin/bash -lc 'touch x'" });
  await k.until(e => e.ev === 'tool');
  await k.op({ op: 'interrupt' });
  assert.deepStrictEqual(await eventually(() => decisions(r), sent => sent.length), ['decline']);
});

test('stop ends the command the turn was running and leaves one started in an earlier turn', async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: 'run in background' });
  await k.until(e => e.ev === 'result');
  k.clear();
  await k.op({ op: 'send', text: 'run' });
  await k.until(e => e.ev === 'tool');
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'result' && e.interrupted);
  const ended = () => r.sent().filter(m => m.method === 'thread/backgroundTerminals/terminate').map(m => m.params);
  for (let i = 0; i < 100 && !ended().length; i++) await new Promise(done => setTimeout(done, 20));
  assert.deepStrictEqual(ended(), [{ threadId: THREAD, processId: 'p2' }]);
});

test('stop also stops the subagents still running, with their commands, and one that starts a moment later', async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await idle(k);
  await k.op({ op: 'send', text: 'spawn' });
  await k.until(e => e.ev === 'delta');
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'result' && e.interrupted);
  const sent = method => r.sent().filter(m => m.method === method).map(m => m.params);
  for (let i = 0; i < 100 && sent('thread/backgroundTerminals/terminate').length < 2; i++) await new Promise(done => setTimeout(done, 20));
  assert.deepStrictEqual(sent('turn/interrupt'), [{ threadId: THREAD, turnId: 't1' }, { threadId: 'sub-a', turnId: 'sub-a-t' }, { threadId: 'sub-late', turnId: 'sub-late-t' }]);
  assert.deepStrictEqual(sent('thread/backgroundTerminals/terminate'), [{ threadId: 'sub-a', processId: 'sub-a-p' }, { threadId: 'sub-late', processId: 'sub-late-p' }]);
});

test('a thread opens read-only, so Codex does not trust the folder, and a trust the login already has is taken back', async t => {
  const dir = workdir(), env = { FAKE_CODEX_PROJECTS: JSON.stringify({ '/p/trusted': { trust_level: 'trusted' }, '/p/not': { trust_level: 'untrusted' } }) };
  const first = runner(t, null, 'new', [], dir, env); await idle(await client(t, first.sock));
  first.p.kill('SIGKILL'); fs.rmSync(first.sock, { force: true });
  const second = runner(t, null, 'resume', [], dir, env); const k = await client(t, second.sock); await idle(k);
  for (const method of ['thread/start', 'thread/resume']) {
    const { sandbox, config } = second.sent().find(m => m.method === method).params;
    assert.deepStrictEqual([sandbox, config.projects], ['read-only', { '/p/trusted': { trust_level: 'untrusted' } }], method);
  }
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(second.sent().find(m => m.method === 'turn/start').params.sandboxPolicy, { type: 'dangerFullAccess' });
});

test('a login with a rules file of its own does not start or resume a chat, and the error names the file', async t => {
  const dir = workdir(), rules = path.join(dir, 'codex-home', 'rules');
  const first = runner(t, null, 'new', [], dir); await idle(await client(t, first.sock));
  first.p.kill('SIGKILL'); fs.rmSync(first.sock, { force: true });
  fs.rmSync(path.join(dir, 'sent.jsonl'));
  fs.mkdirSync(rules, { recursive: true }); fs.writeFileSync(path.join(rules, 'default.rules'), '');
  for (const start of ['new', 'resume']) {
    const r = runner(t, null, start, [], dir); const k = await client(t, r.sock);
    k.c.write('{"op":"hello"}\n');
    const snap = await k.until(e => e.ev === 'snapshot' && e.state === 'exited');
    assert.ok(snap.error.startsWith(path.join(rules, 'default.rules') + ' lets commands run without the guards'), snap.error);
    assert.ok(!r.sent().some(m => m.method.startsWith('thread/')), start);
    r.p.kill('SIGKILL'); fs.rmSync(r.sock, { force: true });
  }
});

test('typing into a running command is off and the question tool is on when a thread starts and when it resumes', async t => {
  const dir = workdir();
  const first = runner(t, null, 'new', [], dir); await idle(await client(t, first.sock));
  first.p.kill('SIGKILL'); fs.rmSync(first.sock, { force: true });
  const second = runner(t, null, 'resume', [], dir); await idle(await client(t, second.sock));
  for (const method of ['thread/start', 'thread/resume']) {
    const { config } = second.sent().find(m => m.method === method).params;
    assert.deepStrictEqual([config['features.unified_exec_tty'], config['features.default_mode_request_user_input']], [false, true], method);
  }
});

for (const timing of ['now', 'later']) test('async question cards accept replies ' + timing, async t => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'ask ' + timing });
  const { req } = await k.until(e => e.ev === 'pending');
  assert.strictEqual(req.kind, 'question');
  assert.deepStrictEqual(req.questions.map(q => q.options.map(o => o.label)), [['A', 'B'], []]);
  if (timing === 'later') await k.until(e => e.ev === 'result');
  const reply = await k.op({ op: 'answer', rid: req.rid, decision: 'allow', answers: { 'Which?': 'B', 'Why?': 'Faster' } });
  assert.strictEqual(reply.ev, 'ack');
  await k.until(e => e.ev === 'resolved' && e.rid === req.rid);
  if (timing === 'later') await k.until(e => e.ev === 'delta');
  const msg = r.sent().filter(m => m.method === 'turn/steer' || m.method === 'turn/start')[1];
  assert.strictEqual(msg.method, timing === 'now' ? 'turn/steer' : 'turn/start');
  assert.strictEqual(msg.params.input[0].text, 'Which?\nB\n\nWhy?\nFaster');
  assert.ok(!r.sent().some(m => m.id === 'async-a1'));
});

const askCard = async (t, text) => {
  const r = runner(t, null); const k = await client(t, r.sock);
  await k.op({ op: 'send', text });
  const { req } = await k.until(e => e.ev === 'pending');
  assert.strictEqual(req.async, true);
  const reply = which => ({ op: 'answer', rid: req.rid, decision: 'allow', answers: { 'Which?': which, 'Why?': 'x' } });
  const open = async () => { k.clear(); k.c.write('{"op":"hello"}\n'); return (await k.until(e => e.ev === 'snapshot')).pending.map(p => p.rid); };
  const starts = () => r.sent().filter(m => m.method === 'turn/start').map(m => m.params.input[0].text);
  return { r, k, req, reply, open, starts };
};

test('an answer Codex refuses to steer goes out as a message, once', async t => {
  const { k, req, reply, open, starts } = await askCard(t, 'ask now');
  k.clear();
  assert.strictEqual((await k.op(reply('Refused'))).ev, 'ack');
  await k.until(e => e.ev === 'resolved' && e.rid === req.rid);
  assert.deepStrictEqual(k.evs.filter(e => e.ev === 'inbox').map(e => e.inbox.map(m => m.text)), [['Which?\nRefused\n\nWhy?\nx']]);
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'result' && !e.interrupted);
  assert.deepStrictEqual(starts(), ['ask now', 'Which?\nRefused\n\nWhy?\nx']);
  assert.deepStrictEqual(await open(), []);
});

test('an answer whose steer Codex never confirms is not sent again and keeps its card', async t => {
  const { k, req, reply, open, starts } = await askCard(t, 'ask now');
  k.c.write(JSON.stringify({ ...reply('Silent'), cid: 'silent' }) + '\n');
  assert.strictEqual((await k.op(reply('Silent'))).error, 'answer already in progress');
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(await open(), [req.rid]);
  assert.deepStrictEqual(starts(), ['ask now']);
});

for (const how of ['stopped', 'failed']) test('a card nobody answered stays when its turn is ' + how, async t => {
  const { k, req, reply, open, starts } = await askCard(t, how === 'stopped' ? 'ask now' : 'ask and fail');
  if (how === 'stopped') await k.op({ op: 'interrupt' });
  const result = await k.until(e => e.ev === 'result');
  assert.deepStrictEqual([result.isError, result.interrupted], [true, how === 'stopped']);
  assert.deepStrictEqual(await open(), [req.rid]);
  assert.strictEqual((await k.op(reply('A'))).ev, 'ack');
  await k.until(e => e.ev === 'resolved' && e.rid === req.rid);
  assert.strictEqual((await eventually(starts, sent => sent.length > 1))[1], 'Which?\nA\n\nWhy?\nx');
});

test('Skip removes an async card and sends Codex nothing', async t => {
  const { r, k, req, open } = await askCard(t, 'ask later');
  await k.until(e => e.ev === 'result');
  assert.strictEqual((await k.op({ op: 'answer', rid: req.rid, decision: 'deny' })).ev, 'ack');
  assert.deepStrictEqual(await open(), []);
  assert.strictEqual(r.sent().filter(m => m.method === 'turn/start' || m.method === 'turn/steer').length, 1);
});

for (const [how, op] of [['/clear', { op: 'send', text: '/clear' }], ['a restart', { op: 'restart' }]]) test(how + ' removes an async card', async t => {
  const { k, req, open } = await askCard(t, 'ask later');
  await k.until(e => e.ev === 'result');
  await k.op(op);
  await k.until(e => e.ev === 'resolved' && e.rid === req.rid);
  assert.deepStrictEqual(await open(), []);
});
