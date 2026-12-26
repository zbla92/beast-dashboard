'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const mirror = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-notify-claude-'));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = mirror;
process.env.XDG_RUNTIME_DIR = mirror;
fs.writeFileSync(path.join(mirror, 'claude-sessions.json'), '{}');
test.after(() => fs.rmSync(mirror, { recursive: true, force: true }));
const claude = require('../lib/claude');
const schedule = require('../lib/schedule');
const transcript = require('../lib/transcript');
const { createChatNotify, isReport, HEADER, KEY, QUIET, TTL } = require('../lib/chatnotify');

const CHILD = 'claude-chat-child', CALLER = 'claude-chat-caller';

function world(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-notify-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  schedule.useFile(path.join(dir, 'schedule.json'));
  const w = {
    clock: 1000000,
    plan: false,
    bots: new Set(),
    held: () => false,
    answer: 'All tests pass.',
    chats: {
      [CALLER]: { rec: { tmux: CALLER, firstSeen: 1 }, state: 'needs-you', live: { state: 'idle' } },
      [CHILD]: { rec: { tmux: CHILD, firstSeen: 2, title: 'Fix the parser', transcriptPath: '/t/child.jsonl' }, state: 'idle', live: { state: 'idle' } },
    },
  };
  w.open = () => createChatNotify({
    file: path.join(dir, 'chat-notify.json'),
    now: () => w.clock,
    sessionOf: name => w.chats[name]?.rec || null,
    info: name => ({ state: w.chats[name].state }),
    live: async name => w.chats[name].live,
    exists: async name => !!w.chats[name],
    isBot: name => w.bots.has(name),
    waitsFor: (rec, live) => ({ agents: [], shells: [], servers: [], queued: (live.inbox || []).length, busy: live.state !== 'idle', ...live.waits }),
    updatedWake: () => undefined,
    planGoesOn: () => w.plan,
    jobs: schedule.all,
    turns: () => w.answer === null ? [] : [{ role: 'user', text: 'go' }, { role: 'assistant', steps: [{ k: 'text', text: 'Looking.' }, { k: 'tool' }, { k: 'text', text: w.answer }] }],
    refused: (name, text) => w.held(name, text),
    add: (session, text, key) => schedule.add(session, w.clock, [text], { whenFree: true, key }),
  });
  w.n = w.open();
  w.started = async (b = { notify: true, text: 'hi' }, who = { session: CALLER }, sent = true) => w.n.start(b, async () => who, async () => ({ status: 200, body: { ok: true, name: CHILD, sent } }));
  w.rest = async (n = w.n) => { await n.sweep(); w.clock += QUIET; await n.sweep(); };
  w.finish = (extra = {}) => Object.assign(w.chats[CHILD], { state: 'needs-you', live: { state: 'idle', lastResult: { at: w.clock, end: 'turn', subtype: 'success', interrupted: false, isError: false }, ...extra } });
  w.reports = () => schedule.all().filter(j => j.session === CALLER).map(j => j.prompts[0]);
  return w;
}

test('a finished chat sends the caller one queued report with its name, outcome and last answer', async t => {
  const w = world(t);
  const r = await w.started();
  assert.equal(r.body.notify, true);
  w.finish();
  await w.rest();
  assert.equal(w.reports().length, 1);
  assert.equal(w.reports()[0], `${HEADER}\nThe chat you started with bd-chat new --notify: "Fix the parser" (${CHILD})\nOutcome: done\n\nIts last answer:\nAll tests pass.`);
  const job = schedule.all()[0];
  assert.equal(job.whenFree, true);
  assert.ok(job.key.startsWith(KEY));
});

