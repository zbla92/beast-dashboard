'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-launcher-')));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const env = { ...process.env, BD_TESTS_STORE: DIR };
delete env.NODE_TEST_CONTEXT;

const HEAD = `const { describe, test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
`;
const once = name => `test('fails the first time only', () => { const m = __dirname + '/${name}.marker'; if (!fs.existsSync(m)) { fs.writeFileSync(m, ''); assert.fail('first run'); } });`;

const file = (name, body) => {
  const f = path.join(DIR, `${name}.test.js`);
  fs.writeFileSync(f, HEAD + body);
  return f;
};
const node = (args, more) => {
  for (const f of fs.readdirSync(DIR)) if (f.endsWith('.marker')) fs.rmSync(path.join(DIR, f));
  const r = spawnSync(process.execPath, args, { cwd: ROOT, env: { ...env, ...more }, encoding: 'utf8', timeout: 60000 });
  return { code: r.status, out: r.stdout, last: r.stdout.trim().split('\n').pop() };
};
const both = files => ({ ...node(['bin/tests.js', ...files]), plain: node(['--test', ...files]).code });

const green = () => file('green', `test('fine', () => {});`);
const red = () => file('red', `test('always red', () => assert.fail('red'));`);

test('green files pass', () => {
  const r = both([green()]);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.plain, 0);
  assert.strictEqual(r.last, 'tests: PASS 1 passed, 1 files');
});

test('a run gives its tests one temp folder and deletes only that, also when it fails', () => {
  const own = path.join(DIR, 'tmp'), seen = path.join(DIR, 'seen');
  fs.mkdirSync(path.join(own, 'bd-other'), { recursive: true });
  const leaves = file('leaves', `test('leaves a folder', () => {
  const os = require('node:os');
  fs.mkdtempSync(os.tmpdir() + '/bd-left-');
  fs.writeFileSync(${JSON.stringify(seen)}, [os.tmpdir(), process.env.XDG_RUNTIME_DIR].join());
});`);
  for (const [files, code] of [[[leaves], 0], [[leaves, red()], 1]]) {
    const r = node(['bin/tests.js', ...files], { TMPDIR: own });
    assert.strictEqual(r.code, code, r.out);
    const [tmp, run] = fs.readFileSync(seen, 'utf8').split(',');
    assert.match(path.basename(tmp), /^bd-/);
    assert.strictEqual(run, tmp);
    assert.ok(!fs.existsSync(tmp));
    assert.deepStrictEqual(fs.readdirSync(own), ['bd-other']);
  }
});

test('a failing todo test does not fail the run', () => {
  const r = both([green(), file('todo', `test('later', { todo: true }, () => assert.fail('not yet'));`)]);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.plain, 0);
});

test('a red file fails and is named', () => {
  const r = both([green(), red()]);
  assert.strictEqual(r.code, 1, r.out);
  assert.strictEqual(r.plain, 1);
  assert.match(r.last, /^tests: FAIL \S*red\.test\.js$/);
});

test('a file that fails only once passes as flaky and stays out of the flaky log', () => {
  const r = both([file('flaky', once('flaky'))]);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.plain, 1);
  assert.match(r.out, /^FLAKY \S*flaky\.test\.js: fails the first time only$/m);
  assert.match(r.last, /^tests: PASS .*, 1 flaky$/);
  assert.ok(!fs.existsSync(path.join(DIR, 'bd-test-flaky.log')));
});

for (const [name, what, body] of [
  ['syntax', 'a syntax error', `test('never runs', () => {`],
  ['suitehook', 'a failing after hook of a suite', `describe('group', () => { after(() => { throw new Error('hook'); }); test('fine', () => {}); });`],
  ['roothook', 'a failing root after hook', `after(() => { throw new Error('hook'); }); test('fine', () => {});`],
  ['exit', 'process.exit in the middle of a file', `test('exits', () => process.exit(3)); test('never runs', () => {});`],
]) test(`${what} fails the run`, () => {
  const r = both([green(), file(name, body)]);
  assert.strictEqual(r.code, 1, r.out);
  assert.strictEqual(r.plain, 1);
  assert.match(r.last, new RegExp(`^tests: FAIL \\S*${name}\\.test\\.js$`));
});

test('a suite is left out of the names when its failing test is named', () => {
  const r = node(['bin/tests.js', file('nested', `describe('group', () => { ${once('nested')} });`)]);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^FLAKY \S*nested\.test\.js: fails the first time only$/m);
});

test('a path that does not exist fails the run, also beside a green file', () => {
  const nope = path.join(DIR, 'nope.test.js');
  assert.strictEqual(node(['--test', nope]).code, 1);
  const r = node(['bin/tests.js', green(), nope]);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.last, /^tests: FAIL \S*nope\.test\.js$/);
});

test('a red test that a helper registers fails the run, also beside a flaky file', () => {
  fs.writeFileSync(path.join(DIR, 'shared.js'), `${HEAD}module.exports = () => test('shared red', () => assert.fail('red'));`);
  const user = file('helper', `require('./shared.js')();`);
  for (const files of [[user], [user, file('flaky2', once('flaky2'))]]) {
    const r = both(files);
    assert.strictEqual(r.code, 1, r.out);
    assert.strictEqual(r.plain, 1);
    assert.match(r.out, /shared red/);
    assert.match(r.last, /^tests: FAIL /);
  }
});

test('a failing todo suite is not lost beside a flaky file', () => {
  const r = both([file('todosuite', `describe('later', { todo: true }, () => { test('red', () => assert.fail('red')); });`), file('flaky3', once('flaky3'))]);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.last, /^tests: FAIL /);
});

