const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const unattended = require('../lib/unattended');
const schedule = require('../lib/schedule');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-unattended-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
schedule.useFile(path.join(tmp, 'schedule.json'));

const CLOCK = path.join(__dirname, '..', 'bin', 'run-clock.sh');
const HEAD = /^\[unattended run\] started (\d{4}-\d{2}-\d{2} \d{2}:\d{2}), budget (\d+) min, finish by (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) \(local time\)$/;
const idle = () => false; const exists = async () => true;
const sends = calls => async (session, text, deadline) => { calls.push({ session, text, deadline }); return { ok: true }; };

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

test('a scheduled job gets a budget of 15, 30, 60, 120 or 240 minutes, 60 by default; queued and resume jobs get none', () => {
  assert.strictEqual(schedule.add('claude-b1', Date.now() + 3600e3, ['x'], { budgetMin: 120 }).job.budgetMin, 120);
  assert.strictEqual(schedule.add('claude-b2', Date.now() + 3600e3, ['x'], { budgetMin: '30' }).job.budgetMin, 30);
  assert.strictEqual(schedule.add('claude-b3', Date.now() + 3600e3, ['x'], { budgetMin: 45 }).job.budgetMin, 60);
  assert.strictEqual(schedule.add('claude-b4', Date.now() + 3600e3, ['x']).job.budgetMin, 60);
  assert.ok(!('budgetMin' in schedule.add('claude-b5', Date.now() + 3600e3, ['x'], { whenFree: true }).job));
  assert.ok(!('budgetMin' in schedule.add('claude-b6', Date.now() + 3600e3, ['x'], { key: 'resume:claude-b6:1', resume: { limitAt: 1, resetsAt: 1 } }).job));
  for (const j of schedule.all().slice()) schedule.remove(j.id);
});

test('a scheduled prompt goes out with the note and a deadline; an old job without a budget gets 60 minutes; a queued message goes out as typed', async () => {
  const calls = [];
  const a = schedule.add('claude-n1', Date.now() - 1000, ['do the thing'], { budgetMin: 15 }).job;
  const old = schedule.add('claude-n2', Date.now() - 1000, ['old job']).job; delete old.budgetMin;
  const q = schedule.add('claude-n3', Date.now() - 1000, ['typed'], { whenFree: true }).job;
  const before = Date.now();
  await schedule.runOnce(idle, sends(calls), exists);
  const by = Object.fromEntries(calls.map(c => [c.session, c]));
  assert.match(by['claude-n1'].text.split('\n')[0], HEAD);
  assert.ok(by['claude-n1'].text.endsWith('\n\ndo the thing'));
  assert.ok(Math.abs(by['claude-n1'].deadline - before - 15 * 60e3) < 2000);
  assert.strictEqual(a.deadline, by['claude-n1'].deadline);
  assert.strictEqual(by['claude-n2'].text.split('\n')[0].match(HEAD)[2], '60');
  assert.deepStrictEqual([by['claude-n3'].text, by['claude-n3'].deadline], ['typed', undefined]);
  for (const j of [a, old, q]) schedule.remove(j.id);
});

test('a fresh-chat run hands the note and deadline to the starter and keeps the prompt plain', async () => {
  const started = [];
  const start = async (fresh, text, timed) => { started.push([text, timed]); return { ok: true, name: 'claude-chat-x' }; };
  const j = schedule.add('claude-f1', Date.now() + 3600e3, ['plain'], { repeat: { kind: 'daily' }, fresh: { cwd: '/tmp/proj' }, budgetMin: 30 }).job;
  j.at = Date.now() - 1000;
  await schedule.runOnce(idle, sends([]), exists, null, start);
  const [[text, timed]] = started;
  assert.strictEqual(text, 'plain');
  assert.match(timed.note, /budget 30 min/);
  assert.strictEqual(j.deadline, timed.deadline);
  schedule.remove(j.id);
});

test('past the deadline plus the grace a busy one-off run is stopped and fails over time budget', async () => {
  const stopped = [];
  const stop = async name => { stopped.push(name); return { ok: true }; };
  const j = schedule.add('claude-o1', Date.now() - 1000, ['work'], { budgetMin: 15 }).job;
  await schedule.runOnce(idle, sends([]), exists, null, null, stop);
  const busy = name => name === 'claude-o1';
  j.deadline = Date.now() - 4 * 60e3;
  assert.deepStrictEqual(await schedule.runOnce(busy, sends([]), exists, null, null, stop), []);
  assert.deepStrictEqual(stopped, []);
  j.deadline = Date.now() - 5 * 60e3 - 1000;
  const done = await schedule.runOnce(busy, sends([]), exists, null, null, stop);
  assert.deepStrictEqual(stopped, ['claude-o1']);
  assert.deepStrictEqual([done.length, j.state, j.error], [1, 'failed', 'over time budget']);
  await schedule.runOnce(busy, sends([]), exists, null, null, stop);
  assert.strictEqual(stopped.length, 1);
  schedule.remove(j.id);
});

