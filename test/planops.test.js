const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createPlanStore } = require('../lib/plans2');
const { createPlanOps } = require('../lib/planops');

const FIX = path.join(__dirname, 'fixtures', 'plans', 'store');
const ID = 'demo-app/search-v2';

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-planops-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'plans');
  fs.cpSync(FIX, root, { recursive: true });
  const ops = createPlanOps({ store: createPlanStore({ root }), root });
  const answers = () => fs.readFileSync(path.join(root, 'demo-app', 'search-v2', 'events.jsonl'), 'utf8')
    .trim().split('\n').map(l => JSON.parse(l)).filter(e => e.type === 'answer');
  return { root, ops, answers };
}

test('plan-answer refuses bad input with the contract status and writes nothing', async t => {
  const { root, ops, answers } = setup(t);
  const before = answers().length;
  const cases = [
    [null, 404], [[], 404], [{ id: 5, q: 'q1', text: 'x' }, 404], [{ id: 'demo-app/nope', q: 'q1', text: 'x' }, 404],
    [{ id: '../../etc', q: 'q1', text: 'x' }, 404],
    [{ id: 'demo-app/_archive/2026-10-28-onboarding', q: 'q1', text: 'x' }, 400],
    [{ id: ID, q: '1;rm', text: 'x' }, 409], [{ id: ID, q: 'q1234567', text: 'x' }, 409],
    [{ id: ID, q: 'q1', text: 7 }, 400], [{ id: ID, q: 'q1', text: '   ' }, 400],
    [{ id: ID, q: 'q1', text: 'a'.repeat(2001) }, 400], [{ id: ID, q: 'q1', text: 'a\nb' }, 400],
    [{ id: ID, q: 'q99', text: 'x' }, 409], [{ id: ID, q: { toString: 1, valueOf: 1 }, text: 'x' }, 409],
  ];
  for (const [body, status] of cases) {
    const r = await ops.answer(body);
    assert.strictEqual(r.status, status, JSON.stringify(body));
    assert.strictEqual(r.body.ok, false);
    assert.ok(r.body.error);
  }
  assert.strictEqual(answers().length, before);
  fs.rmSync(path.join(root, 'demo-app', '.repo'));
  assert.strictEqual((await ops.answer({ id: ID, q: 'q1', text: 'x' })).status, 409);
});

test('plan-answer records the answer through bin/plan, keeps flag-like text, then refuses a second answer', async t => {
  const { ops, answers } = setup(t);
  const r = await ops.answer({ id: ID, q: 'q1', text: '  --plan=x copy them  ' });
  assert.deepStrictEqual(r, { status: 200, body: { ok: true, id: ID } });
  assert.deepStrictEqual(answers().map(e => [e.q, e.text]).pop(), ['q1', '--plan=x copy them']);
  const again = await ops.answer({ id: ID, q: 'q1', text: 'other' });
  assert.deepStrictEqual(again, { status: 409, body: { ok: false, error: 'no open question q1' } });
});

test('plan-answer runs one at a time and maps the plan exit code', async t => {
  const { ops, answers } = setup(t);
  const [a, b] = await Promise.all([
    ops.answer({ id: ID, q: 'q1', text: 'first' }),
    ops.answer({ id: ID, q: 'q1', text: 'second' }),
  ]);
  assert.strictEqual(a.status, 200);
  assert.strictEqual(b.status, 409);
  assert.match(b.body.error, /^no open question q1$/);
  assert.deepStrictEqual(answers().filter(e => e.q === 'q1').map(e => e.text), ['first']);
});

test('a plan run that cannot start answers 500 and the queue keeps running the next one', async t => {
  const { root, answers } = setup(t);
  const store = createPlanStore({ root });
  const bad = { find: id => ({ ...store.find(id), repo: 'demo\0app' }) };
  const broken = createPlanOps({ store: bad, root });
  const r = await broken.answer({ id: ID, q: 'q1', text: 'x' });
  assert.strictEqual(r.status, 500);
  assert.match(r.body.error, /^plan did not start/);
  bad.find = store.find;
  const ok = await broken.answer({ id: ID, q: 'q1', text: 'after' });
  assert.strictEqual(ok.status, 200);
  assert.deepStrictEqual(answers().map(e => e.text).pop(), 'after');
});

const pf = require('../lib/planfile');

const REL = 'demo-docs/release-notes';
const ARCHIVED = 'demo-app/_archive/2026-10-28-onboarding';

