'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const src = app.slice(app.indexOf('let SAVING = '), app.indexOf('// ---------- feature modules'));

const boot = answer => {
  const sent = [], toasts = [];
  const ctx = {
    S: { settings: { notify: { done: true, error: true } } }, toast: (m, kind) => toasts.push([m, kind]),
    api: async (ep, body) => { sent.push(JSON.parse(JSON.stringify(body))); return answer(body, sent.length); },
  };
  vm.runInNewContext(src, ctx);
  return { ...ctx, sent, toasts };
};
const notify = (key, on) => now => ({ notify: { ...now.notify, [key]: on } });

test('a second switch saved right after the first keeps the first one', async () => {
  const p = boot(body => ({ ...body }));
  const a = { checked: false }, b = { checked: false };
  await Promise.all([p.applySwitch(a, notify('done', false)), p.applySwitch(b, notify('error', false))]);
  assert.deepStrictEqual(p.sent[1], { notify: { done: false, error: false } });
});

test('a switch whose save fails goes back and says why, and the next one still saves', async () => {
  const p = boot((body, n) => { if (n === 1) throw new Error('down'); return { ...body }; });
  const a = { checked: false }, b = { checked: false };
  const done = await Promise.all([p.applySwitch(a, notify('done', false)), p.applySwitch(b, notify('error', false))]);
  assert.deepStrictEqual([done, a.checked, a.disabled, b.checked], [[false, true], true, false, false]);
  assert.deepStrictEqual(p.toasts, [['Saving settings failed: down', 'err']]);
  assert.deepStrictEqual(p.sent[1], { notify: { done: true, error: false } });
});