test('a repeating run over its budget is stopped, records the failed result and waits for its next slot', async () => {
  const stopped = [];
  const stop = async name => { stopped.push(name); return { ok: true }; };
  const j = schedule.add('claude-r1', Date.now() + 3600e3, ['work'], { repeat: { kind: 'daily' }, budgetMin: 240 }).job;
  j.at = Date.now() - 1000;
  await schedule.runOnce(idle, sends([]), exists, null, null, stop);
  const busy = name => name === 'claude-r1';
  j.deadline = Date.now() - 40 * 60e3;
  await schedule.runOnce(busy, sends([]), exists, null, null, stop);
  assert.deepStrictEqual(stopped, []);
  j.deadline = Date.now() - 49 * 60e3;
  const [finished] = await schedule.runOnce(busy, sends([]), exists, null, null, stop);
  assert.deepStrictEqual(stopped, ['claude-r1']);
  assert.deepStrictEqual([finished.state, finished.error], ['failed', 'over time budget']);
  assert.deepStrictEqual([j.state, j.idx, j.deadline, j.lastResult.ok, j.lastResult.error], ['waiting', 0, null, false, 'over time budget']);
  assert.ok(j.at > Date.now());
  schedule.remove(j.id);
});

test('a run that is idle again past its deadline finishes normally and is not stopped', async () => {
  const stopped = [];
  const j = schedule.add('claude-i1', Date.now() - 1000, ['work'], { budgetMin: 15 }).job;
  await schedule.runOnce(idle, sends([]), exists, null, null, async n => { stopped.push(n); });
  Object.assign(j, { deadline: Date.now() - 3600e3, lastSentAt: Date.now() - 60e3 });
  await schedule.runOnce(idle, sends([]), exists, null, null, async n => { stopped.push(n); });
  assert.deepStrictEqual([stopped, j.state], [[], 'done']);
  schedule.remove(j.id);
});

test('a chat that is only waiting on background work past the deadline is not stopped and not over budget', async () => {
  const stopped = [];
  const stop = async name => { stopped.push(name); return { ok: true }; };
  const j = schedule.add('claude-g1', Date.now() - 1000, ['work'], { budgetMin: 15 }).job;
  await schedule.runOnce(idle, sends([]), exists, null, null, stop);
  const busy = name => name === 'claude-g1';
  const working = () => false;
  Object.assign(j, { deadline: Date.now() - 3600e3, lastSentAt: Date.now() - 60e3 });
  assert.deepStrictEqual(await schedule.runOnce(busy, sends([]), exists, null, null, stop, working), []);
  assert.deepStrictEqual([stopped, j.state, j.error], [[], 'sent', undefined]);
  schedule.remove(j.id);
});

test('a task run from Tasks goes out as typed with no budget, note or deadline', async () => {
  const calls = [];
  const stopped = [];
  const { job } = schedule.add('claude-u1', Date.now() - 1000, ['do the task'], { untimed: true });
  assert.ok(!('budgetMin' in job));
  await schedule.runOnce(idle, sends(calls), exists, null, null, async n => { stopped.push(n); });
  assert.deepStrictEqual(calls, [{ session: 'claude-u1', text: 'do the task', deadline: undefined }]);
  assert.strictEqual(job.deadline, undefined);
  await schedule.runOnce(name => name === 'claude-u1', sends([]), exists, null, null, async n => { stopped.push(n); });
  assert.deepStrictEqual(stopped, []);
  schedule.remove(job.id);
});

test('a prompt too long once the note is added is refused up front', () => {
  assert.strictEqual(schedule.add('claude-l1', Date.now() + 3600e3, ['x'.repeat(100000)]).ok, false);
  assert.strictEqual(schedule.add('claude-l2', Date.now() + 3600e3, ['x'.repeat(100000)], { whenFree: true }).ok, true);
  for (const j of schedule.all().slice()) schedule.remove(j.id);
});

test('strip removes the note and leaves the user text, or nothing when only the note is there', () => {
  const t = unattended.timed(Date.now(), 30);
  assert.strictEqual(unattended.strip(t.note + 'fix the build'), 'fix the build');
  assert.strictEqual(unattended.strip('fix the build'), 'fix the build');
  assert.strictEqual(unattended.strip(t.note.trim()), '');
});
