const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const RUNNER = path.join(__dirname, '..', 'bin', 'headless-runner.js');
const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const SID = '11111111-2222-4333-8444-555555555555';

function runner(t, start = 'new', extraEnv = {}, extraArgs = [], claude = FAKE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hl-'));
  const sock = path.join(dir, 'run', 's.sock'), argsLog = path.join(dir, 'args.jsonl');
  const p = spawn(process.execPath, [RUNNER, ...extraArgs, '--sock', sock, '--cwd', dir, '--session-id', SID, '--start', start, '--claude', claude, '--name', 'claude-test'],
    { env: { ...process.env, FAKE_ARGS: argsLog, CLAUDE_CODE_CHILD_SESSION: '1', ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; p.stdout.on('data', d => { log += d; });
  t.after(() => { try { p.kill('SIGKILL'); } catch {} });
  return { p, sock, dir, argsLog, log: () => log, args: () => fs.existsSync(argsLog) ? fs.readFileSync(argsLog, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [] };
}

const inLog = async (r, re) => { for (let i = 0; i < 200 && !re.test(r.log()); i++) await new Promise(res => setTimeout(res, 20)); assert.match(r.log(), re); };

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

test('findTranscript: the known file wins, then a walk up from the folder, then any project dir; dir is always the session folder', async t => {
  const { findTranscript, transcriptOf } = require('../lib/headless');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-home-')); const was = process.env.HOME; process.env.HOME = home; t.after(() => { process.env.HOME = was; });
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-cwd-')); const sub = path.join(base, 'org', 'proj'); fs.mkdirSync(sub, { recursive: true });
  const put = f => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{}\n'); return f; };
  assert.strictEqual(findTranscript(sub, 'personal', SID, null), null);
  const atBase = put(transcriptOf(base, 'personal', SID));
  assert.deepStrictEqual(findTranscript(sub, 'personal', SID, null), { dir: sub, file: atBase });
  const known = put(path.join(home, '.claude', 'projects', '-elsewhere', SID + '.jsonl'));
  assert.deepStrictEqual(findTranscript(sub, 'personal', SID, known), { dir: sub, file: known });
  fs.rmSync(atBase);
  assert.deepStrictEqual(findTranscript(sub, 'personal', SID, null), { dir: sub, file: known });
  assert.deepStrictEqual(findTranscript(sub, 'personal', SID, '/etc/' + SID + '.jsonl'), { dir: sub, file: known });
  assert.deepStrictEqual(findTranscript(path.join(base, 'gone'), 'personal', SID, known), { dir: null, file: known });
  assert.strictEqual(findTranscript(sub, 'company', SID, known), null);
  assert.strictEqual(findTranscript(sub, 'personal', 'not-a-uuid', known), null);
});

describe('headless-runner', { concurrency: 4 }, () => {
test('a send with an id the runner already took is answered the same and not written again', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const send = (text, msgId) => k.op({ op: 'send', text, msgId });
  const first = await send('hi', 'one');
  const [again, other] = [await send('hi', 'one'), await send('hi', 'two')];
  assert.deepStrictEqual([again.ev, again.id, again.repeat], ['ack', first.id, true]);
  assert.notStrictEqual(other.id, first.id);
  assert.strictEqual((await k.op({ op: 'send', text: ' ', msgId: 'three' })).ev, 'error');
  assert.strictEqual((await send('later', 'three')).ev, 'ack');
  await inLog(r, /you.*: later/);
  assert.strictEqual(r.log().match(/you.*: hi/g).length, 2);
  await send('/clear', 'four');
  assert.strictEqual((await send('hi', 'one')).repeat, true);
});

test('a chat does not run under the name node, so stopping node by name leaves it alone', { skip: process.platform !== 'linux' }, async t => {
  const r = runner(t); await client(t, r.sock);
  assert.strictEqual(fs.readFileSync(`/proc/${r.p.pid}/comm`, 'utf8').trim(), 'beast-chat');
  assert.match(fs.readFileSync(`/proc/${r.p.pid}/cmdline`, 'utf8'), /headless-runner\.js/);
});

test('hello, send and streamed deltas; child started with clean env and --session-id', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot');
  assert.strictEqual(snap.sessionId, SID); assert.strictEqual(snap.v, 4); assert.deepStrictEqual([snap.tasks, snap.wake, snap.lastResult], [[], null, null]);
  assert.strictEqual((await k.op({ op: 'send', text: 'hi there' })).ev, 'ack');
  await k.until(e => e.ev === 'state' && e.state === 'working');
  const res = await k.until(e => e.ev === 'result');
  assert.strictEqual(res.subtype, 'success');
  assert.strictEqual(k.text(), 'Echo: hi there');
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  const { rate } = await k.until(e => e.ev === 'rate');
  assert.deepEqual([rate.fiveHourResetsAt, rate.sevenDayResetsAt], [1793275200, 1793779200]);
  const a = r.args()[0];
  assert.ok(a.argv.includes('--session-id') && a.argv.includes(SID) && !a.argv.includes('--resume'));
  assert.ok(a.argv.includes('--permission-prompt-tool') && a.argv.includes('--include-partial-messages'));
  assert.strictEqual(a.child, null); assert.strictEqual(a.config, null);
  await inLog(r, /you: hi there/); await inLog(r, /Echo: hi there/);
  assert.doesNotMatch(r.log(), /^\s*[❯>]/m);
});

test('--agent reaches claude and a bad name stops the runner', async t => {
  const r = runner(t, 'new', {}, ['--agent', 'db-expert']); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  const { argv } = r.args()[0];
  assert.strictEqual(argv[argv.indexOf('--agent') + 1], 'db-expert');
  const bad = runner(t, 'new', {}, ['--agent', '../x']);
  assert.strictEqual(await new Promise(done => bad.p.on('exit', done)), 2);
});

test('context: used from the last assistant usage, window from the result, /compact drops it to the post-compact size', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'ctx' && e.ctx.used === 5020 && e.ctx.window === 1000000);
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  k.clear(); await k.op({ op: 'send', text: '/compact' });
  await k.until(e => e.ev === 'ctx' && e.ctx.used === 1234 && e.ctx.window === 1000000);
  await k.until(e => e.ev === 'result');
  k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot');
  assert.deepStrictEqual(snap.ctx, { used: 1234, window: 1000000 });
});

test('a message sent while working is injected into the running turn', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'slow' });
  await k.until(e => e.ev === 'tool' && e.id === 't1');
  await k.op({ op: 'send', text: 'also this' });
  await k.until(e => e.ev === 'result');
  assert.match(k.text(), /got: also this/);
  assert.strictEqual(k.evs.filter(e => e.ev === 'result').length, 1);
  const tool = k.evs.find(e => e.ev === 'tool'); assert.strictEqual(tool.what, 'Wait a bit');
  assert.ok(k.evs.some(e => e.ev === 'tool-done' && e.id === 't1' && !e.error));
  await inLog(r, /you \(while working\): also this/);
});

test('interrupt ends the turn and the next message still works', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' });
  await k.until(e => e.ev === 'delta');
  await k.op({ op: 'interrupt' });
  const res = await k.until(e => e.ev === 'result');
  assert.strictEqual(res.reason, 'aborted_streaming');
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  k.clear();
  await k.op({ op: 'send', text: 'again' });
  await k.until(e => e.ev === 'result');
  assert.strictEqual(k.text(), 'Echo: again');
});

test('a question becomes pending and the chosen answer reaches claude', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'ask' });
  const p = await k.until(e => e.ev === 'pending');
  assert.strictEqual(p.req.kind, 'question'); assert.strictEqual(p.req.questions[0].question, 'Which color?');
  const k2 = await client(t, r.sock); k2.c.write('{"op":"hello"}\n');
  const snap = await k2.until(e => e.ev === 'snapshot');
  assert.strictEqual(snap.pending[0].rid, p.req.rid); assert.strictEqual(snap.state, 'working');
  assert.strictEqual((await k.op({ op: 'answer', rid: 'nope', decision: 'allow' })).ev, 'error');
  await k.op({ op: 'answer', rid: p.req.rid, decision: 'allow', answers: { 'Which color?': 'Blue' } });
  await k.until(e => e.ev === 'resolved' && e.rid === p.req.rid);
  await k.until(e => e.ev === 'result');
  assert.strictEqual(k.text(), 'answer: {"Which color?":"Blue"}');
});