function lifecycle(t) {
  const s = setup(t);
  const store = createPlanStore({ root: s.root });
  const ops = createPlanOps({ store, root: s.root });
  const dir = id => path.join(s.root, id);
  const meta = id => pf.readPlan(dir(id)).doc.meta;
  const events = id => pf.readEvents(dir(id)).events;
  return { ...s, ops, store, dir, meta, events };
}

test('plan-finish, plan-archive and plan-restore refuse bad ids and write nothing', async t => {
  const e = lifecycle(t);
  const snapshot = () => e.store.summaries({ archived: true }).map(p => [p.id, p.status, p.mtime]);
  const before = snapshot();
  for (const op of ['finish', 'archive', 'restore']) {
    for (const body of [null, [], {}, { id: 5 }, { id: 'demo-app/nope' }, { id: '../../etc' }, { id: 'demo-app' }, { id: 'demo-app/_archive/../search-v2' }]) {
      const r = await e.ops[op](body);
      assert.deepStrictEqual(r, { status: 404, body: { ok: false, error: 'no such plan' } }, `${op} ${JSON.stringify(body)}`);
    }
  }
  assert.strictEqual((await e.ops.finish({ id: ARCHIVED })).status, 400);
  assert.strictEqual((await e.ops.archive({ id: ARCHIVED })).status, 400);
  assert.strictEqual((await e.ops.restore({ id: ID })).status, 400);
  assert.deepStrictEqual(snapshot(), before);
  fs.rmSync(path.join(e.root, 'demo-app', '.repo'));
  assert.strictEqual((await e.ops.finish({ id: ID })).status, 409);
  assert.strictEqual((await e.ops.archive({ id: ID })).status, 409);
  assert.strictEqual((await e.ops.restore({ id: ARCHIVED })).status, 409);
});

test('plan-step and plan-complete refuse bad ids and write nothing', async t => {
  const e = lifecycle(t);
  const snapshot = () => e.store.summaries({ archived: true }).map(p => [p.id, p.status, p.mtime]);
  const before = snapshot();
  for (const op of ['step', 'complete']) {
    for (const body of [null, [], {}, { id: 5 }, { id: 'demo-app/nope' }, { id: '../../etc' }, { id: 'demo-app' }, { id: 'demo-app/_archive/../search-v2' }]) {
      assert.deepStrictEqual(await e.ops[op](body), { status: 404, body: { ok: false, error: 'no such plan' } }, `${op} ${JSON.stringify(body)}`);
    }
    assert.strictEqual((await e.ops[op]({ id: ARCHIVED, task: 'T1', done: true })).status, 400);
  }
  assert.deepStrictEqual(snapshot(), before);
  fs.rmSync(path.join(e.root, 'demo-app', '.repo'));
  assert.strictEqual((await e.ops.step({ id: ID, task: 'T1', done: true })).status, 409);
  assert.strictEqual((await e.ops.complete({ id: ID })).status, 409);
});

test('plan-step refuses a task that is not in the plan and a done that is not a boolean', async t => {
  const e = lifecycle(t);
  const n = e.events(REL).length;
  for (const [task, error] of [['T99', 'no task T99'], ['1;rm', 'no task 1;rm'], ['T1234567', 'no task T1234567'], ['--plan=x', 'no task --plan=x'], [5, 'no task'], [undefined, 'no task']]) {
    assert.deepStrictEqual(await e.ops.step({ id: REL, task, done: true }), { status: 409, body: { ok: false, error } }, String(task));
  }
  for (const done of ['true', 1, null, undefined]) {
    assert.deepStrictEqual(await e.ops.step({ id: REL, task: 'T1', done }), { status: 400, body: { ok: false, error: 'done must be true or false' } }, String(done));
  }
  assert.strictEqual(e.events(REL).length, n);
});

const taskOf = (e, id, task) => pf.findTask(pf.readPlan(e.dir(id)).doc, task);

test('plan-step unticks and ticks through bin/plan, reopening and finishing the plan, and answers the same id', async t => {
  const e = lifecycle(t);
  assert.strictEqual(e.meta(REL).status, 'finished');
  assert.deepStrictEqual(await e.ops.step({ id: REL, task: 'T1', done: false }), { status: 200, body: { ok: true, id: REL } });
  assert.strictEqual(taskOf(e, REL, 'T1').status, 'todo');
  assert.strictEqual(taskOf(e, REL, 'T1').gate, null);
  assert.strictEqual(e.meta(REL).status, 'active');
  assert.deepStrictEqual(e.events(REL).slice(-2).map(x => x.type), ['undo', 'reopen']);
  assert.deepStrictEqual(await e.ops.step({ id: REL, task: 'T1', done: false }), { status: 200, body: { ok: true, id: REL } });
  assert.deepStrictEqual(e.events(REL).slice(-2).map(x => x.type), ['undo', 'reopen']);
  assert.deepStrictEqual(await e.ops.step({ id: REL, task: 'T1', done: true }), { status: 200, body: { ok: true, id: REL } });
  assert.strictEqual(taskOf(e, REL, 'T1').status, 'done');
  assert.strictEqual(e.meta(REL).status, 'finished');
});

