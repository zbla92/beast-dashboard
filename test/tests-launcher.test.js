'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-launcher-'));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const env = { ...process.env };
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
const node = args => {
  for (const f of fs.readdirSync(DIR)) if (f.endsWith('.marker')) fs.rmSync(path.join(DIR, f));
  const r = spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8', timeout: 60000 });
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

test('a file that fails only once passes as flaky and stays out of the flaky log of the repo', () => {
  const r = both([file('flaky', once('flaky'))]);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.plain, 1);
  assert.match(r.out, /^FLAKY \S*flaky\.test\.js: fails the first time only$/m);
  assert.match(r.last, /^tests: PASS .*, 1 flaky$/);
  const log = path.resolve(ROOT, execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).trim(), 'bd-test-flaky.log');
  assert.ok(!fs.existsSync(log) || !fs.readFileSync(log, 'utf8').includes(path.basename(DIR)));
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
