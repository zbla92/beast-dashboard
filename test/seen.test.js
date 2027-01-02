const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-seen-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
fs.writeFileSync(path.join(tmp, 'claude-sessions.json'), '{}');
const claude = require('../lib/claude');
const { openOf } = require('../lib/chatstatus');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const hookOf = name => (body, ts) => claude.onHook({ 'x-tmux-session': name, 'x-ts': String(ts) }, body);
const finish = (name, at) => { const hook = hookOf(name); hook({ hook_event_name: 'UserPromptSubmit', prompt: 'do it' }, at - 500); hook({ hook_event_name: 'Stop' }, at); };

test('a finished turn stays needs-you and unseen until seen, then needs-you but no longer unseen', () => {
  const name = 'claude-seen-a';
  finish(name, 10000);
  let i = claude.info(name);
  assert.strictEqual(i.state, 'needs-you');
  assert.strictEqual(i.unseen, true);
  assert.strictEqual(i.needsYou, true);
  assert.strictEqual(i.doneAt, 10000);
  claude.seen(name, 11000);
  i = claude.info(name);
  assert.strictEqual(i.state, 'needs-you');
  assert.strictEqual(i.unseen, false);
  assert.strictEqual(i.needsYou, false);
  assert.strictEqual(i.seenAt, 11000);
  finish(name, 20000);
  assert.strictEqual(claude.info(name).unseen, true);
});

test('workedAt is the last turn, and a session start after it does not move it', () => {
  const name = 'claude-seen-w';
  finish(name, 10000);
  hookOf(name)({ hook_event_name: 'SessionStart', source: 'resume' }, 90000);
  const i = claude.info(name);
  assert.strictEqual(i.lastEventAt, 90000);
  assert.strictEqual(i.workedAt, 10000);
});

test('seen never moves the watermark back', () => {
  const name = 'claude-seen-b';
  finish(name, 10000);
  claude.seen(name, 15000);
  claude.seen(name, 12000);
  assert.strictEqual(claude.info(name).seenAt, 15000);
});

test('an error is unseen until seen; permission and limit stay needs-you regardless', () => {
  const name = 'claude-seen-c';
  const hook = hookOf(name);
  hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  hook({ hook_event_name: 'StopFailure', error: 'boom' }, 2000);
  assert.strictEqual(claude.info(name).state, 'error');
  assert.strictEqual(claude.info(name).unseen, true);
  claude.seen(name, 3000);
  assert.strictEqual(claude.info(name).state, 'error');
  assert.strictEqual(claude.info(name).unseen, false);
  assert.strictEqual(claude.info(name).needsYou, false);
  hook({ hook_event_name: 'UserPromptSubmit', prompt: 'again' }, 4000);
  hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } }, 5000);
  claude.seen(name, 6000);
  const i = claude.info(name);
  assert.strictEqual(i.state, 'permission');
  assert.strictEqual(i.unseen, false);
  assert.strictEqual(i.needsYou, true);
});

test('a wake Stop after the user looked at a holding session makes it unseen again', () => {
  const name = 'claude-seen-d';
  finish(name, 10000);
  claude.seen(name, 12000);
  hookOf(name)({ hook_event_name: 'Stop' }, 30000);
  const i = claude.info(name);
  assert.strictEqual(i.since, 10000);
  assert.strictEqual(i.doneAt, 30000);
  assert.strictEqual(i.unseen, true);
});

test('autoSeen marks an unseen completion seen, and does nothing when there is none', () => {
  const name = 'claude-seen-e';
  finish(name, 10000);
  assert.strictEqual(claude.autoSeen(name, 11000), true);
  assert.strictEqual(claude.info(name).seenAt, 11000);
  assert.strictEqual(claude.autoSeen(name, 12000), false);
  assert.strictEqual(claude.info(name).seenAt, 11000);
  assert.strictEqual(claude.autoSeen('claude-seen-nope', 12000), false);
});

test('mark unread rewinds the watermark and sticks against watching until a new completion or an explicit open', () => {
  const name = 'claude-seen-f';
  finish(name, 10000);
  claude.seen(name, 11000);
  assert.deepStrictEqual(claude.markUnread(name), { ok: true, seenAt: 9999 });
  assert.strictEqual(claude.info(name).unseen, true);
  assert.strictEqual(claude.info(name).needsYou, true);
  assert.strictEqual(claude.autoSeen(name, 12000), false);
  assert.strictEqual(claude.info(name).unseen, true);
  claude.seen(name, 13000);
  assert.strictEqual(claude.info(name).unseen, false);
  assert.strictEqual(claude.autoSeen(name, 14000), false);
  claude.markUnread(name);
  finish(name, 20000);
  assert.strictEqual(claude.autoSeen(name, 21000), true);
  assert.strictEqual(claude.info(name).unseen, false);
});

