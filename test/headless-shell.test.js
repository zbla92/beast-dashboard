const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const headless = require('../lib/headless');

const RUNNER = path.join(__dirname, '..', 'bin', 'headless-runner.js');
const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const SID = '11111111-2222-4333-8444-555555555555';
const NODE = process.execPath;
const MARK = 'bd-shell-test';
const wait = ms => new Promise(r => setTimeout(r, ms));

function runner(t, extraEnv = {}, cwd = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sh-')), home = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sh-home-'));
  const sock = path.join(dir, 'run', 's.sock'), input = path.join(dir, 'input.jsonl'), pidf = path.join(dir, 'pid');
  const p = spawn(NODE, [RUNNER, '--sock', sock, '--cwd', cwd || dir, '--session-id', SID, '--start', 'new', '--claude', FAKE, '--name', 'claude-test'],
    { env: { ...process.env, HOME: home, SHELL: '/bin/sh', FAKE_INPUT: input, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; p.stdout.on('data', d => { log += d; });
  t.after(() => {
    try { p.kill('SIGKILL'); } catch {}
    const pid = fs.existsSync(pidf) ? +fs.readFileSync(pidf, 'utf8').trim() : 0;
    if (pid && alive(pid) && fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(MARK)) try { process.kill(pid, 'SIGKILL'); } catch {}
  });
  return { p, sock, dir, home, pidf, log: () => log, inputs: () => fs.existsSync(input) ? fs.readFileSync(input, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [] };
}

async function client(t, sock) {
  for (let i = 0; i < 100 && !fs.existsSync(sock); i++) await wait(20);
  const c = net.connect(sock); await new Promise((r, j) => { c.once('connect', r); c.once('error', j); });
  t.after(() => c.destroy());
  const evs = [], waiters = []; let buf = '', cid = 0;
  c.setEncoding('utf8');
  c.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const o = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); evs.push(o); for (const w of waiters.splice(0)) w(); } });
  const until = async (pred, ms = 6000) => {
    const end = Date.now() + ms;
    for (;;) { const hit = evs.find(pred); if (hit) return hit; if (Date.now() > end) throw new Error('timeout; got ' + JSON.stringify(evs.map(e => e.ev))); await new Promise(r => { waiters.push(r); setTimeout(r, 50); }); }
  };
  const op = o => { const id = 'c' + ++cid; c.write(JSON.stringify({ ...o, cid: id }) + '\n'); return until(e => (e.ev === 'ack' || e.ev === 'error') && e.cid === id); };
  const ended = id => until(e => e.ev === 'shell' && e.shell.id === id && e.shell.state !== 'running');
  const snap = async () => { const n = evs.length; c.write('{"op":"hello"}\n'); return until(e => e.ev === 'snapshot' && evs.indexOf(e) >= n); };
  return { c, evs, until, op, ended, snap };
}

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
async function pidOf(r) { for (let i = 0; i < 200 && !(fs.existsSync(r.pidf) && fs.readFileSync(r.pidf, 'utf8').trim()); i++) await wait(20); return +fs.readFileSync(r.pidf, 'utf8').trim(); }
async function gone(pid) { for (let i = 0; i < 200 && alive(pid); i++) await wait(20); return !alive(pid); }
const lingering = (r, js = 'setTimeout(()=>{},60000)') => `${NODE} -e '${js}' ${MARK} & echo $! > ${r.pidf}; wait`;
const inLog = async (r, re) => { for (let i = 0; i < 200 && !re.test(r.log()); i++) await wait(20); assert.match(r.log(), re); };
const userInputs = (r, text) => r.inputs().filter(x => Array.isArray(x) ? x[x.length - 1].text === text : x === text);