test('no report while the chat has not finished a turn, works, asks, or waits on something', async t => {
  const w = world(t);
  await w.started();
  await w.rest();
  assert.deepEqual(w.reports(), []);
  for (const busy of [{ state: 'working' }, { state: 'background' }, { state: 'permission' }, { live: { state: 'working' } }, { live: { state: 'idle', waits: { agents: [{ id: 'a' }] } } }, { live: { state: 'idle', waits: { shells: [{ id: 's' }] } } }, { live: { state: 'idle', inbox: ['next'] } }]) {
    w.finish();
    Object.assign(w.chats[CHILD], busy, busy.live ? { live: { ...w.chats[CHILD].live, ...busy.live } } : {});
    await w.rest();
    assert.deepEqual(w.reports(), [], JSON.stringify(busy));
  }
  w.finish();
  w.plan = true;
  await w.rest();
  assert.deepEqual(w.reports(), []);
  w.plan = false;
  schedule.add(CHILD, w.clock, ['/clear', 'note'], { whenFree: true });
  await w.rest();
  assert.deepEqual(w.reports(), []);
});

test('the chat must stay at rest before it is reported', async t => {
  const w = world(t);
  await w.started();
  w.finish();
  await w.n.sweep();
  w.clock += QUIET - 1;
  await w.n.sweep();
  assert.deepEqual(w.reports(), []);
  w.chats[CHILD].state = 'working';
  await w.n.sweep();
  w.finish();
  w.clock += 1;
  await w.n.sweep();
  assert.deepEqual(w.reports(), []);
});

test('failed: an error result, an API error, a usage limit and a claude that exited', async t => {
  for (const end of [w => w.finish({ lastResult: { subtype: 'error_during_execution', isError: true } }), w => w.finish({ lastResult: { subtype: 'success', isError: true } }), w => { w.finish(); w.chats[CHILD].state = 'error'; }, w => { w.finish(); w.chats[CHILD].state = 'limit'; }, w => w.finish({ state: 'exited', lastResult: null })]) {
    const w = world(t);
    await w.started();
    end(w);
    await w.rest();
    assert.match(w.reports()[0] || '', /\nOutcome: failed\n/, String(end));
  }
});

test('a usage limit that auto-resume will pick up is not reported yet', async t => {
  const w = world(t);
  await w.started();
  w.finish();
  w.chats[CHILD].state = 'limit';
  schedule.add(CHILD, w.clock + 3600e3, ['continue'], { key: 'resume-1', resume: {} });
  await w.rest();
  assert.deepEqual(w.reports(), []);
});

test('stopped by the user', async t => {
  const w = world(t);
  await w.started();
  w.finish({ lastResult: { subtype: 'error_during_execution', interrupted: true, isError: true } });
  await w.rest();
  assert.match(w.reports()[0], /\nOutcome: stopped by the user\n/);
});

test('closed: the report still carries the name and the last answer', async t => {
  const w = world(t);
  await w.started();
  w.chats[CHILD].state = 'working';
  await w.n.sweep();
  delete w.chats[CHILD];
  await w.rest();
  assert.match(w.reports()[0], /"Fix the parser" \(claude-chat-child\)\nOutcome: chat closed\n\nIts last answer:\nAll tests pass\./);
});

test('another chat under the same name does not count as the one that was started', async t => {
  const w = world(t);
  await w.started();
  w.finish();
  w.chats[CHILD].rec.firstSeen = 99;
  await w.rest();
  assert.match(w.reports()[0], /Outcome: chat closed/);
});

test('the last answer is cut to 1,500 characters, and a chat with none says so', async t => {
  const long = world(t);
  await long.started();
  long.answer = 'x'.repeat(5000);
  long.finish();
  await long.rest();
  assert.equal(long.reports()[0].split('Its last answer:\n')[1], 'x'.repeat(1499) + '…');
  const none = world(t);
  await none.started();
  none.answer = null;
  none.finish();
  await none.rest();
  assert.match(none.reports()[0], /Outcome: done\n\nIt left no answer\.$/);
});