test('plan-step ticks and unticks an inserted task id with a letter', async t => {
  const e = lifecycle(t);
  const file = path.join(e.dir(REL), 'plan.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^(- \[x\] T1 .*\n)/m, '$1- [ ] T1a Inserted step · Sonnet\n'));
  assert.deepStrictEqual(await e.ops.step({ id: REL, task: 'T1a', done: true }), { status: 200, body: { ok: true, id: REL } });
  assert.strictEqual(taskOf(e, REL, 'T1a').status, 'done');
  assert.deepStrictEqual(await e.ops.step({ id: REL, task: 'T1a', done: false }), { status: 200, body: { ok: true, id: REL } });
  assert.strictEqual(taskOf(e, REL, 'T1a').status, 'todo');
});

test('ticking a task that is already done answers 200, writes nothing and keeps its gate', async t => {
  const e = lifecycle(t);
  const gate = taskOf(e, 'demo-docs/old-cleanup', 'T1').gate;
  assert.ok(gate);
  const n = e.events('demo-docs/old-cleanup').length;
  assert.deepStrictEqual(await e.ops.step({ id: 'demo-docs/old-cleanup', task: 'T1', done: true }), { status: 200, body: { ok: true, id: 'demo-docs/old-cleanup' } });
  assert.deepStrictEqual(taskOf(e, 'demo-docs/old-cleanup', 'T1').gate, gate);
  assert.strictEqual(e.events('demo-docs/old-cleanup').length, n);
});

test('plan-step on a blocked task is a 409 with the reason, and the task stays blocked', async t => {
  const e = lifecycle(t);
  const blocked = pf.readPlan(e.dir(ID)).doc;
  const q = pf.questions(blocked).find(x => x.blocks.length);
  const r = await e.ops.step({ id: ID, task: q.blocks[0], done: true });
  assert.strictEqual(r.status, 409);
  assert.match(r.body.error, /is blocked by q\d+; the user has to answer first$/);
  assert.strictEqual(taskOf(e, ID, q.blocks[0]).status, 'blocked');
});

test('plan-complete finishes and archives in one press and answers the archived id', async t => {
  const e = lifecycle(t);
  const folder = `${pf.iso().slice(0, 10)}-search-v2`;
  assert.deepStrictEqual(await e.ops.complete({ id: ID }), { status: 200, body: { ok: true, id: `demo-app/_archive/${folder}` } });
  assert.strictEqual(e.store.find(ID), null);
  const archived = `demo-app/_archive/${folder}`;
  assert.strictEqual(e.store.find(archived).archived, true);
  assert.deepStrictEqual(e.events(archived).slice(-2).map(x => x.type), ['finish', 'archive']);
  assert.strictEqual(e.events(archived).slice(-2)[0].text, 'marked finished');
});

test('plan-complete on a finished plan adds no second finish event', async t => {
  const e = lifecycle(t);
  const before = e.events(REL).filter(x => x.type === 'finish').length;
  const r = await e.ops.complete({ id: REL });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(e.events(r.body.id).filter(x => x.type === 'finish').length, before);
});

test('plan-complete: when finish is refused nothing is archived; when archive fails the plan stays finished and the error comes back', async t => {
  const e = lifecycle(t);
  const file = path.join(e.dir(REL), 'plan.md');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.replace('- [x] T1', '- [z] T1'));
  const refused = await e.ops.complete({ id: REL });
  assert.strictEqual(refused.status, 409);
  assert.match(refused.body.error, /^plan\.md has errors/);
  assert.ok(fs.existsSync(file));
  fs.writeFileSync(file, text);
  const fake = path.join(e.root, '..', 'fake-plan.js');
  const real = path.join(__dirname, '..', 'bin', 'plan');
  fs.writeFileSync(fake, `const { spawnSync } = require('child_process');
if (process.argv[2] === 'archive') { process.stderr.write('plan: archive went wrong\\n'); process.exit(1); }
const r = spawnSync(process.execPath, [${JSON.stringify(real)}, ...process.argv.slice(2)], { encoding: 'utf8' });
process.exit(r.status);
`);
  const ops = createPlanOps({ store: e.store, root: e.root, bin: fake });
  assert.deepStrictEqual(await ops.complete({ id: ID }), { status: 409, body: { ok: false, error: 'archive went wrong' } });
  assert.strictEqual(e.meta(ID).status, 'finished');
  assert.ok(e.store.find(ID));
});

