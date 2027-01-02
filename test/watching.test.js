const test = require('node:test');
const assert = require('node:assert');
const { createWatching, TTL } = require('../lib/watching');
const { SEEN_DWELL_MS } = require('../public/shared-chat');

test('a chat counts as watched while its tab keeps reporting, and stops after the TTL', () => {
  const w = createWatching();
  assert.strictEqual(w.watched('claude-chat-1', 0), false);
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true);
  assert.strictEqual(w.watched('claude-chat-1', 5000), true);
  assert.strictEqual(w.watched('claude-chat-2', 5000), false);
  assert.strictEqual(w.watched('claude-chat-1', TTL + 1), false);
});

test('null clears that tab only; another tab on the same chat still counts', () => {
  const w = createWatching();
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true);
  w.report('tab-bbbbbb', 'claude-chat-1', 0, true);
  w.report('tab-aaaaaa', null, 5000);
  assert.strictEqual(w.watched('claude-chat-1', 5100), true);
  w.report('tab-bbbbbb', null, 5200);
  assert.strictEqual(w.watched('claude-chat-1', 5300), false);
});

test('a tab that moves to another chat stops watching the first', () => {
  const w = createWatching();
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true);
  w.report('tab-aaaaaa', 'claude-chat-2', 5000, true);
  assert.strictEqual(w.watched('claude-chat-1', 5100), false);
  assert.strictEqual(w.watched('claude-chat-2', 5100), false);
  assert.strictEqual(w.watched('claude-chat-2', 9000), true);
});

test('bad ids and session names are refused; the number of tabs is capped', () => {
  const w = createWatching();
  assert.strictEqual(w.report('x', 'claude-chat-1').ok, false);
  assert.strictEqual(w.report({}, 'claude-chat-1').ok, false);
  assert.strictEqual(w.report('tab-aaaaaa', '../etc').ok, false);
  assert.strictEqual(w.report('tab-aaaaaa', 42).ok, false);
  assert.strictEqual(w.report('tab-aaaaaa', 'c'.repeat(65)).ok, false);
  for (let i = 0; i < 100; i++) assert.strictEqual(w.report('tab-' + String(i).padStart(6, '0'), 'claude-chat-1', 0).ok, true);
  assert.strictEqual(w.report('tab-overflow', 'claude-chat-1', 0).ok, false);
  assert.strictEqual(w.report('tab-000001', 'claude-chat-2', 0).ok, true);   // a known tab can still update
  assert.strictEqual(w.report('tab-overflow', 'claude-chat-1', TTL + 1).ok, true);   // old ones expire
});

test('an active tab counts as someone at the dashboard even when it watches no chat, and stops after the TTL', () => {
  const w = createWatching();
  assert.strictEqual(w.active(0), false);
  assert.strictEqual(w.report('tab-aaaaaa', null, 0, true).ok, true);
  assert.strictEqual(w.active(1000), true);
  assert.strictEqual(w.watched('claude-chat-1', 1000), false);
  assert.strictEqual(w.active(TTL + 1), false);
});

test('a tab that is no longer active stops counting; a watching tab without activity is not active', () => {
  const w = createWatching();
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true);
  assert.strictEqual(w.active(100), true);
  w.report('tab-aaaaaa', 'claude-chat-1', 200, false);
  assert.strictEqual(w.active(300), false);
  assert.strictEqual(w.watched('claude-chat-1', 9000), false);
  w.report('tab-aaaaaa', null, 400, true);
  assert.strictEqual(w.watched('claude-chat-1', 500), false);
  assert.strictEqual(w.active(500), true);
  w.report('tab-aaaaaa', null, 600, false);
  assert.strictEqual(w.active(700), false);
});

test('an active report backed by the idle detector outlives the short TTL, but still expires; watching a chat does not', () => {
  const { LONG_TTL } = require('../lib/watching');
  const w = createWatching();
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true, true);
  assert.strictEqual(w.active(TTL + 1), true);
  assert.strictEqual(w.watched('claude-chat-1', TTL + 1), false);
  assert.strictEqual(w.active(LONG_TTL + 1), false);
  w.report('tab-bbbbbb', null, 0, false, true);
  assert.strictEqual(w.active(1), false);
});

test('an idle or locked report from the detector ends activity at once', () => {
  const w = createWatching();
  w.report('tab-aaaaaa', null, 0, true, true);
  assert.strictEqual(w.active(1000), true);
  w.report('tab-aaaaaa', null, 2000, false, true);
  assert.strictEqual(w.active(2001), false);
});