test('a permission denied with a message reaches claude as the tool error', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'perm' });
  const p = await k.until(e => e.ev === 'pending');
  assert.strictEqual(p.req.kind, 'permission'); assert.strictEqual(p.req.what, 'Write x.txt'); assert.strictEqual(p.req.grant, undefined, 'a chat without limits is never offered a stricter mode');
  await k.op({ op: 'answer', rid: p.req.rid, decision: 'deny', message: 'not now' });
  await k.until(e => e.ev === 'result');
  assert.strictEqual(k.text(), 'denied: not now');
  assert.ok(k.evs.some(e => e.ev === 'tool-done' && e.error));
});

test('the end of a turn takes down its own requests, the one of a background agent waits for the answer', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'agentperm' });
  const own = await k.until(e => e.ev === 'pending' && e.req.tool === 'Write'), agent = await k.until(e => e.ev === 'pending' && e.req.tool === 'Bash');
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  assert.deepStrictEqual(k.evs.filter(e => e.ev === 'resolved').map(e => e.rid), [own.req.rid]);
  assert.deepStrictEqual((await snap(t, r)).pending.map(p => p.rid), [agent.req.rid]);
  assert.strictEqual((await k.op({ op: 'answer', rid: agent.req.rid, decision: 'allow' })).ev, 'ack');
  await k.until(() => k.text() === 'agent: allow');
  assert.deepStrictEqual((await snap(t, r)).pending, []);
});

test('allow for this chat hands claude its own suggestion, always with the session as destination', async t => {
  const r = runner(t, 'new', { FAKE_SUGGEST: JSON.stringify([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'localSettings' }]) }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'perm' });
  const p = await k.until(e => e.ev === 'pending');
  const session = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'session' }];
  assert.deepStrictEqual(p.req.grant, session);
  await k.op({ op: 'answer', rid: p.req.rid, decision: 'allow', scope: 'session' });
  await k.until(e => e.ev === 'result');
  assert.strictEqual(k.text(), 'written ' + JSON.stringify(session));
  const again = await k.op({ op: 'answer', rid: p.req.rid, decision: 'allow', scope: 'session' });
  assert.deepStrictEqual([again.ev, again.error], ['error', 'no such request']);
});

test('a chat that asks for edits is offered accepting them until it restarts', async t => {
  const r = runner(t, 'new', {}, ['--permission-mode', 'manual']); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'perm' });
  const p = await k.until(e => e.ev === 'pending');
  assert.deepStrictEqual(p.req.grant, [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]);
});

for (const [what, list] of [['missing', null], ['empty', []], ['of an unknown type', [{ type: 'grantAll' }]], ['that turns permissions off', [{ type: 'setMode', mode: 'bypassPermissions', destination: 'session' }]],
  ['with a broken rule', [{ type: 'addRules', rules: [{ ruleContent: 'x' }], behavior: 'allow' }]], ['that is half odd', [{ type: 'setMode', mode: 'acceptEdits' }, { type: 'addRules', rules: [{ toolName: 'Bash' }], behavior: 'deny' }]]])
  test(`a suggestion ${what} offers no grant, and asking for one is refused while Allow still works`, async t => {
    const r = runner(t, 'new', { FAKE_SUGGEST: JSON.stringify(list) }); const k = await client(t, r.sock);
    await k.op({ op: 'send', text: 'perm' });
    const p = await k.until(e => e.ev === 'pending');
    assert.strictEqual(p.req.grant, undefined);
    assert.strictEqual((await k.op({ op: 'answer', rid: p.req.rid, decision: 'allow', scope: 'session' })).ev, 'error');
    await k.op({ op: 'answer', rid: p.req.rid, decision: 'allow' });
    await k.until(e => e.ev === 'result');
    assert.strictEqual(k.text(), 'written');
  });

test('a plan approval is a question without questions; approving and declining both reach claude', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  k.c.write('{"op":"hello"}\n');
  await k.until(e => e.ev === 'snapshot');
  await k.op({ op: 'send', text: 'exitplan' });
  const first = await k.until(e => e.ev === 'pending');
  assert.strictEqual(first.req.kind, 'question'); assert.strictEqual(first.req.tool, 'ExitPlanMode');
  assert.strictEqual(first.req.questions, undefined); assert.match(first.req.input.plan, /first step/);
  assert.strictEqual((await k.op({ op: 'answer', rid: first.req.rid, decision: 'allow', answers: {} })).ev, 'ack');
  await k.until(e => e.ev === 'result');
  assert.match(k.text(), /plan approved/);
  k.clear();
  await k.op({ op: 'send', text: 'exitplan' });
  const second = await k.until(e => e.ev === 'pending');
  await k.op({ op: 'answer', rid: second.req.rid, decision: 'deny', message: 'The user wants to keep planning.' });
  await k.until(e => e.ev === 'result');
  assert.match(k.text(), /keep planning: The user wants to keep planning\./);
});

test('interrupting a pending question denies it and ends the turn', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'ask' });
  const p = await k.until(e => e.ev === 'pending');
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'resolved' && e.rid === p.req.rid);
  await k.until(e => e.ev === 'result');
  k.c.write('{"op":"hello"}\n'); k.clear();
  const snap = await k.until(e => e.ev === 'snapshot');
  assert.deepStrictEqual(snap.pending, []);
});

test('a client that connects mid-turn gets the text streamed so far', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' });
  await k.until(e => e.ev === 'delta' && k.text().length >= 8);
  const k2 = await client(t, r.sock); k2.c.write('{"op":"hello"}\n');
  const snap = await k2.until(e => e.ev === 'snapshot');
  assert.strictEqual(snap.state, 'working'); assert.strictEqual(snap.turn.text, 'Thinking');
  await k.op({ op: 'interrupt' });
});

test('when claude dies the runner stays up and the next send resumes the session', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hello' }); await k.until(e => e.ev === 'result');
  await k.op({ op: 'send', text: 'crash' });
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot' && e.state === 'exited');
  assert.match(snap.error, /fake crash/);
  k.clear();
  await k.op({ op: 'send', text: 'back' });
  await k.until(e => e.ev === 'result');
  assert.strictEqual(k.text(), 'Echo: back');
  const a = r.args(); assert.strictEqual(a.length, 2);
  assert.ok(a[1].argv.includes('--resume') && a[1].argv.includes(SID));
});

test('--start resume resumes, company account sets the config dir, unknown control requests get an error', async t => {
  const r = runner(t, 'resume'); const k = await client(t, r.sock);
  r.p.kill('SIGKILL');
  const r2 = (() => { const x = spawn(process.execPath, [RUNNER, '--sock', r.sock + '2', '--cwd', r.dir, '--session-id', SID, '--start', 'resume', '--claude', FAKE, '--account', 'company'], { env: { ...process.env, FAKE_ARGS: r.argsLog }, stdio: 'ignore' }); t.after(() => { try { x.kill('SIGKILL'); } catch {} }); return x; })();
  const k2 = await client(t, r.sock + '2');
  await k2.op({ op: 'send', text: 'hook' });
  await k2.op({ op: 'send', text: 'x' });
  await k2.until(e => e.ev === 'result');
  const a = r.args();
  assert.ok(a.filter(x => x.argv).every(x => x.argv.includes('--resume')));
  assert.ok(a.some(x => x.config && x.config.endsWith('.claude-company')));
  assert.ok(a.some(x => x.response && x.response.subtype === 'error' && x.response.request_id === 'h1'));
  assert.ok(k && r2);
});

test('an extra login runs claude with its own config dir', async t => {
  const cfg = path.join(os.tmpdir(), 'bd-hl-work', '.claude-work');
  const r = runner(t, 'new', {}, ['--account', 'work', '--config-dir', cfg]); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'result');
  assert.strictEqual(r.args()[0].config, cfg);
  await inLog(r, /\(work, /);
});

test('bad input is rejected without killing the runner; SIGTERM removes the socket and stops claude', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  k.c.write('not json\n');
  await k.until(e => e.ev === 'error' && e.error === 'bad json');
  assert.strictEqual(fs.statSync(r.sock).mode & 0o777, 0o600);
  assert.strictEqual(fs.statSync(path.dirname(r.sock)).mode & 0o777, 0o700);
  assert.strictEqual((await k.op({ op: 'send', text: '   ' })).ev, 'error');
  assert.strictEqual((await k.op({ op: 'nope' })).ev, 'error');
  await k.op({ op: 'send', text: 'hang' }); await k.until(e => e.ev === 'delta');
  const exited = new Promise(res => r.p.on('exit', res));
  r.p.kill('SIGTERM');
  await exited;
  assert.ok(!fs.existsSync(r.sock));
});