test('a permission answered inside a turn keeps the time the turn began', t => {
  const name = 'claude-seen-turn', hook = hookOf(name);
  const live = { state: 'working', since: 1000, turn: { startedAt: 1000 }, pending: [] };
  claude.markChat(name, { cwd: tmp, account: 'personal', sessionId: '11111111-2222-4333-8444-555555555557' });
  claude.setLive(n => n === name ? live : null);
  t.after(() => claude.setLive(() => null));
  const seen = () => { const i = claude.info(name); return [i.state, i.since]; };
  hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  assert.deepStrictEqual(seen(), ['working', 1000]);
  hook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } }, 5000);
  live.pending = [{ rid: 'r1', kind: 'permission', tool: 'Bash', at: 5000 }];
  assert.deepStrictEqual(seen(), ['permission', 5000]);
  live.pending = [];
  hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }, 9000);
  assert.deepStrictEqual(seen(), ['working', 1000]);
});

test('mark unread needs a completion to rewind to', () => {
  const name = 'claude-seen-g';
  hookOf(name)({ hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  assert.strictEqual(claude.info(name).state, 'working');
  assert.strictEqual(claude.markUnread(name).ok, false);
  assert.strictEqual(claude.markUnread('claude-seen-nope').ok, false);
});

test('seen, autoSeen and mark unread ignore names that are not own records', () => {
  for (const name of ['__proto__', 'constructor', 'toString']) {
    claude.seen(name, 50000);
    claude.autoSeen(name, 50000);
    assert.strictEqual(claude.markUnread(name).ok, false);
  }
  assert.strictEqual(({}).seenAt, undefined);
  assert.strictEqual(Object.prototype.unreadAt, undefined);
});

const ask = (name, at, body) => { hookOf(name)({ hook_event_name: 'UserPromptSubmit', prompt: 'do it' }, at - 500); hookOf(name)({ hook_event_name: 'Stop', last_assistant_message: 'All green.\n\nShould I merge it?', ...body }, at); };

test('a question at the end of a turn is kept until the next prompt', () => {
  const name = 'claude-seen-q';
  ask(name, 10000);
  assert.strictEqual(claude.info(name).asks, 'Should I merge it?');
  hookOf(name)({ hook_event_name: 'UserPromptSubmit', prompt: 'yes' }, 11000);
  assert.strictEqual(claude.info(name).asks, null);
  ask(name, 20000);
  hookOf(name)({ hook_event_name: 'StopFailure', error: 'boom' }, 21000);
  assert.strictEqual(claude.info(name).asks, null);
});

test('the question is read from the whole message, not from the cut one', () => {
  const name = 'claude-seen-long';
  ask(name, 10000, { last_assistant_message: 'word '.repeat(300) + '\n\nShould I merge it?' });
  assert.ok(claude.info(name).lastMessage.length <= 400);
  assert.strictEqual(claude.info(name).asks, 'Should I merge it?');
});

test('no reply needed is for a chat that was read and is still open', () => {
  const name = 'claude-seen-h', closed = { ok: false, error: 'nothing is open in this chat' };
  ask(name, 10000);
  assert.deepStrictEqual(claude.handled(name, 10500), closed);
  claude.seen(name, 11000);
  assert.deepStrictEqual(claude.handled(name, 12000), { ok: true, handledAt: 12000 });
  assert.strictEqual(claude.info(name).handledAt, 12000);
  assert.deepStrictEqual(claude.handled(name, 13000), closed);
  ask(name, 20000);
  claude.seen(name, 21000);
  assert.strictEqual(claude.handled(name, 22000).ok, true);
  finish(name, 30000);
  claude.seen(name, 31000);
  assert.deepStrictEqual(claude.handled(name, 32000), closed);
  for (const nobody of ['claude-seen-nope', '__proto__', '']) assert.deepStrictEqual(claude.handled(nobody), closed);
  assert.strictEqual(({}).handledAt, undefined);
});

test('a chat marked unread is read again by a look that starts after the mark', () => {
  const name = 'claude-seen-again';
  finish(name, 10000);
  claude.seen(name, 11000);
  claude.markUnread(name, 12000);
  assert.strictEqual(claude.autoSeen(name, 20000, 11500), false);
  assert.strictEqual(claude.info(name).unseen, true);
  assert.strictEqual(claude.autoSeen(name, 20000, 13000), true);
  assert.strictEqual(claude.info(name).unseen, false);
});

const WAKE = '<task-notification>\n<task-id>a1</task-id>\n</task-notification>';
const agentEnds = (name, at, last_assistant_message) => { hookOf(name)({ hook_event_name: 'UserPromptSubmit', prompt: WAKE }, at - 500); hookOf(name)({ hook_event_name: 'Stop', last_assistant_message }, at); };
const open = name => openOf(claude.info(name), null, 50000);

test('a question stays open when an agent reports back, until the user writes', () => {
  const name = 'claude-seen-wake';
  ask(name, 10000);
  agentEnds(name, 20000, 'The agent finished, all green.');
  assert.strictEqual(claude.info(name).asks, 'Should I merge it?');
  claude.seen(name, 21000);
  assert.strictEqual(open(name), 'question');
  agentEnds(name, 30000, 'Should I delete it?');
  assert.strictEqual(claude.info(name).asks, 'Should I delete it?');
  hookOf(name)({ hook_event_name: 'UserPromptSubmit', prompt: 'yes' }, 31000);
  assert.strictEqual(claude.info(name).asks, null);
});

test('a question that needs no reply does not come back with the report of an agent, a new one does', () => {
  const name = 'claude-seen-wake2';
  ask(name, 10000);
  claude.seen(name, 11000);
  assert.strictEqual(claude.handled(name, 12000).ok, true);
  agentEnds(name, 20000, 'All green.');
  claude.seen(name, 21000);
  assert.strictEqual(open(name), null);
  agentEnds(name, 30000, 'Should I merge it?');
  claude.seen(name, 31000);
  assert.strictEqual(open(name), 'question');
});

test('a read question beside agents stays read when the chat goes idle', () => {
  const name = 'claude-seen-idle', background_tasks = [{ id: 'a1', type: 'local_agent', status: 'running' }];
  ask(name, 10000, { background_tasks });
  claude.seen(name, 11000);
  hookOf(name)({ hook_event_name: 'Notification', notification_type: 'idle_prompt' }, 20000);
  assert.strictEqual(claude.info(name).state, 'needs-you');
  assert.strictEqual(claude.info(name).unseen, false);
  assert.strictEqual(open(name), 'question');
});

test('no reply needed also closes a failed turn that was read', () => {
  const name = 'claude-seen-x';
  hookOf(name)({ hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  hookOf(name)({ hook_event_name: 'StopFailure', error: 'boom' }, 2000);
  assert.strictEqual(claude.handled(name, 2500).ok, false);
  claude.seen(name, 3000);
  assert.strictEqual(claude.handled(name, 4000).ok, true);
});

test('a question beside running agents is read by watching, and the end of the work is unseen again', () => {
  const name = 'claude-seen-bg', background_tasks = [{ id: 'a1', type: 'local_agent', status: 'running' }];
  ask(name, 10000, { background_tasks });
  assert.strictEqual(claude.info(name).unseen, false);
  assert.strictEqual(claude.autoSeen(name, 11000), true);
  assert.strictEqual(claude.autoSeen(name, 12000), false);
  hookOf(name)({ hook_event_name: 'Stop', background_tasks: [] }, 20000);
  assert.strictEqual(claude.info(name).unseen, true);
  finish('claude-seen-bg2', 10000);
  hookOf('claude-seen-bg2')({ hook_event_name: 'Stop', background_tasks }, 20000);
  assert.strictEqual(claude.autoSeen('claude-seen-bg2', 21000), false);
});

test('a chat takes the question from its runner too, and an interrupted turn asks nothing', () => {
  const name = 'claude-seen-run';
  claude.markChat(name, { cwd: tmp, account: 'personal', sessionId: '11111111-2222-4333-8444-555555555558' });
  hookOf(name)({ hook_event_name: 'UserPromptSubmit', prompt: 'go' }, 1000);
  const end = o => { claude.onRunner(name, { ev: 'result', subtype: 'success', end: 'turn', interrupted: false, isError: false, text: 'Should I merge it?', ...o }); return claude.info(name).asks; };
  assert.strictEqual(end(), 'Should I merge it?');
  assert.strictEqual(end({ text: null }), 'Should I merge it?');
  assert.strictEqual(end({ text: 'Should I', truncated: true }), 'Should I merge it?');
  assert.strictEqual(end({ text: 'All done.' }), null);
  end();
  assert.strictEqual(end({ subtype: 'error_during_execution', interrupted: true }), null);
  assert.strictEqual(end({ interrupted: true }), null);
  assert.strictEqual(end({ isError: true }), null);
});
