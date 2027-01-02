const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-chatstatus-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
fs.writeFileSync(path.join(tmp, 'claude-sessions.json'), '{}');
const claude = require('../lib/claude');
const { waitingOn } = require('../lib/donepush');
const { statusOf, KEYS, QUIET, STALE_MS, OPEN_MS } = require('../lib/chatstatus');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const agent = { id: 'a1', kind: 'agent' };
const shell = { id: 'b1', kind: 'shell' };
const info = more => ({ state: 'needs-you', since: 100, doneAt: 100, unseen: true, ask: null, ...more });
const live = more => ({ v: 4, state: 'idle', turn: null, pending: [], inbox: [], tasks: [], lastResult: null, ...more });
const key = (i, w = {}, l = live()) => statusOf(info(i), l, w).key;
const stopped = live({ lastResult: { interrupted: true } });

test('every state has one key', () => {
  assert.strictEqual(key({ state: 'permission', ask: { kind: 'permission' } }), 'permission');
  assert.strictEqual(key({ state: 'permission', ask: { kind: 'question' } }), 'question');
  assert.strictEqual(key({ state: 'limit' }), 'limit');
  assert.strictEqual(key({ state: 'error' }), 'error');
  assert.strictEqual(key({ state: 'working' }), 'working');
  assert.strictEqual(key({}, { agents: [agent] }), 'agents');
  assert.strictEqual(key({}, { shells: [shell] }), 'command');
  assert.strictEqual(key({}, { queued: 1 }), 'waiting');
  assert.strictEqual(key({}, {}, stopped), 'stopped');
  assert.strictEqual(key({}), 'done');
  assert.strictEqual(key({ state: 'idle' }), 'idle');
  assert.strictEqual(key({ state: 'ended' }), 'ended');
  assert.strictEqual(key({ state: 'unknown' }), 'unknown');
});

test('a state nobody knows is unknown, and every key is listed', () => {
  assert.strictEqual(key({ state: 'something-new' }), 'unknown');
  assert.strictEqual(new Set(KEYS).size, 13);
});

test('what needs an answer wins over work in the background', () => {
  const w = { agents: [agent], shells: [shell], queued: 2 };
  assert.strictEqual(key({ state: 'permission', ask: { kind: 'permission' } }, w), 'permission');
  assert.strictEqual(key({ state: 'permission', ask: { kind: 'question' } }, w), 'question');
  assert.strictEqual(key({ state: 'limit' }, w), 'limit');
  assert.strictEqual(key({ state: 'error' }, w), 'error');
  assert.strictEqual(key({ state: 'working' }, w), 'working');
});

test('agents win over commands, commands over queued messages', () => {
  assert.strictEqual(key({}, { agents: [agent], shells: [shell], queued: 1 }), 'agents');
  assert.strictEqual(key({}, { shells: [shell], queued: 1 }), 'command');
});

test('a stopped chat whose agents still run says so', () => {
  assert.strictEqual(key({}, { agents: [agent] }, stopped), 'agents');
});

test('background work keeps the key after the owner has looked', () => {
  assert.strictEqual(key({ unseen: false }, { agents: [agent] }), 'agents');
  assert.strictEqual(key({ unseen: false }, { shells: [shell] }), 'command');
  assert.strictEqual(key({ unseen: false }), 'idle');
  assert.strictEqual(key({ unseen: false }, {}, stopped), 'idle');
  assert.strictEqual(key({ state: 'error', unseen: false }), 'idle');
});

test('a dev server is counted and never changes the key', () => {
  const s = statusOf(info(), live(), { servers: [shell] });
  assert.strictEqual(s.key, 'done');
  assert.strictEqual(s.servers, 1);
});

test('a card that waits is told beside the key and never changes it', () => {
  const s = statusOf(info({ state: 'working' }), live(), {}, { needs: true });
  assert.deepStrictEqual([s.key, s.needs], ['working', true]);
  assert.strictEqual(statusOf(info(), live(), {}).needs, false);
});

test('a background state with nothing left to name is waiting, not done', () => {
  assert.strictEqual(key({ state: 'background' }), 'waiting');
  assert.strictEqual(key({ state: 'background' }, { agents: [agent] }), 'agents');
});

test('done counts from the finish, work from its start', () => {
  assert.strictEqual(statusOf(info({ since: 50, doneAt: 100 }), live(), {}).since, 100);
  assert.strictEqual(statusOf(info({ state: 'working', since: 50, doneAt: 0 }), live(), {}).since, 50);
});