describe('headless-shell', { concurrency: 4 }, () => {
test('shell: runs in the session folder with a clean env, streams output, and the next message carries it as bash blocks', async t => {
  const r = runner(t, { FAKE_NO_UUID: '1' }); const k = await client(t, r.sock);
  const cwd = fs.realpathSync(r.dir);
  const cmd = `pwd; echo "$TERM $NO_COLOR"; printf '\\033[31mred\\033[0m\\r\\n'; echo err >&2; ${NODE} -e 'setTimeout(()=>{},400)'; exit 3`;
  const ack = await k.op({ op: 'shell', cmd: '  ' + cmd + '  ' });
  assert.strictEqual(ack.ev, 'ack'); assert.match(ack.id, /^s-\d+$/);
  const started = k.evs.find(e => e.ev === 'shell' && e.shell.id === ack.id);
  assert.deepStrictEqual({ ...started.shell, at: 0 }, { id: ack.id, cmd, state: 'running', code: null, at: 0, end: null, out: '', cut: false, signal: null, stdin: 'open', waiting: false });
  await k.until(e => e.ev === 'shell-out' && e.id === ack.id);
  const end = (await k.ended(ack.id)).shell;
  assert.strictEqual(end.state, 'done'); assert.strictEqual(end.code, 3); assert.ok(end.end >= end.at);
  assert.match(end.out, new RegExp(`^${cwd}\\ndumb 1\\nred\\n`)); assert.match(end.out, /err\n/); assert.doesNotMatch(end.out, /[\x1b\r]/);
  const streamed = k.evs.filter(e => e.ev === 'shell-out' && e.id === ack.id).map(e => e.chunk).join('');
  assert.strictEqual(streamed, end.out);
  assert.deepStrictEqual((await k.snap()).shells, [end]);
  await inLog(r, /\$ pwd; echo/); await inLog(r, /\[exit 3\]/);
  await k.op({ op: 'send', text: 'hi' });
  await k.until(e => e.ev === 'shells' && !e.shells.length);
  await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(userInputs(r, 'hi')[0], [
    { type: 'text', text: `<bash-input>${cmd}</bash-input>` },
    { type: 'text', text: `<bash-stdout>${cwd}\ndumb 1\nred\n</bash-stdout><bash-stderr>err\n\nExit code 3</bash-stderr>` },
    { type: 'text', text: 'hi' }]);
  assert.ok(k.evs.some(e => e.ev === 'inbox' && e.inbox.some(m => m.text === 'hi')));
  await k.until(e => e.ev === 'inbox' && !e.inbox.length);
  const after = await k.snap();
  assert.deepStrictEqual(after.shells, []); assert.deepStrictEqual(after.inbox, []);
  await k.op({ op: 'send', text: 'plain' }); await k.until(e => e.ev === 'result' && k.evs.filter(x => x.ev === 'result').length === 2);
  assert.strictEqual(userInputs(r, 'plain')[0], 'plain');
});

test('shell: one command at a time, a running one is not attached, stop kills the whole process group', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: lingering(r) });
  const pid = await pidOf(r); assert.ok(alive(pid));
  assert.deepStrictEqual([(await k.op({ op: 'shell', cmd: 'echo two' })).error], ['a command is still running']);
  assert.strictEqual((await k.op({ op: 'shell-drop', id: ack.id })).error, 'the command is still running');
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  assert.strictEqual(userInputs(r, 'hi')[0], 'hi');
  assert.strictEqual((await k.snap()).shells[0].state, 'running');
  assert.strictEqual((await k.op({ op: 'shell-stop', id: 's-99' })).ev, 'error');
  assert.strictEqual((await k.op({ op: 'shell-stop', id: ack.id })).ev, 'ack');
  const end = (await k.ended(ack.id)).shell;
  assert.strictEqual(end.state, 'stopped'); assert.ok(await gone(pid));
  await inLog(r, /\[stopped\]/);
  assert.strictEqual((await k.op({ op: 'shell-stop', id: ack.id })).error, 'no such running command');
  await k.op({ op: 'send', text: 'next' }); await k.until(e => e.ev === 'result' && k.evs.filter(x => x.ev === 'result').length === 2);
  assert.match(userInputs(r, 'next')[0][1].text, /<bash-stderr>\nStopped by the user<\/bash-stderr>$/);
  assert.strictEqual((await k.op({ op: 'shell', cmd: '   ' })).error, 'cmd must be 1..10000 chars');
  assert.strictEqual((await k.op({ op: 'shell', cmd: 'x'.repeat(10001) })).error, 'cmd must be 1..10000 chars');
});

