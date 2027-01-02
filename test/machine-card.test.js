const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-machine.js'), 'utf8');
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k != null), style: {}, addEventListener() {}, replaceChildren(...k) { this.kids = k; } });
const boot = more => {
  const ctx = { ...more, FEAT: {}, h: node, tempChip: () => null,batChip: () => null, batDrain: () => false, batLine: () => '', plural: (n, w) => `${n} ${w}s`, fmtUp: String, fmtB: String, fmtRate: String, sysModal() {} };
  vm.runInNewContext(src, ctx);
  return ctx.FEAT.machine;
};
const stats = more => ({ cpu: { pct: 12, count: 4, temp: null }, load: [1, 1, 1], uptime: 1, mem: { used: 1, total: 4, cached: 0, swapUsed: 0 }, net: { rxRate: 0, txRate: 0, ifaces: {} }, disks: [{ mount: '/', used: 1, size: 4, avail: 3, fs: 'ext4' }], ...more });
const gpu = { util: 5, temp: 40, memUsed: 1, memTotal: 2, name: 'GPU' };
const keys = el => [el.kids[0], ...el.kids[1].kids].map(k => k.attrs['data-k']);

const load = el => el.kids[0].kids[3];
const text = el => load(el).kids.slice(1).map(line => [line.kids[1].textContent, line.kids[2].textContent, line.kids[3].textContent].filter(Boolean).join(' · '));
const widths = el => load(el).kids[0].kids.map(i => i.style.width);

test('the CPU card names the chats that use the machine, and a line opens its chat', () => {
  const opened = [];
  const m = boot({ openTerm: name => opened.push(name) });
  const by = { used: 84, chats: [{ name: 'claude-a', title: 'worker-api', pct: 58, top: 'vitest', n: 14 }, { name: 'claude-b', title: 'design-sys', pct: 12, top: 'tsc', n: 1 }], other: { pct: 14, top: 'emulator 9%, docker 5%' } };
  const el = m.card(stats({ cpuBy: by }));
  assert.deepStrictEqual(text(el), ['worker-api · vitest ×14 · 58%', 'design-sys · tsc · 12%', 'Not a chat · emulator, docker · 14%']);
  assert.deepStrictEqual(widths(el), ['58%', '12%', '14%']);
  assert.strictEqual(el.kids[0].kids[1].kids[0], '84');
  const [, first, , other] = load(el).kids;
  first.attrs.onclick({ stopPropagation() {} });
  assert.deepStrictEqual([opened, other.tag], [['claude-a'], 'div']);
  m.card(stats({ cpuBy: { ...by, chats: [{ ...by.chats[0], pct: 60 }, by.chats[1]] } }));
  assert.strictEqual(load(el).kids[1], first);
  assert.strictEqual(widths(el)[0], '60%');
});

test('the CPU card says so when no chat is busy', () => {
  const el = boot().card(stats({ cpuBy: { used: 77, chats: [], other: { pct: 71, top: 'emulator 41%, docker 22%' } } }));
  assert.deepStrictEqual(text(el), ['Not a chat · emulator 41%, docker 22% · 71%', 'All chats · 6%']);
});

test('without cpuBy the CPU card looks as before', () => {
  const el = boot().card(stats());
  assert.deepStrictEqual(load(el).kids, []);
  assert.strictEqual(el.kids[0].kids[1].kids[0], '12');
});

test('the machine card stays the same element when a GPU or a disk goes away and comes back', () => {
  const m = boot();
  const el = m.card(stats({ gpu }));
  assert.deepStrictEqual(keys(el), ['cpu', 'mem', 'gpu', 'net', 'disk']);
  assert.strictEqual(m.card(stats({ disks: [] })), el);
  assert.deepStrictEqual(keys(el), ['cpu', 'mem', 'net']);
  assert.strictEqual(m.card(stats({ gpu })), el);
  assert.deepStrictEqual(keys(el), ['cpu', 'mem', 'gpu', 'net', 'disk']);
});
