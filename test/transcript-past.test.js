const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { older } = require('../lib/transcript');
const { eachLine } = require('../lib/util');

const MB = 1024 * 1024;
const at = i => new Date(1700000000000 + i * 1000).toISOString();
const user = i => JSON.stringify({ type: 'user', uuid: 'u' + i, parentUuid: i ? 'a' + (i - 1) : null, timestamp: at(i * 2), message: { content: 'ask ' + i } }) + '\n';
const said = (i, pad = 0) => JSON.stringify({ type: 'assistant', uuid: 'a' + i, parentUuid: 'u' + i, timestamp: at(i * 2 + 1), message: { model: 'm', content: [{ type: 'text', text: 'answer ' + i }] }, pad: 'č'.repeat(pad / 2) }) + '\n';
const chat = (from, to, pad) => Array.from({ length: to - from }, (_, k) => user(from + k) + said(from + k, pad)).join('');
const ids = p => p.turns.map(t => t.id);
function setup(t, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-past-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's.jsonl'); fs.writeFileSync(file, text);
  return file;
}
function countReads(t) {
  const open = fs.promises.open; let bytes = 0;
  t.mock.method(fs.promises, 'open', async (...a) => { const fh = await open(...a); const read = fh.read.bind(fh); fh.read = async (...r) => { const got = await read(...r); bytes += got.bytesRead; return got; }; return fh; });
  return () => { const n = bytes; bytes = 0; return n; };
}

test('scrolling back reads each part of the file once', async t => {
  const file = setup(t, chat(0, 60, 400 * 1024)), size = fs.statSync(file).size, read = countReads(t);
  const p = await older([file], { sid: 's', n: 10 });
  assert.deepStrictEqual([ids(p)[0], ids(p).at(-1), p.more], ['u55', 'a59', true]);
  assert.ok(read() < 4 * MB);
  const seen = [...ids(p)]; let q = p;
  while (q.more) { q = await older([file], { sid: 's', before: q.turns[0].id, ts: q.turns[0].ts, n: 10 }); seen.unshift(...ids(q)); }
  assert.deepStrictEqual(seen, Array.from({ length: 60 }, (_, i) => ['u' + i, 'a' + i]).flat());
  assert.ok(read() < size + MB);
  await older([file], { sid: 's', before: 'u5', n: 10 });
  assert.strictEqual(read(), 0);
});

test('other work runs while a big chat is read', async t => {
  const file = setup(t, chat(0, 100, 400 * 1024)); let beats = 0, on = true;
  const beat = () => { beats++; if (on) setImmediate(beat); }; setImmediate(beat);
  await older([file], { sid: 's', before: 'u1', n: 10 }); on = false;
  assert.ok(beats > 20, String(beats));
});

test('messages added while scrolling back are read on, also a line written in two halves', async t => {
  const file = setup(t, chat(0, 3)), half = said(3);
  assert.deepStrictEqual(ids(await older([file], { sid: 's', n: 2 })), ['u2', 'a2']);
  fs.appendFileSync(file, user(3) + half.slice(0, 40));
  assert.deepStrictEqual(ids(await older([file], { sid: 's', n: 2 })), ['a2', 'u3']);
  fs.appendFileSync(file, half.slice(40));
  assert.deepStrictEqual(ids(await older([file], { sid: 's', n: 2 })), ['u3', 'a3']);
});

test('a file that got shorter is read again from the start', async t => {
  const file = setup(t, chat(0, 5));
  await older([file], { sid: 's', n: 2 });
  fs.writeFileSync(file, chat(0, 2));
  assert.deepStrictEqual(ids(await older([file], { sid: 's', n: 40 })), ['u0', 'a0', 'u1', 'a1']);
});

test('a last line longer than the first window does not hide what is above it', async t => {
  const file = setup(t, chat(0, 2) + user(2) + said(2, 7 * MB));
  const p = await older([file], { sid: 's', n: 40 });
  assert.deepStrictEqual([ids(p), p.more, p.cut], [['u0', 'a0', 'u1', 'a1', 'u2', 'a2'], false, false]);
  fs.appendFileSync(file, user(3));
  assert.deepStrictEqual(ids(await older([file], { sid: 's', n: 2 })), ['a2', 'u3']);
});

test('two requests at once for the same chat get the same page, and nothing is doubled', async t => {
  const file = setup(t, chat(0, 40, 300 * 1024));
  const [a, b] = await Promise.all([older([file], { sid: 's', before: 'u6', n: 8 }), older([file], { sid: 's', before: 'u6', n: 8 })]);
  assert.deepStrictEqual(ids(a), ['u2', 'a2', 'u3', 'a3', 'u4', 'a4', 'u5', 'a5']);
  assert.deepStrictEqual(a, b);
});

test('eachLine gives whole lines with their offsets over block borders, and stops before a half line', async t => {
  const lines = ['a', '', 'č'.repeat(MB), 'end'], text = lines.join('\n') + '\nhalf';
  const file = setup(t, text), got = [];
  const end = await eachLine(file, 0, Buffer.byteLength(text), (line, off) => got.push([line, off]));
  assert.deepStrictEqual(got.map(x => x[0]), lines);
  assert.deepStrictEqual(got.map(x => x[1]), [0, 2, 3, 3 + 2 * MB + 1]);
  assert.strictEqual(end, Buffer.byteLength(text) - 4);
  assert.strictEqual(await eachLine(file, end, Buffer.byteLength(text), () => assert.fail()), end);
});

test('an answer taken back and replaced by a longer one is read again', async t => {
  const file = setup(t, chat(0, 2) + user(2) + said(9));
  await older([file], { sid: 's', n: 2 });
  fs.writeFileSync(file, chat(0, 2) + user(2) + said(2, 500) + user(3));
  assert.deepStrictEqual(ids(await older([file], { sid: 's', n: 40 })), ['u0', 'a0', 'u1', 'a1', 'u2', 'a2', 'u3']);
});
