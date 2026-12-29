'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { stepOf, groupSteps, statusOf } = require('../lib/agentsteps');

const bash = (command, description) => stepOf('Bash', { command, description });
const MIN = 60e3;

test('a shell command is named by what it is for', () => {
  const kinds = {
    'cd /repo; sed -n 455,560p lib/training.js | head -50': 'read',
    'cd /repo && grep -n "npm test\\|sleep" lib/a.js 2>/dev/null': 'read',
    'T=/tmp/x; cat $T/log.txt': 'read',
    'git diff --stat': 'read',
    "sed -i 's/a/b/' lib/a.js": 'edit',
    'cat > /tmp/a.js': 'edit',
    'cd /repo && node --test test/a.test.js 2>&1 | tail -5': 'test',
    'timeout 60 npm test': 'test',
    'npm run build': 'build',
    'node --check server.js': 'build',
    'npm test && git add -A && git commit -m "done"': 'save',
    'npm install': 'install',
    'curl -s http://127.0.0.1:1/x | jq .': 'web',
    'sleep 30; echo ok': 'wait',
    'for f in a b; do grep -n x $f.js; done': 'read',
    "python3 - <<'EOF'\nopen('a.js', 'w').write(s)\nEOF": 'edit',
    './thing --now': 'other',
  };
  for (const [cmd, kind] of Object.entries(kinds)) assert.strictEqual(bash(cmd).kind, kind, cmd);
});

test('a command gives the names of the files it touches, not text from its patterns', () => {
  assert.deepStrictEqual(bash('cd /repo; grep -n "foo.js" lib/training.js public/app.css | head').files, ['training.js', 'app.css']);
  assert.deepStrictEqual(stepOf('Edit', { file_path: '/repo/lib/a.js' }), { kind: 'edit', files: ['a.js'], note: '' });
});

test('steps of the same kind in a row become one line, text stays between them', () => {
  const g = groupSteps([
    { k: 'do', ...bash('cat a.js') }, { k: 'do', ...bash('cat a.js b.js') }, { k: 'text', text: 'Found it' },
    { k: 'do', ...bash('npm test', 'Run the unit tests'), failed: true },
  ]);
  assert.deepStrictEqual(g.map(x => x.k === 'text' ? x.text : [x.label, x.count, x.files, x.notes, x.failed]), [
    ['Read files', 2, ['a.js', 'b.js'], [], false], 'Found it', ['Ran the tests', 1, [], ['Run the unit tests'], true],
  ]);
});

test('the status says whether the agent works, is slow, is stuck or is done', () => {
  const step = bash('npm test');
  const of = x => statusOf({ done: false, quiet: 1000, open: true, step, fails: 0, ...x });
  assert.deepStrictEqual(of({}), { state: 'working', text: 'Working: running the tests' });
  assert.deepStrictEqual(of({ quiet: 4 * MIN }), { state: 'slow', text: 'One step has been running for 4 min: running the tests' });
  assert.deepStrictEqual(of({ quiet: 4 * MIN, open: false }), { state: 'slow', text: 'Quiet for 4 min, probably thinking' });
  assert.strictEqual(of({ fails: 3 }).state, 'slow');
  assert.strictEqual(of({ quiet: 75 * MIN }).text, 'No sign of life for 1 h 15 min. It is stuck or was stopped. Last seen running the tests');
  assert.strictEqual(of({ quiet: 75 * MIN }).state, 'stuck');
  assert.strictEqual(of({ done: true, quiet: 75 * MIN }).state, 'done');
});
