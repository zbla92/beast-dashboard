const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const schedule = require('../lib/schedule');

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
  const refused = async () => ({ ok: false, refused: true, status: 409, error: "this message contains one of the bot's credentials; the bot asks for a credential on a card, never type one into the chat" });
  await schedule.runOnce(idle, refused, exists);
  assert.deepStrictEqual([job.state, job.idx, job.error], ['failed', 1, "this message contains one of the bot's credentials; the bot asks for a credential on a card, never type one into the chat"]);
  assert.ok(!schedule.all().some(j => j.session === 'claude-spec-held' && j.state !== 'failed'));
  schedule.remove(job.id);
});

const sent = [];
const record = async (session, text) => { sent.push([session, text]); return { ok: true }; };

test('a due job waits while its chat is busy', async () => {
  const { job } = schedule.add('claude-wait-busy', Date.now() - 1000, ['ping'], { whenFree: true });
  sent.length = 0;
  await schedule.runOnce(() => true, record, exists);
  assert.strictEqual(sent.length, 0);
  await schedule.runOnce(idle, record, exists);
  assert.strictEqual(sent.length, 1);
  schedule.remove(job.id);
});

test('a job runs once and is done', async () => {
  const { job } = schedule.add('claude-old-job', Date.now() - 1000, ['once'], { whenFree: true });
  sent.length = 0;
  await schedule.runOnce(idle, record, exists);
  job.lastSentAt = Date.now() - 60000;
  await schedule.runOnce(idle, record, exists);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual([sent.length, job.state], [1, 'done']);
  assert.strictEqual(schedule.take(job.id).status, 409);
});

test('send now refuses an auto-resume', () => {
  const { job } = schedule.add('claude-resume-take', Date.now() + 3600e3, ['continue'], { key: 'resume-take', resume: { limitAt: 1, resetsAt: 2 } });
  assert.strictEqual(schedule.take(job.id).status, 409);
  schedule.remove(job.id);
});

test('a chat has one clear of its own waiting: a second one replaces it, Stop drops it, and other queued messages stay', () => {
  const mine = () => schedule.all().filter(j => j.session === 'claude-own').map(j => j.prompts);
  schedule.add('claude-own', Date.now(), ['a message'], { whenFree: true });
  schedule.add('claude-own', Date.now(), ['/clear', 'first note'], { whenFree: true, own: true });
  schedule.add('claude-own', Date.now(), ['/clear', 'second note'], { whenFree: true, own: true });
  assert.deepStrictEqual(mine(), [['a message'], ['/clear', 'second note']]);
  schedule.dropOwn('claude-other');
  assert.strictEqual(mine().length, 2);
  schedule.dropOwn('claude-own');
  assert.deepStrictEqual(mine(), [['a message']]);
  for (const j of schedule.all().slice()) schedule.remove(j.id);
});

test('turning a plan run off drops its queued clear, also one whose continue message is still to go, and nothing else', async () => {
  const mine = () => schedule.all().filter(j => j.session === 'claude-auto').map(j => j.prompts);
  schedule.add('claude-auto', Date.now(), ['a message'], { whenFree: true });
  schedule.add('claude-auto', Date.now(), ['/clear', 'continue'], { whenFree: true, auto: true });
  schedule.dropAuto('claude-other');
  assert.strictEqual(mine().length, 2);
  schedule.dropAuto('claude-auto');
  assert.deepStrictEqual(mine(), [['a message']]);
  for (const j of schedule.all().slice()) schedule.remove(j.id);
  const { job } = schedule.add('claude-auto', Date.now() - 1000, ['/clear', 'continue'], { whenFree: true, auto: true });
  await schedule.runOnce(idle, record, exists);
  assert.strictEqual(job.state, 'running');
  schedule.dropAuto('claude-auto');
  assert.deepStrictEqual(mine(), []);
});

test('send now refuses a clear that has a message behind it, so the message is not lost with it', () => {
  const { job } = schedule.add('claude-own-take', Date.now(), ['/clear', 'the note'], { whenFree: true, own: true });
  assert.strictEqual(schedule.take(job.id).status, 409);
  assert.ok(schedule.all().includes(job));
  schedule.remove(job.id);
});