test('shell: a command that ignores SIGTERM is killed with SIGKILL after 3 s', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ready = r.pidf + '.ready';
  const ack = await k.op({ op: 'shell', cmd: `trap '' TERM; ${lingering(r, `process.on("SIGTERM",()=>{});require("fs").writeFileSync("${ready}","");setTimeout(()=>{},60000)`)}` });
  const pid = await pidOf(r);
  for (let i = 0; i < 200 && !fs.existsSync(ready); i++) await wait(20);
  const t0 = Date.now();
  await k.op({ op: 'shell-stop', id: ack.id });
  await wait(500); assert.ok(alive(pid));
  assert.strictEqual((await k.ended(ack.id)).shell.state, 'stopped');
  assert.ok(Date.now() - t0 >= 2900); assert.ok(await gone(pid));
});

test('shell: BD_HL_SHELL_MS times a command out and the note says so', async t => {
  const r = runner(t, { BD_HL_SHELL_MS: '1000' }); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: lingering(r) });
  const pid = await pidOf(r);
  const end = (await k.ended(ack.id)).shell;
  assert.strictEqual(end.state, 'timeout'); assert.ok(await gone(pid));
  await inLog(r, /\[timed out\]/);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  assert.match(userInputs(r, 'hi')[0][1].text, /<bash-stderr>\nTimed out after 1 s<\/bash-stderr>$/);
});

test('shell: drop removes a finished command so claude never gets it', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: 'echo secret' });
  await k.ended(ack.id);
  assert.strictEqual((await k.op({ op: 'shell-drop', id: 's-99' })).error, 'no such command');
  assert.strictEqual((await k.op({ op: 'shell-drop', id: ack.id })).ev, 'ack');
  await k.until(e => e.ev === 'shells' && !e.shells.length);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  assert.strictEqual(userInputs(r, 'hi')[0], 'hi');
});

test('shell: at most the last 5 finished commands are kept, oldest first', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  for (let i = 1; i <= 6; i++) await k.ended((await k.op({ op: 'shell', cmd: `echo n${i}` })).id);
  assert.deepStrictEqual((await k.snap()).shells.map(e => e.cmd), ['echo n2', 'echo n3', 'echo n4', 'echo n5', 'echo n6']);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  const got = userInputs(r, 'hi')[0];
  assert.strictEqual(got.length, 11);
  assert.deepStrictEqual(got.filter((b, i) => i % 2 === 0 && i < 10).map(b => b.text), [2, 3, 4, 5, 6].map(i => `<bash-input>echo n${i}</bash-input>`));
  assert.strictEqual(got[1].text, '<bash-stdout>n2\n</bash-stdout><bash-stderr></bash-stderr>');
});

test('shell: a command killed by a signal we did not send ends done with the signal and a note', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: 'kill -9 $$' });
  const end = (await k.ended(ack.id)).shell;
  assert.strictEqual(end.state, 'done'); assert.strictEqual(end.code, null); assert.strictEqual(end.signal, 'SIGKILL');
  await inLog(r, /\[killed SIGKILL\]/);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  assert.match(userInputs(r, 'hi')[0][1].text, /<bash-stderr>\nKilled by SIGKILL<\/bash-stderr>$/);
  const ok = await k.op({ op: 'shell', cmd: 'true' });
  assert.strictEqual((await k.ended(ok.id)).shell.signal, null);
});

test('shell: a slash command attaches nothing, the entries wait for the next message', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.ended((await k.op({ op: 'shell', cmd: 'echo waits' })).id);
  await k.op({ op: 'send', text: '/help' }); await k.until(e => e.ev === 'result');
  assert.strictEqual(userInputs(r, '/help')[0], '/help');
  assert.strictEqual((await k.snap()).shells.length, 1);
  await k.op({ op: 'send', text: 'real' }); await k.until(e => e.ev === 'result' && k.evs.filter(x => x.ev === 'result').length === 2);
  assert.deepStrictEqual(userInputs(r, 'real')[0].map(b => b.text), ['<bash-input>echo waits</bash-input>', '<bash-stdout>waits\n</bash-stdout><bash-stderr></bash-stderr>', 'real']);
});

