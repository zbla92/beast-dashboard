const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { devRootIssue } = require('../lib/discovery');

test('devRootIssue: a missing folder, a folder that is a file, an empty scan and a healthy one', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-devroot-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'plain');
  fs.writeFileSync(file, 'x');
  assert.strictEqual(devRootIssue(path.join(dir, 'nope'), 0), 'missing');
  assert.strictEqual(devRootIssue(file, 3), 'missing');
  assert.strictEqual(devRootIssue(dir, 0), 'empty');
  assert.strictEqual(devRootIssue(dir, 2), null);
});
