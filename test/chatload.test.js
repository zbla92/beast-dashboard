const test = require('node:test');
const assert = require('node:assert');
const hogs = require('../lib/hogs');
const { create, alertBody } = require('../lib/chatload');

const NCPU = 10, TICK = 2000;
const API = { name: 'claude-worker-api', title: 'worker-api', panes: [4200001] };
const SHOP = { name: 'claude-web-shop', title: 'web-shop', panes: [4200002] };
const scopeOf = pane => `/user.slice/run-beast-chat-${pane}.scope`;
let clock = 1e9;

function machine() {
  const procs = new Map(), files = new Map(), args = new Map();
  const load = create({ read: file => files.get(file) ?? null, argv: pid => args.get(pid) || [] });
  hogs.sample(clock += 60000, new Map());
  const m = {
    load, files,
    proc(pid, command, { ppid = 1, cores = 0, cgroup = '/user.slice/other.scope' } = {}) {
      args.set(pid, command.split(' '));
      files.set(`/proc/${pid}/cgroup`, `0::${cgroup}\n`);
      procs.set(pid, { pid, comm: command.split(' ')[0].slice(0, 15), ppid, cpuTicks: 0, rss: 1e6, start: 7, cores });
    },
    scope(pane, cores, pids = [pane]) {
      const at = `/sys/fs/cgroup${scopeOf(pane)}`;
      for (const pid of pids) files.set(`/proc/${pid}/cgroup`, `0::${scopeOf(pane)}\n`);
      files.set(`${at}/cgroup.procs`, pids.join('\n') + '\n');
      files.set(`${at}/cpu.stat`, `usage_usec ${m.used(pane)}\nuser_usec 0\n`);
      m.cores.set(pane, cores);
    },
    cores: new Map(),
    used: pane => +(files.get(`/sys/fs/cgroup${scopeOf(pane)}/cpu.stat`) || 'usage_usec 5000000').match(/usage_usec (\d+)/)[1],
    setUsed: (pane, usec) => files.set(`/sys/fs/cgroup${scopeOf(pane)}/cpu.stat`, `usage_usec ${usec}\n`),
    tick(sessions, n = 1, ms = TICK) {
      for (let i = 0; i < n; i++) {
        clock += ms;
        for (const p of procs.values()) p.cpuTicks += p.cores * ms / 10;
        for (const [pane, cores] of m.cores) m.setUsed(pane, m.used(pane) + cores * ms * 1000);
        const table = new Map([...procs].map(([pid, p]) => [pid, { ...p }]));
        hogs.sample(clock, table);
        load.sample(clock, { sessions, table, ncpu: NCPU });
      }
    },
    procs,
  };
  return m;
}
const near = (value, want, by = 0.05) => assert.ok(Math.abs(value - want) <= by, `${value} is not ${want}`);

test('two ticks of the chat\'s own cgroup give its cores, also for processes that already ended', () => {
  const m = machine();
  m.proc(4200001, 'claude'); m.scope(4200001, 3);
  m.tick([API]);
  assert.strictEqual(m.load.coresOf(API.name), null);
  m.tick([API]);
  near(m.load.coresOf(API.name), 3);
  assert.deepStrictEqual(m.load.loadOf(API.name), { pct: 30, top: null, n: 0, chip: true, hot: false });
});

test('the first tick after a start gives nothing, and so does a chat that ended', () => {
  const m = machine();
  m.proc(4200001, 'claude'); m.scope(4200001, 8);
  assert.deepStrictEqual([m.load.loadOf(API.name), m.load.coresOf(API.name)], [null, null]);
  m.tick([API]);
  assert.strictEqual(m.load.loadOf(API.name), null);
  assert.deepStrictEqual(m.load.cpuBy(80).chats, []);
  m.tick([API]);
  assert.ok(m.load.loadOf(API.name));
  m.tick([]);
  assert.deepStrictEqual([m.load.loadOf(API.name), m.load.coresOf(API.name)], [null, null]);
});