test('shell: a message re-sent after a restart keeps its bash blocks', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'send', text: 'hang' }); await k.until(e => e.ev === 'delta');
  await k.ended((await k.op({ op: 'shell', cmd: 'echo kept' })).id);
  await k.op({ op: 'send', text: 'keep me' });
  await k.until(e => e.ev === 'inbox' && e.inbox.length === 1);
  for (let i = 0; i < 200 && !userInputs(r, 'keep me').length; i++) await wait(20);
  await k.op({ op: 'restart' });
  await k.until(e => e.ev === 'result' && e.subtype === 'success');
  await k.until(e => e.ev === 'inbox' && !e.inbox.length);
  for (let i = 0; i < 200 && userInputs(r, 'keep me').length < 2; i++) await wait(20);
  const sent = userInputs(r, 'keep me');
  assert.strictEqual(sent.length, 2); assert.deepStrictEqual(sent[0], sent[1]);
  assert.deepStrictEqual(sent[0].map(b => b.text), ['<bash-input>echo kept</bash-input>', '<bash-stdout>kept\n</bash-stdout><bash-stderr></bash-stderr>', 'keep me']);
});

test('shell: a message claude never took in leaves its bash blocks to the next one, also when you stopped it, unless the transcript has it', async t => {
  const r = runner(t, { BD_HL_SWEEP_MS: '200', FAKE_NO_UUID: '1' }); const k = await client(t, r.sock);
  const sent = async text => { for (let i = 0; i < 200 && !userInputs(r, text).length; i++) await wait(20); return userInputs(r, text)[0]; };
  const blocks = ['<bash-input>echo one</bash-input>', '<bash-stdout>one\n</bash-stdout><bash-stderr></bash-stderr>'];
  await k.ended((await k.op({ op: 'shell', cmd: 'echo one' })).id);
  await k.op({ op: 'send', text: 'noecho-hang' }); await k.until(e => e.ev === 'delta');
  await k.op({ op: 'interrupt' });
  await inLog(r, /not taken in \(no echo from claude\): noecho-hang/);
  await k.op({ op: 'send', text: 'noecho' });
  assert.deepStrictEqual((await sent('noecho')).map(b => b.text), [...blocks, 'noecho']);
  await inLog(r, /not taken in \(no echo from claude\): noecho\x1b/);
  const file = path.join(r.home, '.claude', 'projects', fs.realpathSync(r.dir).replace(/[^A-Za-z0-9]/g, '-'), SID + '.jsonl');
  const lost = () => { try { return JSON.parse(fs.readFileSync(path.join(r.dir, 'run', 's.lost'), 'utf8')).list[0]; } catch { return null; } };
  for (let i = 0; i < 200 && !lost(); i++) await wait(20);
  const { uuid } = lost();
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ type: 'user', uuid }) + '\n');
  await k.op({ op: 'send', text: 'after' });
  assert.strictEqual(await sent('after'), 'after');
});

test('shell: output is capped at 64 KB with cut, claude gets the last 30000 chars of each stream with a cut note', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: `${NODE} -e 'process.stdout.write("x".repeat(70000) + "END")'` });
  const end = (await k.ended(ack.id)).shell;
  assert.strictEqual(end.out.length, 64 * 1024); assert.ok(end.out.endsWith('xEND')); assert.strictEqual(end.cut, true);
  await k.op({ op: 'send', text: 'hi' }); await k.until(e => e.ev === 'result');
  const out = userInputs(r, 'hi')[0][1].text;
  assert.ok(out.startsWith('<bash-stdout>[… 40003 chars cut]\n' + 'x'.repeat(29997) + 'END</bash-stdout>'));
});

test('shell: SIGTERM to the runner kills a running command', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  await k.op({ op: 'shell', cmd: lingering(r) });
  const pid = await pidOf(r);
  assert.strictEqual((await k.op({ op: 'send', text: 'hi' })).ev, 'ack');
  const exited = new Promise(res => r.p.on('exit', res));
  r.p.kill('SIGTERM'); await exited;
  assert.ok(await gone(pid));
});

