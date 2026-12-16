const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const unattended = require('../lib/unattended');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-unattended-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const CLOCK = path.join(__dirname, '..', 'bin', 'run-clock.sh');
const HEAD = /^\[unattended run\] started (\d{4}-\d{2}-\d{2} \d{2}:\d{2}), budget (\d+) min, finish by (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) \(local time\)$/;

test('the note opens with the tag line, names the budget and bd-report, and ends at the first blank line', () => {
  const start = new Date(2026, 3, 9, 14, 5).getTime();
  const t = unattended.timed(start, 60);
  assert.strictEqual(t.deadline, start + 3600e3);
  assert.ok(t.note.startsWith(unattended.TAG + ' '));
  assert.ok(t.note.endsWith('\n\n'));
  assert.strictEqual(t.note.indexOf('\n\n'), t.note.length - 2);
  const [head, ...rest] = t.note.trim().split('\n');
  assert.deepStrictEqual(head.match(HEAD).slice(1), ['2026-04-09 14:05', '60', '2026-04-09 15:05']);
  assert.match(rest.join(' '), /Nobody is watching/);
  assert.match(rest.join(' '), /hand-off of what is done and what is left/);
  assert.match(rest.join(' '), /bd-report "<what is wrong>"/);
});

test('the clock hook prints nothing without a clock file and the used and left minutes with one', () => {
  const file = path.join(tmp, 'a.clock');
  assert.strictEqual(execFileSync(CLOCK, [file], { encoding: 'utf8' }), '');
  const now = Math.floor(Date.now() / 1000);
  fs.writeFileSync(file, `${now - 720} ${now + 2880}\n`);
  const out = JSON.parse(execFileSync(CLOCK, [file], { encoding: 'utf8' }));
  assert.strictEqual(out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.match(out.hookSpecificOutput.additionalContext, /^Clock: \d{2}:\d{2}, 12 of 60 min used, 48 left$/);
  fs.writeFileSync(file, `${now - 1200} ${now - 300}\n`);
  assert.match(JSON.parse(execFileSync(CLOCK, [file], { encoding: 'utf8' })).hookSpecificOutput.additionalContext, /, 20 of 15 min used, 5 over the budget$/);
  fs.writeFileSync(file, 'garbage\n');
  assert.strictEqual(execFileSync(CLOCK, [file], { encoding: 'utf8' }), '');
});

test('strip removes the note and leaves the user text, or nothing when only the note is there', () => {
  const t = unattended.timed(Date.now(), 30);
  assert.strictEqual(unattended.strip(t.note + 'fix the build'), 'fix the build');
  assert.strictEqual(unattended.strip('fix the build'), 'fix the build');
  assert.strictEqual(unattended.strip(t.note.trim()), '');
});