test('the last answer is the text after the last tool call, read from the transcript', async t => {
  const w = world(t);
  const file = path.join(path.dirname(w.n.file), 'child.jsonl');
  const line = (type, content) => JSON.stringify({ type, uuid: String(Math.random()), timestamp: '2026-01-01T00:00:00.000Z', message: { role: type, content } });
  fs.writeFileSync(file, [
    line('user', 'fix it'),
    line('assistant', [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }]),
    line('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]),
    line('assistant', [{ type: 'text', text: 'Fixed in two places.' }]),
  ].join('\n') + '\n');
  w.chats[CHILD].rec.transcriptPath = file;
  w.n = createChatNotify({ file: w.n.file, now: () => w.clock, sessionOf: name => w.chats[name]?.rec || null, info: name => ({ state: w.chats[name].state }), live: async name => w.chats[name].live, exists: async () => true, isBot: () => false, waitsFor: () => null, updatedWake: () => undefined, planGoesOn: () => false, jobs: schedule.all, turns: f => transcript.tail(f, 12).turns, refused: () => false, add: (session, text, key) => schedule.add(session, w.clock, [text], { whenFree: true, key }) });
  await w.started();
  w.finish();
  await w.rest();
  assert.match(w.reports()[0], /Its last answer:\nFixed in two places\.$/);
});

test('an answer the credential check refuses is left out of the report', async t => {
  const w = world(t);
  await w.started();
  w.held = (name, text) => text.includes('All tests pass.');
  w.finish();
  await w.rest();
  assert.match(w.reports()[0], /Outcome: done\n\nIts last answer is left out: it holds a key this chat may not show\.$/);
});

test('exactly one report per start, however often the chat finishes again', async t => {
  const w = world(t);
  await w.started();
  w.finish();
  await Promise.all([w.n.sweep(), w.n.sweep()]);
  w.clock += QUIET;
  await Promise.all([w.n.sweep(), w.n.sweep()]);
  w.chats[CHILD].state = 'working';
  await w.n.sweep();
  w.finish();
  await w.rest();
  await w.rest(w.open());
  assert.equal(w.reports().length, 1);
});

test('the wait survives a dashboard restart', async t => {
  const w = world(t);
  await w.started();
  const again = w.open();
  const live = w.chats[CHILD].live;
  w.finish();
  w.chats[CHILD].live = null;
  await w.rest(again);
  assert.deepEqual(w.reports(), []);
  w.finish(live.lastResult ? live : {});
  await w.rest(again);
  assert.equal(w.reports().length, 1);
});

test('a restart between queuing the report and forgetting the wait does not send it twice', async t => {
  const w = world(t);
  await w.started();
  const file = path.join(path.dirname(w.open().file), 'chat-notify.json');
  const before = fs.readFileSync(file, 'utf8');
  w.finish();
  await w.rest();
  fs.writeFileSync(file, before);
  await w.rest(w.open());
  assert.equal(w.reports().length, 1);
});

test('the wait is dropped after 24 hours', async t => {
  const w = world(t);
  await w.started();
  w.clock += TTL + 1;
  w.finish();
  await w.rest();
  await w.rest(w.open());
  assert.deepEqual(w.reports(), []);
});

test('a caller that is gone gets nothing and nothing fails', async t => {
  for (const leave of [w => delete w.chats[CALLER], w => { w.chats[CALLER].rec.gone = 5; }, w => { w.chats[CALLER].rec.firstSeen = 50; }, w => w.bots.add(CALLER)]) {
    const w = world(t);
    await w.started();
    leave(w);
    w.finish();
    await w.rest();
    assert.deepEqual(schedule.all(), [], String(leave));
    assert.equal(fs.readFileSync(w.n.file, 'utf8').trim(), '{}');
  }
});

test('a bot that asks gets its chat and no report', async t => {
  const w = world(t);
  w.bots.add(CALLER);
  const r = await w.started();
  assert.deepEqual(r, { status: 200, body: { ok: true, name: CHILD, sent: true } });
  w.finish();
  await w.rest();
  assert.deepEqual(w.reports(), []);
});

