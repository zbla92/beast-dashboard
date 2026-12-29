const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const planAuto = require('../lib/planauto');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-planauto-'));
const FILE = path.join(tmp, 'plan-auto.json');
planAuto.useFile(FILE);
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ASKED = Date.UTC(2026, 11, 18, 10, 0);
const NOW = ASKED + 600e3;
const at = s => new Date(ASKED + s * 1000).toISOString();
const ev = (s, type, f) => ({ ts: at(s), type, session: 'claude-chat-a', ...f });
const auto = f => ({ session: 'claude-chat-a', id: 'web/one', topic: 'one', at: ASKED - 600e3, firedAt: ASKED - 600e3, tries: 0, ...f });
const plan = f => ({ id: 'web/one', status: 'active', archived: null, finished: false, waiting: [], timeline: [], ...f });
const info = f => ({ state: 'idle', mode: 'chat', since: ASKED + 300e3, ask: null, ...f });
const verdict = f => planAuto.check({ auto: auto(), rec: { tmux: 'claude-chat-a', mode: 'chat', askedAt: ASKED }, info: info(), busy: false, plan: plan(), mode: 'step', jobs: [], now: NOW, ...f });
const check = f => verdict(f).act;
const moved = (...events) => plan({ timeline: events });
const done = moved(ev(30, 'done', { task: 'T1' }));

test('a done or a failed step clears and continues; only a done counts as progress', () => {
  assert.deepStrictEqual(verdict({ plan: done }), { act: 'clear', progressed: true });
  assert.deepStrictEqual(verdict({ plan: moved(ev(30, 'fail', { task: 'T2', gate: { ok: false, text: 'red' } })) }), { act: 'clear', progressed: false });
  assert.strictEqual(check({ plan: moved(ev(30, 'done', { task: 'T1' }), ev(40, 'ask', { q: 'q1', text: 'Keep it?' })) }), 'clear');
  assert.strictEqual(check({ plan: plan({ timeline: done.timeline, waiting: [{ id: 'q1', q: 'Keep it?', blocks: ['T3'] }] }) }), 'clear');
});

test('a chat that stops in the middle of a step goes on in the same context after a pause', () => {
  const p = moved(ev(5, 'start', { task: 'T1' }), ev(40, 'note', { text: 'x' }));
  assert.deepStrictEqual(verdict({ plan: p }), { act: 'go', progressed: false });
  assert.strictEqual(check(), 'go');
  assert.strictEqual(check({ plan: p, info: info({ since: NOW - planAuto.QUIET + 1 }) }), 'wait');
  assert.strictEqual(check({ plan: p, info: info({ since: NOW - planAuto.QUIET }) }), 'go');
});

test('after each phase only a closed phase clears, any other stop goes on in the same context; never only goes on', () => {
  assert.deepStrictEqual(verdict({ mode: 'phase', plan: done }), { act: 'go', progressed: true });
  assert.strictEqual(check({ mode: 'phase', plan: moved(ev(30, 'done', { task: 'T2' }), ev(30, 'phase', { phase: 1 })) }), 'clear');
  assert.strictEqual(check({ mode: 'off', plan: moved(ev(30, 'done', { task: 'T2' }), ev(30, 'phase', { phase: 1 })) }), 'go');
});

test('rounds without a done wait longer each time and stop after five; a done starts it again', () => {
  const since = wait => info({ since: NOW - wait });
  assert.strictEqual(check({ auto: auto({ tries: 2 }), info: since(planAuto.QUIET * 4 - 1) }), 'wait');
  assert.strictEqual(check({ auto: auto({ tries: 2 }), info: since(planAuto.QUIET * 4) }), 'go');
  const stuck = auto({ tries: planAuto.MAX_TRIES });
  assert.strictEqual(check({ auto: stuck }), 'wait');
  assert.strictEqual(check({ auto: stuck, plan: moved(ev(30, 'fail', { task: 'T1' })) }), 'wait');
  assert.strictEqual(check({ auto: stuck, plan: done }), 'clear');
});

test('only a run that gave up says it is stuck, a pause between rounds does not', () => {
  assert.strictEqual(verdict({ auto: auto({ tries: planAuto.MAX_TRIES }) }).stuck, true);
  assert.strictEqual(verdict({ auto: auto({ tries: planAuto.MAX_TRIES - 1 }), info: info({ since: NOW }) }).stuck, undefined);
  assert.strictEqual(verdict({ auto: auto({ tries: planAuto.MAX_TRIES }), info: info({ state: 'working' }) }).stuck, undefined);
});

test('a question card goes back to Claude at once, a permission card only after ten minutes', () => {
  const ask = (kind, ago) => info({ state: 'permission', ask: { rid: 'r1', kind, at: NOW - ago } });
  const q = verdict({ info: ask('question', 0), busy: true });
  assert.strictEqual(q.act, 'answer');
  assert.strictEqual(q.rid, 'r1');
  assert.ok(q.message.includes('answer this yourself'));
  assert.strictEqual(check({ info: ask('permission', 9 * 60e3), busy: true }), 'wait');
  const p = verdict({ info: ask('permission', 11 * 60e3), busy: true });
  assert.strictEqual(p.act, 'answer');
  assert.ok(p.message.includes('Do not run this'));
});

test('a finished or archived plan, a missing plan or a forgotten chat turns it off; a chat that is gone for now waits', () => {
  assert.strictEqual(check({ plan: plan({ timeline: done.timeline, finished: true }) }), 'off');
  assert.strictEqual(check({ plan: plan({ timeline: done.timeline, status: 'done', archived: at(31) }) }), 'off');
  assert.strictEqual(check({ plan: null }), 'off');
  assert.strictEqual(check({ rec: null }), 'off');
  assert.strictEqual(check({ plan: done, rec: { mode: 'chat', askedAt: ASKED, gone: NOW } }), 'wait');
});

