const test = require('node:test');
const assert = require('node:assert');
const { createDeliver, createHeldPush, createStillDue, MAX_AGE, MAX_HELD } = require('../lib/heldpush');

const item = (who, extra = {}) => ({ who, session: 'claude-' + who, kind: 'permission', push: { title: `${who} · needs permission`, url: `/?term=claude-${who}`, tag: 'claude-' + who }, ...extra });
function rig({ allowed, still, clock = { t: 1000 } } = {}) {
  const out = [];
  const h = createHeldPush({ allowed, still, now: () => clock.t, deliver: (payload, items) => out.push({ payload, items: items.map(x => x.who) }) });
  return { h, out, clock };
}

test('a held permission push goes out as the normal push when the user leaves, once', () => {
  const { h, out } = rig();
  h.hold('claude-a', item('a'));
  assert.deepStrictEqual(out, []);
  assert.strictEqual(h.release(), 1);
  assert.deepStrictEqual(out, [{ payload: item('a').push, items: ['a'] }]);
  assert.strictEqual(h.release(), 0);
  assert.strictEqual(out.length, 1);
});

test('a held push is dropped when the session no longer needs you, or is not allowed any more', () => {
  const { h, out } = rig({ allowed: x => x.who !== 'b', still: x => { if (x.who === 'c') throw new Error('gone'); return x.who !== 'a'; } });
  for (const n of ['a', 'b', 'c']) h.hold('claude-' + n, item(n));
  assert.strictEqual(h.release(), 0);
  assert.deepStrictEqual(out, []);
});

test('several missed pushes go out one by one, so each opens its own chat', () => {
  const { h, out } = rig();
  for (const n of ['b', 'c']) h.hold('claude-' + n, item(n));
  h.hold('claude-b', item('b'));
  assert.strictEqual(h.release([item('a')]), 3);
  assert.deepStrictEqual(out, ['a', 'c', 'b'].map(n => ({ payload: item(n).push, items: [n] })));
});

test('two missed pushes from the same session both open it', () => {
  const { h, out } = rig();
  h.hold('sched-1', item('a', { kind: 'done' }));
  assert.strictEqual(h.release([item('a', { kind: 'done' })]), 2);
  assert.deepStrictEqual(out.map(x => x.payload.url), ['/?term=claude-a', '/?term=claude-a']);
});

test('a done push released with nothing else held goes out as itself', () => {
  const { h, out } = rig();
  const done = item('a', { kind: 'done' });
  assert.strictEqual(h.release([done]), 1);
  assert.deepStrictEqual(out[0].payload, done.push);
});

test('held pushes older than the max age are dropped, and only the newest ones are kept', () => {
  const { h, out, clock } = rig();
  h.hold('sched-old', item('old'));
  clock.t += MAX_AGE + 1;
  Array.from({ length: MAX_HELD + 5 }, (x, i) => h.hold('sched-' + i, item('n' + i)));
  assert.strictEqual(h.list().length, MAX_HELD);
  assert.strictEqual(h.list()[0][0], 'sched-5');
  assert.strictEqual(h.release(), MAX_HELD);
  assert.ok(!out.some(x => x.items.includes('old')));
});

test('the held list survives a restart: list() saved as JSON loads back with its hold time', () => {
  const a = rig();
  a.h.hold('claude-a', item('a', { check: { type: 'state', session: 'claude-a', state: 'permission', since: 5 } }));
  const saved = JSON.parse(JSON.stringify(a.h.list()));
  const b = rig({ clock: { t: 9000 } });
  b.h.load(saved);
  b.h.load([null, ['x'], [1, item('z')], 'junk']);
  assert.deepStrictEqual(b.h.list(), saved);
  assert.strictEqual(b.h.list()[0][1].at, 1000);
  b.clock.t = 1000 + MAX_AGE + 1;
  assert.strictEqual(b.h.release(), 0);
});