test('two Complete presses at once: one archives, the other finds no plan', async t => {
  const e = lifecycle(t);
  const [done, late] = await Promise.all([e.ops.complete({ id: ID }), e.ops.complete({ id: ID })]);
  assert.strictEqual(done.status, 200);
  assert.strictEqual(late.status, 404);
  assert.ok(late.body.error);
  assert.strictEqual(e.store.summaries({ archived: true }).filter(p => p.topic === 'search-v2').length, 1);
});

test('plan-finish marks the plan and answers the same id, twice', async t => {
  const e = lifecycle(t);
  assert.deepStrictEqual(await e.ops.finish({ id: ID }), { status: 200, body: { ok: true, id: ID } });
  assert.strictEqual(e.meta(ID).status, 'finished');
  assert.deepStrictEqual(e.events(ID).pop().text, 'marked finished');
  const n = e.events(ID).length;
  assert.deepStrictEqual(await e.ops.finish({ id: ID }), { status: 200, body: { ok: true, id: ID } });
  assert.strictEqual(e.events(ID).length, n);
});

test('plan-archive answers the archived id, plan-restore brings it back under its topic', async t => {
  const e = lifecycle(t);
  const folder = `${pf.iso().slice(0, 10)}-release-notes`;
  const a = await e.ops.archive({ id: REL });
  assert.deepStrictEqual(a, { status: 200, body: { ok: true, id: `demo-docs/_archive/${folder}` } });
  assert.strictEqual(e.store.find(REL), null);
  assert.strictEqual(e.store.find(a.body.id).archived, true);
  const r = await e.ops.restore({ id: a.body.id });
  assert.deepStrictEqual(r, { status: 200, body: { ok: true, id: REL } });
  assert.strictEqual(e.meta(REL).status, 'finished');
  assert.strictEqual(e.events(REL).pop().type, 'restore');
  assert.strictEqual(e.store.find(a.body.id), null);
});

test('plan-restore of an archived folder with another name uses the frontmatter topic for the id', async t => {
  const e = lifecycle(t);
  const r = await e.ops.restore({ id: ARCHIVED });
  assert.deepStrictEqual(r, { status: 200, body: { ok: true, id: 'demo-app/onboarding' } });
  assert.strictEqual(e.meta('demo-app/onboarding').status, 'finished');
});

test('plan-restore answers 409 when the topic is taken, and the error is one clean line', async t => {
  const e = lifecycle(t);
  const a = await e.ops.archive({ id: REL });
  pf.writePlan(e.dir(REL), pf.newPlan({ topic: 'release-notes', title: 'Again', repo: '/srv/demo-docs' }));
  const r = await e.ops.restore({ id: a.body.id });
  assert.deepStrictEqual(r, { status: 409, body: { ok: false, error: 'plan release-notes already exists for /srv/demo-docs' } });
  assert.ok(e.store.find(a.body.id));
});

test('plan-archive refuses a plan with errors and the plan stays', async t => {
  const e = lifecycle(t);
  const file = path.join(e.dir(REL), 'plan.md');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('- [x] T1', '- [z] T1'));
  const r = await e.ops.archive({ id: REL });
  assert.strictEqual(r.status, 409);
  assert.match(r.body.error, /^plan\.md has errors/);
  assert.ok(!r.body.error.includes('\n'));
  assert.ok(fs.existsSync(file));
});

test('a q that cannot become a string is a clean 409', async t => {
  const { ops } = setup(t);
  assert.deepStrictEqual(await ops.answer({ id: ID, q: JSON.parse('{"toString":1,"valueOf":1}'), text: 'x' }), { status: 409, body: { ok: false, error: 'no open question' } });
  assert.deepStrictEqual(await ops.answer({ id: ID, text: 'x' }), { status: 409, body: { ok: false, error: 'no open question' } });
});

const NO_STORE = { status: 403, body: { ok: false, error: 'test copy has no plan store' } };
const REAL_STORE = path.join(os.userInfo().homedir, '.beast', 'plans');

