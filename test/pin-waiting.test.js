const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-pin.js'), 'utf8');
const boot = list => {
  const ctx = { FEAT: {}, requests: () => list };
  vm.runInNewContext(src, ctx);
  return ctx.FEAT.pin;
};

test('waiting counts the open requests of a chat', () => {
  assert.strictEqual(boot([{ settled: false }, {}, { settled: false }]).waiting('claude-a'), 3);
});

test('waiting leaves out settled requests', () => {
  assert.strictEqual(boot([{ settled: true }, { settled: false }, { settled: true }]).waiting('claude-a'), 1);
});

test('waiting is zero when there are no requests', () => {
  assert.strictEqual(boot([]).waiting('claude-a'), 0);
  assert.strictEqual(boot([{ settled: true }]).waiting('claude-a'), 0);
});