test('it waits while the chat works, is busy, hit the limit or has anything queued, and goes on after an error', () => {
  for (const state of ['working', 'background', 'permission', 'limit', 'unknown']) assert.strictEqual(check({ plan: done, info: info({ state }) }), 'wait', state);
  assert.strictEqual(check({ plan: done, busy: true }), 'wait');
  assert.strictEqual(check({ plan: done, info: info({ mode: undefined }) }), 'wait');
  assert.strictEqual(check({ info: info({ state: 'error', unseen: true }) }), 'go');
  assert.strictEqual(check({ plan: done, jobs: [{ session: 'claude-chat-a', state: 'sent' }] }), 'wait');
  assert.strictEqual(check({ plan: done, jobs: [{ session: 'claude-chat-a', state: 'waiting' }] }), 'wait');
  assert.strictEqual(check({ plan: done, jobs: [{ session: 'claude-chat-a', state: 'done' }, { session: 'claude-chat-b', state: 'waiting' }] }), 'clear');
});

test('only moves by this chat after your last message and after the last round clear', () => {
  assert.strictEqual(check({ plan: moved(ev(30, 'done', { task: 'T1', session: 'claude-chat-b' })) }), 'go');
  assert.strictEqual(check({ plan: moved(ev(-30, 'done', { task: 'T1' })) }), 'go');
  assert.strictEqual(check({ plan: done, auto: auto({ firedAt: ASKED + 60e3 }) }), 'go');
  assert.strictEqual(check({ plan: moved(ev(30, 'done', { task: 'T1' }), ev(90, 'done', { task: 'T2' })), auto: auto({ firedAt: ASKED + 60e3 }) }), 'clear');
  assert.strictEqual(check({ plan: done, rec: { mode: 'chat', askedAt: ASKED, promptAt: ASKED + 200e3 } }), 'clear');
});

test('a round and its tries are kept on disk; progress resets the tries', () => {
  planAuto.set('claude-chat-a', { id: 'web/one', topic: 'one' }, ASKED);
  planAuto.fired('claude-chat-a', false, ASKED + 1);
  planAuto.fired('claude-chat-a', false, ASKED + 2);
  planAuto.useFile(FILE);
  assert.deepStrictEqual(planAuto.all()['claude-chat-a'], { session: 'claude-chat-a', id: 'web/one', topic: 'one', at: ASKED, firedAt: ASKED + 2, tries: 2 });
  planAuto.fired('claude-chat-a', true, ASKED + 3);
  assert.strictEqual(planAuto.all()['claude-chat-a'].tries, 0);
});

test('remove drops only a chat that has it on', () => {
  planAuto.set('claude-chat-r', { id: 'web/two', topic: 'two' }, NOW);
  assert.strictEqual(planAuto.remove('claude-chat-r'), true);
  assert.strictEqual(planAuto.remove('claude-chat-r'), false);
  assert.strictEqual(planAuto.remove('__proto__'), false);
  planAuto.useFile(FILE);
  assert.ok(!('claude-chat-r' in planAuto.all()));
});

test('turned off while the chat works it stays as stopping, on disk too; a resting chat is off at once', () => {
  for (const state of ['working', 'background', 'permission']) {
    planAuto.set('claude-chat-s', { id: 'web/one', topic: 'one' }, NOW);
    assert.strictEqual(planAuto.stop('claude-chat-s', state).stopping, true, state);
    planAuto.useFile(FILE);
    assert.strictEqual(planAuto.all()['claude-chat-s'].stopping, true, state);
  }
  assert.strictEqual(planAuto.set('claude-chat-s', { id: 'web/one', topic: 'one' }, NOW).auto.stopping, undefined);
  assert.strictEqual(planAuto.stop('claude-chat-s', 'idle'), null);
  assert.ok(!('claude-chat-s' in planAuto.all()));
  assert.strictEqual(planAuto.stop('claude-chat-s', 'working'), null);
});

test('while stopping nothing is answered, cleared or continued, and it is off once the chat rests or is gone', () => {
  const stopping = auto({ stopping: true });
  const ask = kind => info({ state: 'permission', ask: { rid: 'r1', kind, at: NOW - 3600e3 } });
  for (const i of [ask('question'), ask('permission'), info({ state: 'working' }), info({ state: 'background' })]) assert.strictEqual(check({ auto: stopping, info: i, plan: done }), 'wait');
  assert.strictEqual(check({ auto: stopping, plan: done }), 'off');
  assert.strictEqual(check({ auto: stopping, plan: done, rec: null }), 'off');
  assert.strictEqual(check({ auto: stopping, info: info({ state: 'working' }), rec: { mode: 'chat', gone: NOW } }), 'off');
});

test('the stop message names the plan and asks to finish the step and end the turn', () => {
  const msg = planAuto.stopMsg('one');
  for (const part of ['the plan one', 'Finish the step you are on', 'end the turn', 'do not clear the chat']) assert.ok(msg.includes(part), part);
});

test('the continue message names the plan, forbids stopping and asks for the list at the end', () => {
  const msg = planAuto.continueMsg('one');
  assert.ok(msg.startsWith('Continue the plan one: run plan use one, then plan show'));
  for (const part of ['do not ask me anything', 'plan answer', 'plan note', 'every question you decided yourself']) assert.ok(msg.includes(part), part);
});