test('a stream line whose handler throws is skipped, and the turn and the next turn still finish', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'poison' });
  await k.until(e => e.ev === 'result');
  await inLog(r, /skipped a stream line/);
  k.clear();
  await k.op({ op: 'send', text: 'poisonresult' });
  const res = await k.until(e => e.ev === 'result' && e.reason === 'result line failed');
  assert.deepStrictEqual([res.subtype, res.text, res.isError], ['success', 'Echo: poisonresult', false]);
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  k.clear();
  await k.op({ op: 'send', text: 'again' });
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.strictEqual(k.text(), 'Echo: again');
  assert.strictEqual(r.p.exitCode, null);
});

test('a runner whose socket cannot be bound still exits', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hl-'));
  fs.writeFileSync(path.join(dir, 'file'), '');
  const p = spawn(process.execPath, [RUNNER, '--sock', path.join(dir, 'file', 's.sock'), '--cwd', dir, '--session-id', SID, '--start', 'new', '--claude', FAKE, '--name', 'claude-test'], { stdio: 'ignore' });
  t.after(() => { try { p.kill('SIGKILL'); } catch {} });
  const code = await new Promise(res => p.on('exit', res));
  assert.notStrictEqual(code, 0);
});

test('a runner replaced on the same socket path does not remove the new runner\'s socket when it exits', async t => {
  const a = runner(t); await client(t, a.sock);
  const b = spawn(process.execPath, [RUNNER, '--sock', a.sock, '--cwd', a.dir, '--session-id', SID, '--start', 'resume', '--claude', FAKE, '--name', 'claude-test'],
    { env: { ...process.env, FAKE_ARGS: a.argsLog }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { try { b.kill('SIGKILL'); } catch {} });
  const ino = fs.statSync(a.sock).ino;
  for (let i = 0; i < 100 && (!fs.existsSync(a.sock) || fs.statSync(a.sock).ino === ino); i++) await new Promise(r => setTimeout(r, 20));
  const exited = new Promise(res => a.p.on('exit', res));
  a.p.kill('SIGHUP'); await exited;
  assert.ok(fs.existsSync(a.sock));
  const kb = await client(t, a.sock);
  kb.c.write(JSON.stringify({ op: 'hello' }) + '\n'); await kb.until(e => e.ev === 'snapshot');
});

test('a runner whose socket file is removed listens again', async t => {
  const r = runner(t); const first = await client(t, r.sock);
  first.c.write(JSON.stringify({ op: 'hello' }) + '\n'); await first.until(e => e.ev === 'snapshot');
  fs.unlinkSync(r.sock);
  for (let i = 0; i < 150 && !fs.existsSync(r.sock); i++) await new Promise(res => setTimeout(res, 20));
  const k = await client(t, r.sock);
  k.c.write(JSON.stringify({ op: 'hello' }) + '\n'); await k.until(e => e.ev === 'snapshot');
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'delta');
});

test('a runner that is stopping refuses new messages instead of losing them', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'stubborn' }); await k.until(e => e.ev === 'delta');
  r.p.kill('SIGHUP'); await new Promise(res => setTimeout(res, 300));
  const late = await k.op({ op: 'send', text: 'too late' });
  assert.deepStrictEqual([late.ev, late.error], ['error', 'runner is stopping']);
});

test('child env drops CLAUDE_CODE_* except the compact window, and child files keep the normal umask', async t => {
  const touch = path.join(os.tmpdir(), `bd-hl-touch-${process.pid}`);
  t.after(() => { try { fs.unlinkSync(touch); } catch {} });
  const r = runner(t, 'new', { CLAUDE_CODE_OTHER: '1', CLAUDE_CODE_AUTO_COMPACT_WINDOW: '5', FAKE_TOUCH: touch });
  const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  const a = r.args()[0];
  assert.strictEqual(a.other, null); assert.strictEqual(a.window, '5');
  const mask = process.umask(); process.umask(mask);
  assert.strictEqual(fs.statSync(touch).mode & 0o777, 0o666 & ~mask);
});

test('resume of a conversation that was never saved falls back to a new session and keeps the message', async t => {
  const r = runner(t, 'resume', { FAKE_NO_CONV: '1' }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'first' });
  await k.until(e => e.ev === 'result');
  assert.strictEqual(k.text(), 'Echo: first');
  const a = r.args().filter(x => x.argv);
  assert.ok(a[0].argv.includes('--resume'));
  assert.ok(a[a.length - 1].argv.includes('--session-id') && a[a.length - 1].argv.includes(SID));
  k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot');
  assert.strictEqual(snap.error, null);
});

test('restart ends the turn, and a message sent during the restart goes to the new claude only', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' }); await k.until(e => e.ev === 'delta');
  await k.op({ op: 'restart' });
  await k.op({ op: 'send', text: 'after' });
  const res = await k.until(e => e.ev === 'result');
  assert.strictEqual(res.subtype, 'restarted');
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.match(k.text(), /Echo: after$/);
  const a = r.args().filter(x => x.argv);
  assert.strictEqual(a.length, 2); assert.ok(a[1].argv.includes('--resume'));
});

test('model and effort switch live, carry over a restart as --model / --effort, and unknown values are rejected', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  await k.until(e => e.ev === 'snapshot' && e.model === 'fake-model' && e.effort === 'high');
  assert.strictEqual((await k.op({ op: 'model', model: 'sonnet' })).ev, 'ack');
  assert.strictEqual((await k.op({ op: 'effort', effort: 'max' })).ev, 'ack');
  await k.until(e => e.ev === 'snapshot' && e.model === 'claude-sonnet-9' && e.effort === 'max');
  assert.strictEqual((await k.op({ op: 'model', model: 'gpt' })).ev, 'error');
  assert.strictEqual((await k.op({ op: 'effort', effort: 'turbo' })).ev, 'error');
  await inLog(r, /model sonnet/); await inLog(r, /effort max/);
  k.clear();
  await k.op({ op: 'restart' }); await k.op({ op: 'send', text: 'again' });
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  const a = r.args().filter(x => x.argv);
  assert.strictEqual(a.length, 2);
  assert.deepStrictEqual(a[1].argv.slice(a[1].argv.indexOf('--model'), a[1].argv.indexOf('--append-system-prompt')), ['--model', 'sonnet', '--effort', 'max']);
  await k.until(e => e.ev === 'snapshot' && e.model === 'claude-sonnet-9' && e.effort === 'max');
});

test('a chat without a message yet tells the model and effort it was started with', async t => {
  const r = runner(t, 'new', {}, ['--model', 'sonnet', '--effort', 'low']); const k = await client(t, r.sock);
  k.c.write(JSON.stringify({ op: 'hello' }) + '\n'); await k.until(e => e.ev === 'snapshot' && e.model === 'sonnet' && e.effort === 'low');
});

test('a claude binary that cannot be started ends in exited with an error, and the runner stays up', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hl-'));
  const sock = path.join(dir, 's.sock');
  const p = spawn(process.execPath, [RUNNER, '--sock', sock, '--cwd', dir, '--session-id', SID, '--start', 'new', '--claude', path.join(dir, 'no-such-claude')], { env: { ...process.env, PATH: dir }, stdio: 'ignore' });
  t.after(() => { try { p.kill('SIGKILL'); } catch {} });
  const k = await client(t, sock);
  await k.op({ op: 'send', text: 'x' });
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot' && e.state === 'exited');
  assert.match(snap.error, /cannot start/); assert.strictEqual(snap.turn, null);
  assert.strictEqual((await k.op({ op: 'send', text: 'y' })).ev, 'ack');
});

test('a pinned claude path that is gone falls back to claude from PATH and keeps the message', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hl-'));
  const sock = path.join(dir, 's.sock'), bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} "$@"\n`, { mode: 0o755 });
  const p = spawn(process.execPath, [RUNNER, '--sock', sock, '--cwd', dir, '--session-id', SID, '--start', 'new', '--claude', path.join(dir, 'gone', '2.0.0')], { env: { ...process.env, PATH: bin + ':/usr/bin:/bin' }, stdio: 'ignore' });
  t.after(() => { try { p.kill('SIGKILL'); } catch {} });
  const k = await client(t, sock);
  await k.op({ op: 'send', text: 'hello' });
  await k.until(e => e.ev === 'result');
  assert.ok(k.text().length > 0);
});

function fakeVersion(dir, ver) {
  const f = path.join(dir, ver);
  fs.writeFileSync(f, `#!/bin/sh\nFAKE_VERSION=${ver} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} "$@"\n`, { mode: 0o755 });
  return f;
}

