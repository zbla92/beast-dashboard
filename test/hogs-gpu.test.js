const test = require('node:test');
const assert = require('node:assert');
const hogs = require('../lib/hogs');
const { parsePmon } = require('../lib/sys');

const PID = 4100001, OTHER = 4100002;   // above the kernel's pid limit used here: nothing in /proc answers for them
const table = ticks => new Map([PID, OTHER].map(pid => [pid, { pid, comm: 'render', ppid: 1, cpuTicks: ticks, start: 5, rss: 1e6 }]));
const run = (from, steps, gpu) => { let out; for (let i = 0; i <= steps; i++) out = hogs.sample(from + i * 5000, table(0), gpu); return out; };

test('pmon rows become load per pid, idle and header rows do not count', () => {
  const out = '# gpu         pid   type     sm    mem    enc    dec    jpg    ofa    command \n# Idx           #    C/G      %      %      %      %      %      %    name \n    0       1234     C     87     40      -      -      -      -    python3\n    0       1300     G      -      -      -      -      -      -    Xorg\n';
  assert.deepStrictEqual([...parsePmon(out)], [[1234, { pct: 87, shared: false }], [1300, { pct: 0, shared: false }]]);
  assert.strictEqual(parsePmon('    0          -     -      -      -      -      -      -      -      -    -\n').size, 0);
});

test('a process that only keeps the GPU busy is heavy and collects GPU time', () => {
  const list = run(1e6, 24, new Map([[PID, { pct: 100, shared: false }]]));
  assert.deepStrictEqual(list.map(x => x.pid), [PID]);
  assert.deepStrictEqual([list[0].cpu, list[0].gpu], [0, { pct: 100, ms: 120000, shared: false }]);
});

test('load the driver cannot split is marked shared and adds no GPU time', () => {
  hogs.sample(2e6, new Map());
  const both = new Map([PID, OTHER].map(pid => [pid, { pct: 90, shared: true }]));
  assert.deepStrictEqual(run(3e6, 24, both).map(x => [x.gpu.ms, x.gpu.shared]), [[0, true], [0, true]]);
});
