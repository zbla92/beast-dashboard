const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

const files = require('../lib/files');

const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const exists = f => { try { fs.lstatSync(f); return true; } catch { return false; } };

function tmp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-files-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'root');
  write(path.join(root, 'sub', 'a.txt'), 'hello');
  write(path.join(dir, 'outside', 'secret.txt'), 'outside-marker');
  fs.symlinkSync(path.join(dir, 'outside', 'secret.txt'), path.join(root, 'link.txt'));
  fs.symlinkSync(path.join(dir, 'outside'), path.join(root, 'linkdir'));
  fs.symlinkSync(path.join(dir, 'outside', 'gone.txt'), path.join(root, 'dangling.txt'));
  return { dir, root, outside: path.join(dir, 'outside') };
}

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { return await fn(`http://127.0.0.1:${server.address().port}/`); } finally { server.close(); }
}

const BAD = ['../outside/secret.txt', 'sub/../../outside/secret.txt', 'link.txt', 'linkdir/secret.txt', 'linkdir/new.txt', 'dangling.txt', 'sub/a\0.txt', 'sub/a.txt/x'];

test('every file route refuses paths that lead out of the root', async t => {
  const { root, outside } = tmp(t);
  for (const rel of BAD) {
    assert.strictEqual(files.info(root, rel).error, 'bad path', 'info ' + rel);
    assert.strictEqual(files.read(root, rel).error, 'bad path', 'read ' + rel);
    assert.strictEqual(files.list(root, rel, {}).error, 'bad path', 'list ' + rel);
    assert.deepStrictEqual(files.save(root, rel, 'x', 0, { create: true, force: true }), { ok: false, error: 'bad path' }, 'save ' + rel);
    assert.strictEqual(files.remove(root, [rel]).ok, false, 'remove ' + rel);
    await withServer((req, res) => files.stream(root, rel, res, false), async url => {
      const r = await fetch(url); assert.strictEqual(r.status, 400, 'stream ' + rel); assert.strictEqual(await r.text(), 'bad path');
    });
    await withServer((req, res) => files.zip(root, [rel], res, 'x.zip'), async url => {
      const r = await fetch(url); assert.strictEqual(r.status, 400, 'zip ' + rel); await r.text();
    });
  }
  assert.deepStrictEqual(fs.readdirSync(outside).sort(), ['secret.txt']);
  assert.strictEqual(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'outside-marker');
  assert.ok(exists(path.join(root, 'link.txt')) && exists(path.join(root, 'linkdir')));
});

test('absolute and encoded paths stay inside the root', t => {
  const { root, outside } = tmp(t);
  const abs = path.join(outside, 'secret.txt');
  assert.strictEqual(files.read(root, abs).text, undefined);
  assert.strictEqual(files.info(root, abs).error, 'this file no longer exists');
  assert.strictEqual(files.read(root, '/sub/a.txt').text, 'hello');
  assert.strictEqual(files.info(root, '..%2Foutside%2Fsecret.txt').error, 'this file no longer exists');
  assert.strictEqual(files.info(root, '..\\outside\\secret.txt').error, 'this file no longer exists');
  const r = files.save(root, '..%2Fescape.txt', 'x', 0, { create: true });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.path, '..%2Fescape.txt');
  assert.ok(exists(path.join(root, '..%2Fescape.txt')));
  assert.ok(!exists(path.join(path.dirname(root), 'escape.txt')));
  assert.strictEqual(files.save(root, abs, 'x', 0, { create: true }).ok, true);
  assert.strictEqual(fs.readFileSync(path.join(root, abs), 'utf8'), 'x');
  assert.strictEqual(fs.readFileSync(abs, 'utf8'), 'outside-marker');
});

test('save: the version the editor loaded is overwritten and the new mtime comes back', t => {
  const { root } = tmp(t);
  const base = files.read(root, 'sub/a.txt');
  const r = files.save(root, 'sub/a.txt', 'edited', base.mtime);
  assert.strictEqual(r.ok, true); assert.strictEqual(r.created, false); assert.strictEqual(r.path, 'sub/a.txt'); assert.strictEqual(r.size, 6);
  assert.strictEqual(r.mtime, fs.statSync(path.join(root, 'sub', 'a.txt')).mtimeMs);
  assert.strictEqual(fs.readFileSync(path.join(root, 'sub', 'a.txt'), 'utf8'), 'edited');
});

