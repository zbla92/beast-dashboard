const test = require('node:test');
const assert = require('node:assert');
const { groupDeltas } = require('../lib/deltas');

const wait = ms => new Promise(r => setTimeout(r, ms));

test('streamed text is sent in one piece per interval and loses nothing', async () => {
  const sent = [];
  const g = groupDeltas(o => sent.push(o), 20);
  for (const text of ['a', 'b', 'c']) g.send({ ev: 'delta', text });
  assert.deepStrictEqual(sent, []);
  await wait(60);
  assert.deepStrictEqual(sent, [{ ev: 'delta', text: 'abc' }]);
  g.send({ ev: 'delta', text: 'd' });
  await wait(60);
  assert.deepStrictEqual(sent, [{ ev: 'delta', text: 'abc' }, { ev: 'delta', text: 'd' }]);
});

test('any other event sends the waiting text first, so the order stays', async () => {
  const sent = [];
  const g = groupDeltas(o => sent.push(o.ev === 'delta' ? o.text : o.ev), 20);
  g.send({ ev: 'delta', text: 'a' });
  g.send({ ev: 'block' });
  g.send({ ev: 'delta', text: 'b' });
  g.send({ ev: 'tool', id: 't1' });
  g.send({ ev: 'result' });
  assert.deepStrictEqual(sent, ['a', 'block', 'b', 'tool', 'result']);
  await wait(60);
  assert.strictEqual(sent.length, 5);
});

test('nothing is written after the reader has gone', async () => {
  const sent = [];
  const g = groupDeltas(o => sent.push(o), 20);
  g.send({ ev: 'delta', text: 'a' });
  g.stop();
  await wait(60);
  assert.deepStrictEqual(sent, []);
});
