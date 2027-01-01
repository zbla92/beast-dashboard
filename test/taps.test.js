'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const cut = (from, to) => appSrc.slice(appSrc.indexOf(from), appSrc.indexOf(to));
const src = cut('async function api(', 'function toast(');
const flush = () => new Promise(r => setImmediate(r));

const down = () => { throw new TypeError('Failed to fetch'); };
const answer = (status, body) => () => ({ ok: status < 400, status, statusText: '', headers: { get: () => null }, json: async () => { if (body === undefined) throw new SyntaxError('no body'); return body; } });
const ok = answer(200, { ok: true });

function boot(...replies) {
  const t = { calls: [], timers: [], now: 0 };
  const ctx = vm.createContext({
    SAVED: { stale: false }, navigator: { onLine: true }, AbortSignal: {}, Date: { now: () => t.now, parse: Date.parse }, Promise, window: {},
    setTimeout: (fn, ms) => t.timers.push({ fn, ms }), feat: () => {},
    fetch: async (url, o) => { t.calls.push({ path: url.slice(5), body: o.body && JSON.parse(o.body) }); return (replies.length > 1 ? replies.shift() : replies[0])(); },
  });
  vm.runInContext(src, ctx);
  t.ctx = ctx;
  t.api = vm.runInContext('api', ctx);
  t.wait = async () => {
    await flush();
    for (const timer of t.timers.splice(0)) { t.now += timer.ms; timer.fn(); }
    await flush();
  };
  return t;
}
const watch = promise => {
  const got = { done: false };
  promise.then(value => Object.assign(got, { done: true, value }), error => Object.assign(got, { done: true, error }));
  return got;
};

test('a safe POST is sent again until the dashboard answers', async () => {
  const t = boot(down, answer(502), answer(503), answer(504), ok);
  const got = watch(t.api('claude-mute', { session: 'claude-app', muted: true }));
  for (let i = 0; i < 4; i++) await t.wait();
  assert.strictEqual(t.calls.length, 5);
  assert.deepStrictEqual(t.calls[4], { path: 'claude-mute', body: { session: 'claude-app', muted: true } });
  assert.strictEqual(got.value.ok, true);
});

test('it gives up after 15 seconds with the error it got', async () => {
  const t = boot(down);
  const got = watch(t.api('claude-mute', { session: 'claude-app', muted: true }));
  for (let i = 0; i < 30; i++) await t.wait();
  assert.strictEqual(got.error.message, 'Failed to fetch');
  assert.strictEqual(t.calls.length, 16);
  assert.strictEqual(t.now, 15000);
});

test('another status is never sent again', async () => {
  for (const status of [400, 409, 500]) {
    const t = boot(answer(status, { ok: false, error: 'busy' }), ok);
    const got = watch(t.api('claude-model', { session: 'claude-app', model: 'opus' }));
    await t.wait();
    assert.strictEqual(got.error.message, 'busy');
    assert.strictEqual(t.calls.length, 1);
  }
});

test('an unsafe POST is sent exactly once and says it was cut off', async () => {
  const unsafe = [['send', { session: 'claude-app', text: 'go' }], ['claude', { id: 'app' }], ['schedule-remove', { id: 'j1' }], ['plan-auto', { session: 'claude-app', topic: 'x', on: true }], ['plan-auto', { session: 'claude-app', on: false }], ['claude-seen', { session: 'claude-app' }], ['dash-update', { op: 'start' }], ['checkpoint-restore', { session: 'claude-app', id: 'c1' }], ['specialist/bot/archive', {}]];
  for (const [name, body] of unsafe) {
    for (const reply of [down, answer(502)]) {
      const t = boot(reply, ok);
      const got = watch(t.api(name, body));
      await t.wait();
      await t.wait();
      assert.match(got.error.message, /dashboard may have been restarting. Check before you try again/, name);
      assert.strictEqual(t.calls.length, 1, name);
    }
  }
});

test('an error the dashboard wrote itself keeps its words, and a read keeps today\'s', async () => {
  const said = boot(answer(502, { error: 'Codex did not answer' }));
  await assert.rejects(said.api('codex-models', { account: 'work' }), /^Error: Codex did not answer$/);
  const read = boot(down);
  await assert.rejects(read.api('state'), /^TypeError: Failed to fetch$/);
});

test('a newer tap on the same control wins over one still being sent', async () => {
  const t = boot(down, ok);
  const older = watch(t.api('claude-mute', { session: 'claude-app', muted: true }));
  await flush();
  const newer = watch(t.api('claude-mute', { session: 'claude-app', muted: false }));
  await t.wait();
  await t.wait();
  assert.deepStrictEqual(t.calls.map(c => c.body.muted), [true, false]);
  assert.strictEqual(newer.done, true);
  assert.strictEqual(older.done, false);
});

test('another chat\'s tap does not cancel it', async () => {
  const t = boot(down, ok);
  const first = watch(t.api('claude-mute', { session: 'claude-app', muted: true }));
  await flush();
  t.api('claude-mute', { session: 'claude-web', muted: true });
  await t.wait();
  assert.strictEqual(first.done, true);
  assert.strictEqual(t.calls.length, 3);
});

test('a newer setting is not overwritten and the other settings still arrive', async () => {
  const t = boot(down, ok);
  t.api('settings', { autoExpose: true, idleStopHours: 4 });
  await flush();
  t.api('settings', { autoExpose: false });
  await t.wait();
  assert.deepStrictEqual(t.calls.map(c => c.body), [{ autoExpose: true, idleStopHours: 4 }, { autoExpose: false }, { idleStopHours: 4 }]);
});

test('callers at the same moment share one request, and a POST or a failure starts a new one', async () => {
  const t = boot(ok);
  const load = vm.runInContext('loadShared', t.ctx);
  const first = load('specialists');
  assert.strictEqual(load('specialists'), first);
  await first;
  assert.notStrictEqual(load('specialists'), first);
  await flush();
  const before = load('specialists');
  await t.api('claude-seen', { session: 'claude-app' });
  assert.notStrictEqual(load('specialists'), before);
  await flush();
  const failing = boot(down, ok), again = vm.runInContext('loadShared', failing.ctx);
  await assert.rejects(again('specialists'), TypeError);
  assert.strictEqual((await again('specialists')).ok, true);
});