test('save: a stale base answers with what is on disk now, force keeps mine', t => {
  const { root } = tmp(t);
  const f = path.join(root, 'sub', 'a.txt');
  const base = files.read(root, 'sub/a.txt');
  fs.writeFileSync(f, 'theirs'); fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  const r = files.save(root, 'sub/a.txt', 'mine', base.mtime);
  assert.strictEqual(r.ok, false); assert.strictEqual(r.conflict, true); assert.strictEqual(r.exists, true);
  assert.strictEqual(r.text, 'theirs'); assert.strictEqual(r.mtime, fs.statSync(f).mtimeMs); assert.strictEqual(r.path, 'sub/a.txt'); assert.strictEqual(r.binary, false);
  assert.match(r.error, /changed on disk/);
  assert.strictEqual(fs.readFileSync(f, 'utf8'), 'theirs');
  const kept = files.save(root, 'sub/a.txt', 'mine', base.mtime, { force: true });
  assert.strictEqual(kept.ok, true); assert.strictEqual(fs.readFileSync(f, 'utf8'), 'mine');
});

test('save: a file deleted on disk is a conflict, force writes it again', t => {
  const { root } = tmp(t);
  const base = files.read(root, 'sub/a.txt');
  fs.unlinkSync(path.join(root, 'sub', 'a.txt'));
  const r = files.save(root, 'sub/a.txt', 'mine', base.mtime);
  assert.deepStrictEqual(r, { ok: false, conflict: true, exists: false, path: 'sub/a.txt', mtime: 0, text: null, error: 'this file was deleted on disk since you opened it' });
  assert.ok(!exists(path.join(root, 'sub', 'a.txt')));
  assert.strictEqual(files.save(root, 'sub/a.txt', 'mine', base.mtime, { force: true }).created, true);
  assert.strictEqual(fs.readFileSync(path.join(root, 'sub', 'a.txt'), 'utf8'), 'mine');
});

test('save with create: makes the parent folders, never overwrites unless forced', t => {
  const { root } = tmp(t);
  const r = files.save(root, 'new/deep/b.js', 'x = 1', 0, { create: true });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.created, true); assert.strictEqual(r.path, 'new/deep/b.js');
  assert.strictEqual(fs.readFileSync(path.join(root, 'new', 'deep', 'b.js'), 'utf8'), 'x = 1');
  const taken = files.save(root, 'sub/a.txt', 'mine', 0, { create: true });
  assert.strictEqual(taken.ok, false); assert.strictEqual(taken.conflict, true); assert.strictEqual(taken.exists, true); assert.strictEqual(taken.text, 'hello');
  assert.strictEqual(fs.readFileSync(path.join(root, 'sub', 'a.txt'), 'utf8'), 'hello');
  assert.strictEqual(files.save(root, 'sub/a.txt', 'mine', 0, { create: true, force: true }).ok, true);
  assert.strictEqual(fs.readFileSync(path.join(root, 'sub', 'a.txt'), 'utf8'), 'mine');
});

test('save refuses folders, the root itself and a path through a file', t => {
  const { root } = tmp(t);
  assert.deepStrictEqual(files.save(root, 'sub', 'x', 0, { force: true }), { ok: false, error: 'is a directory' });
  assert.deepStrictEqual(files.save(root, '', 'x', 0, { force: true }), { ok: false, error: 'bad path' });
  assert.deepStrictEqual(files.save(root, '/', 'x', 0, { force: true }), { ok: false, error: 'bad path' });
  assert.strictEqual(files.save(root, 'sub/a.txt/x', 'x', 0, { create: true }).ok, false);
});

