'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createIdleStop, busyFrom, validHours, summary, PROBE_BYTES } = require('../lib/idlestop');

const H = 3600e3, MIN = 60e3, T0 = 1765650000000;
const proc = (pid, extra = {}) => ({ pid, comm: 'node', label: 'vite', startedAt: T0 - 10 * H, cpuTime: 50, ports: [{ port: 3000 + pid % 100, ephemeral: false }], ...extra });
const ctr = (id, extra = {}) => ({ id, name: 'redis-' + id, state: 'running', ports: [{ host: 6379, container: 6379 }], ...extra });

function rig(opts = {}) {
  const calls = { procs: [], containers: [], pushes: [], logs: [] };
  const traffic = opts.traffic || {};
  const s = createIdleStop({
    hours: () => opts.hours ?? 1,
    busy: () => opts.busy === null ? null : new Set(opts.busy || []),
    bytes: async id => { if (opts.socketDown) throw new Error('docker api timeout'); return traffic[id] ?? null; },
    probed: port => (opts.probes || {})[port] || 0,
    isDashboard: pid => (opts.dashboard || []).includes(pid),
    stopProcess: async pid => { calls.procs.push(pid); return opts.procResult || { ok: true, alive: false }; },
    stopContainer: async id => { calls.containers.push(id); return { ok: true, out: id }; },
    notify: m => calls.pushes.push(m),
    log: l => calls.logs.push(l),
  });
  return { s, calls, traffic, opts };
}
const snap = (ts, external = [], containers = []) => ({ ts, external, containers });
async function minutes(r, n, build, from = T0) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(...await r.s.sweep(build(from + i * MIN, i)));
  return out;
}

test('a process with flat CPU and no connections is stopped after the threshold, with one push', async () => {
  const r = rig();
  const stopped = await minutes(r, 60, t => snap(t, [proc(42)]));
  assert.deepStrictEqual(r.calls.procs, [42]);
  assert.deepStrictEqual(stopped, ['vite :3042']);
  assert.deepStrictEqual(r.calls.pushes, [{ title: 'Stopped 1 idle service', body: 'vite :3042' }]);
  assert.match(r.calls.logs[0], /idle-stop: stopped vite :3042 \(unused for 60 min\)/);
});

test('one minute short of the threshold nothing is stopped', async () => {
  const r = rig();
  await minutes(r, 59, t => snap(t, [proc(42)]));
  assert.deepStrictEqual(r.calls.procs, []);
  assert.strictEqual(r.s.idle()['pid:42'], T0);
});

test('CPU above 1 % of a core keeps a process in use; below it does not', async () => {
  const busy = rig();
  await minutes(busy, 90, (t, i) => snap(t, [proc(42, { cpuTime: 50 + i * 0.7 })]));
  assert.deepStrictEqual(busy.calls.procs, []);
  const quiet = rig();
  await minutes(quiet, 60, (t, i) => snap(t, [proc(42, { cpuTime: 50 + i * 0.5 })]));
  assert.deepStrictEqual(quiet.calls.procs, [42]);
});

test('an ESTABLISHED connection on one of its ports counts as use', async () => {
  const r = rig({ busy: [3042] });
  await minutes(r, 90, t => snap(t, [proc(42)]));
  assert.deepStrictEqual(r.calls.procs, []);
  assert.strictEqual(r.s.idle()['pid:42'], T0 + 90 * MIN);
});

test('use resets the clock: idle again counts from the last use', async () => {
  const r = rig();
  await minutes(r, 59, (t, i) => snap(t, [proc(42, { cpuTime: i >= 30 ? 60 : 50 })]));
  assert.deepStrictEqual(r.calls.procs, []);
  assert.strictEqual(r.s.idle()['pid:42'], T0 + 30 * MIN);
  await minutes(r, 30, t => snap(t, [proc(42, { cpuTime: 60 })]), T0 + 60 * MIN);
  assert.deepStrictEqual(r.calls.procs, [42]);
});

test('nothing that started less than the threshold ago, and a reused pid starts over', async () => {
  const young = rig();
  await minutes(young, 120, t => snap(t, [proc(42, { startedAt: T0 + 30 * MIN })]));
  assert.deepStrictEqual(young.calls.procs, [42], 'stopped once an hour has passed since it was first seen');
  const reused = rig();
  await minutes(reused, 50, t => snap(t, [proc(42)]));
  await minutes(reused, 50, t => snap(t, [proc(42, { startedAt: T0 + 50 * MIN })]), T0 + 51 * MIN);
  assert.deepStrictEqual(reused.calls.procs, [], 'a new process under the same pid gets its own clock');
});