const clearAll = () => { schedule.all().length = 0; sent.length = 0; };
const texts = () => sent.map(s => s[1]);
const later = job => { job.lastSentAt = Date.now() - 60000; };
const compactJob = (session, ...rest) => schedule.add(session, Date.now() - 1000, ['/compact', ...rest], { whenFree: true }).job;
const answering = error => async (session, text) => { sent.push([session, text]); return { ok: false, error }; };

test('a compact goes out first and the message stays queued until the chat is free again', async () => {
  clearAll();
  const job = compactJob('claude-c1', 'the message');
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual([texts(), job.state, job.idx], [['/compact'], 'waiting', 1]);
  await schedule.runOnce(idle, record, exists);
  assert.strictEqual(sent.length, 1);
  later(job);
  await schedule.runOnce(() => true, record, exists);
  assert.strictEqual(sent.length, 1);
  await schedule.runOnce(idle, record, exists);
  later(job);
  await schedule.runOnce(idle, record, exists);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual([texts(), job.state], [['/compact', 'the message'], 'done']);
});

test('a compact that cannot be sent is skipped and the message still goes out once', async () => {
  clearAll();
  const job = compactJob('claude-c2', 'the message');
  await schedule.runOnce(idle, answering('runner did not answer'), exists);
  assert.strictEqual(job.state, 'waiting');
  later(job);
  await schedule.runOnce(idle, record, exists);
  later(job);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['/compact', 'the message']);
});

test('a message behind a compact stays queued while the chat cannot take it', async () => {
  clearAll();
  const job = compactJob('claude-c3', 'the message');
  await schedule.runOnce(idle, record, exists);
  later(job);
  await schedule.runOnce(idle, answering('chat runner is not reachable'), exists);
  assert.deepStrictEqual([job.state, job.idx], ['waiting', 1]);
  sent.pop();
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['/compact', 'the message']);
});

test('a message behind a compact is not sent again when the runner may already have it', async () => {
  for (const error of ['runner did not answer', 'runner went away']) {
    clearAll();
    const job = compactJob('claude-c4', 'the message');
    await schedule.runOnce(idle, record, exists);
    later(job);
    await schedule.runOnce(idle, answering(error), exists);
    assert.strictEqual(job.state, 'failed', error);
  }
});

const resumeJob = (session, at) => schedule.add(session, at, ['continue'], { key: `resume:${session}:${Math.random()}`, resume: { limitAt: 1, resetsAt: 2 } }).job;
const reportJob = session => schedule.add(session, Date.now() - 1000, ['the report'], { whenFree: true, key: `notify:${session}:${Math.random()}` }).job;

test('a message, a report and a compact-first message wait for the auto-resume of a chat at its limit, then go out', async () => {
  for (const held of [s => queued(s, 'typed by hand'), reportJob, s => compactJob(s, 'the message')]) {
    clearAll();
    const waiting = held('claude-r1');
    const resume = resumeJob('claude-r1', Date.now() + 3600e3);
    await schedule.runOnce(idle, record, exists);
    assert.deepStrictEqual([texts(), waiting.state, waiting.idx], [[], 'waiting', 0]);
    resume.at = Date.now() - 1;
    await schedule.runOnce(idle, record, exists);
    await schedule.runOnce(idle, record, exists);
    assert.deepStrictEqual(texts(), ['continue']);
    later(resume);
    await schedule.runOnce(() => true, record, exists);
    assert.deepStrictEqual(texts(), ['continue']);
    await schedule.runOnce(idle, record, exists);
    assert.deepStrictEqual(texts(), ['continue', waiting.prompts[0]]);
  }
});

test('a message whose compact hit the limit goes out after the auto-resume, which it does not block', async () => {
  clearAll();
  const job = compactJob('claude-r2', 'the message');
  await schedule.runOnce(idle, record, exists);
  later(job);
  const resume = resumeJob('claude-r2', Date.now() - 1);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['/compact', 'continue']);
  later(resume);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['/compact', 'continue', 'the message']);
});

test('an auto-resume that will not fire holds nothing back, and neither does another chat\'s', async () => {
  clearAll();
  reportJob('claude-r3');
  resumeJob('claude-r3', Date.now() + 3600e3);
  await schedule.runOnce(idle, record, exists, j => !j.resume);
  assert.deepStrictEqual(texts(), ['the report']);
  clearAll();
  reportJob('claude-r4');
  resumeJob('claude-r5', Date.now() + 3600e3);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['the report']);
});

