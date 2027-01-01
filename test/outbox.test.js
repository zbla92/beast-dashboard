'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = pub('app.js');
const src = [app.slice(app.indexOf('async function api('), app.indexOf('function toast(')), pub('shared-chat.js'), pub('key-shapes.js'), pub('f-keys.js'), pub('f-outbox.js')].join('\n');
const A = 'claude-a', T0 = 1_700_000_000_000;

function browser({ ahead = 0, store = {}, now = T0 } = {}) {
  const clock = { now }, asked = [], live = { state: 'idle', inbox: [] };
  class Clock extends Date { static now() { return clock.now; } }
  const localStorage = Object.defineProperties(store, {
    getItem: { value: k => store[k] ?? null, configurable: true },
    setItem: { value: (k, v) => { store[k] = v; }, configurable: true },
    removeItem: { value: k => { delete store[k]; }, configurable: true },
  });
  const ctx = vm.createContext({
    localStorage, Date: Clock, SAVED: { stale: false }, FEAT: {}, PENDING: {}, READ_AT: new Map(), S: { claude: { schedule: [] } }, navigator: { onLine: true }, HL: { name: A, seen: new Set(), at: 0 }, up: { live },
    liveOf: () => ctx.up.live, feat() {}, AbortSignal: { timeout: ms => ({ ms }) },
    fetch: (url, opts) => new Promise((ok, fail) => asked.push({
      url, body: JSON.parse(opts.body), ms: opts.signal?.ms, drop: (name = 'TypeError') => fail(Object.assign(new Error('failed to fetch'), { name })),
      answer: (status, body) => ok({ ok: status < 400, status, statusText: 'status ' + status, headers: new Map([['date', new Date(clock.now + ahead).toUTCString()]]), json: async () => { if (body === undefined) throw new Error('not json'); return body; } }),
    })),
  });
  vm.runInContext(src, ctx);
  const box = ctx.FEAT.outbox;
  const start = (text, more = {}) => { const pm = box.add(A, { text, typed: text, ...more }), done = box.deliver(A, pm); return { pm, done, call: asked.at(-1) }; };
  const lose = async (text, more) => { const x = start(text, more); x.call.drop(); assert.strictEqual((await x.done).state, 'lost'); return x.pm; };
  return { ctx, box, clock, asked, live, store, start, lose, list: () => [...(ctx.PENDING[A] || [])], read: () => ctx.READ_AT.set(A, clock.now), turn: (id, text, at = clock.now) => ({ id, role: 'user', text, ts: at + ahead }), note: (id, text, at = clock.now) => ({ id, text, at: at + ahead }) };
}
const offer = b => { b.clock.now += 9000; b.ctx.HL.at = b.clock.now; b.read(); };

test('a 502 after the runner took the message is not confirmed, and the transcript confirms it', async () => {
  const b = browser();
  const { pm, done, call } = b.start('hello');
  call.answer(502, {});
  assert.strictEqual((await done).state, 'lost');
  assert.deepStrictEqual([...b.box.shown(A)], [pm]);
  assert.strictEqual(b.box.offered(A, pm), false);
  b.box.settle(A, [b.turn('t1', 'hello')]);
  assert.strictEqual(b.list().length, 0);
  assert.strictEqual(b.asked.length, 1);
  assert.deepStrictEqual(Object.keys(b.store), []);
});

test('a send waits 20 seconds, and a timeout is not confirmed', async () => {
  const b = browser();
  const { pm, done, call } = b.start('hello');
  assert.strictEqual(call.ms, 20000);
  call.drop('TimeoutError');
  assert.strictEqual((await done).state, 'lost');
  assert.ok(pm.lost);
});