test('never pid 1, the dashboard\'s own processes or anything in a tmux session', async () => {
  const r = rig({ dashboard: [77] });
  const sessions = [{ name: 'claude-x', pids: 3 }];
  await minutes(r, 120, t => ({ ...snap(t, [proc(1), proc(5, { comm: 'ttyd' }), proc(6, { comm: 'beast-probe' }), proc(77)]), sessions }));
  assert.deepStrictEqual(r.calls.procs, []);
  assert.deepStrictEqual(Object.keys(r.s.idle()), []);
});

test('off (0 hours) stops nothing and forgets the clocks; an out-of-range value counts as off', async () => {
  const r = rig({ hours: 0 });
  await minutes(r, 200, t => snap(t, [proc(42)], [ctr('a1')]));
  assert.deepStrictEqual([r.calls.procs, r.calls.containers, r.s.idle()], [[], [], {}]);
  const bad = rig({ hours: 0.5 });
  await minutes(bad, 60, t => snap(t, [proc(42)]));
  assert.deepStrictEqual(bad.calls.procs, []);
  assert.deepStrictEqual([0, 1, 72, 2.5].map(validHours), [true, true, true, true]);
  assert.deepStrictEqual([-1, 0.5, 73, '3', null, NaN].map(validHours), [false, false, false, false, false, false]);
});

test('containers: unchanged rx+tx bytes is idle, any change is use', async () => {
  const r = rig({ traffic: { a1: 1000, b2: 1000 } });
  await minutes(r, 60, (t, i) => { r.traffic.b2 = 1000 + i; return snap(t, [], [ctr('a1'), ctr('b2', { ports: [] }), ctr('c3', { state: 'exited' })]); });
  assert.deepStrictEqual(r.calls.containers, ['a1']);
  assert.deepStrictEqual(r.calls.pushes, [{ title: 'Stopped 1 idle service', body: 'redis-a1' }]);
});

test('containers: the dashboard\'s own port probes do not count, traffic beyond them does', async () => {
  const probes = { 6379: 0 };
  const r = rig({ traffic: { a1: 0 }, probes });
  await minutes(r, 60, (t, i) => { probes[6379] = i * 4; r.traffic.a1 = i * 4 * 1400; return snap(t, [], [ctr('a1')]); });
  assert.deepStrictEqual(r.calls.containers, ['a1']);
  const used = rig({ traffic: { a1: 0 }, probes: { 6379: 0 } });
  await minutes(used, 60, (t, i) => { used.opts.probes[6379] = i * 4; used.traffic.a1 = i * 4 * PROBE_BYTES + i * 500; return snap(t, [], [ctr('a1')]); });
  assert.deepStrictEqual(used.calls.containers, []);
});

test('containers: no socket, a restart or no network counters never stops them', async () => {
  const down = rig({ socketDown: true });
  await minutes(down, 120, t => snap(t, [], [ctr('a1')]));
  assert.deepStrictEqual(down.calls.containers, []);
  const hostNet = rig({ traffic: {} });
  await minutes(hostNet, 120, t => snap(t, [], [ctr('a1')]));
  assert.deepStrictEqual(hostNet.calls.containers, []);
  const restarted = rig({ traffic: { a1: 5000 } });
  await minutes(restarted, 120, (t, i) => { restarted.traffic.a1 = i % 30 === 0 ? 10 : 5000; return snap(t, [], [ctr('a1')]); });
  assert.deepStrictEqual(restarted.calls.containers, []);
});

test('several stopped in one sweep: one push naming them all', async () => {
  const r = rig({ traffic: { a1: 1 } });
  const stopped = await minutes(r, 60, t => snap(t, [proc(42), proc(43, { label: 'next' })], [ctr('a1')]));
  assert.deepStrictEqual(stopped, ['vite :3042', 'next :3043', 'redis-a1']);
  assert.deepStrictEqual(r.calls.pushes, [{ title: 'Stopped 3 idle services', body: 'vite :3042, next :3043, redis-a1' }]);
});