test('re-checks: same state since the same moment and not opened; open ask; not seen since', () => {
  const recs = { 'claude-a': { state: 'permission', since: 100, seenAt: 50 } };
  const live = { 'claude-c': { pending: [{ rid: 'r1' }] } };
  const watched = new Set();
  const still = createStillDue({ get: n => recs[n], live: n => live[n], watched: n => watched.has(n) });
  const state = { type: 'state', session: 'claude-a', state: 'permission', since: 100 };
  assert.strictEqual(still({ check: state }), true);
  assert.strictEqual(still({ check: { ...state, since: 99 } }), false);
  assert.strictEqual(still({ check: { ...state, state: 'error' } }), false);
  watched.add('claude-a');
  assert.strictEqual(still({ check: state }), false);
  watched.clear();
  recs['claude-a'].seenAt = 150;
  assert.strictEqual(still({ check: state }), false);
  assert.strictEqual(still({ check: { type: 'ask', session: 'claude-c', rid: 'r1', at: 200 } }), true);
  assert.strictEqual(still({ check: { type: 'ask', session: 'claude-c', rid: 'r2', at: 200 } }), false);
  assert.strictEqual(still({ check: { type: 'ask', session: 'claude-x', rid: 'r1', at: 200 } }), false);
  assert.strictEqual(still({ check: { type: 'seen', session: 'claude-a', at: 200 } }), true);
  assert.strictEqual(still({ check: { type: 'seen', session: 'claude-a', at: 120 } }), false);
  assert.strictEqual(still({}), false);
  const asks = createStillDue({ get: n => recs[n], live: () => null, watched: () => false, secret: id => id === 's1' });
  assert.strictEqual(asks({ check: { type: 'secret', session: 'claude-a', id: 's1', at: 200 } }), true);
  assert.strictEqual(asks({ check: { type: 'secret', session: 'claude-a', id: 's2', at: 200 } }), false);
  assert.strictEqual(asks({ check: { type: 'secret', session: 'claude-a', id: 's1', at: 120 } }), false);
});

test('a held push that is no longer due is reported when it is dropped', () => {
  const dropped = [];
  const h = createHeldPush({ still: x => x.who !== 'a', deliver: () => {}, onDrop: x => dropped.push(x.who) });
  h.hold('claude-a', item('a')); h.hold('claude-b', item('b'));
  assert.strictEqual(h.release(), 1);
  assert.deepStrictEqual(dropped, ['a']);
});

const DOWN = { unsent: true, why: 'ENOTFOUND' };
function sender(answers, { still = () => true, onWait = () => {} } = {}) {
  const sent = [], waits = [], ends = [];
  const deliver = createDeliver({
    still, wait: async ms => { waits.push(ms); await onWait(); },
    send: async payload => { sent.push(payload.title); const a = answers.shift(); if (a instanceof Error) throw a; return a; },
    onEnd: (payload, items, res) => ends.push([payload.title, res.sent, res.why]),
  });
  return { deliver, sent, waits, ends };
}

test('a push that could not connect is tried again, at most twice', async () => {
  const back = sender([{ sent: 0, failed: [DOWN] }, { sent: 1 }]);
  await back.deliver({ title: 'a', tag: 't' }, [item('a')]);
  assert.deepStrictEqual([back.sent, back.waits, back.ends], [['a', 'a'], [5000], [['a', 1, null]]]);
  const down = sender(Array.from({ length: 5 }, () => ({ sent: 0, failed: [DOWN, DOWN] })));
  await down.deliver({ title: 'a', tag: 't' }, [item('a')]);
  assert.deepStrictEqual([down.sent.length, down.ends], [3, [['a', 0, 'ENOTFOUND']]]);
});

test('a push that may have reached a device is never tried again', async () => {
  const answers = [
    [{ sent: 1, failed: [DOWN] }, 1],
    [{ sent: 0, failed: [DOWN, { unsent: false, why: 'timeout' }] }, 0],
    [{ sent: 0, failed: [{ unsent: false, why: 'HTTP 503' }] }, 0],
    [{ sent: 0 }, 0],
    [Object.assign(new Error('no space'), { code: 'ENOSPC' }), 0],
  ];
  for (const [answer, count] of answers) {
    const s = sender([answer]);
    await s.deliver({ title: 'a', tag: 't' }, [item('a')]);
    assert.deepStrictEqual([s.sent.length, s.waits.length, s.ends[0][1]], [1, 0, count]);
  }
});

test('a push is not tried again once the chat was read or a newer push took its place', async () => {
  let read = false;
  const seen = sender([{ sent: 0, failed: [DOWN] }], { still: () => !read, onWait: () => { read = true; } });
  await seen.deliver({ title: 'a', tag: 't' }, [item('a')]);
  assert.deepStrictEqual([seen.sent, seen.ends], [['a'], [['a', 0, 'ENOTFOUND, no longer needed after the wait']]]);

  let open;
  const s = sender([{ sent: 0, failed: [DOWN] }, { sent: 1 }, { sent: 1 }], { onWait: () => new Promise(done => { open = done; }) });
  const older = s.deliver({ title: 'older', tag: 't' }, [item('a')]);
  await new Promise(setImmediate);
  await s.deliver({ title: 'newer', tag: 't' }, [item('a')]);
  await s.deliver({ title: 'other', tag: 'u' }, [item('b')]);
  open();
  await older;
  assert.deepStrictEqual(s.sent, ['older', 'newer', 'other']);
});