test('with a linger, leaving the window for a moment does not count as stepping away', () => {
  const { LINGER } = require('../lib/watching');
  const w = createWatching(undefined, undefined, LINGER);
  const seen = [];
  w.onChange((on, now) => seen.push([on, now]));
  assert.strictEqual(w.active(0), false);
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true);
  w.report('tab-aaaaaa', null, 5000);
  assert.strictEqual(w.watched('claude-chat-1', 5001), false);
  assert.strictEqual(w.check(4999 + LINGER), true);
  w.report('tab-aaaaaa', null, 4999 + LINGER, true);
  w.report('tab-aaaaaa', null, 10000 + LINGER);
  assert.strictEqual(w.check(9999 + 2 * LINGER), true);
  assert.strictEqual(w.check(10000 + 2 * LINGER), false);
  assert.deepStrictEqual(seen, [[true, 0], [false, 10000 + 2 * LINGER]]);
});

test('onChange fires when someone becomes active and when the last one stops, by report or by expiry', () => {
  const w = createWatching();
  const seen = [];
  w.onChange((on, now) => seen.push([on, now]));
  w.report('tab-aaaaaa', null, 0, true);
  w.report('tab-bbbbbb', null, 10, true);
  w.report('tab-aaaaaa', null, 20, false);
  assert.deepStrictEqual(seen, [[true, 0]]);
  w.report('tab-bbbbbb', null, 30, false);
  assert.deepStrictEqual(seen, [[true, 0], [false, 30]]);
  w.report('tab-aaaaaa', null, 100, true);
  assert.strictEqual(w.check(100 + TTL), true);
  assert.strictEqual(w.check(101 + TTL), false);
  assert.deepStrictEqual(seen, [[true, 0], [false, 30], [true, 100], [false, 101 + TTL]]);
  w.check(200 + TTL);
  assert.strictEqual(seen.length, 4);
});

test('a chat is watched after four seconds of looking, not before', () => {
  const w = createWatching();
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true);
  assert.strictEqual(SEEN_DWELL_MS, 4000);
  assert.strictEqual(w.watched('claude-chat-1', 3900), false);
  assert.strictEqual(w.watched('claude-chat-1', 4000), true);
  w.report('tab-aaaaaa', 'claude-chat-1', 10000, true);
  assert.strictEqual(w.watched('claude-chat-1', 10001), true);
});

test('going to another chat and back, looking away or a gap in the reports starts the four seconds again', () => {
  const again = between => {
    const w = createWatching();
    w.report('tab-aaaaaa', 'claude-chat-1', 0, true);
    between(w);
    w.report('tab-aaaaaa', 'claude-chat-1', 30000, true);
    return [w.watched('claude-chat-1', 33900), w.watched('claude-chat-1', 34000)];
  };
  assert.deepStrictEqual(again(w => w.report('tab-aaaaaa', 'claude-chat-2', 20000, true)), [false, true]);
  assert.deepStrictEqual(again(w => w.report('tab-aaaaaa', 'claude-chat-1', 20000, false)), [false, true]);
  assert.deepStrictEqual(again(w => w.report('tab-aaaaaa', null, 20000, true)), [false, true]);
  assert.deepStrictEqual(again(w => w.report('tab-aaaaaa', null, 20000)), [false, true]);
  assert.deepStrictEqual(again(() => {}), [false, true]);
  assert.deepStrictEqual(again(w => w.report('tab-aaaaaa', 'claude-chat-1', 20000, true)), [true, true]);
});

test('a report that the idle detector keeps alive does not bridge a gap', () => {
  const w = createWatching();
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true, true);
  w.report('tab-aaaaaa', 'claude-chat-1', TTL + 1, true, true);
  assert.strictEqual(w.watched('claude-chat-1', TTL + 2), false);
});

test('two devices that each look for a moment do not add up', () => {
  const w = createWatching();
  w.report('tab-aaaaaa', 'claude-chat-1', 0, true);
  w.report('tab-aaaaaa', null, 2500);
  w.report('phone-aaaa', 'claude-chat-1', 2500, true);
  assert.strictEqual(w.watched('claude-chat-1', 5000), false);
  assert.strictEqual(w.watched('claude-chat-1', 6500), true);
  w.report('tab-bbbbbb', 'claude-chat-1', 3000, true);
  assert.strictEqual(w.watchedSince('claude-chat-1', 6900), 2500);
  assert.strictEqual(w.watchedSince('claude-chat-1', 7000), 3000);
});
