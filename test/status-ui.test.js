const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'public');
const src = fs.readFileSync(path.join(pub, 'f-status.js'), 'utf8');
const app = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const line = name => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

const NOW = 1e12;
const boot = ({ phone = false, roots = [], plan = null, pill = null } = {}) => {
  const ctx = {
    FEAT: { plan2: { planOf: () => plan } },
    S: { wip: { roots } },
    IS_PHONE: phone,
    Date: { now: () => NOW },
    pillKey: () => pill,
    displayState: cl => cl.state === 'needs-you' ? (cl.unseen === false ? 'idle' : 'done') : cl.state,
    seenFinished: cl => cl.state === 'needs-you' && cl.unseen === false,
    PILLS: { working: ['working', '●', 'Working'], done: ['done', '✓', 'Done'], perm: ['perm', '!', 'Needs permission'], stopped: ['stopped', '■', 'Stopped'] },
    ago: ts => Math.round((NOW - ts) / 60000) + 'm',
  };
  vm.runInNewContext(`${line('plural')}\n${src}`, ctx);
  return ctx.FEAT.status;
};

const root = more => ({ changed: 0, remote: true, unpushed: 0, live: ['claude-a'], ...more });
const git = (roots, short = false) => boot().gitItem(roots, short)?.text ?? null;
const task = plan => { const t = boot().taskItem(plan); return t && `${t.lead}${t.id} ${t.title}`; };

test('uncommitted files come first, summed over the repos', () => {
  assert.strictEqual(git([root({ changed: 1, unpushed: 4 })]), '1 uncommitted file');
  assert.strictEqual(git([root({ changed: 2 }), root({ changed: 1 })]), '3 uncommitted files');
  assert.strictEqual(git([root({ changed: 3 })], true), '3 uncommitted');
});

test('commits not pushed sum the numbers that are known', () => {
  assert.strictEqual(git([root({ unpushed: 1 })]), '1 commit not pushed');
  assert.strictEqual(git([root({ unpushed: 2 }), root({ unpushed: null }), root({ unpushed: 3 })]), '5 commits not pushed');
  assert.strictEqual(git([root({ unpushed: 2 })], true), '2 not pushed');
});

test('All pushed needs every repo to be known and clean', () => {
  assert.strictEqual(git([root(), root()]), 'All pushed');
  assert.strictEqual(git([root()], true), 'All pushed');
  assert.strictEqual(git([root(), root({ unpushed: null })]), null);
  assert.strictEqual(git([root(), root({ remote: false, unpushed: null })]), null);
  assert.strictEqual(git([]), null);
});

test('the plan task is the one being done, else the next one', () => {
  const now = { id: 'T3', title: 'Checkout form', status: 'doing' };
  const next = { id: 'T4', title: 'Payment errors', status: 'todo' };
  assert.strictEqual(task({ now, next }), 'T3 Checkout form');
  assert.strictEqual(task({ now: null, next }), 'Next: T4 Payment errors');
  assert.strictEqual(task({ now: { ...now, status: 'failed' }, next }), 'Next: T4 Payment errors');
  assert.strictEqual(task({ now: null, next: null }), null);
  assert.strictEqual(task({ now, next, finished: true }), null);
  assert.strictEqual(task(null), null);
});

test('the model takes only the repos of this chat and carries the state with its time', () => {
  const plan = { now: null, next: { id: 'T4', title: 'Payment errors' } };
  const m = boot({ pill: 'working', plan, roots: [root({ changed: 2 }), root({ changed: 5, live: ['claude-b'] })] })
    .model('claude-a', { state: 'working', since: NOW - 240000 });
  assert.deepStrictEqual({ ...m.state }, { css: 'working', word: 'Working', age: '4m' });
  assert.strictEqual(m.task.id, 'T4');
  assert.strictEqual(m.git.text, '2 uncommitted files');
});

test('the phone has the short git form and no task', () => {
  const m = boot({ phone: true, pill: 'working', plan: { next: { id: 'T4', title: 'x' } }, roots: [root({ unpushed: 2 })] })
    .model('claude-a', { state: 'working', since: NOW - 30000 });
  assert.strictEqual(m.task, null);
  assert.strictEqual(m.git.text, '2 not pushed');
  assert.strictEqual(m.state.age, '');
});

test('a finished chat that was already opened still says Done', () => {
  const m = boot().model('claude-a', { state: 'needs-you', unseen: false, doneAt: NOW - 720000 });
  assert.deepStrictEqual({ ...m.state }, { css: 'done', word: 'Done', age: '12m' });
  assert.strictEqual(m.other, null);
  assert.strictEqual(boot().model('claude-a', { state: 'needs-you', unseen: false, interrupted: true, since: NOW }).state.word, 'Stopped');
});

test('an idle chat has no state word and other states keep their chip', () => {
  assert.strictEqual(boot().model('claude-a', { state: 'idle' }).other, null);
  assert.strictEqual(boot().model('claude-a', { state: 'ended' }).other, 'ended');
});