test('after a restart between the two prompts the message goes out once and the compact does not', async () => {
  clearAll();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sched-')), 'schedule.json');
  schedule.useFile(file);
  compactJob('claude-c5', 'the message');
  await schedule.runOnce(idle, record, exists);
  schedule.useFile(file);
  const [job] = schedule.all();
  assert.deepStrictEqual([job.state, job.idx], ['waiting', 1]);
  later(job);
  await schedule.runOnce(idle, record, exists);
  schedule.useFile(file);
  later(schedule.all()[0]);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['/compact', 'the message']);
});

test('a second message asks for no second compact and never overtakes the first', async () => {
  clearAll();
  const first = compactJob('claude-c6', 'one');
  const second = compactJob('claude-c6', 'two');
  assert.deepStrictEqual(second.prompts, ['two']);
  await schedule.runOnce(idle, record, exists);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['/compact']);
  later(first);
  let working = false;
  await schedule.runOnce(() => working, async (s, t) => { working = true; return record(s, t); }, exists);
  assert.deepStrictEqual(texts(), ['/compact', 'one']);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['/compact', 'one', 'two']);
});

test('send now refuses a compact that has a message behind it, and takes the message once the compact is out', async () => {
  clearAll();
  const job = compactJob('claude-c7', 'the message');
  assert.strictEqual(schedule.take(job.id).status, 409);
  await schedule.runOnce(idle, record, exists);
  const t = schedule.take(job.id);
  assert.deepStrictEqual(t.job.prompts.slice(t.job.idx), ['the message']);
  clearAll();
});

test('a prompt over the length limit is refused', () => {
  assert.strictEqual(schedule.add('claude-l1', Date.now() + 3600e3, ['x'.repeat(100001)], { whenFree: true }).ok, false);
  assert.strictEqual(schedule.add('claude-l2', Date.now() + 3600e3, ['x'.repeat(100000)], { whenFree: true }).ok, true);
  for (const j of schedule.all().slice()) schedule.remove(j.id);
});

const queued = (session, text, opts = {}) => schedule.add(session, Date.now() - 1000, [text], { whenFree: true, ...opts }).job;
const order = (...sessions) => schedule.all().filter(j => sessions.includes(j.session) && j.state !== 'failed').map(j => j.prompts[0]);

test('move swaps a queued message with the next one of its chat, past other chats and finished jobs', () => {
  clearAll();
  const a = queued('claude-m1', 'a');
  queued('claude-other-m1', 'x');
  Object.assign(queued('claude-m1', 'done one'), { state: 'done' });
  Object.assign(queued('claude-m1', 'sent one'), { state: 'sent' });
  const b = queued('claude-m1', 'b', { key: 'notify:child:m1' });
  assert.deepStrictEqual(schedule.move(b.id, 'up'), { ok: true });
  assert.deepStrictEqual(order('claude-m1', 'claude-other-m1'), ['b', 'x', 'done one', 'sent one', 'a']);
  assert.deepStrictEqual(schedule.move(b.id, 'down'), { ok: true });
  assert.deepStrictEqual(order('claude-m1'), ['a', 'done one', 'sent one', 'b']);
  assert.strictEqual(schedule.move(a.id, 'up').status, 409);
  assert.strictEqual(schedule.move(b.id, 'down').status, 409);
  assert.strictEqual(schedule.move(a.id, 'sideways').status, 400);
  assert.strictEqual(schedule.move('nope', 'up').status, 409);
});

test('a job that cannot move is a wall nothing moves past', () => {
  const walls = [
    s => resumeJob(s, Date.now() + 3600e3),
    s => queued(s, '/clear'),
    s => compactJob(s, 'the message'),
    s => Object.assign(queued(s, 'begun'), { idx: 1, state: 'running' }),
    s => Object.assign(queued(s, 'compacted'), { idx: 1 }),
  ];
  for (const [n, wall] of walls.entries()) {
    clearAll();
    const session = `claude-wall-${n}`;
    const a = queued(session, 'a');
    const w = wall(session);
    const b = queued(session, 'b');
    const before = order(session);
    for (const [job, dir] of [[a, 'down'], [b, 'up'], [w, 'up'], [w, 'down']]) assert.strictEqual(schedule.move(job.id, dir).status, 409, `${n} ${dir}`);
    assert.deepStrictEqual(order(session), before);
  }
});

