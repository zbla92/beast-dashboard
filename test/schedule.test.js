const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const schedule = require('../lib/schedule');
const unattended = require('../lib/unattended');

schedule.useFile(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sched-')), 'schedule.json'));

const notRunning = async () => ({ ok: false, notRunning: true, error: 'Claude is not running in this session' });
const idle = () => false; const exists = async () => true;

test('a first prompt waits while a fresh session has not started Claude yet, then fails after the grace period', async () => {
  const { job } = schedule.add('claude-fresh', Date.now() - 1000, ['hello']);
  await schedule.runOnce(idle, notRunning, exists);
  assert.strictEqual(job.state, 'waiting');
  assert.strictEqual(job.idx, 0);
  job.at = Date.now() - 120000;
  await schedule.runOnce(idle, notRunning, exists);
  assert.strictEqual(job.state, 'failed');
  schedule.remove(job.id);
});

test('a follow-up prompt fails at once when Claude is gone', async () => {
  const { job } = schedule.add('claude-gone', Date.now() - 1000, ['one', 'two']);
  Object.assign(job, { idx: 1, state: 'running', lastSentAt: Date.now() - 60000 });
  await schedule.runOnce(idle, notRunning, exists);
  assert.strictEqual(job.state, 'failed');
  schedule.remove(job.id);
});

test('a send refused for a credential value fails the job and leaves nothing waiting', async () => {
  const { job } = schedule.add('claude-spec-held', Date.now() - 1000, ['one', 'two']);
  const refused = async () => ({ ok: false, refused: true, status: 409, error: "this message contains one of the bot's credentials; set credentials in the bot's settings" });
  await schedule.runOnce(idle, refused, exists);
  assert.deepStrictEqual([job.state, job.idx, job.error], ['failed', 1, "this message contains one of the bot's credentials; set credentials in the bot's settings"]);
  assert.ok(!schedule.all().some(j => j.session === 'claude-spec-held' && j.state !== 'failed'));
  schedule.remove(job.id);
});

const at = (y, m, d, hh, mm) => new Date(y, m, d, hh, mm).getTime();
const sent = [];
const asked = text => text.startsWith(unattended.TAG) ? text.slice(text.indexOf('\n\n') + 2) : text;
const record = async (session, text) => { sent.push([session, asked(text)]); return { ok: true }; };
const starter = async (fresh, text) => { sent.push(['fresh:' + fresh.cwd, text, fresh.model, fresh.effort]); return { ok: true, name: 'claude-chat-new' }; };

test('next slot of a daily repeat is today when still ahead, otherwise tomorrow, never the same instant', () => {
  const rep = { kind: 'daily', hh: 9, mm: 30 };
  assert.strictEqual(schedule.nextSlot(rep, at(2026, 0, 5, 8, 0)), at(2026, 0, 5, 9, 30));
  assert.strictEqual(schedule.nextSlot(rep, at(2026, 0, 5, 9, 30)), at(2026, 0, 6, 9, 30));
});

test('weekdays skip the weekend and weekly lands on its day', () => {
  const rep = { kind: 'weekdays', hh: 9, mm: 0 };
  assert.strictEqual(schedule.nextSlot(rep, at(2026, 0, 9, 10, 0)), at(2026, 0, 12, 9, 0));
  assert.strictEqual(schedule.nextSlot(rep, at(2026, 0, 10, 8, 0)), at(2026, 0, 12, 9, 0));
  const weekly = { kind: 'weekly', hh: 7, mm: 15, dow: 3 };
  assert.strictEqual(schedule.nextSlot(weekly, at(2026, 0, 7, 7, 15)), at(2026, 0, 14, 7, 15));
  assert.strictEqual(schedule.nextSlot(weekly, at(2026, 0, 5, 12, 0)), at(2026, 0, 7, 7, 15));
});

test('the slot keeps its local wall-clock time across month and year changes', () => {
  const rep = { kind: 'daily', hh: 9, mm: 30 };
  for (const [y, m, d] of [[2026, 2, 7], [2026, 2, 28], [2026, 9, 24], [2026, 10, 0], [2026, 11, 31]]) {
    const next = new Date(schedule.nextSlot(rep, at(y, m, d, 12, 0)));
    assert.deepStrictEqual([next.getHours(), next.getMinutes()], [9, 30]);
  }
});

test('a repeat starts at the first matching slot from the chosen time and keeps its job shape', () => {
  const { job } = schedule.add('claude-rep-shape', at(2026, 0, 10, 9, 0), ['hello'], { repeat: { kind: 'weekdays' } });
  assert.strictEqual(job.at, at(2026, 0, 12, 9, 0));
  assert.deepStrictEqual(job.repeat, { kind: 'weekdays', hh: 9, mm: 0 });
  assert.deepStrictEqual([job.paused, job.runs, job.lastResult, job.fresh], [false, 0, null, undefined]);
  schedule.remove(job.id);
});

test('several missed slots after downtime run once and the next slot is in the future', async () => {
  const { job } = schedule.add('claude-rep-missed', Date.now() + 3600e3, ['ping'], { repeat: { kind: 'daily' } });
  job.at = Date.now() - 5 * 86400e3;
  sent.length = 0;
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(sent, [['claude-rep-missed', 'ping']]);
  assert.strictEqual(job.state, 'sent');
  job.lastSentAt = Date.now() - 60000;
  const done = await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual([job.state, job.idx, job.runs, job.lastResult.ok], ['waiting', 0, 1, true]);
  assert.ok(job.at > Date.now());
  assert.deepStrictEqual(done.map(j => j.state), ['done']);
  await schedule.runOnce(idle, record, exists);
  assert.strictEqual(sent.length, 1);
  schedule.remove(job.id);
});

test('a due repeat waits while its chat is busy', async () => {
  const { job } = schedule.add('claude-rep-busy', Date.now() + 3600e3, ['ping'], { repeat: { kind: 'daily' } });
  job.at = Date.now() - 1000;
  sent.length = 0;
  await schedule.runOnce(() => true, record, exists);
  assert.strictEqual(sent.length, 0);
  await schedule.runOnce(idle, record, exists);
  assert.strictEqual(sent.length, 1);
  schedule.remove(job.id);
});

test('a paused repeat does not run and resuming moves it to the next slot', async () => {
  const { job } = schedule.add('claude-rep-pause', Date.now() + 3600e3, ['ping'], { repeat: { kind: 'daily' } });
  assert.strictEqual(schedule.setPaused(job.id, true).ok, true);
  job.at = Date.now() - 86400e3;
  sent.length = 0;
  await schedule.runOnce(idle, record, exists);
  assert.strictEqual(sent.length, 0);
  schedule.setPaused(job.id, false);
  assert.deepStrictEqual([job.paused, job.at > Date.now()], [false, true]);
  assert.strictEqual(schedule.setPaused('nope', true).ok, false);
  schedule.remove(job.id);
});

test('a failed run of a repeat is recorded and the repeat stays scheduled', async () => {
  const { job } = schedule.add('claude-rep-fail', Date.now() + 3600e3, ['ping'], { repeat: { kind: 'daily' } });
  job.at = Date.now() - 1000;
  const done = await schedule.runOnce(idle, async () => ({ ok: false, error: 'boom' }), exists);
  assert.deepStrictEqual([job.state, job.lastResult.ok, job.lastResult.error, done.map(j => j.state)], ['waiting', false, 'boom', ['failed']]);
  schedule.remove(job.id);
});

test('a fresh-chat repeat starts a chat per run with the chosen model and effort and follows it', async () => {
  const fresh = { cwd: '/tmp/proj', account: 'personal', model: 'sonnet', effort: 'high' };
  const { job } = schedule.add('claude-rep-fresh', Date.now() + 3600e3, ['one', 'two'], { repeat: { kind: 'daily' }, fresh });
  job.at = Date.now() - 1000;
  sent.length = 0;
  await schedule.runOnce(idle, record, exists, null, starter);
  assert.deepStrictEqual(sent, [['fresh:/tmp/proj', 'one', 'sonnet', 'high']]);
  assert.strictEqual(job.target, 'claude-chat-new');
  job.lastSentAt = Date.now() - 60000;
  await schedule.runOnce(idle, record, exists, null, starter);
  assert.deepStrictEqual(sent[1], ['claude-chat-new', 'two']);
  job.lastSentAt = Date.now() - 60000;
  await schedule.runOnce(idle, record, exists, null, starter);
  assert.deepStrictEqual([job.state, job.runs], ['waiting', 1]);
  schedule.remove(job.id);
});

test('a fresh-chat repeat starts a new chat each run even if the last one is still busy', async () => {
  const fresh = { cwd: '/tmp/proj', account: 'personal', model: null, effort: null };
  const { job } = schedule.add('claude-rep-fresh2', Date.now() + 3600e3, ['one'], { repeat: { kind: 'daily' }, fresh });
  job.at = Date.now() - 1000;
  sent.length = 0;
  await schedule.runOnce(idle, record, exists, null, starter);
  job.lastSentAt = Date.now() - 60000;
  await schedule.runOnce(idle, record, exists, null, starter);
  assert.deepStrictEqual([job.state, job.target], ['waiting', null]);
  job.at = Date.now() - 1000;
  await schedule.runOnce(name => name === 'claude-chat-new', record, exists, null, starter);
  assert.deepStrictEqual(sent.map(s => s[0]), ['fresh:/tmp/proj', 'fresh:/tmp/proj']);
  schedule.remove(job.id);
});

test('a repeat whose session is missing at a tick stays scheduled, a one-off fails', async () => {
  const missing = async () => false;
  const rep = schedule.add('claude-rep-gone', Date.now() + 3600e3, ['ping'], { repeat: { kind: 'daily' } }).job;
  rep.at = Date.now() - 1000;
  const once = schedule.add('claude-once-gone', Date.now() - 1000, ['ping']).job;
  await schedule.runOnce(idle, record, missing);
  assert.deepStrictEqual([rep.state, rep.lastResult.error, rep.at > Date.now()], ['waiting', 'session gone', true]);
  assert.deepStrictEqual([once.state, once.error], ['failed', 'session gone']);
  schedule.remove(rep.id);
  schedule.remove(once.id);
});

test('a job without a repeat field runs once and is done', async () => {
  const { job } = schedule.add('claude-old-job', Date.now() - 1000, ['once']);
  assert.strictEqual(job.repeat, undefined);
  sent.length = 0;
  await schedule.runOnce(idle, record, exists);
  job.lastSentAt = Date.now() - 60000;
  await schedule.runOnce(idle, record, exists);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual([sent.length, job.state], [1, 'done']);
  assert.strictEqual(schedule.take(job.id).ok, true);
});

test('send now refuses a repeat', () => {
  const { job } = schedule.add('claude-rep-take', Date.now() + 3600e3, ['ping'], { repeat: { kind: 'daily' } });
  assert.strictEqual(schedule.take(job.id).status, 409);
  schedule.remove(job.id);
});

test('a fresh-chat repeat keeps a third login that is present', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-work-'));
  const settings = require('../lib/settings');
  const get = settings.get;
  settings.get = () => ({ ...get(), accounts: [{ id: 'work', dir }] });
  t.after(() => { settings.get = get; fs.rmSync(dir, { recursive: true, force: true }); });
  const { job } = schedule.add('claude-rep-work', Date.now() + 3600e3, ['one'], { repeat: { kind: 'daily' }, fresh: { cwd: '/tmp/proj', account: 'work' } });
  const other = schedule.add('claude-rep-gone', Date.now() + 3600e3, ['one'], { repeat: { kind: 'daily' }, fresh: { cwd: '/tmp/proj', account: 'gone' } });
  assert.deepStrictEqual([job.fresh.account, other.job.fresh.account], ['work', 'personal']);
  schedule.remove(job.id); schedule.remove(other.job.id);
});