test('which answers leave a message unconfirmed and which refuse it', async () => {
  const outcome = async (status, body) => { const b = browser(), x = b.start('hello'); x.call.answer(status, body); const r = await x.done; return [r.state, r.error, b.list().length]; };
  for (const [status, body] of [[502, {}], [504, undefined], [408, {}], [500, { error: 'boom' }], [503, undefined], [400, { ok: false, error: 'runner did not answer' }], [400, { ok: false, error: 'runner went away' }], [200, undefined]]) assert.strictEqual((await outcome(status, body))[0], 'lost', status + JSON.stringify(body));
  for (const [status, body, error] of [[409, { error: 'busy' }, 'busy'], [400, { ok: false, error: 'chat runner is not reachable' }, 'chat runner is not reachable'], [403, undefined, 'status 403'], [401, { pair: true, error: 'pair' }, 'pair'], [500, { ok: false, error: 'no' }, 'no']]) assert.deepStrictEqual(await outcome(status, body), ['refused', error, 0]);
});

test('offline before anything left gives the text back, a connection that breaks later does not', async () => {
  const b = browser();
  b.ctx.navigator.onLine = false;
  const first = b.start('hello');
  first.call.drop();
  assert.strictEqual((await first.done).state, 'refused');
  assert.strictEqual(b.list().length, 0);
  b.ctx.navigator.onLine = true;
  const second = b.start('hello');
  b.ctx.navigator.onLine = false;
  second.call.drop();
  assert.strictEqual((await second.done).state, 'lost');
});

test('Send again offline keeps the message unconfirmed, because the first one may have arrived', async () => {
  const b = browser(), pm = await b.lose('hello');
  offer(b);
  b.ctx.navigator.onLine = false;
  assert.ok(b.box.claim(A, pm));
  const done = b.box.deliver(A, pm);
  b.asked[1].drop();
  assert.strictEqual((await done).state, 'lost');
  assert.strictEqual(b.list().length, 1);
});

test('Send again is offered only after a transcript read that started late enough', async () => {
  const b = browser(), pm = await b.lose('hello');
  b.clock.now += 3000; b.ctx.HL.at = b.clock.now; b.read();
  assert.strictEqual(b.box.offered(A, pm), false);
  b.clock.now += 6000;
  assert.strictEqual(b.box.offered(A, pm), false);
  b.read();
  assert.strictEqual(b.box.offered(A, pm), true);
  b.ctx.up.live = null;
  assert.strictEqual(b.box.offered(A, pm), false);
  b.clock.now += 30000; b.read();
  assert.strictEqual(b.box.offered(A, pm), true);
  assert.strictEqual(b.asked.length, 1);
});

test('a double press on Send again makes one request', async () => {
  const b = browser(), pm = await b.lose('hello');
  offer(b);
  const press = () => b.box.claim(A, pm) ? b.box.deliver(A, pm) : null;
  const [one, two] = [press(), press()];
  assert.strictEqual(two, null);
  b.asked[1].answer(200, { ok: true, id: 'm-1' });
  assert.strictEqual((await one).state, 'sent');
  assert.strictEqual(b.asked.length, 2);
  assert.strictEqual(press(), null);
});

test('a message that shows up after Send again was offered is not sent again', async () => {
  for (const where of ['transcript', 'inbox']) {
    const b = browser(), pm = await b.lose('hello');
    offer(b);
    assert.strictEqual(b.box.offered(A, pm), true);
    if (where === 'inbox') { b.live.inbox = [b.note('m-1', 'hello')]; assert.strictEqual(b.box.claim(A, pm), false); }
    else b.box.settle(A, [b.turn('t1', 'hello')]);
    assert.strictEqual(b.list().length, 0, where);
    assert.strictEqual(b.asked.length, 1);
  }
});