test('queued messages go out one per turn in the order they were moved to, also after a restart', async () => {
  clearAll();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-sched-')), 'schedule.json');
  schedule.useFile(file);
  queued('claude-m3', 'one');
  queued('claude-m3', 'two');
  schedule.move(queued('claude-m3', 'three').id, 'up');
  schedule.useFile(file);
  let working = false;
  const send = async (s, t) => { working = true; return record(s, t); };
  for (const want of [['one'], ['one', 'three'], ['one', 'three', 'two']]) {
    await schedule.runOnce(() => working, send, exists);
    await schedule.runOnce(() => working, send, exists);
    assert.deepStrictEqual(texts(), want);
    working = false;
  }
});

test('a move while a tick is checking the chat sends the new first message, and each one once', async () => {
  clearAll();
  queued('claude-m4', 'one');
  const two = queued('claude-m4', 'two');
  let working = false, moved = false;
  const moving = async () => { if (!moved) { moved = true; schedule.move(two.id, 'up'); } return true; };
  const send = async (s, t) => { working = true; return record(s, t); };
  await schedule.runOnce(() => working, send, moving);
  assert.deepStrictEqual(texts(), ['two']);
  working = false;
  await schedule.runOnce(() => working, send, moving);
  assert.deepStrictEqual(texts(), ['two', 'one']);
});

test('a move while a tick is sending neither repeats nor drops a message', async () => {
  clearAll();
  queued('claude-m5', 'first');
  const second = queued('claude-m6', 'second');
  const third = queued('claude-m5', 'third');
  const fourth = queued('claude-m6', 'fourth');
  const busy = new Set();
  const send = async (s, t) => {
    busy.add(s);
    if (t === 'first') schedule.move(fourth.id, 'up');
    if (t === 'fourth') schedule.move(third.id, 'up');
    return record(s, t);
  };
  await schedule.runOnce(s => busy.has(s), send, exists);
  assert.deepStrictEqual(texts(), ['first', 'fourth']);
  busy.clear();
  await schedule.runOnce(s => busy.has(s), send, exists);
  assert.deepStrictEqual(texts(), ['first', 'fourth', 'third', 'second']);
  assert.deepStrictEqual([second.idx, third.idx, fourth.idx], [1, 1, 1]);
});

test('a message behind a clear and its note waits until the note is out', async () => {
  clearAll();
  const { job } = schedule.add('claude-m8', Date.now() - 1000, ['/clear', 'the note'], { whenFree: true });
  queued('claude-m8', 'later');
  await schedule.runOnce(idle, record, exists);
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual(texts(), ['/clear']);
  job.lastSentAt = Date.now() - 10000;
  let working = false;
  await schedule.runOnce(() => working, async (s, t) => { working = true; return record(s, t); }, exists);
  assert.deepStrictEqual(texts(), ['/clear', 'the note']);
});

test('a turn that ends in the middle of a tick does not let the second message overtake the first', async () => {
  clearAll();
  queued('claude-m9', 'first');
  queued('claude-m9', 'second');
  let checks = 0;
  await schedule.runOnce(() => checks < 2, record, async () => { checks++; return true; });
  assert.deepStrictEqual(texts(), []);
});

test('a report cancelled while a tick is checking the chat is not sent', async () => {
  clearAll();
  const { job } = schedule.add('claude-m10', Date.now() - 1000, ['report'], { whenFree: true, key: 'notify:cancelled' });
  await schedule.runOnce(idle, record, async () => { schedule.remove(job.id); return true; });
  assert.deepStrictEqual(texts(), []);
  assert.strictEqual(job.state, 'failed');
});

test('a message removed while a tick is checking the chat is not sent', async () => {
  clearAll();
  const gone = queued('claude-m7', 'taken back');
  queued('claude-m7', 'kept');
  await schedule.runOnce(idle, record, async () => { schedule.remove(gone.id); return true; });
  assert.deepStrictEqual(texts(), ['kept']);
  clearAll();
});

