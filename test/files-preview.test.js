const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const files = require('../lib/files');
const thumbs = require('../lib/thumbs');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-preview-')));
const root = path.join(tmp, 'root');
fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
fs.writeFileSync(path.join(root, 'sub', 'a.txt'), 'hello');
fs.writeFileSync(path.join(root, 'page.html'), '<script>alert(1)</script>');
fs.writeFileSync(path.join(root, 'sub', 'digits.txt'), '0123456789');
fs.writeFileSync(path.join(tmp, 'outside.txt'), 'outside-marker');
fs.symlinkSync(path.join(tmp, 'outside.txt'), path.join(root, 'link.txt'));
fs.symlinkSync(path.join(tmp, 'outside.txt'), path.join(root, 'sub', 'nested-link.txt'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('info: size of a file inside the root', () => {
  const r = files.info(root, 'sub/a.txt');
  assert.strictEqual(r.path, 'sub/a.txt'); assert.strictEqual(r.size, 5); assert.ok(r.mtime > 0);
});

test('info: missing files, folders and anything outside the root are refused', () => {
  assert.strictEqual(files.info(root, 'nope.txt').error, 'this file no longer exists');
  assert.strictEqual(files.info(root, 'sub').error, 'is a directory');
  assert.strictEqual(files.info(root, '../outside.txt').error, 'bad path');
  assert.strictEqual(files.info(root, 'link.txt').error, 'bad path');
});

test('an inline .html opens in a sandbox, so it cannot act as the dashboard', async () => {
  const server = http.createServer((req, res) => files.stream(root, 'page.html', res, true));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`);
    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/html/);
    assert.strictEqual(res.headers.get('content-security-policy'), 'sandbox');
    await res.text();
  } finally { server.close(); }
});

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { return await fn(`http://127.0.0.1:${server.address().port}/`); } finally { server.close(); }
}

test('stream answers byte ranges, which a phone needs to play a video', async () => {
  await withServer((req, res) => files.stream(root, 'sub/digits.txt', res, true, req.headers), async url => {
    const part = await fetch(url, { headers: { range: 'bytes=2-4' } });
    assert.strictEqual(part.status, 206);
    assert.strictEqual(part.headers.get('content-range'), 'bytes 2-4/10');
    assert.strictEqual(await part.text(), '234');
    const tail = await fetch(url, { headers: { range: 'bytes=-3' } });
    assert.strictEqual(await tail.text(), '789');
    const open = await fetch(url, { headers: { range: 'bytes=7-' } });
    assert.strictEqual(await open.text(), '789');
    const whole = await fetch(url);
    assert.strictEqual(whole.status, 200);
    assert.strictEqual(whole.headers.get('accept-ranges'), 'bytes');
    assert.strictEqual(await whole.text(), '0123456789');
    const bad = await fetch(url, { headers: { range: 'bytes=20-30' } });
    assert.strictEqual(bad.status, 416);
    await bad.text();
  });
});

test('a zip keeps a nested symlink as a link, never the file it points to', { skip: !require('node:child_process').spawnSync('zip', ['-v']).stdout?.length }, async () => {
  await withServer((req, res) => files.zip(root, ['sub'], res, 'x.zip'), async url => {
    const body = Buffer.from(await (await fetch(url)).arrayBuffer());
    assert.ok(body.includes('nested-link.txt'));
    assert.ok(!body.includes('outside-marker'));
  });
});

const ffmpeg = require('node:child_process').spawnSync('ffmpeg', ['-version']).status === 0;
const bigPng = file => fs.writeFileSync(file, require('node:child_process').execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1600x1000,noise=alls=60', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { maxBuffer: 1 << 26 }));

test('an image is revalidated by its ETag instead of sent again, and a changed one is sent', async () => {
  const file = path.join(root, 'dot.png');
  fs.writeFileSync(file, 'one');
  await withServer((req, res) => files.stream(root, 'dot.png', res, true, req.headers), async url => {
    const first = await fetch(url);
    assert.strictEqual(await first.text(), 'one');
    assert.strictEqual(first.headers.get('cache-control'), 'private, no-cache');
    const again = { headers: { 'if-none-match': first.headers.get('etag') } };
    assert.strictEqual((await fetch(url, again)).status, 304);
    fs.writeFileSync(file, 'other');
    const changed = await fetch(url, again);
    assert.strictEqual(changed.status, 200);
    assert.strictEqual(await changed.text(), 'other');
  });
});

test('a thumbnail is a small webp made once, and made again when the picture changes', { skip: !ffmpeg }, async () => {
  const dir = path.join(tmp, 'thumbs'), file = path.join(root, '100%03d.png');
  thumbs.init({ dir });
  bigPng(file);
  await withServer((req, res) => files.thumb(root, '100%03d.png', res, req.headers['if-none-match']), async url => {
    const all = await Promise.all([fetch(url), fetch(url)]);
    for (const res of all) {
      assert.strictEqual(res.headers.get('content-type'), 'image/webp');
      assert.ok((await res.arrayBuffer()).byteLength < fs.statSync(file).size / 10);
    }
    assert.strictEqual(fs.readdirSync(dir).length, 1);
    assert.strictEqual((await fetch(url, { headers: { 'if-none-match': all[0].headers.get('etag') } })).status, 304);
    fs.utimesSync(file, 1, 1);
    await (await fetch(url)).arrayBuffer();
    assert.strictEqual(fs.readdirSync(dir).length, 2);
  });
});

test('without ffmpeg, or for a file it cannot read, the thumbnail is the original', async () => {
  const body = '#EXTM3U\n'.padEnd(60000, 'x');
  fs.writeFileSync(path.join(root, 'fake.png'), body);
  for (const bin of ['ffmpeg', path.join(tmp, 'no-ffmpeg')]) {
    thumbs.init({ dir: path.join(tmp, 'thumbs-none'), bin });
    await withServer((req, res) => files.thumb(root, 'fake.png', res), async url => {
      const res = await fetch(url);
      assert.strictEqual(res.headers.get('content-type'), 'image/png');
      assert.strictEqual(await res.text(), body);
    });
  }
});

test('a GIF keeps moving: its thumbnail is the original', async () => {
  const body = 'GIF89a'.padEnd(60000, 'x');
  fs.writeFileSync(path.join(root, 'moving.gif'), body);
  await withServer((req, res) => files.thumb(root, 'moving.gif', res), async url => {
    const res = await fetch(url);
    assert.strictEqual(res.headers.get('content-type'), 'image/gif');
    assert.strictEqual(await res.text(), body);
  });
});

test('a browser that leaves mid-picture does not keep the file open', { skip: !fs.existsSync('/proc/self/fd') }, async () => {
  const file = path.join(root, 'large.bin');
  fs.writeFileSync(file, Buffer.alloc(32 << 20));
  const open = () => fs.readdirSync('/proc/self/fd').filter(fd => { try { return fs.readlinkSync('/proc/self/fd/' + fd) === file; } catch { return false; } }).length;
  await withServer((req, res) => files.stream(root, 'large.bin', res, false), async url => {
    await new Promise(resolve => http.get(url, res => res.once('data', () => { assert.strictEqual(open(), 1); res.destroy(); resolve(); })));
    for (let i = 0; i < 100 && open(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.strictEqual(open(), 0);
  });
});
