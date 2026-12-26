const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-follow-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
fs.writeFileSync(path.join(tmp, 'claude-sessions.json'), '{}');
const claude = require('../lib/claude');
const headless = require('../lib/headless');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const OLD = '11111111-2222-4333-8444-555555555555', NEW = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', FORK = '99999999-8888-4777-8666-555555555555';
const RUNNER = path.join(__dirname, '..', 'bin', 'headless-runner.js');
const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');

function folder(name) {
  const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true });
  const file = id => path.join(d, id + '.jsonl');
  const write = (id, ageMs) => { fs.writeFileSync(file(id), '{}\n'); const t = new Date(Date.now() - ageMs); fs.utimesSync(file(id), t, t); return file(id); };
  return { d, file, write };
}
function chatRec(name, f) { claude.all()[name] = { tmux: name, mode: 'chat', account: 'personal', cwd: tmp, state: 'idle', ...f }; return claude.get(name); }

test('conversationOf: a chat moved on by /clear continues the conversation its transcript shows, not the id it started with', () => {
  const f = folder('a');
  f.write(OLD, 60000); f.write(NEW, 1000);
  assert.strictEqual(claude.conversationOf({ mode: 'chat', sessionId: OLD, transcriptPath: f.file(NEW) }), NEW);
  assert.strictEqual(claude.conversationOf({ mode: 'chat', sessionId: OLD, transcriptPath: f.file(OLD) }), OLD);
  assert.strictEqual(claude.conversationOf({ sessionId: OLD, transcriptPath: f.file(NEW) }), OLD);
  assert.strictEqual(claude.conversationOf(null), null);
});

test('conversationOf: an older or missing transcript file does not replace the session id', () => {
  const f = folder('b');
  f.write(OLD, 1000); f.write(NEW, 60000);
  assert.strictEqual(claude.conversationOf({ mode: 'chat', sessionId: OLD, transcriptPath: f.file(NEW) }), OLD);
  assert.strictEqual(claude.conversationOf({ mode: 'chat', sessionId: OLD, transcriptPath: f.file(FORK) }), OLD);
  assert.strictEqual(claude.conversationOf({ mode: 'chat', sessionId: OLD, transcriptPath: path.join(f.d, 'notes.jsonl') }), OLD);
  const g = folder('c'); g.write(NEW, 1000);
  assert.strictEqual(claude.conversationOf({ mode: 'chat', sessionId: OLD, transcriptPath: g.file(NEW) }), NEW);
});

test('followChat: the record takes the runner\'s conversation id and transcript, drops forkFrom; terminals and bad ids are ignored', () => {
  const f = folder('d');
  chatRec('claude-chat-a', { sessionId: OLD, forkFrom: FORK, transcriptPath: f.file(OLD), pastTranscripts: [] });
  assert.strictEqual(claude.followChat('claude-chat-a', NEW), true);
  const r = claude.get('claude-chat-a');
  assert.strictEqual(r.sessionId, NEW); assert.strictEqual(r.forkFrom, null);
  assert.strictEqual(r.transcriptPath, f.file(NEW)); assert.deepStrictEqual(r.pastTranscripts, [f.file(OLD)]);
  assert.strictEqual(claude.followChat('claude-chat-a', NEW), false);
  assert.strictEqual(claude.followChat('claude-chat-a', 'nope'), false);
  claude.all()['claude-term'] = { tmux: 'claude-term', sessionId: OLD, transcriptPath: f.file(OLD) };
  assert.strictEqual(claude.followChat('claude-term', NEW), false);
  assert.strictEqual(claude.get('claude-term').sessionId, OLD);
  assert.strictEqual(claude.followChat('claude-missing', NEW), false);
});

const hookOf = (name, account) => (body, ts) => claude.onHook({ 'x-tmux-session': name, 'x-ts': String(ts), ...(account ? { 'x-claude-account': account } : {}) }, body);
function notesOf(t) { const got = []; claude.onNote((kind, r, f) => { if (r.tmux === t) got.push([kind, f]); }); return got; }