test('a reload keeps an unconfirmed message, still looks for it and never sends it', async () => {
  const store = {};
  const before = browser({ store });
  before.box.settle(A, [before.turn('t0', 'hello', T0 - 1000)]);
  before.start('hello');
  const b = browser({ store, now: T0 + 60000 });
  b.box.settle(A, [b.turn('t0', 'hello', T0 - 1000)]);
  assert.deepStrictEqual(b.list().map(x => [x.text, !!x.lost]), [['hello', true]]);
  offer(b);
  assert.strictEqual(b.box.offered(A, b.list()[0]), true);
  b.box.settle(A, [b.turn('t0', 'hello', T0 - 1000), b.turn('t1', 'hello', T0 + 500)]);
  assert.strictEqual(b.list().length, 0);
  assert.strictEqual(b.asked.length, 0);
  assert.deepStrictEqual(Object.keys(store), []);
});

test('the same text sent twice stays two messages, and each needs its own proof', async () => {
  const b = browser();
  await b.lose('yes');
  b.clock.now += 1000;
  await b.lose('yes');
  b.box.settle(A, [b.turn('t1', 'yes')]);
  assert.strictEqual(b.list().length, 1);
  b.box.settle(A, [b.turn('t1', 'yes')]);
  assert.strictEqual(b.list().length, 1);
  b.box.settle(A, [b.turn('t1', 'yes'), b.turn('t2', 'yes')]);
  assert.strictEqual(b.list().length, 0);
});

test('a message waiting in the inbox and its later turn count once', async () => {
  const b = browser();
  b.live.inbox = [b.note('m-1', 'yes')];
  b.box.settle(A, []);
  await b.lose('yes');
  b.live.inbox = [];
  b.clock.now += 2000;
  b.box.settle(A, [b.turn('t1', 'yes')]);
  assert.strictEqual(b.list().length, 1);
});

test('a confirmed message with the same text does not confirm the lost one', async () => {
  const b = browser(), lost = await b.lose('yes');
  b.clock.now += 1000;
  const { done, call } = b.start('yes');
  call.answer(200, { ok: true, id: 'm-2' });
  await done;
  b.live.inbox = [b.note('m-2', 'yes')];
  b.box.settle(A, []);
  assert.deepStrictEqual(b.list(), [lost]);
  b.live.inbox = [];
  b.clock.now += 1000;
  b.box.settle(A, [b.turn('t2', 'yes')]);
  assert.deepStrictEqual(b.list(), [lost]);
});

test('an answered message stays until the chat shows it', async () => {
  const b = browser(), { pm, done, call } = b.start('hello');
  call.answer(200, { ok: true, id: 'm-1' });
  await done;
  b.box.settle(A, []);
  assert.deepStrictEqual([...b.box.shown(A)], [pm]);
  assert.deepStrictEqual(Object.keys(b.store), []);
  b.box.settle(A, [b.turn('t1', 'hello')]);
  assert.strictEqual(b.list().length, 0);
});

test('a sent /clear is done once the chat has a new conversation, another message still waits to be shown', async () => {
  const b = browser();
  b.live.sessionId = 'one';
  const clear = b.start('/clear');
  clear.call.answer(200, { ok: true, id: 'm-1' });
  await clear.done;
  b.box.settle(A, []);
  assert.deepStrictEqual([...b.box.shown(A)], [clear.pm]);
  const next = b.start('hello');
  next.call.answer(200, { ok: true, id: 'm-2' });
  await next.done;
  b.live.sessionId = 'two';
  b.box.settle(A, []);
  assert.deepStrictEqual([...b.box.shown(A)], [next.pm]);
});

test('a clock that is minutes off still finds the message', async () => {
  for (const ahead of [-600000, 600000]) {
    const b = browser({ ahead }), first = b.start('one');
    first.call.answer(200, { ok: true, id: 'm-1' });
    await first.done;
    await b.lose('two');
    b.box.settle(A, [b.turn('t1', 'one'), b.turn('t2', 'two')]);
    assert.strictEqual(b.list().length, 0, String(ahead));
  }
});