test('a counter that goes backwards starts over without a spike', () => {
  const m = machine();
  m.proc(4200001, 'claude'); m.scope(4200001, 1);
  m.tick([API], 5);
  m.cores.set(4200001, 0); m.setUsed(4200001, 10);
  m.tick([API]);
  assert.strictEqual(m.load.coresOf(API.name), null);
  m.cores.set(4200001, 1);
  m.tick([API]);
  near(m.load.coresOf(API.name), 1);
});

test('the smoothing is the same for both tick rates', () => {
  const after = ms => { const m = machine(); m.proc(4200001, 'claude'); m.scope(4200001, 0); m.tick([API], 120000 / ms + 1, ms); m.cores.set(4200001, 8); m.tick([API], 30000 / ms, ms); return m.load.coresOf(API.name); };
  near(after(2000), after(30000));
  near(after(2000), 8 * (1 - Math.exp(-1.5)));
});

test('without a scope of its own a chat is the sum of its process tree, without what has its own scope', () => {
  const m = machine(), tmux = '/user.slice/tmux-spawn-1.scope', server = '/user.slice/beast-dash.service';
  m.proc(4200000, 'tmux', { cgroup: server });
  m.proc(4200001, 'bash', { ppid: 4200000, cgroup: tmux });
  m.proc(4200011, 'node /srv/vitest', { ppid: 4200001, cores: 2, cgroup: server });
  m.proc(4200012, 'qemu-system-x86_64 -avd Demo', { ppid: 4200011, cores: 4, cgroup: '/user.slice/emu-demo.scope' });
  m.tick([API], 100);
  near(m.load.coresOf(API.name), 2);
  assert.deepStrictEqual(m.load.loadOf(API.name), { pct: 20, top: 'vitest', n: 1, chip: true, hot: false });
  assert.deepStrictEqual(m.load.cpuBy(70).other, { pct: 50, top: 'emulator 40%' });
});

test('a machine without cgroups sums the tree, and a pane in the scope of another chat does too', () => {
  const m = machine();
  m.proc(4200001, 'claude'); m.proc(4200011, 'esbuild', { ppid: 4200001, cores: 1 });
  for (const pid of [4200001, 4200011]) m.files.delete(`/proc/${pid}/cgroup`);
  m.proc(4200002, 'claude', { cgroup: scopeOf(4200001) });
  m.files.set(`/sys/fs/cgroup${scopeOf(4200001)}/cpu.stat`, 'usage_usec 1\n');
  m.tick([API, SHOP], 100);
  near(m.load.coresOf(API.name), 1);
  near(m.load.coresOf(SHOP.name), 0);
});

test('the load comes at 5 and goes below 3, the chip at 10 and below 6, hot at 40 and below 30', () => {
  const m = machine(), got = [];
  m.proc(4200001, 'claude'); m.scope(4200001, 0);
  for (const pct of [4.9, 5.1, 3.1, 2.9, 9.9, 10.1, 6.1, 5.9, 39, 40.1, 30.1, 29]) {
    m.cores.set(4200001, pct / 10); m.tick([API], 150);
    const l = m.load.loadOf(API.name);
    got.push(l && [l.chip, l.hot]);
  }
  assert.deepStrictEqual(got, [null, [false, false], [false, false], null, [false, false], [true, false], [true, false], [false, false], [true, false], [true, true], [true, true], [true, false]]);
});

test('a steady load between 57 and 61 % sends one value', () => {
  const m = machine(), sent = new Set(), cores = [5.7, 6.1, 5.9, 5.75, 6.05];
  m.proc(4200001, 'claude');
  for (let i = 0; i < 12; i++) m.proc(4200011 + i, 'node /srv/vitest', { cores: 0.4 });
  const pids = n => Array.from({ length: n }, (_, i) => 4200011 + i);
  m.scope(4200001, 5.9, [4200001, ...pids(12)]);
  m.tick([API], 30);
  for (let i = 0; i < 100; i++) {
    m.scope(4200001, cores[i % 5], [4200001, ...pids(10 + i % 3)]);
    m.tick([API], 1, 30000); sent.add(JSON.stringify(m.load.loadOf(API.name)));
  }
  assert.strictEqual(sent.size, 1);
  assert.strictEqual(JSON.parse([...sent][0]).pct, 60);
});