test('upgrade while idle restarts claude now on the new binary and keeps the conversation', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hello' }); await k.until(e => e.ev === 'result');
  await k.until(e => e.ev === 'state' && e.state === 'idle');
  const bin = fakeVersion(r.dir, '7.7.7');
  const ack = await k.op({ op: 'upgrade', claude: bin });
  assert.strictEqual(ack.ev, 'ack'); assert.strictEqual(ack.when, 'now');
  for (let i = 0; i < 100 && r.args().length < 2; i++) await new Promise(res => setTimeout(res, 20));
  const a = r.args(); assert.strictEqual(a.length, 2); assert.ok(a[1].argv.includes('--resume') && a[1].argv.includes(SID));
  k.clear();
  await k.op({ op: 'send', text: 'again' }); await k.until(e => e.ev === 'result');
  assert.strictEqual(k.text(), 'Echo: again');
  k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot' && e.version === '7.7.7');
  assert.strictEqual(snap.claude, bin);
});

test('upgrade during a turn is refused as busy and leaves the binary alone; once idle it restarts on the new binary', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'slow' }); await k.until(e => e.ev === 'tool');
  const bin = fakeVersion(r.dir, '7.7.8');
  assert.strictEqual((await k.op({ op: 'upgrade', claude: bin })).when, 'busy');
  const res = await k.until(e => e.ev === 'result');
  assert.strictEqual(res.subtype, 'success');
  await new Promise(res2 => setTimeout(res2, 2000));
  assert.strictEqual(r.args().length, 1);
  k.c.write('{"op":"hello"}\n');
  const before = await k.until(e => e.ev === 'snapshot');
  assert.notStrictEqual(before.claude, bin);
  assert.strictEqual((await k.op({ op: 'upgrade', claude: bin })).when, 'now');
  for (const _ of Array(150)) { if (r.args().length >= 2) break; await new Promise(res2 => setTimeout(res2, 20)); }
  assert.strictEqual(r.args().length, 2);
  await k.op({ op: 'send', text: 'next' });
  await k.until(e => e.ev === 'snapshot' && e.version === '7.7.8');
});

test('upgrade after claude exited applies at the next start; a bad path is refused', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'crash' });
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  const bad = await k.op({ op: 'upgrade', claude: 'claude' });
  assert.strictEqual(bad.ev, 'error');
  assert.strictEqual((await k.op({ op: 'upgrade', claude: path.join(r.dir, 'missing') })).ev, 'error');
  const bin = fakeVersion(r.dir, '7.7.9');
  assert.strictEqual((await k.op({ op: 'upgrade', claude: bin })).when, 'next-start');
  assert.strictEqual(r.args().length, 1);
  await k.op({ op: 'send', text: 'back' });
  await k.until(e => e.ev === 'snapshot' && e.version === '7.7.9');
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.strictEqual(r.args().length, 2);
});

test('a message sent during the upgrade restart runs as a working turn that can be interrupted', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const bin = fakeVersion(r.dir, '7.8.0');
  assert.strictEqual((await k.op({ op: 'upgrade', claude: bin })).when, 'now');
  await k.op({ op: 'send', text: 'hang' });
  await k.until(e => e.ev === 'delta');
  k.c.write('{"op":"hello"}\n');
  const snap = await k.until(e => e.ev === 'snapshot' && e.turn);
  assert.strictEqual(snap.state, 'working');
  await k.op({ op: 'interrupt' });
  const res = await k.until(e => e.ev === 'result' && e.subtype !== 'restarted');
  assert.strictEqual(res.reason, 'aborted_streaming');
});

test('chat names: claude-chat-YYMMDD-HHMM, -n on collision, -<login> suffix', async () => {
  const { chatName } = require('../lib/headless');
  const d = new Date(2026, 9, 29, 9, 5);
  assert.strictEqual(await chatName(d, 'personal', async () => false), 'claude-chat-261029-0905');
  assert.strictEqual(await chatName(d, 'company', async () => false), 'claude-chat-261029-0905-company');
  assert.strictEqual(await chatName(d, 'work', async n => n === 'claude-chat-261029-0905-work'), 'claude-chat-261029-0905-2-work');
  const taken = new Set(['claude-chat-261029-0905', 'claude-chat-261029-0905-2']);
  assert.strictEqual(await chatName(d, 'personal', async n => taken.has(n)), 'claude-chat-261029-0905-3');
});

test('/clear moves the chat to the new conversation id: snapshot follows it and a restart resumes it, not the first id', async t => {
  const NEW = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const r = runner(t, 'resume', { FAKE_CLEAR_ID: NEW }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hello' }); await k.until(e => e.ev === 'result');
  k.clear(); await k.op({ op: 'send', text: '/clear' });
  const moved = await k.until(e => e.ev === 'snapshot' && e.sessionId === NEW);
  assert.strictEqual(moved.v, 4);
  await k.until(e => e.ev === 'result');
  await inLog(r, new RegExp(`conversation is now ${NEW} \\(was ${SID}\\)`));
  k.clear(); await k.op({ op: 'restart' });
  await k.until(e => e.ev === 'snapshot' && e.sessionId === NEW && e.childAt > 0 && e.state === 'idle');
  await k.op({ op: 'send', text: 'after' }); await k.until(e => e.ev === 'result');
  const a = r.args().filter(x => x.argv);
  assert.ok(a[a.length - 1].argv.includes('--resume') && a[a.length - 1].argv.includes(NEW) && !a[a.length - 1].argv.includes(SID));
  await inLog(r, new RegExp(`claude resume ${NEW}`));
});

test('the snapshot knows the version right after a start, from the binary path or from claude on PATH', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hl-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const versions = path.join(dir, 'versions'), bin = path.join(dir, 'bin'); fs.mkdirSync(versions); fs.mkdirSync(bin);
  const v1 = fakeVersion(versions, '3.4.5'); fs.symlinkSync(v1, path.join(bin, 'claude'));
  const sock = path.join(dir, 'run', 's.sock');
  const p = spawn(process.execPath, [RUNNER, '--sock', sock, '--cwd', dir, '--session-id', SID, '--start', 'new'], { env: { ...process.env, PATH: bin + ':/usr/bin:/bin' }, stdio: 'ignore' });
  t.after(() => { try { p.kill('SIGKILL'); } catch {} });
  const k = await client(t, sock);
  k.c.write('{"op":"hello"}\n');
  const first = await k.until(e => e.ev === 'snapshot');
  assert.strictEqual(first.claude, 'claude'); assert.strictEqual(first.version, '3.4.5'); assert.ok(first.childAt > 0);
  const v2 = fakeVersion(versions, '3.4.6');
  assert.strictEqual((await k.op({ op: 'restart', claude: 'claude' })).ev, 'error');
  k.clear(); const t0 = Date.now();
  assert.strictEqual((await k.op({ op: 'restart', claude: v2 })).ev, 'ack');
  const after = await k.until(e => e.ev === 'snapshot' && e.childAt >= t0);
  assert.strictEqual(after.version, '3.4.6'); assert.strictEqual(after.claude, v2);
});

test('--start fork forks the old conversation into the new id once, then resumes the new id', async t => {
  const OLD = '99999999-8888-4777-8666-555555555555';
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hl-home-')); t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hl-')); const sock = path.join(dir, 'run', 's.sock'), argsLog = path.join(dir, 'args.jsonl');
  const p = spawn(process.execPath, [RUNNER, '--sock', sock, '--cwd', dir, '--session-id', SID, '--start', 'fork', '--fork-from', OLD, '--claude', FAKE],
    { env: { ...process.env, HOME: home, FAKE_ARGS: argsLog }, stdio: 'ignore' });
  t.after(() => { try { p.kill('SIGKILL'); } catch {} });
  const k = await client(t, sock);
  await k.op({ op: 'send', text: 'x' }); await k.until(e => e.ev === 'result');
  const tdir = path.join(home, '.claude', 'projects', dir.replace(/[^A-Za-z0-9]/g, '-')); fs.mkdirSync(tdir, { recursive: true }); fs.writeFileSync(path.join(tdir, SID + '.jsonl'), '{}\n');
  await k.op({ op: 'send', text: 'crash' }); await k.until(e => e.ev === 'state' && e.state === 'exited');
  k.clear(); await k.op({ op: 'send', text: 'y' }); await k.until(e => e.ev === 'result');
  const a = fs.readFileSync(argsLog, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => x.argv);
  const tail = x => x.argv.slice(x.argv.indexOf('--settings') + 2, x.argv.indexOf('--append-system-prompt'));
  assert.deepStrictEqual(tail(a[0]), ['--resume', OLD, '--fork-session', '--session-id', SID]);
  assert.deepStrictEqual(tail(a[a.length - 1]), ['--resume', SID]);

  const bad = spawn(process.execPath, [RUNNER, '--sock', sock + 'b', '--cwd', dir, '--session-id', SID, '--start', 'fork', '--claude', FAKE], { stdio: 'ignore' });
  assert.strictEqual(await new Promise(r => bad.on('exit', r)), 2);
});