test('--notify is refused before any chat starts: an empty chat, or a caller that is not a chat', async t => {
  const w = world(t);
  let made = 0;
  const create = async () => { made++; return { status: 200, body: { ok: true, name: CHILD } }; };
  const empty = await w.n.start({ notify: true, empty: true }, async () => ({ session: CALLER }), create);
  assert.deepEqual([empty.status, empty.body.ok], [400, false]);
  assert.match(empty.body.error, /--notify needs a first message/);
  const outside = await w.n.start({ notify: true, text: 'hi', caller: CALLER, session: CALLER }, async () => null, create);
  assert.deepEqual([outside.status, outside.body.ok], [403, false]);
  assert.match(outside.body.error, /--notify works only from a chat/);
  assert.equal(made, 0);
});

test('the caller is who the server finds, never a name in the request', async t => {
  const w = world(t);
  w.chats['claude-chat-other'] = { rec: { firstSeen: 3 }, state: 'needs-you', live: { state: 'idle' } };
  await w.started({ notify: true, text: 'hi', session: 'claude-chat-other', caller: 'claude-chat-other', from: 'claude-chat-other' });
  w.finish();
  await w.rest();
  assert.deepEqual(schedule.all().map(j => j.session), [CALLER]);
});

test('without --notify, or when the first message was not sent, nothing is watched', async t => {
  const w = world(t);
  await w.n.start({ text: 'hi' }, async () => assert.fail('no caller lookup'), async () => ({ status: 200, body: { ok: true, name: CHILD, sent: true } }));
  const unsent = await w.started(undefined, undefined, false);
  assert.equal(unsent.body.notify, undefined);
  w.finish();
  await w.rest();
  assert.deepEqual(w.reports(), []);
});

test('a report that arrives does not replace the last message of the user in the chat list', () => {
  const tmux = 'claude-notify-list';
  const hook = prompt => claude.onHook({ 'x-tmux-session': tmux }, { hook_event_name: 'UserPromptSubmit', prompt });
  hook('start a helper');
  hook(`${HEADER}\nOutcome: done`);
  assert.equal(claude.get(tmux).lastPrompt, 'start a helper');
  assert.equal(claude.get(tmux).state, 'working');
});

test('a report is not read as a message from the user', () => {
  const text = `${HEADER}\nOutcome: done`;
  assert.equal(isReport(text), true);
  assert.equal(isReport('please read the report from another chat'), false);
  const k = transcript.classifyUser({ origin: { kind: 'human' } }, text);
  assert.deepEqual(k, { kind: 'event', status: 'report', text: 'Report from another chat. Outcome: done' });
});

test('only the whole header line marks a report, so nothing typed after the tag is hidden', () => {
  for (const text of ['[report from another chat] HIDDEN\nshown', `${HEADER} HIDDEN\nshown`]) {
    assert.equal(isReport(text), false, text);
    assert.deepEqual(transcript.classifyUser({ origin: { kind: 'human' } }, text), { kind: 'prompt', text });
  }
});

test('a chat restarted before it finished is not reported as stopped by the user', async t => {
  for (const state of ['idle', 'exited']) {
    const w = world(t);
    await w.started();
    w.finish({ state, lastResult: { subtype: 'restarted', interrupted: false, isError: false } });
    await w.rest();
    assert.match(w.reports()[0], /\nOutcome: restarted before it finished\n/, state);
  }
});

test('a report held for the auto-resume of the watched chat does not hold its own outcome for good', async t => {
  const w = world(t);
  await w.started();
  w.finish();
  w.chats[CHILD].state = 'limit';
  const resume = schedule.add(CHILD, Date.now() + 3600e3, ['continue'], { key: 'resume-held', resume: {} }).job;
  schedule.add(CHILD, Date.now() - 1000, ['a report of its own'], { whenFree: true, key: `${KEY}grandchild:1` });
  const sent = [];
  const send = async (session, text) => { sent.push(text); return { ok: true }; };
  const tick = () => schedule.runOnce(() => false, send, async () => true);
  await tick();
  await w.rest();
  assert.deepEqual([sent, w.reports()], [[], []]);
  resume.at = Date.now() - 1;
  await tick();
  resume.lastSentAt -= 60000;
  await tick();
  for (const j of schedule.all()) j.lastSentAt -= 60000;
  await tick();
  w.finish();
  await w.rest();
  assert.deepEqual(sent, ['continue', 'a report of its own']);
  assert.match(w.reports()[0], /\nOutcome: done\n/);
});