const guardAnswer = env => createPlanOps({ store: { find: () => null }, root: '/nonexistent', env }).finish({ id: 'demo/x' }).then(r => r.status);

test('a test copy only reaches its own BEAST_PLANS_DIR, never the real store', async () => {
  assert.strictEqual(await guardAnswer({}), 404);
  assert.strictEqual(await guardAnswer({ BEAST_PLANS_DIR: '/tmp/x' }), 404);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1' }), 403);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1', HOME: '/tmp/fake-home' }), 403);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1', BEAST_PLANS_DIR: REAL_STORE }), 403);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1', BEAST_PLANS_DIR: REAL_STORE + '/' }), 403);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1', BEAST_PLANS_DIR: path.join(REAL_STORE, 'demo') }), 403);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1', BEAST_PLANS_DIR: path.relative(process.cwd(), REAL_STORE) }), 403);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1', BEAST_PLANS_DIR: REAL_STORE + '-copy' }), 404);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1', BEAST_PLANS_DIR: path.join(os.tmpdir(), 'bd-gate-x', 'plans-store') }), 404);
});

test('a symlink to the real store does not get past the guard', { skip: !fs.existsSync(REAL_STORE) }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-planops-link-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const link = path.join(dir, 'plans');
  fs.symlinkSync(REAL_STORE, link);
  assert.strictEqual(await guardAnswer({ BD_TEST: '1', BEAST_PLANS_DIR: link }), 403);
});

test('the sweep guard follows the same rule as the plan routes', () => {
  const allowed = env => createPlanOps({ store: {}, root: '/nonexistent', env }).allowed();
  assert.strictEqual(allowed({}), true);
  assert.strictEqual(allowed({ BD_TEST: '1' }), false);
  assert.strictEqual(allowed({ BD_TEST: '1', BEAST_PLANS_DIR: REAL_STORE }), false);
  assert.strictEqual(allowed({ BD_TEST: '1', BEAST_PLANS_DIR: path.join(os.tmpdir(), 'bd-gate-x', 'plans-store') }), true);
});

test('archive and keep with expectFinished refuse a plan that has reopened and leave it alone', async t => {
  const e = lifecycle(t);
  for (const op of ['archive', 'keep']) {
    const r = await e.ops[op]({ id: ID, expectFinished: true });
    assert.deepStrictEqual(r, { status: 409, body: { ok: false, error: 'plan is not finished any more' } });
  }
  assert.strictEqual(e.meta(ID).status, 'active');
  assert.strictEqual(e.meta(ID).keep_until, undefined);
  assert.strictEqual((await e.ops.keep({ id: REL, expectFinished: true })).status, 200);
  assert.strictEqual((await e.ops.archive({ id: 'demo-docs/style-guide', expectFinished: true })).status, 200);
});

test('restoring a partial archive gives every open task its old mark back', async t => {
  const e = lifecycle(t);
  const marks = id => pf.tasks(pf.readPlan(e.dir(id)).doc).map(x => x.status);
  const before = marks(ID);
  assert.ok(before.includes('doing'));
  const a = await e.ops.archive({ id: ID });
  assert.ok(marks(a.body.id).includes('skipped'));
  await e.ops.restore({ id: a.body.id });
  assert.deepStrictEqual(marks(ID), before);
});

function chatStub(reply = { status: 200, body: { ok: true, name: 'claude-chat-1' } }) {
  const calls = [];
  return { calls, start: async b => { calls.push(b); return reply; } };
}

test('plan-archive with an outcome: Done and Drop archive, restore undoes them', async t => {
  const e = lifecycle(t);
  const done = await e.ops.archive({ id: 'demo-docs/release-notes', outcome: 'done' });
  assert.strictEqual(done.status, 200);
  assert.ok(done.body.id.startsWith('demo-docs/_archive/'));
  assert.strictEqual(pf.readPlan(e.dir(done.body.id)).doc.meta.outcome, 'done');
  const back = await e.ops.restore({ id: done.body.id });
  assert.deepStrictEqual(back, { status: 200, body: { ok: true, id: 'demo-docs/release-notes' } });
  assert.strictEqual(e.meta('demo-docs/release-notes').outcome, undefined);
  pf.writeClaim(e.root, 'claude-a', 'demo-app', 'search-v2');
  const dropped = await e.ops.archive({ id: ID, outcome: 'dropped' });
  assert.deepStrictEqual(pf.readClaims(e.root), []);
  assert.strictEqual(dropped.status, 200);
  const meta = pf.readPlan(e.dir(dropped.body.id)).doc.meta;
  assert.strictEqual(meta.outcome, 'dropped');
  assert.strictEqual((await e.ops.restore({ id: dropped.body.id })).body.id, ID);
  assert.strictEqual(e.meta(ID).status, 'active');
});

