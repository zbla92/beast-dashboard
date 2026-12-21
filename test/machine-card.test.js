const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-machine.js'), 'utf8');
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k != null), style: {}, addEventListener() {}, replaceChildren(...k) { this.kids = k; } });
const boot = () => {
  const ctx = { FEAT: {}, h: node, tempChip: () => null, batChip: () => null, batDrain: () => false, batLine: () => '', plural: (n, w) => `${n} ${w}s`, fmtUp: String, fmtB: String, fmtRate: String, sysModal() {} };
  vm.runInNewContext(src, ctx);
  return ctx.FEAT.machine;
};
const stats = more => ({ cpu: { pct: 12, count: 4, temp: null }, load: [1, 1, 1], uptime: 1, mem: { used: 1, total: 4, cached: 0, swapUsed: 0 }, net: { rxRate: 0, txRate: 0, ifaces: {} }, disks: [{ mount: '/', used: 1, size: 4, avail: 3, fs: 'ext4' }], ...more });
const gpu = { util: 5, temp: 40, memUsed: 1, memTotal: 2, name: 'GPU' };
const keys = el => [el.kids[0], ...el.kids[1].kids].map(k => k.attrs['data-k']);

test('the machine card stays the same element when a GPU or a disk goes away and comes back', () => {
  const m = boot();
  const el = m.card(stats({ gpu }));
  assert.deepStrictEqual(keys(el), ['cpu', 'mem', 'gpu', 'net', 'disk']);
  assert.strictEqual(m.card(stats({ disks: [] })), el);
  assert.deepStrictEqual(keys(el), ['cpu', 'mem', 'net']);
  assert.strictEqual(m.card(stats({ gpu })), el);
  assert.deepStrictEqual(keys(el), ['cpu', 'mem', 'gpu', 'net', 'disk']);
});