test('a send with a deadline keeps a clock file next to the socket until its result; a plain send makes none; the hook rides in --settings', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const clock = path.join(r.dir, 'run', 's.clock');
  assert.strictEqual((await k.op({ op: 'send', text: 'x', deadline: 'soon' })).error, 'deadline must be a future time in ms');
  assert.strictEqual((await k.op({ op: 'send', text: 'x', deadline: Date.now() - 1000 })).ev, 'error');
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  assert.ok(!fs.existsSync(clock));
  const argv = r.args().find(x => x.argv).argv;
  const hooks = JSON.parse(argv[argv.indexOf('--settings') + 1]).hooks.PostToolUse;
  assert.deepStrictEqual(hooks, [{ hooks: [{ type: 'command', command: `'${path.join(__dirname, '..', 'bin', 'run-clock.sh')}' '${clock}'`, timeout: 5 }] }]);
  k.clear();
  const deadline = Date.now() + 3600e3;
  assert.strictEqual((await k.op({ op: 'send', text: 'hang', deadline })).ev, 'ack');
  const [start, end] = fs.readFileSync(clock, 'utf8').trim().split(' ').map(Number);
  assert.ok(Math.abs(start - Date.now() / 1000) < 5);
  assert.strictEqual(end, Math.floor(deadline / 1000));
  await k.until(e => e.ev === 'state' && e.state === 'working');
  await k.op({ op: 'interrupt' }); await k.until(e => e.ev === 'result');
  assert.ok(!fs.existsSync(clock));
});

test('--side tells Claude with every message that it is a side chat; a plain chat gets no such note', async t => {
  const hooksOf = async args => {
    const r = runner(t, 'new', {}, args); const k = await client(t, r.sock);
    await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
    const argv = r.args().find(x => x.argv).argv;
    return JSON.parse(argv[argv.indexOf('--settings') + 1]).hooks.UserPromptSubmit;
  };
  const note = path.join(__dirname, '..', 'bin', 'side-note.sh');
  assert.deepStrictEqual(await hooksOf(['--side']), [{ hooks: [{ type: 'command', command: `'${note}'`, timeout: 5 }] }]);
  assert.strictEqual(await hooksOf([]), undefined);
  assert.match(require('child_process').execFileSync(note, { encoding: 'utf8' }), /side chat[^]*Do not continue/);
});

const logged = r => r.args().filter(x => x.argv).length;
const inboxIds = k => k.evs.filter(e => e.ev === 'inbox').map(e => e.inbox.map(m => m.id).join(','));

test('inbox: a send is acked with its id, waits in the inbox while claude works and leaves it when claude replays it', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const first = await k.op({ op: 'send', text: 'slow' });
  assert.strictEqual(first.id, 'm-1');
  await k.until(e => e.ev === 'tool' && e.id === 't1');
  assert.deepStrictEqual(inboxIds(k).slice(0, 2), ['m-1', '']);
  assert.ok(r.args()[0].argv.includes('--replay-user-messages'));
  const ack = await k.op({ op: 'send', text: '  also this  ' });
  assert.strictEqual(ack.id, 'm-2');
  const waiting = await k.until(e => e.ev === 'inbox' && e.inbox.length === 1 && e.inbox[0].id === 'm-2');
  assert.deepStrictEqual(Object.keys(waiting.inbox[0]).sort(), ['at', 'id', 'text']);
  assert.strictEqual(waiting.inbox[0].text, '  also this  '); assert.ok(Math.abs(waiting.inbox[0].at - Date.now()) < 5000);
  const k2 = await client(t, r.sock); k2.c.write('{"op":"hello"}\n');
  const snap = await k2.until(e => e.ev === 'snapshot');
  assert.deepStrictEqual(snap.inbox.map(m => m.id), ['m-2']);
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(inboxIds(k).slice(-1), ['']);
  await inLog(r, /claude took in: also this/);
});

test('inbox: messages still waiting at an interrupt are replayed together as the next turn and leave the inbox', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' }); await k.until(() => k.text() === 'Thinking');
  await k.op({ op: 'send', text: 'first' }); await k.op({ op: 'send', text: 'second' });
  await k.until(e => e.ev === 'inbox' && e.inbox.map(m => m.id).join(',') === 'm-2,m-3');
  k.clear();
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'result' && e.reason === 'aborted_streaming');
  await k.until(e => e.ev === 'inbox' && !e.inbox.length);
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.strictEqual(k.text(), 'Echo: first\nsecond');
  k.c.write('{"op":"hello"}\n');
  assert.deepStrictEqual((await k.until(e => e.ev === 'snapshot')).inbox, []);
});

test('inbox: messages claude never took in are dropped and logged when claude exits', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'die' }); await k.until(e => e.ev === 'delta');
  await k.op({ op: 'send', text: 'lost one' });
  await k.until(e => e.ev === 'inbox' && e.inbox.length === 1);
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  await k.until(e => e.ev === 'inbox' && !e.inbox.length);
  await inLog(r, /not taken in \(claude exited\): lost one/);
  k.clear(); await k.op({ op: 'send', text: 'back' }); await k.until(e => e.ev === 'result');
  assert.strictEqual(k.text(), 'Echo: back');
});

const snap = async (t, r) => { const k = await client(t, r.sock); k.c.write('{"op":"hello"}\n'); return k.until(e => e.ev === 'snapshot'); };
const lose = async (k, text, msgId, more) => {
  k.clear(); await k.op({ op: 'send', text: 'die' }); await k.until(e => e.ev === 'delta');
  const ack = await k.op({ op: 'send', text, msgId, ...more });
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  return ack;
};
const texts = list => list.map(d => d.text);

test('dropped: a message claude never took in is told with the inbox event and the snapshot, and the same id sends it once', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await lose(k, 'lost one', 'one');
  const told = await k.until(e => e.ev === 'inbox' && e.dropped.length);
  const { at, ...rest } = told.dropped[0];
  assert.deepStrictEqual(rest, { id: ack.id, msgId: 'one', text: 'lost one', why: 'claude exited' });
  assert.ok(Math.abs(at - Date.now()) < 5000);
  assert.deepStrictEqual(told.inbox, []);
  assert.deepStrictEqual((await snap(t, r)).dropped, told.dropped);
  k.clear();
  const [first, second] = await Promise.all([k.op({ op: 'send', text: 'lost one', msgId: 'one' }), k.op({ op: 'send', text: 'lost one', msgId: 'one' })]);
  assert.deepStrictEqual([first.repeat, second.repeat, second.id], [undefined, true, first.id]);
  assert.deepStrictEqual(k.evs.find(e => e.ev === 'inbox').dropped, []);
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.strictEqual(k.text(), 'Echo: lost one');
  assert.strictEqual((await k.op({ op: 'send', text: 'lost one', msgId: 'one' })).repeat, true);
});

test('dropped: two lost messages stay until each is sent again, an automatic message removes neither and a new one of yours removes both', async t => {
  const r = runner(t, 'new', { BD_HL_SEEN_MS: '1' }); const k = await client(t, r.sock);
  const two = async () => {
    k.clear(); await k.op({ op: 'send', text: 'die' }); await k.until(e => e.ev === 'delta');
    await k.op({ op: 'send', text: 'same', msgId: 'a' }); await k.op({ op: 'send', text: 'same', msgId: 'b' });
    await k.until(e => e.ev === 'inbox' && e.dropped.length === 2);
    await new Promise(res => setTimeout(res, 20));
  };
  const say = async (text, more) => { k.clear(); await k.op({ op: 'send', text, ...more }); await k.until(e => e.ev === 'result' && e.subtype === 'success'); return (await snap(t, r)).dropped.map(d => d.msgId); };
  await two();
  assert.deepStrictEqual(await say('resume'), ['a', 'b']);
  assert.deepStrictEqual(await say('queued', { msgId: 'job', steer: false }), ['a', 'b']);
  assert.deepStrictEqual(await say('same', { msgId: 'a' }), ['b']);
  assert.deepStrictEqual(await say('same', { msgId: 'b' }), []);
  await k.op({ op: 'send', text: 'hi', msgId: 'c' });
  const r2 = runner(t, 'new', { BD_HL_SEEN_MS: '1' }), k2 = await client(t, r2.sock);
  await lose(k2, 'gone', 'a'); await new Promise(res => setTimeout(res, 20));
  await k2.op({ op: 'send', text: 'something else', msgId: 'z' });
  await k2.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.deepStrictEqual((await snap(t, r2)).dropped, []);
});