test('a queued report cannot be taken back into the box, a queued message can', () => {
  const FEAT = {};
  const h = (tag, attrs, ...kids) => ({ attrs: attrs || {}, kids: kids.flat(), classList: { add() {} }, append(...more) { this.kids.push(...more.flat()); } });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'f-queue.js'), 'utf8'), { FEAT, h, ico: () => null, claudeOf: () => null, isCodexChat: () => false, localStorage: { getItem: () => null } });
  const buttons = el => !el || typeof el !== 'object' ? [] : [...(el.attrs.onclick ? [el.kids.filter(k => k && k.kids).flatMap(k => k.kids)[0]] : []), ...el.kids.flatMap(buttons)];
  const shown = key => buttons(FEAT.queue.stack('c', { waiting: [], jobs: [{ id: 'j', key, prompts: ['text'] }] }));
  assert.deepEqual(shown(undefined), ['Send now', 'Edit', 'Cancel']);
  assert.deepEqual(shown(`${KEY}child:1`), ['Send now', 'Cancel']);
});

test('queued messages get move buttons that follow the walls of the queue', () => {
  const FEAT = {};
  const h = (tag, attrs, ...kids) => ({ attrs: attrs || {}, kids: kids.flat(), classList: { add() {} }, append(...more) { this.kids.push(...more.flat()); } });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'f-queue.js'), 'utf8'), { FEAT, h, ico: () => null, claudeOf: () => null, isCodexChat: () => false, localStorage: { getItem: () => null } });
  const found = el => !el || typeof el !== 'object' ? [] : [...(el.attrs['aria-label'] ? [`${el.attrs['aria-label']}${el.attrs.disabled ? ' off' : ''}`] : []), ...el.kids.flatMap(found)];
  const job = (id, more) => ({ id, state: 'waiting', idx: 0, whenFree: true, prompts: [id], ...more });
  const shown = (jobs, all = jobs) => found(FEAT.queue.stack('c', { waiting: [], jobs, all }));
  const a = job('a'), b = job('b'), c = job('c');
  assert.deepEqual(shown([a]), []);
  assert.deepEqual(shown([a, b]), ['Move up off', 'Move down', 'Move up', 'Move down off']);
  assert.deepEqual(shown([a, b, c], [a, job('r', { whenFree: false, resume: true }), job('s', { state: 'sent' }), b, c]), ['Move up off', 'Move down off', 'Move up off', 'Move down', 'Move up', 'Move down off']);
  assert.deepEqual(shown([job('x', { prompts: ['/clear', 'note'] }), a]), ['Move up off', 'Move down off']);
});

test('a chat with only an async question open is reported once its turn is over, one with another question is not', async t => {
  const { waitingOn } = require('../lib/donepush');
  for (const [async, reports] of [[false, 0], [true, 1]]) {
    const w = world(t);
    const live = () => w.chats[CHILD].live;
    w.n = createChatNotify({
      file: w.n.file, now: () => w.clock, sessionOf: name => w.chats[name]?.rec || null, exists: async () => true, isBot: () => false,
      info: () => ({ state: 'permission', ask: async ? { async: true } : {} }), live: async () => live(),
      waitsFor: (rec, L) => waitingOn(rec, L, w.clock), updatedWake: () => undefined, planGoesOn: () => false, jobs: schedule.all,
      turns: () => [], refused: () => false, add: (session, text, key) => schedule.add(session, w.clock, [text], { whenFree: true, key }),
    });
    await w.started();
    w.finish({ pending: [{ rid: 'q', ...(async ? { async: true } : {}) }] });
    await w.rest();
    assert.equal(w.reports().length, reports, `async ${async}`);
  }
});