test('paths in a git repo: tracked and untracked, not ignored, not deleted', async t => {
  const { dir } = tmp(t);
  const repo = path.join(dir, 'repo');
  write(path.join(repo, '.gitignore'), 'secret.env\nbuild/\n');
  write(path.join(repo, 'src', 'a.js'), 'a'); write(path.join(repo, 'src', 'gone.js'), 'g'); write(path.join(repo, 'README.md'), 'r');
  execFileSync('git', ['init', '-q'], { cwd: repo, stdio: 'pipe' });
  execFileSync('git', ['add', '-A'], { cwd: repo, stdio: 'pipe' });
  fs.unlinkSync(path.join(repo, 'src', 'gone.js'));
  write(path.join(repo, 'src', 'new.js'), 'n'); write(path.join(repo, 'secret.env'), 's'); write(path.join(repo, 'build', 'out.js'), 'o');
  assert.deepStrictEqual(await files.paths(repo), { paths: ['.gitignore', 'README.md', 'src/a.js', 'src/new.js'], truncated: false, git: true });
  assert.deepStrictEqual(await files.paths(path.join(repo, 'src')), { paths: ['a.js', 'new.js'], truncated: false, git: true });
});

test('paths outside git: a walk that skips noise folders and symlinks', async t => {
  const { root } = tmp(t);
  write(path.join(root, 'node_modules', 'x', 'i.js'), 'x'); write(path.join(root, '.git', 'HEAD'), 'x'); write(path.join(root, 'deep', 'er', 'c.txt'), 'c');
  assert.deepStrictEqual(await files.paths(root), { paths: ['deep/er/c.txt', 'sub/a.txt'], truncated: false, git: false });
});

test('paths are capped and say so', async t => {
  const { root } = tmp(t);
  const many = path.join(root, 'many');
  fs.mkdirSync(many);
  for (let i = 0; i <= 20000; i++) fs.writeFileSync(path.join(many, 'f' + i), '');
  const r = await files.paths(root);
  assert.strictEqual(r.paths.length, 20000); assert.strictEqual(r.truncated, true); assert.strictEqual(r.git, false);
});

test('stream: a file that grows while it is sent keeps to the announced size, one that shrinks ends the connection, an empty one is fine', async t => {
  const { root } = tmp(t);
  const pic = path.join(root, 'sub', 'shot.png');
  const next = { change: () => {} };
  await withServer((req, res) => { files.stream(root, req.url.slice(1), res, true, req.headers); next.change(); }, async url => {
    const raw = () => new Promise((resolve, reject) => {
      const chunks = [], socket = net.connect(new URL(url).port, '127.0.0.1', () => socket.write('GET /sub/shot.png HTTP/1.1\r\nhost: x\r\n\r\n'));
      socket.setTimeout(500, () => { socket.destroy(); resolve({ body: Buffer.concat(chunks).toString().split('\r\n\r\n')[1], closed: false }); });
      socket.on('data', c => chunks.push(c)).on('error', reject).on('end', () => resolve({ body: Buffer.concat(chunks).toString().split('\r\n\r\n')[1], closed: true }));
    });
    write(pic, 'first');
    next.change = () => fs.appendFileSync(pic, ' and more');
    assert.deepStrictEqual(await raw(), { body: 'first', closed: false });
    write(pic, 'first');
    next.change = () => fs.truncateSync(pic, 2);
    assert.strictEqual((await raw()).closed, true);
    write(pic, '');
    next.change = () => {};
    assert.deepStrictEqual(await raw(), { body: '', closed: false });
  });
});

test('stream: an inline picture is sent again only after it changed, other files are never kept', async t => {
  const { root } = tmp(t);
  const pic = path.join(root, 'sub', 'shot.png');
  write(pic, 'first');
  await withServer((req, res) => files.stream(root, req.url.slice(1), res, true, req.headers), async url => {
    const get = (rel, headers = {}) => fetch(url + rel, { headers, cache: 'no-store' });
    const first = await get('sub/shot.png');
    assert.strictEqual(first.status, 200); assert.strictEqual(await first.text(), 'first');
    assert.strictEqual(first.headers.get('cache-control'), 'private, no-cache');
    const etag = first.headers.get('etag');
    const again = await get('sub/shot.png', { 'if-none-match': etag });
    assert.strictEqual(again.status, 304); assert.strictEqual(await again.text(), '');
    write(pic, 'second one');
    const changed = await get('sub/shot.png', { 'if-none-match': etag });
    assert.strictEqual(changed.status, 200); assert.strictEqual(await changed.text(), 'second one');
    const text = await get('sub/a.txt');
    assert.strictEqual(text.headers.get('cache-control'), 'no-store'); assert.strictEqual(text.headers.get('etag'), null); await text.text();
  });
});
