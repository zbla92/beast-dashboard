'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { create } = require('../lib/installcount');

function rig(t, day, settings = {}, answer = true) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(day + 'T12:00:00Z') });
  const box = { settings, sent: [], answer };
  const count = create({
    version: () => '4.5.0', platform: 'linux',
    settings: { get: () => box.settings, update: p => Object.assign(box.settings, p) },
    send: async body => { box.sent.push(body); return box.answer; },
  });
  return { count, box, go: to => t.mock.timers.setTime(Date.parse(to + 'T12:00:00Z')) };
}

test('an install counts once a day, and once in each week and month', async t => {
  const { count, box, go } = rig(t, '2027-01-30');
  await count();
  await count();
  assert.deepEqual(box.sent, [{ version: '4.5.0', os: 'linux', first: true, week: true, month: true }]);
  const flags = async day => { go(day); await count(); const { first, week, month } = box.sent.at(-1); return [first, week, month]; };
  assert.deepEqual(await flags('2027-01-31'), [false, false, false]);
  assert.deepEqual(await flags('2027-02-01'), [false, true, true]);
  assert.deepEqual(await flags('2027-02-07'), [false, false, false]);
  assert.deepEqual(await flags('2027-02-08'), [false, true, false]);
  assert.equal(box.sent.length, 5);
});

test('a count that did not arrive is sent again', async t => {
  const { count, box } = rig(t, '2027-01-30', {}, false);
  await count();
  assert.equal(box.settings.countedOn, undefined);
  box.answer = true;
  await count();
  assert.deepEqual([box.sent.length, box.sent[1].first, box.settings.countedOn], [2, true, '2027-01-30']);
});

test('switched off, or without the update check, nothing is sent', async t => {
  const { count, box } = rig(t, '2027-01-30', { countInstall: false });
  await count();
  box.settings = { dashUpdate: false };
  await count();
  assert.deepEqual(box.sent, []);
});