test('a failed stop is logged, not pushed, and tried again only after another full idle period', async () => {
  const r = rig({ procResult: { ok: false, error: 'EPERM' } });
  await minutes(r, 90, t => snap(t, [proc(42)]));
  assert.deepStrictEqual(r.calls.procs, [42]);
  assert.deepStrictEqual(r.calls.pushes, []);
  assert.match(r.calls.logs[0], /could not stop vite :3042: EPERM/);
  await minutes(r, 30, t => snap(t, [proc(42)]), T0 + 91 * MIN);
  assert.deepStrictEqual(r.calls.procs, [42, 42]);
});

test('a stale snapshot never makes anything more idle, and gone items are forgotten', async () => {
  const r = rig();
  await r.s.sweep(snap(T0, [proc(42)]));
  for (let i = 0; i < 100; i++) await r.s.sweep(snap(T0 + 30 * MIN, [proc(42)]));
  assert.deepStrictEqual(r.calls.procs, []);
  await r.s.sweep(snap(T0 + 31 * MIN, []));
  assert.deepStrictEqual(r.s.idle(), {});
});

test('a night asleep is not idle time: after waking the clock starts over', async () => {
  const r = rig({ hours: 2, traffic: { a1: 1 } });
  await minutes(r, 10, t => snap(t, [proc(42)], [ctr('a1')]));
  const wake = T0 + 10 * MIN + 8 * H;
  await minutes(r, 119, t => snap(t, [proc(42)], [ctr('a1')]), wake);
  assert.deepStrictEqual([r.calls.procs, r.calls.containers], [[], []]);
  assert.strictEqual(r.s.idle()['pid:42'], wake);
  await r.s.sweep(snap(wake + 120 * MIN, [proc(42)], [ctr('a1')]));
  assert.deepStrictEqual([r.calls.procs, r.calls.containers], [[42], ['a1']]);
});

test('tree CPU that drops (a busy child exited) counts as use', async () => {
  const r = rig();
  await minutes(r, 90, (t, i) => snap(t, [proc(42, { cpuTime: i % 20 === 19 ? 40 : 50 })]));
  assert.deepStrictEqual(r.calls.procs, []);
});

test('containers: an open connection on a published port counts as use, and a port listed twice probes once', async () => {
  const pooled = rig({ busy: [5432], traffic: { a1: 1 } });
  await minutes(pooled, 90, t => snap(t, [], [ctr('a1', { ports: [{ host: 5432, container: 5432 }] })]));
  assert.deepStrictEqual(pooled.calls.containers, []);
  const probes = { 6379: 0 };
  const twice = rig({ traffic: { a1: 0 }, probes });
  await minutes(twice, 60, (t, i) => { probes[6379] = i * 4; twice.traffic.a1 = i * 4 * PROBE_BYTES + i * 1000; return snap(t, [], [ctr('a1', { ports: [{ host: 6379, container: 6379 }, { host: 6379, container: 6379 }] })]); });
  assert.deepStrictEqual(twice.calls.containers, []);
});

test('without a connection table (macOS) nothing is ever stopped', async () => {
  const r = rig({ busy: null, traffic: { a1: 1 } });
  await minutes(r, 120, t => snap(t, [proc(42)], [ctr('a1')]));
  assert.deepStrictEqual([r.calls.procs, r.calls.containers], [[], []]);
});

test('busyFrom: ESTABLISHED server-side ports, without the dashboard\'s own connections', () => {
  const head = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
  const row = (local, rem, st, inode) => `   0: ${local} ${rem} ${st} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 20 4 30 10 -1`;
  const v4 = [head,
    row('0100007F:0BB8', '00000000:0000', '0A', 100),
    row('0100007F:0BB8', '0100007F:9C40', '01', 101),
    row('0100007F:9C40', '0100007F:0BB8', '01', 102),
    row('0100007F:0BB9', '0100007F:9C41', '01', 103),
    row('0100007F:9C41', '0100007F:0BB9', '01', 104),
    row('0100007F:0BBA', '0100007F:9C42', '06', 105)].join('\n');
  const v6 = [head, row('00000000000000000000000001000000:1F90', '0000000000000000FFFF00000100007F:9C43', '01', 106)].join('\n');
  assert.deepStrictEqual([...busyFrom([v4, v6], new Set(['104']))].sort((a, b) => a - b), [3000, 8080, 40000]);
});

test('summary: singular and plural', () => {
  assert.deepStrictEqual(summary(['a']), { title: 'Stopped 1 idle service', body: 'a' });
  assert.strictEqual(summary(['a', 'b']).title, 'Stopped 2 idle services');
});