test('ten minutes without output is noted, but not while a tool runs', () => {
  const quiet = (l, heardAt, now = QUIET + 1) => statusOf(info({ state: 'working' }), l, {}, { heardAt, now }).quietSince;
  const turn = tools => live({ state: 'working', turn: { tools } });
  assert.strictEqual(quiet(turn([]), 1), 1);
  assert.strictEqual(quiet(turn([{ done: true }]), 1), 1);
  assert.strictEqual(quiet(turn([{ done: false }]), 1), null);
  assert.strictEqual(quiet(turn([]), 2), null);
  assert.strictEqual(quiet(live({ stale: true }), 1), null);
  assert.strictEqual(quiet(null, 0), null);
  assert.strictEqual(statusOf(info(), live(), {}, { heardAt: 1, now: QUIET * 9 }).quietSince, null);
});

const hook = (name, body, ts) => claude.onHook({ 'x-tmux-session': name, 'x-ts': String(ts) }, body);
const now = (name, l) => statusOf(claude.info(name), l, waitingOn(claude.get(name), l));

test('a terminal session without a runner follows the hooks', () => {
  const name = 'claude-status-term';
  hook(name, { hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  assert.strictEqual(now(name, null).key, 'working');
  hook(name, { hook_event_name: 'Stop', background_tasks: [{ id: 'a1', type: 'local_agent', status: 'running' }] }, 2000);
  assert.strictEqual(now(name, null).key, 'agents');
  hook(name, { hook_event_name: 'UserPromptSubmit', prompt: '<task-notification>done</task-notification>' }, 3000);
  hook(name, { hook_event_name: 'Stop', background_tasks: [] }, 4000);
  assert.strictEqual(now(name, null).key, 'done');
  claude.seen(name, 5000);
  assert.strictEqual(now(name, null).key, 'idle');
});

test('a chat keeps its status while the dashboard restarts in the middle of a turn', () => {
  const name = 'claude-status-chat';
  claude.markChat(name, { cwd: '/tmp', account: 'personal', sessionId: '11111111-2222-3333-4444-555555555555', transcriptPath: null });
  const lives = new Map();
  claude.setLive(n => lives.get(n) || null);
  hook(name, { hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  assert.strictEqual(now(name, null).key, 'working');
  lives.set(name, live({ stale: true, state: 'idle' }));
  assert.strictEqual(now(name, lives.get(name)).key, 'working');
  lives.set(name, live({ state: 'working', turn: { startedAt: 900, tools: [] } }));
  assert.strictEqual(now(name, lives.get(name)).key, 'working');
  lives.set(name, live({ state: 'working', pending: [{ rid: 'r', kind: 'question', at: 1500 }] }));
  assert.strictEqual(now(name, lives.get(name)).key, 'question');
  claude.setLive(() => null);
});

test('a runner that has exited after a finished turn leaves the chat done', () => {
  const name = 'claude-status-exited';
  hook(name, { hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  hook(name, { hook_event_name: 'Stop', background_tasks: [] }, 2000);
  assert.strictEqual(now(name, live({ state: 'exited' })).key, 'done');
});

test('an error that was seen or interrupted does not hide agents and commands that still run', () => {
  const w = { agents: [agent], shells: [shell] };
  assert.strictEqual(key({ state: 'error', unseen: false }, w), 'agents');
  assert.strictEqual(key({ state: 'error', unseen: false }, { shells: [shell] }), 'command');
  assert.strictEqual(key({ state: 'error', unseen: true }, w, live({ lastResult: { interrupted: true } })), 'agents');
  assert.strictEqual(key({ state: 'error', unseen: true }, w), 'error');
});

test('a tool that hangs is quiet when the chat uses no CPU', () => {
  const l = live({ state: 'working', turn: { tools: [{ done: false }] } });
  const quiet = cores => statusOf(info({ state: 'working', mode: 'chat' }), l, {}, { heardAt: 1, now: QUIET + 1, cores }).quietSince;
  assert.deepStrictEqual([0, 0.01, 0.05, 3, null, undefined].map(quiet), [1, 1, null, null, null, null]);
});

test('a terminal chat is quiet from its last hook, and is never without a signal', () => {
  const term = (more, cores) => statusOf(info({ state: 'working', lastEventAt: 5, lastTool: null, ...more }), null, {}, { now: QUIET + 5, cores });
  assert.strictEqual(term().quietSince, 5);
  assert.strictEqual(term({ lastEventAt: 6 }).quietSince, null);
  assert.strictEqual(term({ lastTool: 'bun test' }).quietSince, null);
  assert.strictEqual(term({ lastTool: 'bun test' }, 0.01).quietSince, 5);
  assert.strictEqual(term({ state: 'needs-you' }).quietSince, null);
  assert.strictEqual(statusOf(info({ state: 'working', lastEventAt: 5 }), null, {}, { now: Date.now() + OPEN_MS }).stale, false);
});

test('a working chat whose runner is silent for 90 s has no signal, and is not quiet as well', () => {
  const at = Date.now();
  const s = (ms, l, more) => { const { stale, heardAt, quietSince } = statusOf(info({ state: 'working', mode: 'chat', ...more }), l, {}, { heardAt: at, now: at + ms }); return [stale, heardAt, quietSince]; };
  assert.strictEqual(STALE_MS, 90000);
  assert.deepStrictEqual(s(STALE_MS - 1, live({ stale: true })), [false, null, null]);
  assert.deepStrictEqual(s(STALE_MS, live({ stale: true })), [true, at, null]);
  assert.deepStrictEqual(s(QUIET, live({ stale: true })), [true, at, null]);
  assert.deepStrictEqual(s(STALE_MS, live({ state: 'working' })), [false, null, null]);
  assert.deepStrictEqual(s(STALE_MS, live({ stale: true }), { state: 'needs-you' }), [false, null, null]);
});

const outcome = (more, l = live(), at = 1000) => { const { key, asks, open } = statusOf(info({ asks: 'Should I merge it?', askedAt: 50, seenAt: 0, handledAt: 0, ...more }), l, {}, { now: at }); return [key, asks, open]; };
const READ = { unseen: false, seenAt: 200 };

test('a question is unread first and open once it was read', () => {
  assert.deepStrictEqual(outcome({}), ['done', 'Should I merge it?', null]);
  assert.deepStrictEqual(outcome(READ), ['idle', 'Should I merge it?', 'question']);
  assert.deepStrictEqual(outcome({ ...READ, asks: null }), ['idle', null, null]);
});

test('a failed turn stays open once it was read', () => {
  assert.deepStrictEqual(outcome({ state: 'error', asks: null }), ['error', null, null]);
  assert.deepStrictEqual(outcome({ ...READ, state: 'error', asks: null }), ['idle', null, 'failed']);
});

test('what is open closes with a prompt, with no reply needed, after seven days and for an interrupted turn', () => {
  for (const more of [READ, { ...READ, state: 'error' }]) {
    for (const closed of [{ askedAt: 150 }, { handledAt: 150 }, { doneAt: 0 }]) assert.deepStrictEqual(outcome({ ...more, ...closed }).slice(1), [null, null]);
    assert.strictEqual(outcome(more, live(), 100 + OPEN_MS - 1)[2] !== null, true);
    assert.deepStrictEqual(outcome(more, live(), 100 + OPEN_MS).slice(1), [null, null]);
    assert.deepStrictEqual(outcome(more, stopped).slice(1), [null, null]);
  }
  assert.deepStrictEqual(outcome({}, stopped), ['stopped', null, null]);
});

test('a question beside running agents is read and handled too', () => {
  const beside = { state: 'background', doneAt: 0, unseen: false, stopAt: 100 };
  assert.deepStrictEqual(outcome(beside).slice(1), ['Should I merge it?', null]);
  assert.deepStrictEqual(outcome({ ...beside, seenAt: 200 }).slice(1), ['Should I merge it?', 'question']);
  assert.deepStrictEqual(outcome({ ...beside, seenAt: 200, handledAt: 300 }).slice(1), [null, null]);
  assert.deepStrictEqual(outcome({ ...beside, state: 'working' }).slice(1), [null, null]);
});

test('the kind of the card is passed on', () => {
  assert.strictEqual(statusOf(info(), live(), {}, { needs: true, needsKind: 'sudo' }).needsKind, 'sudo');
  assert.strictEqual(statusOf(info(), live(), {}).needsKind, null);
});

test('after a restart a working chat keeps working until its runner had 90 s to answer, and nobody is told', t => {
  const name = 'claude-status-restart';
  claude.markChat(name, { cwd: '/tmp', account: 'personal', sessionId: '11111111-2222-3333-4444-555555555556', transcriptPath: null });
  hook(name, { hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  t.after(() => fs.rmSync(path.join(tmp, 'fresh.js')));
  fs.writeFileSync(path.join(tmp, 'claude-sessions.json'), JSON.stringify({ [name]: { ...claude.get(name) } }));
  fs.writeFileSync(path.join(tmp, 'fresh.js'), `
const claude = require(${JSON.stringify(require.resolve('../lib/claude'))}), { statusOf } = require(${JSON.stringify(require.resolve('../lib/chatstatus'))});
let told = 0; claude.onChange(() => told++);
const at = ms => { const s = statusOf(claude.info('${name}'), null, {}, { heardAt: 0, now: Date.now() + ms }); return [s.key, s.stale, s.heardAt, s.quietSince]; };
console.log(JSON.stringify([at(0), at(85000), at(91000), told]));`);
  const out = require('node:child_process').execFileSync(process.execPath, [path.join(tmp, 'fresh.js')], { encoding: 'utf8' });
  assert.deepStrictEqual(JSON.parse(out), [['working', false, null, null], ['working', false, null, null], ['working', true, 1000, null], 0]);
});