test('a run in which no test ran fails', () => {
  const r = node(['bin/tests.js', file('skipped', `test('off', { skip: true }, () => {});`)]);
  assert.strictEqual(r.code, 1, r.out);
  assert.strictEqual(r.last, 'tests: FAIL no test file to blame, or no test ran');
});

test('more than five failing files are not run again', () => {
  const r = both([1, 2, 3, 4, 5, 6].map(n => file(`many${n}`, once(`many${n}`))));
  assert.strictEqual(r.code, 1, r.out);
  assert.strictEqual(r.plain, 1);
  assert.doesNotMatch(r.out, /^FLAKY/m);
  assert.strictEqual(r.last.match(/many\d\.test\.js/g).length, 6);
});

const HANG = `test('hangs', () => new Promise(() => setInterval(() => {}, 1000)));`;
const LIMIT = { BD_TESTS_LIMIT: '2000' };

test('a file that never ends fails the run at the limit, and nothing it started is left', async () => {
  const at = Date.now(), pids = path.join(DIR, 'pids');
  const hang = file('hang', `process.on('SIGTERM', () => {});
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit', detached: true });
fs.appendFileSync(${JSON.stringify(pids)}, process.pid + ' ' + child.pid + ' ');
${HANG}`);
  const r = node(['bin/tests.js', green(), hang], LIMIT);
  assert.ok(Date.now() - at < 10000);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.last, /^tests: FAIL limit of 2 s reached: \S*hang\.test\.js$/);
  const left = fs.readFileSync(pids, 'utf8').trim().split(' ').map(Number);
  assert.strictEqual(left.length, 4);
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 100 && left.some(alive); i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepStrictEqual(left.filter(alive), []);
});

test('a file that hangs only once is flaky, a red one beside it still fails the run', () => {
  const body = `test('hangs the first time', () => { const m = __dirname + '/hangonce.marker'; if (fs.existsSync(m)) return; fs.writeFileSync(m, ''); return new Promise(() => setInterval(() => {}, 1000)); });`;
  const r = node(['bin/tests.js', green(), file('hangonce', body)], LIMIT);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^FLAKY \S*hangonce\.test\.js: limit of 2 s reached$/m);
  assert.match(r.last, /^tests: PASS .*, 1 flaky$/);
  const beside = node(['bin/tests.js', red(), file('hangonce', body)], LIMIT);
  assert.strictEqual(beside.code, 1, beside.out);
  assert.match(beside.last, /^tests: FAIL \S*red\.test\.js$/);
});

test('files still in the queue at the limit are named as failed', () => {
  const files = Array.from({ length: 17 }, (_, i) => file(`queue${i}`, HANG));
  const r = node(['bin/tests.js', ...files], LIMIT);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.last, /^tests: FAIL limit of 2 s reached: /);
  assert.strictEqual(r.last.match(/queue\d+\.test\.js/g).length, 17);
});

test('a file that exits with 0 in the middle fails the run', () => {
  const r = node(['bin/tests.js', green(), file('exit0', `test('exits', () => process.exit(0)); test('never runs', () => {});`)]);
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.last, /^tests: FAIL \S*exit0\.test\.js$/);
});

test('the flaky line says how often the file was flaky in the last 14 days', () => {
  const f = file('often', once('often')), log = path.join(DIR, 'bd-test-flaky.log');
  const line = (days, name) => `${new Date(Date.now() - days * 864e5).toISOString()}\t${path.relative(ROOT, name)}\tfails\n`;
  const flaky = () => { const r = node(['bin/tests.js', f]); assert.strictEqual(r.code, 0, r.out); return r.out.match(/^FLAKY .*$/m)[0]; };
  try {
    fs.writeFileSync(log, `${line(1, f)}\nbroken\n\t\t\nno date\t${path.relative(ROOT, f)}\tx\n${line(13, f)}${line(15, f)}${line(1, 'test/other.test.js')}`);
    assert.match(flaky(), / \(also 2 times in the last 14 days\)$/);
    fs.writeFileSync(log, line(1, f));
    assert.match(flaky(), / \(also 1 time in the last 14 days\)$/);
    fs.rmSync(log);
    fs.mkdirSync(log);
    assert.match(flaky(), /: fails the first time only$/);
  } finally { fs.rmSync(log, { recursive: true, force: true }); }
});

test('check.sh stops at a broken changed or new file and at a git that fails, and leaves out deleted ones', () => {
  const repo = path.join(DIR, 'repo'), at = name => path.join(repo, name);
  const git = (...args) => assert.strictEqual(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo }).status, 0);
  const check = () => { const r = spawnSync('/bin/bash', ['bin/check.sh', 'HEAD'], { cwd: repo, encoding: 'utf8' }); return [r.status, r.stdout.trim()]; };
  const PASS = [0, 'unit tests'], FAIL = [1, 'tests: FAIL node --check'];
  fs.mkdirSync(at('bin'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'bin/check.sh'), at('bin/check.sh'));
  fs.writeFileSync(at('bin/tests.js'), `console.log('unit tests');`);
  fs.writeFileSync(at('old.js'), '');
  fs.writeFileSync(at('gone.js'), '');
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'x');
  assert.deepStrictEqual(check(), PASS);
  fs.rmSync(at('gone.js'));
  fs.writeFileSync(at('with space é.js'), '');
  assert.deepStrictEqual(check(), PASS);
  for (const name of ['with space é.js', 'old.js']) {
    fs.writeFileSync(at(name), '{');
    assert.deepStrictEqual(check(), FAIL, name);
    fs.writeFileSync(at(name), '');
  }
  fs.writeFileSync(at('.git/index'), 'broken');
  assert.deepStrictEqual(check(), FAIL);
});