test('dropped: a message sent right after the loss does not take the notice away before it could be read', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await lose(k, 'gone', 'a');
  await k.op({ op: 'send', text: 'typed meanwhile', msgId: 'b' });
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.deepStrictEqual(texts((await snap(t, r)).dropped), ['gone']);
});

test('dropped: what the transcript already holds was taken in, so it is not reported and its id stays refused', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-hl-home-')); t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const link = path.join(home, 'link'); fs.symlinkSync(fs.mkdtempSync(path.join(home, 'real-')), link);
  const r = runner(t, 'new', { HOME: home }, ['--cwd', link]); const k = await client(t, r.sock);
  const file = path.join(home, '.claude', 'projects', fs.realpathSync(link).replace(/[^A-Za-z0-9]/g, '-'), SID + '.jsonl');
  const ids = () => JSON.parse(fs.readFileSync(path.join(r.dir, 'run', 's.lost'), 'utf8')).list.map(d => d.uuid);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await lose(k, 'late', 'a');
  const [uuid] = ids();
  fs.writeFileSync(file, JSON.stringify({ type: 'user', uuid }) + '\n');
  assert.strictEqual((await k.op({ op: 'send', text: 'late', msgId: 'a' })).repeat, true);
  assert.deepStrictEqual((await snap(t, r)).dropped, []);
  k.clear(); await k.op({ op: 'send', text: 'die' }); await k.until(e => e.ev === 'delta');
  await k.op({ op: 'send', text: 'kept', msgId: 'b' });
  fs.appendFileSync(file, JSON.stringify({ type: 'attachment', attachment: { source_uuid: ids()[0] } }) + '\n');
  await k.until(e => e.ev === 'state' && e.state === 'exited');
  assert.deepStrictEqual((await snap(t, r)).dropped, []);
  assert.strictEqual((await k.op({ op: 'send', text: 'kept', msgId: 'b' })).repeat, true);
});

test('dropped: a message you stopped and a slash command without an echo are not reported', async t => {
  const r = runner(t, 'new', { BD_HL_SWEEP_MS: '200', FAKE_NO_UUID: '1' }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'noecho-hang', msgId: 'a' }); await k.until(e => e.ev === 'delta');
  await k.op({ op: 'interrupt' });
  await inLog(r, /not taken in \(no echo from claude\): noecho-hang/);
  await k.op({ op: 'send', text: '/noecho', msgId: 'b' });
  await inLog(r, /not taken in \(no echo from claude\): \/noecho/);
  await k.op({ op: 'send', text: 'noecho', msgId: 'c' });
  await inLog(r, /not taken in \(no echo from claude\): noecho\x1b/);
  assert.deepStrictEqual((await snap(t, r)).dropped.map(d => [d.msgId, d.why]), [['c', 'no echo from claude']]);
});

test('dropped: a new runner for the same conversation still tells what was lost or was waiting, another conversation does not', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await lose(k, 'lost', 'a');
  await k.op({ op: 'send', text: 'hang' }); await k.until(() => k.text().endsWith('Thinking'));
  await k.op({ op: 'send', text: 'waiting' });
  const next = sid => {
    const p = spawn(process.execPath, [RUNNER, '--sock', r.sock, '--cwd', r.dir, '--session-id', sid, '--start', 'resume', '--claude', FAKE], { env: { ...process.env, FAKE_ARGS: r.argsLog }, stdio: 'ignore' });
    t.after(() => { try { p.kill('SIGKILL'); } catch {} });
    return p;
  };
  const stop = async p => { const gone = new Promise(done => p.on('exit', done)); p.kill('SIGTERM'); await gone; };
  await stop(r.p);
  const p = next(SID), after = (await snap(t, r)).dropped;
  assert.deepStrictEqual(after.map(d => [d.text, d.why]), [['lost', 'claude exited'], ['waiting', 'the chat restarted']]);
  assert.ok(after.every(d => d.msgId));
  const k2 = await client(t, r.sock), ack = await k2.op({ op: 'send', text: 'waiting', msgId: after[1].msgId });
  assert.ok(!after.some(d => d.id === ack.id) && !ack.repeat);
  await k2.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.deepStrictEqual(texts((await snap(t, r)).dropped), ['lost']);
  await stop(p);
  next('99999999-8888-4777-8666-555555555555');
  assert.deepStrictEqual((await snap(t, r)).dropped, []);
  assert.ok(!fs.existsSync(path.join(r.dir, 'run', 's.lost')));
});

test('inbox: a restart sends the waiting messages to the new claude under the same id', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' }); await k.until(() => k.text() === 'Thinking');
  await k.op({ op: 'send', text: 'keep me' });
  await k.until(e => e.ev === 'inbox' && e.inbox.length === 1);
  k.clear();
  await k.op({ op: 'restart' });
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.strictEqual(k.text(), 'Echo: keep me');
  assert.deepStrictEqual(inboxIds(k), ['']);
  const a = r.args().filter(x => x.argv); assert.strictEqual(a.length, 2); assert.ok(a[1].argv.includes('--resume'));
  await inLog(r, /sending again 1 message claude had not taken in yet/);
});

test('inbox: a message sent during a restart waits in the inbox until the new claude takes it', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' }); await k.until(e => e.ev === 'delta');
  await k.op({ op: 'restart' });
  const ack = await k.op({ op: 'send', text: 'after' });
  assert.ok(k.evs.some(e => e.ev === 'inbox' && e.inbox.some(m => m.id === ack.id)));
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.deepStrictEqual(inboxIds(k).slice(-1), ['']);
});

test('inbox: the echo is matched by uuid, so two messages with the same text each leave once', async t => {
  const r = runner(t, 'new', { BD_HL_SWEEP_MS: '60000' }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' }); await k.until(e => e.ev === 'delta');
  await k.op({ op: 'send', text: 'same' }); await k.op({ op: 'send', text: 'same' });
  await k.until(e => e.ev === 'inbox' && e.inbox.map(m => m.id).join(',') === 'm-2,m-3');
  k.clear();
  await k.op({ op: 'interrupt' });
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.deepStrictEqual(inboxIds(k), ['m-3', '']);
});

test('inbox: a slash command whose echo text never matches leaves by uuid; without a uuid it is swept after the turn', async t => {
  const r = runner(t, 'new', { BD_HL_SWEEP_MS: '60000' }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: '/compact' });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(inboxIds(k), ['m-1', '']);
  const r2 = runner(t, 'new', { FAKE_NO_UUID: '1', BD_HL_SWEEP_MS: '300' }); const k2 = await client(t, r2.sock);
  await k2.op({ op: 'send', text: '/compact' });
  await k2.until(e => e.ev === 'result');
  assert.deepStrictEqual(inboxIds(k2), ['m-1']);
  await k2.until(e => e.ev === 'inbox' && !e.inbox.length, 3000);
  await inLog(r2, /not taken in \(no echo from claude\): \/compact/);
  await k2.op({ op: 'restart' });
  for (let i = 0; i < 50 && logged(r2) < 2; i++) await new Promise(res => setTimeout(res, 20));
  assert.strictEqual(logged(r2), 2);
  assert.doesNotMatch(r2.log(), /sending again/);
});

test('inbox: a message claude ran without an echo is not sent again on restart; a newer one is, and the resumed claude only acks it', async t => {
  const seen = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-seen-')), 'seen');
  const r = runner(t, 'new', { BD_HL_SWEEP_MS: '60000', FAKE_SEEN: seen }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'noecho' }); await k.until(e => e.ev === 'result');
  await k.op({ op: 'send', text: 'noecho-hang' }); await k.until(e => e.ev === 'delta' && e.text === 'Thin');
  assert.deepStrictEqual(inboxIds(k).slice(-1), ['m-1,m-2']);
  k.clear();
  await k.op({ op: 'restart' });
  await k.until(e => e.ev === 'inbox' && !e.inbox.length);
  await inLog(r, /not taken in \(no echo from claude\): noecho\x1b/);
  await inLog(r, /sending again 1 message/);
  await new Promise(res => setTimeout(res, 200));
  const k2 = await client(t, r.sock); k2.c.write('{"op":"hello"}\n');
  const snap = await k2.until(e => e.ev === 'snapshot');
  assert.strictEqual(snap.state, 'idle'); assert.strictEqual(snap.turn, null);
  assert.ok(!k.evs.some(e => e.ev === 'delta'));
});