test('onHook: a claude started inside a chat leaves the chat\'s conversation, login and state alone', () => {
  const f = folder('nested'), other = folder('elsewhere'), name = 'claude-chat-nested';
  chatRec(name, { sessionId: OLD, transcriptPath: f.file(OLD), state: 'working' });
  const notes = notesOf(name), before = JSON.stringify(claude.get(name)), hook = hookOf(name, 'company');
  for (const [i, body] of [{ hook_event_name: 'SessionStart', source: 'startup' }, { hook_event_name: 'UserPromptSubmit', prompt: 'x' }, { hook_event_name: 'Stop' }, { hook_event_name: 'SessionEnd' }].entries()) {
    assert.deepStrictEqual(hook({ ...body, session_id: NEW, transcript_path: other.file(NEW) }, 1000 + i), { ok: true, ignored: 'another session' });
  }
  assert.strictEqual(JSON.stringify(claude.get(name)), before);
  assert.deepStrictEqual(notes, [['foreign-hook', { sessionId: NEW, event: 'SessionStart' }]]);
  assert.deepStrictEqual(hookOf(name)({ hook_event_name: 'Stop', session_id: OLD, transcript_path: f.file(OLD) }, 2000), { ok: true });
  assert.strictEqual(claude.get(name).state, 'needs-you');
});

test('onHook: /clear moves the chat to its new conversation before and after the runner says so', t => {
  const f = folder('clear'), name = 'claude-chat-clear', live = { v: 4, sessionId: OLD };
  claude.setLive(n => n === name ? live : null);
  t.after(() => claude.setLive(() => null));
  chatRec(name, { sessionId: OLD, transcriptPath: f.file(OLD) });
  const hook = hookOf(name);
  assert.deepStrictEqual(hook({ hook_event_name: 'SessionStart', source: 'clear', session_id: NEW, transcript_path: f.file(NEW) }, 1000), { ok: true });
  assert.strictEqual(claude.followChat(name, OLD), false);
  assert.strictEqual(claude.get(name).transcriptPath, f.file(NEW));
  assert.deepStrictEqual(hook({ hook_event_name: 'UserPromptSubmit', prompt: 'hi', session_id: NEW, transcript_path: f.file(NEW) }, 1001), { ok: true });
  live.sessionId = NEW;
  assert.strictEqual(claude.followChat(name, NEW), true);
  const r = claude.get(name);
  assert.deepStrictEqual([r.sessionId, r.transcriptPath, r.pastTranscripts, 'clearedTo' in r], [NEW, f.file(NEW), [f.file(OLD)], false]);
  assert.strictEqual(hook({ hook_event_name: 'SessionEnd', reason: 'clear', session_id: OLD, transcript_path: f.file(OLD) }, 1002).ignored, 'another session');
});

test('onHook: a conversation the runner already moved to counts as the chat\'s own', t => {
  const f = folder('ahead'), name = 'claude-chat-ahead';
  claude.setLive(n => n === name ? { v: 4, sessionId: NEW } : null);
  t.after(() => claude.setLive(() => null));
  chatRec(name, { sessionId: OLD, transcriptPath: f.file(OLD) });
  assert.deepStrictEqual(hookOf(name)({ hook_event_name: 'UserPromptSubmit', prompt: 'hi', session_id: NEW, transcript_path: f.file(NEW) }, 1000), { ok: true });
  assert.strictEqual(claude.get(name).transcriptPath, f.file(NEW));
});

test('followChat: a chat left on another conversation gets its own transcript back', () => {
  const f = folder('healed'), other = folder('healed-other'), name = 'claude-chat-healed';
  chatRec(name, { sessionId: OLD, transcriptPath: other.file(NEW), pastTranscripts: [f.file(OLD), f.file(FORK)] });
  const notes = notesOf(name);
  assert.strictEqual(claude.followChat(name, OLD), true);
  const r = claude.get(name);
  assert.strictEqual(r.transcriptPath, f.file(OLD)); assert.deepStrictEqual(r.pastTranscripts, [f.file(FORK)]);
  assert.deepStrictEqual(notes, [['conversation-restored', { from: NEW, to: OLD }]]);
  assert.strictEqual(claude.followChat(name, OLD), false);
});