test('at a usage limit the queue waits, and goes out one by one once the limit is over', async () => {
  clearAll();
  const jobs = [queued('claude-l1', 'one'), queued('claude-l1', 'two'), reportJob('claude-l1'), compactJob('claude-l1', 'three')];
  let over = false;
  const limited = name => name === 'claude-l1' && !over;
  queued('claude-l2', 'another chat');
  for (let i = 0; i < 3; i++) await schedule.runOnce(idle, record, exists, () => true, limited);
  assert.deepStrictEqual(texts(), ['another chat']);
  assert.ok(jobs.every(j => j.state === 'waiting' && j.idx === 0));
  over = true;
  for (let i = 0; i < 9; i++) { await schedule.runOnce(idle, record, exists, () => true, limited); schedule.all().filter(j => j.lastSentAt).forEach(later); }
  assert.deepStrictEqual(texts(), ['another chat', 'one', 'two', 'the report', '/compact', 'three']);
  assert.ok(jobs.every(j => j.state === 'done'));
});

test('a limit does not hold the auto-resume or a message that already went out, and an older queue goes after the resume', async () => {
  clearAll();
  const out = queued('claude-l3', 'went out');
  await schedule.runOnce(idle, record, exists);
  queued('claude-l3', 'queued');
  const resume = resumeJob('claude-l3', Date.now() - 1);
  later(out);
  await schedule.runOnce(idle, record, exists, () => true, () => true);
  assert.deepStrictEqual([texts(), out.state], [['went out', 'continue'], 'done']);
  later(resume);
  await schedule.runOnce(idle, record, exists, () => true, () => false);
  assert.deepStrictEqual(texts(), ['went out', 'continue', 'queued']);
});

test('the limit of a chat is over at its reset time, though nothing ran since, and never lasts for ever', () => {
  const H = 3600e3, since = Date.UTC(2026, 4, 4, 12), at = (info, limits = {}) => h => schedule.atLimit({ state: 'limit', account: 'work', since, limitText: 'usage limit reached', model: 'claude-opus-4', ...info }, limits, since + h * H);
  const full = { work: { session: { pct: 100, resetsAt: since + 2 * H }, fetchedAt: since + 1 } };
  const free = { work: { session: { pct: 0, resetsAt: null }, weekly: { pct: 40, resetsAt: since + 90 * H }, fetchedAt: since + 1 } };
  const cases = [
    [at({ limitText: "You've hit your limit · resets 3pm (UTC)" }), [0, 2.9], [3.1, 30]],
    [at({}, full), [0, 1.9], [2.1]],
    [at({}), [0, 4.9], [5.1]],
    [at({}, { work: { ...free.work, error: 'offline' } }), [4.9], [5.1]],
    [at({}, free), [0], [0.1]],
    [at({ apiProvider: 'x' }, full), [0], [0.1]],
    [at({ account: 'other' }, { ...full, other: free.work }), [0], [0.1]],
    [at({ state: 'needs-you' }, full), [], [0]],
  ];
  for (const [n, [limited, held, free]] of cases.entries()) {
    for (const h of held) assert.strictEqual(limited(h), true, `${n} held after ${h} h`);
    for (const h of free) assert.strictEqual(limited(h), false, `${n} free after ${h} h`);
  }
});

test('removing a message that went out says so, and the rest of a job or a failed job can still be removed', async () => {
  clearAll();
  const one = queued('claude-x1', 'one');
  let during;
  await schedule.runOnce(idle, async () => { during = schedule.remove(one.id); return { ok: true }; }, exists);
  const late = { ok: false, error: 'already sent' };
  assert.deepStrictEqual([during, schedule.remove(one.id)], [late, late]);
  one.state = 'done';
  assert.deepStrictEqual([schedule.remove(one.id), schedule.remove('pruned')], [late, late]);

  const many = schedule.add('claude-x2', Date.now() - 1000, ['a', 'b'], { whenFree: true }).job;
  await schedule.runOnce(idle, record, exists);
  assert.deepStrictEqual([many.state, schedule.remove(many.id)], ['running', { ok: true }]);
  assert.deepStrictEqual(schedule.remove(many.id), { ok: true }, 'asked again after a lost answer');

  const failed = queued('claude-x3', 'f'), resume = resumeJob('claude-x3', Date.now() + 3600e3);
  failed.state = 'failed';
  for (const j of [failed, resume, resume]) assert.deepStrictEqual(schedule.remove(j.id), { ok: true });
  assert.ok(!schedule.all().includes(failed));

  const taken = queued('claude-x4', 'send now');
  assert.ok(schedule.take(taken.id).ok);
  assert.deepStrictEqual(schedule.remove(taken.id), late);
});