test('inbox: a merged echo with an unrelated message between its parts takes only its parts, with or without uuids', async t => {
  for (const env of [{ FAKE_MERGED_ONLY: '1' }, { FAKE_MERGED_ONLY: '1', FAKE_NO_UUID: '1' }]) {
    const r = runner(t, 'new', { BD_HL_SWEEP_MS: '60000', ...env }); const k = await client(t, r.sock);
    await k.op({ op: 'send', text: 'hang' }); await k.until(e => e.ev === 'delta');
    await k.op({ op: 'send', text: 'first' }); await k.op({ op: 'send', text: 'aside' }); await k.op({ op: 'send', text: 'second' });
    await k.until(e => e.ev === 'inbox' && e.inbox.length === 3);
    k.clear();
    await k.op({ op: 'interrupt' });
    await k.until(e => e.ev === 'inbox' && !e.inbox.length);
    assert.deepStrictEqual(inboxIds(k), ['m-3', ''], JSON.stringify(env));
  }
});

test('inbox: an echo the old claude sends while a restart stops it still counts, so the message is not sent twice', async t => {
  const r = runner(t, 'new', { FAKE_TERM_ECHO: '1' }); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' }); await k.until(e => e.ev === 'delta');
  await k.op({ op: 'send', text: 'heard late' });
  await k.until(e => e.ev === 'inbox' && e.inbox.length === 1);
  k.clear();
  await k.op({ op: 'restart' });
  await k.until(e => e.ev === 'inbox' && !e.inbox.length);
  for (let i = 0; i < 50 && logged(r) < 2; i++) await new Promise(res => setTimeout(res, 20));
  assert.strictEqual(logged(r), 2);
  await new Promise(res => setTimeout(res, 200));
  assert.doesNotMatch(r.log(), /sending again/);
  assert.ok(!k.evs.some(e => e.ev === 'delta'));
});

const systemPrompts = r => r.args().filter(x => x.argv).map(x => x.argv.flatMap((a, i) => a === '--append-system-prompt' ? [x.argv[i + 1]] : []));

test('every chat gets one system prompt that names bd-secret, bd-sudo, bd-wait, bd-chat and bd-clear, with the plan question only when asked for', async t => {
  const on = runner(t, 'new', {}, ['--plan-ask', 'on']); const k = await client(t, on.sock);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  const [[prompt]] = systemPrompts(on);
  assert.match(prompt, /bd-secret/); assert.match(prompt, /bd-sudo/); assert.match(prompt, /600000 ms/); assert.match(prompt, /bd-wait <task-id>/); assert.match(prompt, /bd-chat new/); assert.match(prompt, /bd-clear "<note>"/);
  assert.match(prompt, /"Make a plan\?"/); assert.match(prompt, /Fable writes the plan/);

  const off = runner(t); const ko = await client(t, off.sock);
  await ko.op({ op: 'send', text: 'hi' }); await ko.until(e => e.ev === 'result');
  const [[bare]] = systemPrompts(off);
  assert.match(bare, /bd-secret/); assert.doesNotMatch(bare, /Make a plan/);
});

test('a bot access prompt is joined to the chat prompt in the same single --append-system-prompt', async t => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-acc-'));
  require('../lib/accesses').set(profile, { name: 'SHOP_KEY', value: 'x', note: 'the shop' });
  const r = runner(t, 'new', {}, ['--accesses', profile, '--plan-ask', 'on']); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  const [prompts] = systemPrompts(r);
  assert.strictEqual(prompts.length, 1);
  assert.match(prompts[0], /bd-secret/); assert.match(prompts[0], /Make a plan/); assert.match(prompts[0], /Accesses, as environment variables: SHOP_KEY \(the shop\)/);
});

const pause = ms => new Promise(res => setTimeout(res, ms));
const moves = r => r.args().filter(x => x.request && x.request.subtype === 'background_tasks').map(x => x.request.tool_use_id);
const doneTools = k => k.evs.filter(e => e.ev === 'tool-done').map(e => e.id);
async function working(t, text, env = {}, args = []) {
  const r = runner(t, 'new', { BD_HL_MOVE_MS: '50', ...env }, args); const k = await client(t, r.sock);
  await k.op({ op: 'send', text }); await k.until(e => e.ev === 'tool');
  return { r, k };
}

for (const name of ['Bash', 'Agent'])
  test(`send now: a running ${name} moves to the background, the message is read at once and the moved work counts as awaited until it ends`, async t => {
    const { r, k } = await working(t, 'run ' + name, { FAKE_TOOL_MS: '8000', FAKE_ENDS_MS: '600' });
    await pause(50);
    const at = Date.now();
    await k.op({ op: 'send', text: 'read me' });
    await k.until(e => e.ev === 'inbox' && !e.inbox.length && k.evs.some(x => x.ev === 'inbox' && x.inbox.some(m => m.id === 'm-2')) && k.evs.indexOf(e) > k.evs.findIndex(x => x.ev === 'inbox' && x.inbox.some(m => m.id === 'm-2')));
    assert.ok(Date.now() - at < 2000);
    await k.until(e => e.ev === 'result');
    assert.match(k.text(), /got: read me/);
    assert.deepStrictEqual(moves(r), ['r1']);
    const k2 = await client(t, r.sock); k2.c.write('{"op":"hello"}\n');
    const snap = await k2.until(e => e.ev === 'snapshot');
    assert.deepStrictEqual(snap.tasks.map(x => [x.id, x.toolUseId, x.awaited]), [['k1', 'r1', true]]);
    const { waitingOn, holds } = require('../lib/donepush');
    assert.strictEqual(holds(waitingOn({ askedAt: at }, { ...snap, inbox: [] })), true);
    const wake = await k.until(e => e.ev === 'wake');
    assert.deepStrictEqual([wake.wake.taskId, wake.wake.outcome], ['k1', 'completed']);
    await k.until(e => e.ev === 'tasks' && !e.tasks.length);
  });

test('send now: a tool that is not registered yet is asked again until it moves', async t => {
  const { r, k } = await working(t, 'run Bash', { FAKE_TOOL_MS: '8000', FAKE_MOVE_LATE: '3' });
  await k.op({ op: 'send', text: 'read me' });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(moves(r), ['r1', 'r1', 'r1', 'r1']);
});

test('send now: two quick messages send one move', async t => {
  const { r, k } = await working(t, 'run Bash', { FAKE_TOOL_MS: '8000' });
  await pause(50);
  await Promise.all([k.op({ op: 'send', text: 'one' }), k.op({ op: 'send', text: 'two' })]);
  await k.until(e => e.ev === 'result');
  assert.match(k.text(), /got: one, two/);
  assert.deepStrictEqual(moves(r), ['r1']);
});

test('send now: a call that later calls of the same message wait behind stays in the foreground, the last one moves', async t => {
  const { r, k } = await working(t, 'run Bash,Bash', { FAKE_TOOL_MS: '600' });
  await k.op({ op: 'send', text: 'read me' });
  await k.until(e => e.ev === 'result');
  assert.ok(moves(r).length); assert.ok(moves(r).every(id => id === 'r2'));
  assert.deepStrictEqual(doneTools(k), ['r1', 'r2']);
  assert.deepStrictEqual(k.evs.filter(e => e.ev === 'tasks' && e.tasks.length).map(e => e.tasks[0].id).filter(id => id !== 'k2'), []);
});

test('send now: nothing moves while the message with the tool calls is still being written', async t => {
  const { r, k } = await working(t, 'run Bash,Read', { FAKE_TOOL_MS: '300', FAKE_GAP_MS: '300' });
  await k.op({ op: 'send', text: 'read me' });
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(moves(r), []);
});

for (const [what, text, next, args] of [['another tool', 'run Read', 'read me'], ['a command that already runs in the background', 'run Bash&', 'read me'], ['a slash command', 'run Bash', '/context'], ['a bot call', 'run Bash', 'read me', ['--exit-after-result']]])
  test(`send now: ${what} moves nothing`, async t => {
    const { r, k } = await working(t, text, { FAKE_TOOL_MS: '500' }, args);
    await k.op({ op: 'send', text: next });
    await k.until(e => e.ev === 'result');
    assert.ok(k.text().endsWith('got: ' + next));
    assert.deepStrictEqual(moves(r), []);
  });

test('send now: nothing moves while a permission waits, and the move goes out once it is answered', async t => {
  const { r, k } = await working(t, 'askrun', { FAKE_TOOL_MS: '8000' });
  const p = await k.until(e => e.ev === 'pending');
  await k.op({ op: 'send', text: 'read me' });
  await pause(250);
  assert.deepStrictEqual(moves(r), []);
  await k.op({ op: 'answer', rid: p.req.rid, decision: 'allow' });
  await k.until(e => e.ev === 'tool-done');
  assert.deepStrictEqual(moves(r), ['r1']);
});