test('shell: a shell that cannot start ends in error with the reason, $SHELL falls back to /bin/bash', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sh-cwd-'));
  const r = runner(t, { SHELL: 'sh' }, cwd); const k = await client(t, r.sock);
  const a = await k.op({ op: 'shell', cmd: 'echo $0' });
  assert.match((await k.ended(a.id)).shell.out, /^\/bin\/bash\n/);
  fs.rmSync(cwd, { recursive: true, force: true });
  const b = await k.op({ op: 'shell', cmd: 'echo x' });
  const end = (await k.ended(b.id)).shell;
  assert.strictEqual(end.state, 'error'); assert.match(end.out, /^cannot run \/bin\/bash: .*ENOENT/); await inLog(r, /\[failed\]/);
});

test('apply keeps snap.shells current: start, appended output with the 64 KB cap, state change, list', () => {
  const snap = { shells: [] }, e = { id: 's-1', cmd: 'x', state: 'running', code: null, at: 1, end: null, out: '', cut: false };
  headless.apply(snap, { ev: 'shell', shell: e });
  headless.apply(snap, { ev: 'shell-out', id: 's-1', chunk: 'a'.repeat(60000) });
  assert.strictEqual(snap.shells[0].cut, false);
  headless.apply(snap, { ev: 'shell-out', id: 's-1', chunk: 'b'.repeat(10000) });
  assert.strictEqual(snap.shells[0].out.length, 64 * 1024); assert.ok(snap.shells[0].out.endsWith('a' + 'b'.repeat(10000))); assert.strictEqual(snap.shells[0].cut, true);
  assert.strictEqual(e.out, '');
  headless.apply(snap, { ev: 'shell-out', id: 's-9', chunk: 'z' });
  headless.apply(snap, { ev: 'shell', shell: { ...e, state: 'done', code: 0, end: 2, out: 'final' } });
  assert.deepStrictEqual(snap.shells.map(x => [x.state, x.out]), [['done', 'final']]);
  headless.apply(snap, { ev: 'shell', shell: { ...e, id: 's-2' } });
  assert.deepStrictEqual(snap.shells.map(x => x.id), ['s-1', 's-2']);
  headless.apply(snap, { ev: 'shells', shells: [] });
  assert.deepStrictEqual(snap.shells, []);
  const old = {}; headless.apply(old, { ev: 'shell', shell: e }); assert.strictEqual(old.shells.length, 1);
});

test('shell input: a line reaches a read command, is echoed into the output, and the command finishes', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: `printf 'Paste code here if prompted > '; read x; echo "got:$x"` });
  const waiting = (await k.until(e => e.ev === 'shell' && e.shell.id === ack.id && e.shell.waiting)).shell;
  assert.strictEqual(waiting.stdin, 'open'); assert.strictEqual(waiting.out, 'Paste code here if prompted > ');
  assert.strictEqual((await k.op({ op: 'shell-input', id: ack.id, text: 'abc123' })).ev, 'ack');
  const end = (await k.ended(ack.id)).shell;
  assert.strictEqual(end.state, 'done'); assert.strictEqual(end.code, 0); assert.strictEqual(end.waiting, false); assert.strictEqual(end.stdin, 'closed');
  assert.strictEqual(end.out, 'Paste code here if prompted > abc123\ngot:abc123\n');
});

test('shell input: eof ends a cat', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: 'cat' });
  assert.strictEqual((await k.op({ op: 'shell-input', id: ack.id, text: 'hello' })).ev, 'ack');
  await k.until(e => e.ev === 'shell' && e.shell.id === ack.id && e.shell.out === 'hello\nhello\n');
  assert.strictEqual((await k.op({ op: 'shell-input', id: ack.id, eof: true })).ev, 'ack');
  const end = (await k.ended(ack.id)).shell;
  assert.strictEqual(end.state, 'done'); assert.strictEqual(end.code, 0);
  assert.strictEqual((await k.op({ op: 'shell-input', id: ack.id, eof: true })).ev, 'error');
});

