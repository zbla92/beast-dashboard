const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../lib/live-usage');
const base = { fetchedAt: 10, session: { pct: 4, resetsAt: 1000 }, weekly: { pct: 35, resetsAt: 2000000 } };

test('live readings stay local to one login and leave the poll baseline intact', () => {
  const live = create();
  live.observe('a', { fiveHour: 0.127, sevenDay: 0.42 }, base, 100);
  live.observe('a', { fiveHour: 0.08, sevenDay: 1.2 }, base, 120);
  live.observe('a', { fiveHour: 0.95 }, base, 90);
  live.observe('a', { fiveHour: null, sevenDay: NaN }, base, 130);
  const { a, b } = live.display({ a: base, b: base }, 140);
  assert.deepEqual([a.session.pct, a.weekly.pct, a.fetchedAt], [13, 42, 10]);
  assert.equal(b, base);
  assert.equal(base.session.pct, 4);
  const poll = { ...base, fetchedAt: 150 };
  assert.equal(live.display({ a: poll }, 160).a, poll);
});
test('windows expire independently and old readings cannot return after reset', () => {
  const live = create();
  live.observe('a', { fiveHour: 0.8, sevenDay: 0.5 }, base, 20);
  const { a } = live.display({ a: base }, 1000);
  assert.equal(a.session, base.session);
  assert.equal(a.weekly.pct, 50);
  assert.equal(live.display({ a: base }, 2000000).a, base);
  const fresh = { ...base, fetchedAt: 1100, session: { pct: 0, resetsAt: 3000 } };
  live.observe('a', { fiveHour: 0.9, resetsAt: 1 }, fresh, 1200);
  assert.equal(live.display({ a: fresh }, 1250).a, fresh);
  live.observe('a', { fiveHour: 0.01 }, fresh, 1300);
  assert.equal(live.display({ a: fresh }, 1400).a.session.pct, 1);
});

test('each window advances independently, ignoring clock skew and late events', () => {
  const live = create();
  const now = 1800000000000, start = now / 1000;
  const poll = { fetchedAt: now - 1, session: { pct: 87, resetsAt: now + 120000 }, weekly: { pct: 72, resetsAt: now + 86400000 } };
  const send = (seconds, pct, at) => live.observe('a', { fiveHourResetsAt: seconds, fiveHour: pct,
    sevenDayResetsAt: start + 86400, sevenDay: 0.74, resetsAt: start - 1 }, poll, now + at);
  send(start + 150, 0.02, 1);
  send((start + 150) * 1000, 0.01, 2);
  const read = () => live.display({ a: poll }, now + 10).a;
  assert.equal(read().session.pct, 87);
  assert.equal(read().weekly.pct, 74);
  send(start + 17900, 0.01, 3);
  send(start + 120, 0.99, 4);
  assert.equal(read().session.pct, 1);
  assert.equal(read().session.resetsAt, now + 17900000);
  const expired = { ...poll, session: { reset: true, resetAt: now + 120000, pct: 0 } };
  live.observe('b', { fiveHour: 0.02, fiveHourResetsAt: start + 17900 }, expired, now + 130000);
  const b = live.display({ b: expired }, now + 130001).b;
  assert.equal(b.session.pct, 2);
  assert.ok(!b.session.reset);
});

test('failed and overdue polls keep the live reading stale until success or reset', () => {
  const live = create();
  live.observe('a', { sevenDay: 0.6 }, base, 20);
  for (const [record, time] of [[base, 900021], [{ ...base, error: 'HTTP 429', triedAt: 100 }, 101]]) {
    const { a } = live.display({ a: record }, time);
    assert.equal(a.weekly.pct, 60);
    assert.equal(a.stale, true);
    assert.equal(a.fetchedAt, 10);
  }
  const fresh = { ...base, fetchedAt: 900022 };
  assert.equal(live.display({ a: fresh }, 900023).a, fresh);
  assert.equal(live.display({ a: base }, 2000000).a, base);
});

test('live usage preserves polled model limits and separates providers', () => {
  const live = create();
  const scoped = [{ name: 'Fable', pct: 43, resetsAt: 2000000 }];
  const claude = { ...base, scoped };
  live.observe('claude', { fiveHour: 0.24 }, claude, 100);
  live.observe('codex', { sevenDay: 0.8, sevenDayResetsAt: 2000 }, base, 101);
  const result = live.display({ claude, codex: base }, 102);
  assert.equal(result.claude.scoped, scoped);
  assert.equal(result.claude.weekly.pct, 35);
  assert.equal(result.codex.weekly.pct, 80);
  assert.equal(result.codex.session.pct, 4);
});