test('send now: a claude that refuses the move is asked once and the message is read after the tool', async t => {
  const { r, k } = await working(t, 'run Bash', { FAKE_TOOL_MS: '500', FAKE_MOVE_ERROR: 'unknown subtype' });
  await k.op({ op: 'send', text: 'read me' });
  await k.until(e => e.ev === 'result');
  assert.match(k.text(), /got: read me/);
  assert.deepStrictEqual(moves(r), ['r1']);
  assert.ok(!k.evs.some(e => e.ev === 'tasks' || e.ev === 'error'));
});

test('send now: Stop ends the turn and no move is asked for after it', async t => {
  const { r, k } = await working(t, 'run Bash', { FAKE_TOOL_MS: '8000', FAKE_MOVE_LATE: '1000' });
  await k.op({ op: 'send', text: 'read me' });
  await k.op({ op: 'interrupt' });
  const res = await k.until(e => e.ev === 'result');
  assert.deepStrictEqual([res.reason, res.interrupted], ['aborted_streaming', true]);
  const n = moves(r).length;
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  assert.strictEqual(moves(r).length, n);
});

test('send now: a moved command that turns out to be a server no longer holds the chat, any other one still does', async t => {
  const { r, k } = await working(t, 'run Bash', { FAKE_TOOL_MS: '8000', FAKE_ENDS_MS: '8000' });
  await k.op({ op: 'send', text: 'read me' });
  await k.until(e => e.ev === 'result');
  const k2 = await client(t, r.sock); k2.c.write('{"op":"hello"}\n');
  const snap = await k2.until(e => e.ev === 'snapshot');
  assert.deepStrictEqual(snap.tasks.map(x => [x.id, x.awaited, x.moved]), [['k1', true, true]]);
  const { waitingOn, holds, MAX_WAIT } = require('../lib/donepush');
  const as = kind => waitingOn({ askedAt: 1 }, { ...snap, inbox: [] }, Date.now(), MAX_WAIT, () => kind);
  assert.deepStrictEqual([as('server').servers.map(x => x.id), holds(as('server'))], [['k1'], false]);
  for (const kind of ['work', null]) assert.deepStrictEqual([as(kind).shells.map(x => x.id), holds(as(kind))], [['k1'], true], String(kind));
});

for (const when of ['first', 'later'])
  test(`send now: a moved command named with bd-wait is strictly awaited (named ${when === 'first' ? 'before the move is answered' : 'after the move'})`, async t => {
    const { r, k } = await working(t, 'run Bash', { FAKE_TOOL_MS: '8000', FAKE_ENDS_MS: '8000', FAKE_BDWAIT: when });
    await k.op({ op: 'send', text: 'read me' });
    await k.until(e => e.ev === 'tool' && e.id === 'w1');
    await pause(200);
    const k2 = await client(t, r.sock); k2.c.write('{"op":"hello"}\n');
    const snap = await k2.until(e => e.ev === 'snapshot');
    assert.deepStrictEqual(snap.tasks.map(x => [x.id, x.awaited, x.moved]), [['k1', true, false]]);
    const { waitingOn, holds, MAX_WAIT } = require('../lib/donepush');
    assert.strictEqual(holds(waitingOn({ askedAt: 1 }, { ...snap, turn: null, state: 'idle', inbox: [] }, Date.now(), MAX_WAIT, () => 'server')), true);
  });

test('a message marked not to steer moves nothing and is read after the tool; a later Send now still moves it', async t => {
  const { r, k } = await working(t, 'run Bash', { FAKE_TOOL_MS: '500' });
  await k.op({ op: 'send', text: 'after the turn', steer: false });
  await k.until(e => e.ev === 'result');
  assert.match(k.text(), /got: after the turn/);
  assert.deepStrictEqual(moves(r), []);
  const two = await working(t, 'run Bash', { FAKE_TOOL_MS: '8000' });
  await two.k.op({ op: 'send', text: 'queued', steer: false });
  await pause(200);
  assert.deepStrictEqual(moves(two.r), []);
  await two.k.op({ op: 'send', text: 'now' });
  await two.k.until(e => e.ev === 'result');
  assert.deepStrictEqual(moves(two.r), ['r1']);
});

function suggesting(t, { on = true, version = '2.1.358', env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sg-')), bin = path.join(dir, version), from = path.join(dir, 'settings.json');
  fs.writeFileSync(bin, `#!/usr/bin/env node\nrequire(${JSON.stringify(FAKE)});\n`, { mode: 0o755 });
  const set = v => fs.writeFileSync(from, JSON.stringify({ promptSuggestions: v }));
  set(on);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { ...runner(t, 'new', env, ['--suggest-from', from], bin), set, flagged: args => args.argv.includes('--prompt-suggestions') };
}
const hello = async (t, sock) => { const k = await client(t, sock); k.c.write('{"op":"hello"}\n'); return k.until(e => e.ev === 'snapshot'); };
const suggestingClient = async (t, r) => { for (let i = 0; i < 100 && !fs.existsSync(r.sock); i++) await pause(20); const k = await client(t, r.sock); await pause(50); return k; };

test('a suggestion after the result is kept while idle, survives a reconnect and goes when the next turn starts', async t => {
  const r = suggesting(t);
  const k = await suggestingClient(t, r);
  await k.op({ op: 'send', text: 'hello' });
  const got = await k.until(e => e.ev === 'suggestion');
  assert.strictEqual(got.suggestion.text, 'Run the tests');
  assert.ok(got.suggestion.id);
  const snap = await hello(t, r.sock);
  assert.deepStrictEqual([snap.state, snap.suggestion], ['idle', got.suggestion]);
  assert.ok(!k.evs.slice(k.evs.indexOf(got)).some(e => e.ev === 'state'));
  k.clear();
  await k.op({ op: 'send', text: 'hang' });
  await k.until(e => e.ev === 'delta');
  assert.strictEqual((await hello(t, r.sock)).suggestion, null);
  await k.op({ op: 'interrupt' });
});

test('a suggestion that arrives while a turn runs is dropped, and a long one is cut to one line', async t => {
  const r = suggesting(t, { env: { FAKE_NEXT: 'line one\n\n' + 'x'.repeat(2000) } });
  const k = await suggestingClient(t, r);
  await k.op({ op: 'send', text: 'stray' });
  const got = await k.until(e => e.ev === 'suggestion');
  assert.strictEqual(k.evs.filter(e => e.ev === 'suggestion').length, 1);
  assert.ok(k.evs.indexOf(got) > k.evs.findIndex(e => e.ev === 'result'));
  assert.strictEqual(got.suggestion.text.length, 500);
  assert.ok(got.suggestion.text.startsWith('line one x'));
});

test('an empty suggestion is dropped', async t => {
  const r = suggesting(t, { env: { FAKE_NEXT: '  ' } });
  const k = await suggestingClient(t, r);
  await k.op({ op: 'send', text: 'hello' });
  await k.until(e => e.ev === 'result');
  await pause(200);
  assert.ok(!k.evs.some(e => e.ev === 'suggestion'));
});

test('the flag goes out only with the switch on, read again each time claude starts', async t => {
  const r = suggesting(t, { on: false });
  const k = await suggestingClient(t, r);
  for (let i = 0; i < 100 && !r.args().length; i++) await pause(20);
  assert.strictEqual(r.flagged(r.args()[0]), false);
  r.set(true);
  await k.op({ op: 'restart' });
  for (let i = 0; i < 100 && r.args().length < 2; i++) await pause(20);
  assert.strictEqual(r.flagged(r.args()[1]), true);
});

test('an older or unknown claude never gets the flag', async t => {
  for (const version of ['2.1.355', 'claude-dev']) {
    const r = suggesting(t, { version });
    await suggestingClient(t, r);
    for (let i = 0; i < 100 && !r.args().length; i++) await pause(20);
    assert.strictEqual(r.flagged(r.args()[0]), false, version);
  }
});

test('only an ordinary Claude chat is asked for suggestions, and the dashboard carries them', () => {
  const headless = require('../lib/headless');
  assert.strictEqual(headless.suggestArgs('claude-plain', { model: 'sonnet' })[0], '--suggest-from');
  for (const extra of [{ settings: '/p/s.json' }, { agent: 'x' }, { accesses: '/p' }, { exitAfterResult: true }, { side: true }]) assert.deepStrictEqual(headless.suggestArgs('claude-plain', extra), []);
  const snap = { pending: [] };
  headless.apply(snap, { ev: 'suggestion', suggestion: { id: 'a', text: 'Go on' } });
  headless.apply(snap, { ev: 'state', state: 'idle' });
  assert.strictEqual(snap.suggestion.text, 'Go on');
  headless.apply(snap, { ev: 'state', state: 'working' });
  assert.strictEqual(snap.suggestion, null);
});
});