test('shell input: refused for a finished command, a closed stdin, bad text and unknown ids', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const done = await k.op({ op: 'shell', cmd: 'echo hi' }); await k.ended(done.id);
  assert.strictEqual((await k.op({ op: 'shell-input', id: done.id, text: 'x' })).ev, 'error');
  const run = await k.op({ op: 'shell', cmd: 'cat' });
  assert.strictEqual((await k.op({ op: 'shell-input', id: run.id, text: 'a\x03b' })).ev, 'error');
  for (const text of ['a\nb', 'a\tb', 'a\rb', 'a\x7fb', 'a\x00b']) assert.strictEqual((await k.op({ op: 'shell-input', id: run.id, text })).ev, 'error', JSON.stringify(text));
  assert.strictEqual((await k.op({ op: 'shell-input', id: run.id, text: 'x'.repeat(4097) })).ev, 'error');
  assert.strictEqual((await k.op({ op: 'shell-input', id: 's-999', text: 'x' })).ev, 'error');
  await k.op({ op: 'shell-input', id: run.id, eof: true });
  assert.strictEqual((await k.op({ op: 'shell-input', id: run.id, text: 'late' })).ev, 'error');
  await k.ended(run.id);
});

test('shell input: a reader that prints nothing first waits after a quiet spell and stays open after a line; claude gets only its output, not the typed line', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: 'cat' });
  const t0 = Date.now();
  const waiting = (await k.until(e => e.ev === 'shell' && e.shell.id === ack.id && e.shell.waiting)).shell;
  assert.ok(Date.now() - t0 >= 1400); assert.strictEqual(waiting.out, ''); assert.strictEqual(waiting.stdin, 'open');
  const n = k.evs.length;
  assert.strictEqual((await k.op({ op: 'shell-input', id: ack.id, text: 'typed-line' })).ev, 'ack');
  const after = (await k.until(e => e.ev === 'shell' && e.shell.id === ack.id && k.evs.indexOf(e) >= n)).shell;
  assert.strictEqual(after.waiting, true); assert.strictEqual(after.out, 'typed-line\n');
  await k.until(e => e.ev === 'shell-out' && e.id === ack.id && e.chunk === 'typed-line\n');
  assert.strictEqual(k.evs.filter(e => e.ev === 'shell-out' && e.id === ack.id).map(e => e.chunk).join(''), 'typed-line\n');
  await k.op({ op: 'shell-input', id: ack.id, eof: true });
  const end = (await k.ended(ack.id)).shell;
  assert.strictEqual(end.out, 'typed-line\ntyped-line\n'); assert.strictEqual(end.waiting, false);
  await k.op({ op: 'send', text: 'look' }); await k.until(e => e.ev === 'result');
  assert.deepStrictEqual(userInputs(r, 'look')[0].map(b => b.text), ['<bash-input>cat</bash-input>', '<bash-stdout>typed-line\n</bash-stdout><bash-stderr></bash-stderr>', 'look']);
});

test('shell input: output that ends in a newline is not waiting', async t => {
  const r = runner(t); const k = await client(t, r.sock);
  const ack = await k.op({ op: 'shell', cmd: 'echo line; sleep 2' });
  await wait(1900);
  const s = (await k.snap()).shells.find(x => x.id === ack.id);
  assert.strictEqual(s.waiting, false); assert.strictEqual(s.stdin, 'open');
  await k.op({ op: 'shell-stop', id: ack.id });
});

test('apply: a shell-out clears waiting', () => {
  const snap = { shells: [{ id: 's-1', out: 'p > ', waiting: true }] };
  headless.apply(snap, { ev: 'shell-out', id: 's-1', chunk: 'x' });
  assert.strictEqual(snap.shells[0].waiting, false);
});

test('client: shell input is checked before it reaches a runner', async () => {
  assert.deepStrictEqual(await headless.shell('claude-x', '  '), { ok: false, error: 'command must be 1..10000 chars' });
  assert.deepStrictEqual(await headless.shell('claude-x', 'x'.repeat(10001)), { ok: false, error: 'command must be 1..10000 chars' });
  assert.deepStrictEqual(await headless.shellStop('claude-x', 'nope'), { ok: false, error: 'bad command id' });
  assert.deepStrictEqual(await headless.shellInput('claude-x', '../x', 'a'), { ok: false, error: 'bad command id' });
  assert.deepStrictEqual(await headless.shellDrop('claude-x', 5), { ok: false, error: 'bad command id' });
});
});
