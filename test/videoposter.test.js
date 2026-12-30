const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const videoposter = require('../lib/videoposter');

const noFfmpeg = spawnSync('ffmpeg', ['-version']).error ? 'ffmpeg is not installed' : false;

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-poster-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function serve(t, file) {
  const server = http.createServer((req, res) => videoposter.send(file, res, req.headers));
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return headers => fetch(`http://127.0.0.1:${server.address().port}/`, { headers });
}

test('only the video types the chat plays get a poster', () => {
  assert.deepStrictEqual(['a.mp4', 'a.MOV', 'a.webm', 'a.png', 'a.m3u8', 'mp4'].map(videoposter.isVideo), [true, true, true, false, false, false]);
});

test('a video shorter than a second gives one frame, and the same frame is not sent twice', { skip: noFfmpeg }, async t => {
  const file = path.join(folder(t), 'my clip: 1.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=10:duration=0.5', '-c:v', 'mpeg4', 'file:' + file]);
  const get = await serve(t, file), first = await get();
  const jpeg = Buffer.from(await first.arrayBuffer());
  assert.deepStrictEqual([first.status, first.headers.get('content-type'), jpeg.readUInt16BE(0)], [200, 'image/jpeg', 0xffd8]);
  assert.strictEqual((await get({ 'if-none-match': first.headers.get('etag') })).status, 304);
  fs.appendFileSync(file, 'x');
  assert.notStrictEqual((await get()).headers.get('etag'), first.headers.get('etag'));
});

test('a file that is not a video is refused, also a playlist that names another file', async t => {
  const dir = folder(t), file = path.join(dir, 'list.mp4');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
  fs.writeFileSync(file, `ffconcat version 1.0\nfile ${path.join(dir, 'secret.txt')}\n`);
  const reply = await (await serve(t, file))();
  assert.deepStrictEqual([reply.status, await reply.text()], [415, 'no picture of this video']);
});

test('a video with a very large picture is refused before it fills the memory', { skip: noFfmpeg }, async t => {
  const file = path.join(folder(t), 'huge.mp4');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=8000x8000:rate=1:duration=1', '-c:v', 'mpeg4', 'file:' + file]);
  assert.strictEqual(await videoposter.poster(file, 'a'), null);
});

test('a video without a picture is tried again after a minute', { skip: noFfmpeg }, async t => {
  const file = path.join(folder(t), 'late.mp4');
  fs.writeFileSync(file, 'not yet');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.strictEqual(await videoposter.poster(file, 'a'), null);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=0.5', '-c:v', 'mpeg4', 'file:' + file]);
  assert.strictEqual(await videoposter.poster(file, 'a'), null);
  t.mock.timers.tick(60000);
  assert.ok(await videoposter.poster(file, 'a'));
});

test('a named pipe called like a video is refused at once', async t => {
  const file = path.join(folder(t), 'pipe.mp4');
  execFileSync('mkfifo', [file]);
  const get = await serve(t, file), from = Date.now();
  assert.strictEqual((await get()).status, 415);
  assert.ok(Date.now() - from < 2000);
});