test('ten workers under one core each add up to their chat, whatever they call themselves', () => {
  const m = machine(), pids = Array.from({ length: 10 }, (_, i) => 4200011 + i);
  m.proc(4200001, 'claude', { cores: 0.1 });
  for (const pid of pids) m.proc(pid, 'node', { cores: 0.6 });
  m.scope(4200001, 6.1, [4200001, ...pids]);
  pids.forEach((pid, i) => { m.procs.get(pid).comm = `node (vitest ${i + 1})`.slice(0, 15); });
  const named = create({ read: file => m.files.get(file) ?? null, argv: pid => pid === 4200001 ? ['claude'] : [`node (vitest ${pid - 4200010})`] });
  for (let i = 0; i < 100; i++) { m.tick([]); named.sample(clock, { sessions: [API], table: m.procs, ncpu: NCPU }); }
  assert.deepStrictEqual(named.loadOf(API.name), { pct: 60, top: 'vitest', n: 10, chip: true, hot: true });
  assert.strictEqual(alertBody(named.cpuBy(84)), '84% used: worker-api 60% (vitest ×10)');
  assert.strictEqual(named.hogBody({ pid: 4200012, heavyFor: 12 * 60e3, tip: 'A test run.' }), 'busy for 12 min · chat worker-api — A test run.');
  assert.strictEqual(named.hogBody({ pid: 4200099, heavyFor: 12 * 60e3 }), 'busy for 12 min');
});

test('with no busy chat the alert names the two largest groups outside the chats', () => {
  const m = machine();
  m.proc(4200001, 'claude'); m.scope(4200001, 0.1);
  m.proc(4200021, 'qemu-system-x86_64 -avd Demo', { cores: 4.1 });
  m.proc(4200022, 'postgres', { cores: 1.2, cgroup: '/system.slice/docker-0123456789abcdef.scope' });
  m.proc(4200023, 'node /srv/vite', { cores: 1, cgroup: '/system.slice/docker-fedcba9876543210.scope' });
  m.proc(4200024, 'rsync', { cores: 0.8 });
  m.tick([API], 100);
  const by = m.load.cpuBy(77);
  assert.deepStrictEqual(by, { used: 77, chats: [], other: { pct: 76, top: 'emulator 41%, docker 22%' } });
  assert.strictEqual(alertBody(by), '77% used, no chat is busy: emulator 41%, docker 22%');
});

test('with no busy chat and no large group the alert says many small processes', () => {
  const m = machine();
  m.proc(4200021, 'rsync', { cores: 0.3 });
  m.tick([], 100);
  assert.strictEqual(alertBody(m.load.cpuBy(77)), '77% used, no chat is busy: many small processes');
});

test('the three largest chats are listed and the rest is what no chat uses', () => {
  const m = machine(), list = [1, 3, 2, 0.6, 0.1].map((cores, i) => { const pane = 4200031 + i; m.proc(pane, 'claude'); m.scope(pane, cores); return { name: `claude-web-shop-${i}`, title: `web-shop ${i}`, panes: [pane] }; });
  m.tick(list, 2);
  const by = m.load.cpuBy(90);
  assert.deepStrictEqual(by.chats.map(c => [c.title, c.pct]), [['web-shop 1', 30], ['web-shop 2', 20], ['web-shop 0', 10]]);
  assert.deepStrictEqual([by.used, by.other.pct], [90, 23]);
});

test('the used share is smoothed like the chats, so one idle second does not put a chat above it', () => {
  const m = machine();
  m.proc(4200001, 'claude'); m.scope(4200001, 5);
  for (let i = 0; i < 50; i++) { m.tick([API]); m.load.cpuBy(60); }
  m.cores.set(4200001, 0); m.tick([API]);
  const by = m.load.cpuBy(5);
  assert.ok(by.used >= by.chats[0].pct, JSON.stringify(by));
});