test('followChat: a Codex chat marked with a Claude login gets its Codex login back', t => {
  const f = folder('codex'), name = 'claude-chat-follow-cx', home = path.join(tmp, '.codex-cx');
  fs.mkdirSync(home);
  const settings = require('../lib/settings'), get = settings.get;
  settings.get = () => ({ accounts: [{ id: 'cx', dir: home, provider: 'codex' }] });
  claude.setLive(n => n === name ? { v: 4, sessionId: OLD, provider: 'codex' } : null);
  t.after(() => { settings.get = get; claude.setLive(() => null); });
  chatRec(name, { sessionId: OLD, transcriptPath: f.file(OLD) });
  assert.strictEqual(claude.followChat(name, OLD), true);
  assert.deepStrictEqual([claude.get(name).account, claude.get(name).transcriptPath], ['cx', f.file(OLD)]);
  assert.strictEqual(hookOf(name)({ hook_event_name: 'SessionStart', source: 'clear', session_id: NEW }, 1000).ignored, 'another session');
});

test('followChat: a chat left on another login\'s conversation gets its own login back with the transcript, also when it is no longer among the earlier ones', t => {
  const home = path.join(tmp, '.claude-second'), cwd = path.join(tmp, 'proj'), dir = path.join(home, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const own = path.join(dir, OLD + '.jsonl'), other = folder('login-other'), name = 'claude-chat-login';
  fs.writeFileSync(own, '{}\n');
  const settings = require('../lib/settings'), get = settings.get;
  settings.get = () => ({ accounts: [{ id: 'second', dir: home }] });
  t.after(() => { settings.get = get; });
  for (const pastTranscripts of [[own], []]) {
    chatRec(name, { cwd, sessionId: OLD, transcriptPath: other.file(NEW), pastTranscripts });
    assert.strictEqual(claude.followChat(name, OLD), true);
    assert.deepStrictEqual([claude.get(name).account, claude.get(name).transcriptPath, claude.get(name).pastTranscripts], ['second', own, []]);
  }
});

test('followChat: a Codex chat goes back to the project\'s conversation file; a Claude chat whose file is nowhere stays as it is', t => {
  const other = folder('lost'), name = 'claude-chat-lost', live = { v: 4, sessionId: OLD, provider: 'codex' };
  claude.setLive(n => n === name ? live : null);
  t.after(() => claude.setLive(() => null));
  chatRec(name, { sessionId: OLD, transcriptPath: other.file(NEW) });
  assert.strictEqual(claude.followChat(name, OLD), true);
  assert.strictEqual(claude.get(name).transcriptPath, path.join(tmp, '.bd', 'conversations', OLD + '.jsonl'));
  delete live.provider;
  chatRec(name, { sessionId: OLD, transcriptPath: other.file(NEW) });
  assert.strictEqual(claude.followChat(name, OLD), false);
  assert.strictEqual(claude.get(name).transcriptPath, other.file(NEW));
});

test('onHook: two claudes running side by side in a chat are noted once each', () => {
  const name = 'claude-chat-pair', f = folder('pair');
  chatRec(name, { sessionId: OLD, transcriptPath: f.file(OLD) });
  const notes = notesOf(name), hook = hookOf(name);
  for (let i = 0; i < 10; i++) hook({ hook_event_name: 'PreToolUse', session_id: i % 2 ? NEW : FORK }, 1000 + i);
  assert.deepStrictEqual(notes.map(n => n[1].sessionId), [FORK, NEW]);
});

test('liveVersion: the runner\'s version, else the version in its binary path, else claude on PATH', () => {
  assert.strictEqual(headless.liveVersion({ version: '2.1.314', claude: 'claude' }, '2.1.300'), '2.1.314');
  assert.strictEqual(headless.liveVersion({ version: null, claude: '/home/u/.local/share/claude/versions/2.1.314' }, '2.1.300'), '2.1.314');
  assert.strictEqual(headless.liveVersion({ version: null, claude: 'claude' }, '2.1.314'), '2.1.314');
  assert.strictEqual(headless.liveVersion({ version: null, claude: '/usr/bin/claude' }, '2.1.314'), null);
  assert.strictEqual(headless.liveVersion({ version: null, claude: 'claude' }, null), null);
  assert.strictEqual(headless.liveVersion({ version: '2.1.314', stale: true }, '2.1.314'), null);
  assert.strictEqual(headless.liveVersion(null, '2.1.314'), null);
});

test('restartChat: after /clear the restart resumes the conversation the chat is on, waits for the new claude and reports its version', async t => {
  headless.init({ port: 8797, test: true });
  const name = 'claude-chat-follow', dir = folder('run').d, argsLog = path.join(dir, 'args.jsonl');
  const bin = path.join(dir, '4.5.6');
  fs.writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} "$@"\n`, { mode: 0o755 });
  const p = spawn(process.execPath, [RUNNER, '--sock', headless.sockPath(name), '--cwd', dir, '--session-id', OLD, '--start', 'new', '--claude', FAKE, '--name', name],
    { env: { ...process.env, FAKE_ARGS: argsLog, FAKE_CLEAR_ID: NEW }, stdio: 'ignore' });
  t.after(() => { headless.forget(name); try { p.kill('SIGKILL'); } catch {} });
  for (let i = 0; i < 100 && !fs.existsSync(headless.sockPath(name)); i++) await new Promise(r => setTimeout(r, 20));
  const rec = chatRec(name, { sessionId: OLD, transcriptPath: path.join(dir, OLD + '.jsonl') });
  const idle = async () => { for (let i = 0; i < 200 && !((await headless.status(name)) || {}).state?.startsWith('idle'); i++) await new Promise(r => setTimeout(r, 20)); };
  await idle();
  assert.strictEqual((await headless.send(name, 'hello')).ok, true);
  await new Promise(r => setTimeout(r, 100)); await idle();
  assert.strictEqual((await headless.send(name, '/clear')).ok, true);
  for (let i = 0; i < 200 && (headless.live(name) || {}).sessionId !== NEW; i++) await new Promise(r => setTimeout(r, 20));
  assert.strictEqual(headless.live(name).sessionId, NEW);
  claude.followChat(name, headless.live(name).sessionId);
  const r = await headless.restartChat(name, rec, bin);
  assert.strictEqual(r.ok, true, r.error); assert.strictEqual(r.resumed, NEW);
  assert.strictEqual(headless.liveVersion(r.live, null), '4.5.6');
  const argv = fs.readFileSync(argsLog, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => x.argv).pop().argv;
  assert.ok(argv.includes('--resume') && argv.includes(NEW) && !argv.includes(OLD));
  assert.strictEqual(claude.get(name).sessionId, NEW);
  assert.strictEqual((await headless.restartChat(name, { ...rec, mode: undefined })).ok, false);
});

test('a queued message reaches the runner marked not to steer, a typed one unmarked', async t => {
  headless.init({ port: 8797, test: true });
  const name = 'claude-chat-steer', sock = headless.sockPath(name), ops = [];
  fs.mkdirSync(path.dirname(sock), { recursive: true });
  const peers = [];
  const server = net.createServer(c => {
    peers.push(c);
    c.on('data', d => { for (const l of String(d).split('\n').filter(Boolean)) { const m = JSON.parse(l); if (m.op === 'send') ops.push(m); c.write(JSON.stringify(m.op === 'hello' ? { ev: 'snapshot', state: 'idle' } : { ev: 'ack', cid: m.cid }) + '\n'); } });
  });
  await new Promise(r => server.listen(sock, r));
  t.after(() => { headless.forget(name); peers.forEach(c => c.destroy()); server.close(); });
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const part = re => src.match(re)[0];
  const sends = [];
  const run = vm.runInNewContext(`${part(/^const sessionSend = [\s\S]*?\n\};/m)}\n${part(/^const chatSend = [\s\S]*?\n\};/m)}\n${part(/^async function runSchedule\(\) \{[\s\S]*?\n\}/m)}\n({ runSchedule, sessionSend })`,
    { headless, codexCompact: () => false, credentialRefusal: () => null, isChat: () => true, isBotChat: () => false, autoClear: () => {}, schedule: { run: async (busy, send) => { sends.push(send); return []; } } });
  await run.runSchedule();
  assert.strictEqual((await sends[0](name, 'queued')).ok, true);
  assert.strictEqual((await run.sessionSend(name, 'typed')).ok, true);
  assert.deepStrictEqual(ops.map(o => [o.text, o.steer]), [['queued', false], ['typed', undefined]]);
});
