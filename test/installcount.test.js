'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { create } = require('../lib/installcount');

function rig(t, day, settings = {}, answer = true) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(day + 'T12:00:00Z') });
  const box = { settings, sent: [], answer, totals: null, asked: 0, changes: 0 };
  const { tick, status } = create({
    version: () => '4.5.0', platform: 'linux',
    settings: { get: () => box.settings, update: p => Object.assign(box.settings, p) },
    send: async body => { box.sent.push(body); return box.answer; },
    totals: async () => { box.asked++; return box.totals; },
    onChange: () => { box.changes++; },
  });
  return { tick, status, box, go: to => t.mock.timers.setTime(Date.parse(to + 'T12:00:00Z')) };
}

test('an install counts once a day, and once in each week and month', async t => {
  const { tick, box, go } = rig(t, '2027-01-30');
  await tick();
  await tick();
  assert.deepEqual(box.sent, [{ version: '4.5.0', os: 'linux', first: true, week: true, month: true }]);
  const flags = async day => { go(day); await tick(); const { first, week, month } = box.sent.at(-1); return [first, week, month]; };
  assert.deepEqual(await flags('2027-01-31'), [false, false, false]);
  assert.deepEqual(await flags('2027-02-01'), [false, true, true]);
  assert.deepEqual(await flags('2027-02-07'), [false, false, false]);
  assert.deepEqual(await flags('2027-02-08'), [false, true, false]);
  assert.equal(box.sent.length, 5);
});

test('a count that did not arrive is sent again', async t => {
  const { tick, box } = rig(t, '2027-01-30', {}, false);
  await tick();
  assert.equal(box.settings.countedOn, undefined);
  box.answer = true;
  await tick();
  assert.deepEqual([box.sent.length, box.sent[1].first, box.settings.countedOn], [2, true, '2027-01-30']);
});

test('the totals are for today, this week, this month and the last 30 days', async t => {
  const { tick, status, box } = rig(t, '2027-01-30');
  assert.equal(status(), null);
  box.totals = { days: { '2026-12-31': 9, '2027-01-01': 4, '2027-01-29': 6, '2027-01-30': 5 }, weeks: { '2027-01-25': 11 }, months: { '2027-01': 20 } };
  await tick();
  const s = status();
  assert.deepEqual([s.today, s.week, s.month, s.days.length, s.days[0], s.days.at(-2)], [5, 11, 20, 30, { day: '2027-01-01', n: 4 }, { day: '2027-01-29', n: 6 }]);
  assert.equal(box.changes, 1);
});

test('an answer that is not totals keeps the last ones, and only numbers come through', async t => {
  const { tick, status, box } = rig(t, '2027-01-30');
  box.totals = { days: { '2027-01-30': '<b>5</b>', '2027-01-29': -3 }, weeks: { '2027-01-25': 2 }, months: {} };
  await tick();
  assert.deepEqual([status().today, status().days.at(-2).n, status().week, status().month], [0, 0, 2, 0]);
  for (const bad of [null, {}, [], 'x', { days: {} }]) { box.totals = bad; await tick(); assert.equal(status().week, 2); }
});

test('switched off, or without the update check, nobody is asked and nothing shows', async t => {
  const { tick, status, box } = rig(t, '2027-01-30');
  box.totals = { days: {}, weeks: {}, months: {} };
  await tick();
  for (const off of [{ countInstall: false }, { dashUpdate: false }]) {
    box.settings = off;
    await tick();
    assert.equal(status(), null);
  }
  assert.deepEqual([box.sent.length, box.asked], [1, 1]);
});
