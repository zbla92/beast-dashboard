'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const { execFile } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-idle-')));
fs.mkdirSync(path.join(tmp, 'bin'));
fs.writeFileSync(path.join(tmp, 'bin', 'docker'), `#!/bin/sh\necho "$@"\n`, { mode: 0o755 });
process.env.PATH = path.join(tmp, 'bin') + path.delimiter + process.env.PATH;
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { createIdleStop, busyFrom, validHours, validKeep, losesData, summary } = require('../lib/idlestop');
const { containerFromApi, emulators } = require('../lib/runtime');
const { dockerStop } = require('../lib/actions');
const health = require('../lib/health');

const H = 3600e3, MIN = 60e3, T0 = 1765650000000;
const proc = (pid, extra = {}) => ({ pid, comm: 'node', label: 'vite', startedAt: T0 - 10 * H, cpuTime: 50, ports: [{ port: 3000 + pid % 100, ephemeral: false }], ...extra });
const ctr = (id, extra = {}) => ({ id, name: 'redis-' + id, state: 'running', ports: [{ host: 6379, container: 6379 }], networks: ['bridge'], ...extra });

function rig(opts = {}) {
  const calls = { procs: [], containers: [], stops: [], reads: 0, pushes: [], logs: [] };
  const traffic = opts.traffic || {};
  const s = createIdleStop({
    hours: () => opts.hours ?? 1,
    keep: () => opts.keep || [],
    roots: () => opts.roots || [],
    file: opts.file,
    netBytes: net => { calls.reads++; return opts.nets && net in opts.nets ? opts.nets[net] : 1000; },
    cpu: id => { calls.reads++; return opts.cpu && id in opts.cpu ? opts.cpu[id] : 0; },
    autoRemove: async id => (opts.volatile || []).includes(id),
    busy: () => opts.busy === null ? null : new Set(opts.busy || []),
    bytes: async id => { if (opts.socketDown) throw new Error('docker api timeout'); return traffic[id] ?? null; },
    probed: port => (opts.probes || {})[port] || 0,
    isDashboard: pid => (opts.dashboard || []).includes(pid),
    stopProcess: async (pid, { force }) => { calls.procs.push(pid); calls.stops.push(force ? pid : `${pid} no kill`); return opts.procResult || { ok: true, alive: false }; },
    stopContainers: async (ids, o = {}) => { calls.containers.push(...ids); calls.stops.push([ids, o.grace]); opts.onStop?.(ids); return opts.stopResult?.(ids) || { ok: true, out: '' }; },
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
  assert.match(r.calls.logs[0], /idle-stop: stopped vite :3042 \(unused for 60 min, last use: new\)/);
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
  await minutes(r, 60, (t, i) => { probes[6379] = i * 8192; r.traffic.a1 = i * 4 * 1400; return snap(t, [], [ctr('a1')]); });
  assert.deepStrictEqual(r.calls.containers, ['a1']);
  const used = rig({ traffic: { a1: 0 }, probes: { 6379: 0 } });
  await minutes(used, 60, (t, i) => { used.opts.probes[6379] = i * 8192; used.traffic.a1 = i * 8192 + i * 500; return snap(t, [], [ctr('a1')]); });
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
  await minutes(twice, 60, (t, i) => { probes[6379] = i * 8192; twice.traffic.a1 = i * 8192 + i * 1000; return snap(t, [], [ctr('a1', { ports: [{ host: 6379, container: 6379 }, { host: 6379, container: 6379 }] })]); });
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

const part = (id, service, image, extra = {}) => ctr(id, { name: `shop-${service}-1`, service, image, compose: 'shop', composeDir: '/code/shop/infra', ports: [], networks: ['net1'], ...extra });
const stack = (extra = {}) => [part('aaaaaaaaaaa1', 'web', 'shop-web', { ports: [{ host: 8080, container: 80 }], ...extra }), part('aaaaaaaaaaa2', 'store', 'postgres:17', extra)];
const WHOLE = [[['aaaaaaaaaaa1'], undefined], [['aaaaaaaaaaa2'], 60]];
const chat = (name, key, extra = {}) => ({ name, claude: { status: { key, quietSince: null }, workedAt: 0, cwd: '/code/other', ...extra } });
const hook = (r, at, tool_input, { name = 'claude-a', cwd = '/code/other' } = {}) => r.s.onHook({ 'x-tmux-session': name, 'x-ts': String(at) }, { hook_event_name: 'PreToolUse', cwd, tool_input });
const withChats = (t, containers, ...sessions) => ({ ...snap(t, [], containers), sessions });
let files = 0;
const stateFile = () => path.join(tmp, `clock-${++files}.json`);

test('a stack is one unit: chatter on a flat bridge stops all of it, the database last with 60 s', async () => {
  const r = rig({ traffic: { aaaaaaaaaaa1: 1 } });
  const stopped = await minutes(r, 60, (t, i) => { r.traffic.aaaaaaaaaaa1 = i * 1e6; return snap(t, [], stack()); });
  assert.deepStrictEqual(r.calls.stops, WHOLE);
  assert.deepStrictEqual(stopped, ['shop (2 containers)']);
});

test('databases of every unit wait until all the rest is stopped', async () => {
  const r = rig({ traffic: { d1: 1 } });
  await minutes(r, 60, t => snap(t, [proc(42)], [ctr('d1', { name: 'cache', image: 'redis:7' }), ...stack()]));
  assert.deepStrictEqual(r.calls.stops, [42, WHOLE[0], [['d1'], 60], WHOLE[1]]);
});

test('when the first step fails the database of that unit stays up, and it is tried again a full period later', async () => {
  const r = rig({ stopResult: () => ({ ok: false, out: 'permission denied' }) });
  await minutes(r, 119, t => snap(t, [], stack()));
  assert.deepStrictEqual(r.calls.stops, [WHOLE[0]]);
  assert.match(r.calls.logs[0], /could not stop shop \(2 containers\): permission denied/);
  assert.deepStrictEqual(r.calls.pushes, []);
});

test('a chat that asks for the stack while it is being stopped keeps its database', async () => {
  const r = rig({ onStop: () => hook(r, Date.now(), { command: 'docker compose -p shop up -d' }) });
  await minutes(r, 60, t => snap(t, [], stack()));
  assert.deepStrictEqual(r.calls.stops, [WHOLE[0]]);
});

test('a database that would lose its data is never stopped, the rest of its stack is', async () => {
  const r = rig({ volatile: ['aaaaaaaaaaa2'] });
  await minutes(r, 60, t => snap(t, [], stack()));
  assert.deepStrictEqual(r.calls.stops, [WHOLE[0]]);
  assert.match(r.calls.logs[1], /left shop-store-1 running/);
  const info = (HostConfig, Mounts = [], Env = []) => ({ HostConfig: { AutoRemove: false, ...HostConfig }, Mounts, Config: { Env } });
  const volume = { Type: 'volume', Name: 'data', Destination: '/var/lib/postgresql/data' };
  assert.strictEqual(losesData(info({}, [volume])), false);
  assert.strictEqual(losesData(info({}, [volume]), ['data']), true);
  assert.strictEqual(losesData(info({ AutoRemove: true }, [volume])), true);
  assert.strictEqual(losesData(info({ Tmpfs: { '/tmp': '', '/run/postgresql': '' } })), false);
  assert.strictEqual(losesData(info({ Tmpfs: { '/var/lib/postgresql/data': '' } })), true);
  assert.strictEqual(losesData(info({}, [{ Type: 'tmpfs', Destination: '/data' }])), true);
  assert.strictEqual(losesData(info({ Tmpfs: { '/tmp': '' } }, [], ['PGDATA=/tmp/pg'])), true);
  assert.strictEqual(losesData(info({}, [], ['PGDATA=/dev/shm/pg'])), true);
});

test('one call and three busy hours without traffic keep the stack up, also across a restart of the dashboard', async () => {
  for (const key of ['working', 'agents', 'command']) {
    const file = stateFile(), build = t => withChats(t, stack(), chat('claude-a', key), chat('claude-b', 'idle'));
    const first = rig({ file });
    hook(first, T0 + 5 * MIN, { command: 'BASE=http://localhost:8080 npm test' });
    hook(first, T0 + 6 * MIN, { command: 'docker logs shop-web-1' }, { name: 'claude-b' });
    await minutes(first, 90, build);
    const second = rig({ file });
    await minutes(second, 90, build, T0 + 91 * MIN);
    assert.deepStrictEqual([first.calls.stops, second.calls.stops], [[], []], key);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).units['compose:shop'], { lastUsed: T0 + 181 * MIN, at: T0 + 181 * MIN, startedAt: null, ids: ['aaaaaaaaaaa1', 'aaaaaaaaaaa2'], by: ['claude-a'], why: 'agent' });
  }
});

test('a chat that waits for the owner or went quiet does not hold the stack', async () => {
  for (const c of [chat('claude-a', 'permission'), chat('claude-a', 'done'), chat('claude-a', 'working', { status: { key: 'working', quietSince: T0 } })]) {
    const r = rig();
    hook(r, T0, { command: 'curl localhost:8080' });
    await minutes(r, 60, t => withChats(t, stack(), c));
    assert.deepStrictEqual(r.calls.stops, WHOLE);
  }
});

test('a chat that finished its work lets go of the stack, busy again on something else it does not hold it', async () => {
  const r = rig();
  hook(r, T0, { command: 'curl localhost:8080' });
  await minutes(r, 90, (t, i) => withChats(t, stack(), chat('claude-a', i === 20 ? 'done' : 'working')));
  assert.deepStrictEqual(r.calls.stops, WHOLE);
  assert.match(r.calls.logs[0], /unused for 60 min, last use: agent/);
});

test('a chat in the folder of the stack counts from its last work, without any hook', async () => {
  const roots = ['/code', '/code/shop'];
  const run = async c => { const r = rig({ roots }); await minutes(r, 90, t => withChats(t, stack(), c)); return r; };
  assert.deepStrictEqual((await run(chat('codex-a', 'working', { cwd: '/code/shop/app' }))).calls.stops, []);
  const worked = await run(chat('codex-a', 'idle', { cwd: '/code/shop', workedAt: T0 + 40 * MIN }));
  assert.deepStrictEqual([worked.calls.stops, worked.s.idle().aaaaaaaaaaa1, worked.s.idle()['docker:aaaaaaaaaaa1']], [[], undefined, T0 + 40 * MIN]);
  assert.deepStrictEqual((await run(chat('codex-a', 'working', { cwd: '/code/shop-two' }))).calls.stops, WHOLE);
});

test('a permission prompt does not count as use and does not end the hold of a running command', async () => {
  const r = rig();
  hook(r, T0, { command: 'curl localhost:8080' });
  await minutes(r, 200, (t, i) => withChats(t, stack(), chat('claude-a', i === 20 ? 'permission' : 'command')));
  assert.deepStrictEqual(r.calls.stops, []);
});

test('starting a stopped member or restarting one from the dashboard is use of the whole stack', async () => {
  const started = rig();
  await minutes(started, 70, (t, i) => { const [web, store] = stack(); return snap(t, [], [i > 5 && i < 59 ? { ...web, state: 'exited' } : web, store]); });
  assert.deepStrictEqual([started.calls.stops, started.s.idle()['docker:aaaaaaaaaaa2']], [[], T0 + 59 * MIN]);
  const pressed = rig(), from = Date.now() - 50 * MIN;
  await minutes(pressed, 50, t => snap(t, [], stack()), from);
  pressed.s.used('aaaaaaaaaaa1');
  await minutes(pressed, 20, t => snap(t, [], stack()), from + 51 * MIN);
  assert.deepStrictEqual(pressed.calls.stops, []);
});

test('an app that would lose its data keeps its whole stack, and databases are known by their ending too', async () => {
  const app = rig({ volatile: ['aaaaaaaaaaa1'] });
  await minutes(app, 60, t => snap(t, [], stack()));
  assert.deepStrictEqual(app.calls.stops, []);
  assert.match(app.calls.logs[0], /left shop-web-1 running/);
  for (const image of ['surrealdb/surrealdb:v2', 'amazon/dynamodb-local', 'arangodb', 'chromadb/chroma', 'nats:2', 'proj-userdb']) {
    const r = rig();
    await minutes(r, 60, t => snap(t, [], [ctr('d1', { name: 'store', image, traffic: 0, networks: ['net1'] })]));
    assert.deepStrictEqual(r.calls.stops, [[['d1'], 60]], image);
  }
});

test('a container with an everyday word for a name is used only through docker', async () => {
  for (const [command, used] of [['bun run api', false], ['docker logs api', true]]) {
    const r = rig(), api = [ctr('c1', { name: 'api', networks: ['net1'], ports: [] })];
    await r.s.sweep(snap(T0, [], api));
    hook(r, T0 + MIN, { command });
    await r.s.sweep(snap(T0 + MIN, [], api));
    assert.strictEqual(r.s.idle()['docker:c1'] === T0 + MIN, used, command);
  }
});

test('the hook script sends a long command whole, so the service at its end is seen', async t => {
  const got = [];
  const srv = http.createServer((req, res) => { let s = ''; req.on('data', d => { s += d; }); req.on('end', () => { got.push(JSON.parse(s)); res.end('{}'); }); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  fs.writeFileSync(path.join(tmp, 'bin', 'tmux'), '#!/bin/sh\necho claude-hook-test\n', { mode: 0o755 });
  const send = input => new Promise(ok => execFile('bash', [path.join(__dirname, '..', 'bin', 'claude-hook.sh')], { env: { ...process.env, BEAST_DASH_PORT: String(srv.address().port), TMUX_PANE: '%1' } }, ok).stdin.end(JSON.stringify({ hook_event_name: 'PreToolUse', tool_input: input })));
  const command = 'x'.repeat(2000) + ' docker exec solo ./test';
  await send({ command, content: 'y'.repeat(2000) });
  await send('text');
  assert.strictEqual(got[0].tool_input.command, command);
  assert.strictEqual(got[0].tool_input.content.length, 401);
  assert.strictEqual(got[1].tool_input, 'text');
});

test('what a tool call has to name to count as use', async () => {
  const used = async (tool_input, opts) => {
    const r = rig({ roots: ['/code/shop'] });
    await minutes(r, 30, t => snap(t, [], stack()));
    hook(r, T0 + 31 * MIN, tool_input, opts);
    await r.s.sweep(snap(T0 + 31 * MIN, [], stack()));
    return r.s.idle()['docker:aaaaaaaaaaa2'] === T0 + 31 * MIN;
  };
  for (const command of ['docker exec shop-web-1 ls', 'docker logs aaaaaaaaaaa1', 'curl http://localhost:8080/x', 'docker compose -p shop ps', 'cd /code/shop && npm test', 'docker network inspect shop_default']) assert.ok(await used({ command }), command);
  for (const command of ['sleep 8080', 'curl localhost:80801', 'echo shop', 'docker ps; echo shop', 'cd /code/shopping', 'echo shop-web-12', 'docker logs workshop']) assert.ok(!await used({ command }), command);
  assert.ok(await used({ file_path: '/code/shop/src/a.js' }));
  assert.ok(await used({ path: '../shop/src' }));
  assert.ok(await used({ url: 'http://127.0.0.1:8080' }));
  assert.ok(await used({ command: 'ls' }, { cwd: '/code/shop/app' }));
  assert.ok(!await used({ command: 'ls' }));
});

test('traffic from outside on the bridge is use even with an empty connection table; probes and noise are not', async () => {
  const phone = rig({ nets: { net1: 0 } });
  await minutes(phone, 90, (t, i) => { phone.opts.nets.net1 = i * 9000; return snap(t, [], stack()); });
  assert.deepStrictEqual(phone.calls.stops, []);
  const probes = { 8080: 0 };
  const probed = rig({ nets: { net1: 0 }, probes });
  await minutes(probed, 60, (t, i) => { probes[8080] = i * 2.2e6; probed.opts.nets.net1 = i * (2.1e6 + 5000); return snap(t, [], stack()); });
  assert.deepStrictEqual(probed.calls.stops, WHOLE);
});

test('a counter that cannot be read means used', async () => {
  for (const opts of [{ nets: { net1: null } }, { cpu: { aaaaaaaaaaa2: null } }]) {
    const r = rig(opts);
    await minutes(r, 90, t => snap(t, [], stack()));
    assert.deepStrictEqual(r.calls.stops, []);
  }
  const unknown = rig();
  await minutes(unknown, 90, t => snap(t, [], stack({ networks: undefined })));
  assert.deepStrictEqual(unknown.calls.stops, []);
});

test('half a core in one container keeps the stack, less does not', async () => {
  const run = async share => { const cpu = { aaaaaaaaaaa1: 0 }, r = rig({ cpu }); await minutes(r, 60, (t, i) => { cpu.aaaaaaaaaaa1 = i * share * 60e6; return snap(t, [], stack()); }); return r.calls.stops; };
  assert.deepStrictEqual(await run(0.5), []);
  assert.deepStrictEqual(await run(0.4), WHOLE);
});

test('a new container is use, one that restarts in a loop is not', async () => {
  const grown = rig();
  await minutes(grown, 60, (t, i) => snap(t, [], i < 30 ? stack() : [...stack(), part('aaaaaaaaaaa3', 'job', 'shop-job')]));
  assert.deepStrictEqual(grown.calls.stops, []);
  assert.strictEqual(grown.s.idle()['docker:aaaaaaaaaaa1'], T0 + 30 * MIN);
  const cpu = {}, loop = rig({ cpu, traffic: {} });
  await minutes(loop, 60, (t, i) => { cpu.b1 = i % 3 ? null : 9e6; loop.traffic.b1 = i % 3 ? null : 700; return snap(t, [], [ctr('b1', { state: i % 3 ? 'restarting' : 'running' })]); });
  assert.deepStrictEqual(loop.calls.stops, [[['b1'], 60]]);
});

test('units on one network stop together: a database is not taken from an app in use', async () => {
  const db = ctr('d1', { name: 'store', image: 'postgres:17', ports: [], networks: ['net1'] });
  const r = rig({ busy: [8080] });
  await minutes(r, 90, t => snap(t, [], [db, ...stack()]));
  assert.deepStrictEqual(r.calls.stops, []);
});

test('the clock goes on after a restart of 1 min and starts over after 6', async () => {
  const run = async gap => {
    const file = stateFile();
    await minutes(rig({ file }), 50, t => snap(t, [proc(42)], stack()));
    const r = rig({ file });
    assert.strictEqual(r.s.idle()['docker:aaaaaaaaaaa1'], T0);
    await minutes(r, 10 - gap, t => snap(t, [proc(42, { startedAt: T0 - 10 * H + 1000 })], stack()), T0 + (50 + gap) * MIN);
    await minutes(r, 4, t => snap(t, [proc(42)], stack()), T0 + 61 * MIN);
    return r.calls.stops;
  };
  assert.deepStrictEqual(await run(1), [42, ...WHOLE]);
  assert.deepStrictEqual(await run(6), []);
});

test('a broken clock file starts over, and docker not answering forgets nothing', async () => {
  const file = stateFile();
  fs.writeFileSync(file, '{"v":1,"units":{"compose:shop":{"lastUsed":"x"}}}');
  const r = rig({ file });
  assert.deepStrictEqual(r.s.idle(), {});
  await minutes(r, 60, (t, i) => i % 10 === 5 ? { ...snap(t), dockerError: 'docker daemon not answering' } : snap(t, [], stack()));
  assert.deepStrictEqual(r.calls.stops, WHOLE);
});

test('a kept unit counts as used, and letting go of it does not stop it at once', async () => {
  const r = rig({ keep: ['shop', 'app/vite'] });
  const build = t => snap(t, [proc(42, { group: 'app/vite' })], stack());
  await minutes(r, 90, build);
  r.opts.keep = [];
  await minutes(r, 58, build, T0 + 91 * MIN);
  assert.deepStrictEqual(r.calls.stops, []);
  await minutes(r, 1, build, T0 + 150 * MIN);
  assert.deepStrictEqual(r.calls.stops, [42, ...WHOLE]);
  assert.deepStrictEqual([[], ['shop']].map(validKeep), [true, true]);
  assert.deepStrictEqual(['shop', [''], [1], null].map(validKeep), [false, false, false, false]);
});

test('the emulator: 25 % of a core, a command or a busy chat keeps it; it only ever gets SIGTERM', async () => {
  const emulator = (extra = {}) => proc(77, { comm: 'qemu-system-x86', label: 'emulator', group: 'emulator', ports: [], cwd: '/code/app', ...extra });
  const run = async share => { const r = rig({ dashboard: [77] }); await minutes(r, 60, (t, i) => snap(t, [emulator({ cpuTime: i * 60 * share })])); return r.calls.stops; };
  assert.deepStrictEqual(await run(0.2), ['77 no kill']);
  assert.deepStrictEqual(await run(0.3), []);
  const app = path.join(tmp, 'app');
  fs.mkdirSync(path.join(app, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ scripts: { device: 'bash scripts/phone.sh', lint: 'eslint .' } }));
  fs.writeFileSync(path.join(app, 'scripts', 'phone.sh'), 'adb install app.apk\n');
  const used = async command => {
    const r = rig(), build = t => ({ ...snap(t, [emulator()]), sessions: [chat('claude-a', 'working')] });
    await minutes(r, 30, build);
    hook(r, T0 + 31 * MIN, { command }, { cwd: app });
    await minutes(r, 59, build, T0 + 31 * MIN);
    return !r.calls.stops.length;
  };
  for (const c of ['adb devices', '$ANDROID_HOME/emulator/emulator -list-avds', 'maestro test a.yaml', 'scripts/phone.sh', 'npm run device']) assert.ok(await used(c), c);
  for (const c of ['npm run lint', 'ls /code/app', 'cat emulators.txt']) assert.ok(!await used(c), c);
});

test('without a connection table no counter is read', async () => {
  const r = rig({ busy: null });
  await minutes(r, 120, t => snap(t, [proc(42)], stack()));
  assert.deepStrictEqual([r.calls.stops, r.calls.reads], [[], 0]);
});

test('runtime rows: networks of a container and the emulator', () => {
  const api = Networks => containerFromApi({ Id: 'a'.repeat(64), Names: ['/web'], Created: 0, NetworkSettings: { Networks } }).networks;
  assert.deepStrictEqual(api({ bridge: { NetworkID: 'b'.repeat(64) }, shop_default: { NetworkID: 'c'.repeat(64) } }), ['bridge', 'c'.repeat(12)]);
  assert.deepStrictEqual(api(undefined), []);
  const procs = new Map([[1, 'qemu-system-x86'], [2, 'qemu-system-x86'], [3, 'node']].map(([pid, comm]) => [pid, { pid, comm }]));
  assert.deepStrictEqual(emulators(procs, pid => pid === 2 ? 'qemu-system-x86_64 -m 4096 disk.img' : 'qemu-system-x86_64 -avd phone').map(e => e.pr.pid), [1]);
});

test('dockerStop: all ids in one command, a grace period only when asked for', async () => {
  assert.deepStrictEqual(await dockerStop(['a1', 'b2']), { ok: true, out: 'stop a1 b2' });
  assert.deepStrictEqual(await dockerStop(['d1'], { grace: 60 }), { ok: true, out: 'stop -t 60 d1' });
  assert.strictEqual((await dockerStop(['a1', '--all'])).ok, false);
  assert.strictEqual((await dockerStop([])).ok, false);
});

test('health counts the bytes its own probe moves, a 500 KB page too', async t => {
  const server = http.createServer((req, res) => res.writeHead(200, { 'x-big': 'h'.repeat(9000) }).end(Buffer.alloc(500e3)));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address();
  await health.refresh([{ port, addr: '127.0.0.1' }]);
  for (let i = 0; i < 100 && health.probed(port) < 561e3; i++) await new Promise(r => setTimeout(r, 20));
  assert.ok(health.probed(port) > 561e3 && health.probed(port) < 600e3, String(health.probed(port)));
  await health.refresh([]);
  assert.strictEqual(health.probed(port), 0);
});

test('summary: singular and plural', () => {
  assert.deepStrictEqual(summary(['a']), { title: 'Stopped 1 idle service', body: 'a' });
  assert.strictEqual(summary(['a', 'b']).title, 'Stopped 2 idle services');
});
