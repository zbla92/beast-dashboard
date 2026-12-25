const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { cacheFile, flushCaches, readJson } = require('../lib/util');

const wait = ms => new Promise(r => setTimeout(r, ms));
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, 'x.json') };
}

test('many saves become one compact write with the newest data, and the next one waits its turn', async t => {
  const { dir, file } = setup(t);
  const data = { n: 0 };
  let writes = 0;
  const store = cacheFile(file, () => { writes++; return data; }, 300);
  t.after(() => store.drop());
  for (let i = 1; i <= 20; i++) { data.n = i; store.save(); }
  assert.ok(!fs.existsSync(file));
  await wait(450);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"n":20}');
  assert.strictEqual(writes, 1);
  data.n = 21; store.save();
  await wait(50);
  assert.strictEqual(read(file).n, 20);
  await wait(400);
  assert.strictEqual(read(file).n, 21);
  assert.strictEqual(writes, 2);
  assert.deepStrictEqual(fs.readdirSync(dir), ['x.json']);
});

test('flush writes at once what is waiting, and nothing when nothing changed', t => {
  const { file } = setup(t);
  const store = cacheFile(file, () => ({ a: 1 }));
  t.after(() => store.drop());
  flushCaches();
  assert.ok(!fs.existsSync(file));
  store.save(); flushCaches();
  assert.deepStrictEqual(read(file), { a: 1 });
  fs.rmSync(file);
  flushCaches();
  assert.ok(!fs.existsSync(file));
});

test('a flush during a background write leaves one file and no leftovers', async t => {
  const { file } = setup(t);
  const store = cacheFile(file, () => ({ big: 'x'.repeat(5e6) }), 1);
  t.after(() => store.drop());
  const leftovers = () => fs.readdirSync(path.dirname(file)).filter(f => f.includes('.tmp-'));
  store.save();
  for (let i = 0; i < 2000 && !leftovers().length; i++) await new Promise(setImmediate);
  assert.strictEqual(leftovers().length, 1);
  flushCaches();
  assert.deepStrictEqual(leftovers(), []);
  assert.strictEqual(read(file).big.length, 5e6);
});

test('a dropped cache never writes again', async t => {
  const { file } = setup(t);
  const store = cacheFile(file, () => ({}), 30);
  store.save(); store.drop();
  flushCaches();
  await wait(80);
  assert.ok(!fs.existsSync(file));
});

test('a write that fails is tried again', async t => {
  const { dir } = setup(t);
  const sub = path.join(dir, 'later'), file = path.join(sub, 'x.json');
  const store = cacheFile(file, () => ({ ok: true }), 60);
  t.after(() => store.drop());
  t.mock.method(console, 'error', () => {});
  store.save();
  await wait(100);
  fs.mkdirSync(sub);
  await wait(200);
  assert.deepStrictEqual(read(file), { ok: true });
});

test('a cut off cache file is just rebuilt, without a copy put aside', t => {
  const { dir, file } = setup(t);
  fs.writeFileSync(file, '{"v":1,');
  assert.strictEqual(readJson(file, null, false), null);
  assert.deepStrictEqual(fs.readdirSync(dir), ['x.json']);
});

test('the server writes waiting caches when it is told to stop, and still stops by the signal', async t => {
  const { dir, file } = setup(t);
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const hook = server.split('\n').find(l => l.includes('process.once(sig') && l.includes('flushCaches()'));
  assert.ok(hook);
  const script = path.join(dir, 'child.js');
  fs.writeFileSync(script, `const { cacheFile, flushCaches } = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'util.js'))});\nconst claude = { flush: () => require('fs').writeFileSync(${JSON.stringify(file + '.sessions')}, 'saved') };\n${hook}\ncacheFile(${JSON.stringify(file)}, () => ({ last: 1 })).save();\nsetInterval(() => {}, 1000);\nconsole.log('up');\n`);
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(r => child.stdout.once('data', r));
  const end = new Promise(r => child.once('exit', (code, sig) => r(sig)));
  child.kill('SIGTERM');
  assert.strictEqual(await end, 'SIGTERM');
  assert.deepStrictEqual(read(file), { last: 1 });
  assert.strictEqual(fs.readFileSync(file + '.sessions', 'utf8'), 'saved');
});