test('attachments, long text and other spacing are still recognised', async () => {
  for (const [sent, shown] of [['look /files/shot.png', 'look /files/shot.png'], ['📎 /files/shot.png  what is it?', '📎 /files/shot.png what is it?'], ['x'.repeat(5000), 'x'.repeat(4000) + '…'], ['/compact', '/compact']]) {
    const b = browser();
    await b.lose(sent);
    b.box.settle(A, [b.turn('t1', shown)]);
    assert.strictEqual(b.list().length, 0, sent.slice(0, 30));
  }
});

test('a queued message whose answer was lost is found in the queue, and Send again queues it again', async () => {
  const b = browser(), pm = await b.lose('later', { prompts: ['/compact', 'later'] });
  assert.strictEqual(b.asked[0].url, '/api/schedule');
  offer(b);
  assert.ok(b.box.claim(A, pm));
  const done = b.box.deliver(A, pm);
  assert.deepStrictEqual(b.asked[1].body.prompts, ['/compact', 'later']);
  b.asked[1].drop();
  await done;
  b.ctx.S.claude.schedule = [{ id: 'j1', session: A, prompts: ['/compact', 'later'], idx: 0, state: 'waiting', createdAt: b.clock.now }];
  b.box.settle(A, []);
  assert.strictEqual(b.list().length, 0);
});

test('two tabs: a message sent again or settled in one is not sent from the other', async () => {
  const store = {}, one = browser({ store });
  await one.lose('hello');
  const two = browser({ store });
  two.box.settle(A, []);
  offer(one); offer(two);
  const mine = one.list()[0], theirs = two.list()[0];
  assert.ok(one.box.claim(A, mine));
  const done = one.box.deliver(A, mine);
  assert.strictEqual(two.box.claim(A, theirs), false);
  one.asked[1].answer(200, { ok: true, id: 'm-1' });
  await done;
  two.box.settle(A, []);
  assert.strictEqual(two.list().length, 0);
  assert.strictEqual(two.asked.length, 0);
});

test('a message to a bot call is found behind the note the call puts before it, long ones too', async () => {
  const { note } = require('../lib/unattended').timed(T0, 30);
  for (const text of ['go on', 'x '.repeat(1900), 'x'.repeat(5000)]) for (const where of ['inbox', 'transcript']) {
    const b = browser();
    b.ctx.FEAT.specialists = { callOf: () => ({ runId: 'r' }), sendCall: (name, t, ms, msgId) => b.ctx.api('specialist/run/r/send', { text: t, msgId }, ms) };
    const pm = await b.lose(text);
    assert.deepStrictEqual([b.asked[0].ms, b.asked[0].body.msgId], [60000, pm.uid]);
    const whole = note + text.trim();
    if (where === 'inbox') b.live.inbox = [b.note('m-1', whole)];
    b.box.settle(A, where === 'inbox' ? [] : [b.turn('t1', whole.length > 4000 ? whole.slice(0, 4000) + '…' : whole)]);
    assert.strictEqual(b.list().length, 0, where + ' ' + text.length);
  }
});

test('a tab opened while a slow send still runs does not offer Send again before that send has ended', async () => {
  const store = {}, one = browser({ store });
  one.start('hello');
  const two = browser({ store, now: T0 + 1000 });
  two.box.settle(A, []);
  const pm = two.list()[0];
  offer(two);
  assert.strictEqual(two.box.offered(A, pm), false);
  two.clock.now = T0 + 20000;
  offer(two);
  assert.strictEqual(two.box.offered(A, pm), true);
});

test('messages of a closed chat leave the storage after a day, those of an open or restorable one stay', () => {
  const at = (name, ts) => ['bd.unsent.' + name + '|u', JSON.stringify({ ts })];
  const old = T0 - 90000000, store = Object.fromEntries([at('claude-open', old), at('claude-back', old), at('claude-gone', old), at('claude-new', T0)]);
  const b = browser({ store });
  Object.assign(b.ctx, { claudeOf: name => name === 'claude-open' ? {} : null });
  b.ctx.S.claude.restorable = [{ tmux: 'claude-back' }];
  b.box.onState();
  assert.strictEqual(Object.keys(store).length, 4);
  b.ctx.S.runtime = { sessions: [{ name: 'claude-open' }] };
  b.box.onState();
  assert.deepStrictEqual(Object.keys(store), ['bd.unsent.claude-open|u', 'bd.unsent.claude-back|u', 'bd.unsent.claude-new|u']);
});

