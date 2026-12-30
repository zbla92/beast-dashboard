'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { promptMarks } = require('../lib/transcript');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-marks.js'), 'utf8');
const ctx = { FEAT: { problems: { bodyOf: text => text } }, trim1: (s, n) => s.length > n ? s.slice(0, n) + '…' : s };
vm.runInNewContext(src, ctx);
const { merge, fit, lit, brief } = ctx.FEAT.marks;
const plain = x => JSON.parse(JSON.stringify(x));
const m = (id, ts) => ({ id, ts, text: id });

const at = i => new Date(1700000000000 + i * 1000).toISOString();
const user = (uuid, text, i) => ({ type: 'user', uuid, timestamp: at(i), message: { content: text } });
const steer = (uuid, prompt, i) => ({ type: 'attachment', uuid, timestamp: at(i), attachment: { type: 'queued_command', prompt, origin: { kind: 'human' } } });
function files(t, ...chats) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-marks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return chats.map((recs, i) => { const f = path.join(dir, i + '.jsonl'); fs.writeFileSync(f, recs.map(r => JSON.stringify(r) + '\n').join('')); return f; });
}

test('marks list your messages oldest first, across a clear, with the id and time of each', t => {
  const list = promptMarks(files(t, [user('u2', 'second', 2), user('u3', 'second', 3)], [user('u1', 'first', 1)]));
  assert.deepStrictEqual(list, [1, 2, 3].map(i => ({ id: 'u' + i, ts: 1700000000000 + i * 1000, text: i === 1 ? 'first' : 'second' })));
});

test('a message Claude read in the middle of its work and got once more is one mark', t => {
  assert.deepStrictEqual(promptMarks(files(t, [user('u1', 'go', 1), steer('q1', 'go', 2), steer('q2', 'faster', 3)])).map(x => x.id), ['u1', 'q2']);
});

test('marks keep the newest 200 and cut long texts', t => {
  const list = promptMarks(files(t, Array.from({ length: 230 }, (_, i) => user('u' + i, i + 'x'.repeat(900), i))));
  assert.deepStrictEqual([list.length, list[0].id, list.at(-1).id, list[0].text.length], [200, 'u30', 'u229', 301]);
});

test('loaded messages replace their marks, and older ones stay', () => {
  assert.deepStrictEqual(plain(merge([m('a', 1), m('b', 2), m('gone', 3)], [m('b', 2), m('c', 4)])).map(x => x.id), ['a', 'b', 'c']);
  assert.deepStrictEqual(plain(merge([m('a', 1), m('b', 2)], [m('x', 2)])).map(x => x.id), ['a', 'x']);
  assert.deepStrictEqual(plain(merge([m('a', 1)], [])).map(x => x.id), ['a']);
});

test('ticks move closer together when there are many, and never below three pixels', () => {
  assert.deepStrictEqual(plain(fit(10, 600)), { step: 7, max: 85 });
  assert.deepStrictEqual(plain(fit(120, 600)), { step: 5, max: 120 });
  assert.deepStrictEqual(plain(fit(400, 600)), { step: 3, max: 200 });
});

test('a message is lit while it or its answer is on screen', () => {
  assert.deepStrictEqual(plain(lit([-900, -200, 300, 1200], 50, 800)), [false, true, true, false]);
  assert.deepStrictEqual(plain(lit([-900, -200], 50, 800)), [false, true]);
});

test('the preview names an attachment instead of its path', () => {
  assert.strictEqual(brief('📎 /home/me/a.jpg  look\nat this'), 'Picture · look at this');
  assert.strictEqual(brief('📎 /home/me/a.mov'), 'Video');
  assert.strictEqual(brief('📎 /home/me/a.pdf read it'), 'File · read it');
});