test('plan-archive refuses a bad outcome, a done outcome with open tasks, and a stray successor', async t => {
  const e = lifecycle(t);
  for (const body of [{ outcome: 'nope' }, { outcome: 7 }, { by: 'x' }, { outcome: 'superseded', by: '../x' }, { outcome: 'dropped', by: 'x' }]) {
    const r = await e.ops.archive({ id: ID, ...body });
    assert.ok([400, 409].includes(r.status), JSON.stringify(body));
    assert.strictEqual(r.body.ok, false);
  }
  assert.strictEqual((await e.ops.archive({ id: ID, outcome: 'done' })).status, 409);
  assert.strictEqual(e.meta(ID).status, 'active');
});

test('plan-keep sets keep_until, with the default or the given days, and refuses bad days', async t => {
  const e = lifecycle(t);
  assert.deepStrictEqual(await e.ops.keep({ id: ID }), { status: 200, body: { ok: true, id: ID } });
  const first = Date.parse(e.meta(ID).keep_until);
  assert.ok(first > Date.now() + 6 * 86400000);
  assert.strictEqual((await e.ops.keep({ id: ID, days: 30 })).status, 200);
  assert.ok(Date.parse(e.meta(ID).keep_until) > first + 20 * 86400000);
  for (const days of [0, 400, 1.5, '3']) assert.strictEqual((await e.ops.keep({ id: ID, days })).status, 400, String(days));
  assert.strictEqual((await e.ops.keep({ id: ARCHIVED })).status, 400);
  assert.strictEqual((await e.ops.keep({ id: 'demo-app/nope' })).status, 404);
});

test('plan-continue starts a chat in the plan repo that tells it to continue', async t => {
  const e = lifecycle(t);
  const chat = chatStub();
  const ops = createPlanOps({ store: e.store, startChat: chat.start, root: e.root });
  assert.deepStrictEqual(await ops.resume({ id: ID, account: 'work' }), { status: 200, body: { ok: true, id: ID, session: 'claude-chat-1' } });
  assert.strictEqual(chat.calls.length, 1);
  assert.strictEqual(chat.calls[0].cwd, pf.readPlan(e.dir(ID)).doc.meta.repo);
  assert.strictEqual(chat.calls[0].account, 'work');
  assert.ok(chat.calls[0].text.includes('plan use search-v2'));
  assert.strictEqual((await ops.resume({ id: ARCHIVED })).status, 400);
  assert.strictEqual(chat.calls.length, 1);
  const failing = createPlanOps({ store: e.store, startChat: chatStub({ status: 409, body: { ok: false, error: 'no' } }).start, root: e.root });
  assert.deepStrictEqual(await failing.resume({ id: ID }), { status: 409, body: { ok: false, error: 'no' } });
});

const ENDPOINTS = { answer: { id: ID, q: 'q1', text: 'x' }, finish: { id: ID }, archive: { id: ID }, keep: { id: ID }, resume: { id: ID }, restore: { id: ARCHIVED }, step: { id: ID, task: 'T1', done: false }, complete: { id: ID } };

for (const [op, body] of Object.entries(ENDPOINTS)) {
  test(`plan-${op}: a test copy without its own store gets 403 and nothing is written; with its own store it runs`, async t => {
    const e = lifecycle(t);
    const stateOf = () => e.store.summaries({ archived: true }).map(p => [p.id, p.status, p.mtime]);
    const before = stateOf();
    const refused = createPlanOps({ store: e.store, root: e.root, env: { BD_TEST: '1' } });
    assert.deepStrictEqual(await refused[op](body), NO_STORE);
    assert.deepStrictEqual(await refused[op](null), NO_STORE);
    const real = createPlanOps({ store: e.store, root: e.root, env: { BD_TEST: '1', BEAST_PLANS_DIR: REAL_STORE } });
    assert.deepStrictEqual(await real[op](body), NO_STORE);
    assert.deepStrictEqual(stateOf(), before);
    const own = createPlanOps({ store: e.store, root: e.root, startChat: chatStub().start, env: { BD_TEST: '1', BEAST_PLANS_DIR: e.root } });
    assert.strictEqual((await own[op](body)).status, 200);
  });
}