test('a key in a message does not reach the storage', async () => {
  const b = browser(), key = 'ghp_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6';
  await b.lose('use ' + key);
  assert.strictEqual(Object.keys(b.store).length, 1);
  assert.doesNotMatch(Object.values(b.store)[0], /ghp_/);
  const after = browser({ store: b.store });
  after.box.settle(A, [after.turn('t1', 'use ' + key)]);
  assert.strictEqual(after.list().length, 0);
});

test('a message the runner dropped shows once as lost, and Send again sends it once with its own id', async () => {
  const b = browser(), { pm, done, call } = b.start('hello');
  call.answer(200, { ok: true, id: 'm-1' });
  await done;
  const gone = { id: 'm-1', msgId: pm.uid, text: 'hello', at: T0, why: 'claude exited' };
  b.live.inbox = [b.note('m-1', 'hello', T0)]; b.box.settle(A, []);
  b.live.inbox = []; b.live.dropped = [gone]; b.box.settle(A, []);
  const [lost, ...rest] = b.box.shown(A);
  assert.deepStrictEqual([lost.uid, lost.text, lost.dropped, rest.length], [pm.uid, 'hello', true, 0]);
  const press = () => { const own = b.box.resend(A, lost); return own && b.box.deliver(A, own); };
  const [one, two] = [press(), press()];
  assert.strictEqual(two, null);
  assert.deepStrictEqual(b.asked.slice(1).map(x => [x.url, x.body]), [['/api/send', { session: A, text: 'hello', msgId: pm.uid }]]);
  assert.deepStrictEqual([...b.box.shown(A)].map(x => !!x.dropped), [false]);
  b.asked[1].answer(200, { ok: true, id: 'm-2' });
  assert.strictEqual((await one).state, 'sent');
  b.live.dropped = []; b.live.inbox = [b.note('m-2', 'hello')]; b.box.settle(A, []);
  assert.strictEqual(b.box.shown(A).length, 0);
  b.live.inbox = []; b.box.settle(A, [b.turn('t1', 'hello')]);
  assert.strictEqual(b.box.shown(A).length, 0);
  assert.strictEqual(b.box.resend(A, lost), null);
});

test('a Send again that is refused leaves the message lost, and one without an answer becomes lost again once the runner says so', async () => {
  const b = browser(), gone = { id: 'm-1', msgId: 'u1', text: 'hello', at: T0, why: 'claude exited' };
  b.live.dropped = [gone];
  const press = () => b.box.deliver(A, b.box.resend(A, b.box.shown(A)[0]));
  const refused = press(); b.asked[0].answer(409, { error: 'busy' });
  assert.strictEqual((await refused).state, 'refused');
  assert.deepStrictEqual([...b.box.shown(A)].map(x => x.dropped), [true]);
  const unsure = press(); b.asked[1].drop();
  assert.strictEqual((await unsure).state, 'lost');
  assert.deepStrictEqual([...b.box.shown(A)].map(x => !!x.dropped), [false]);
  b.clock.now += 1000; b.ctx.HL.at = b.clock.now; b.box.settle(A, []);
  assert.deepStrictEqual([...b.box.shown(A)].map(x => [x.uid, x.dropped]), [['u1', true]]);
  assert.deepStrictEqual(Object.keys(b.store), []);
});

test('a full or closed storage does not stop Send again', async () => {
  const b = browser();
  for (const k of ['getItem', 'setItem', 'removeItem']) Object.defineProperty(b.store, k, { value: () => { throw new Error('denied'); } });
  const pm = await b.lose('hello');
  offer(b);
  assert.strictEqual(b.box.claim(A, pm), true);
});
