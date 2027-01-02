const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'public');
const src = fs.readFileSync(path.join(pub, 'f-status.js'), 'utf8');
const app = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const line = name => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const words = app.slice(app.indexOf('const STATUS_WORDS'), app.indexOf('// which Claude on a project'));
const { KEYS } = require('../lib/chatstatus');

const NOW = 1e12;
const helpers = () => {
  const ctx = { Date: { now: () => NOW } };
  vm.runInNewContext(`${line('plural')}\n${words}\nObject.assign(this, { STATUS_WORDS, STATE_CSS, PILLS, statusWord, statusTitle, quietText, needsYou });`, ctx);
  return ctx;
};
const chat = (key, more, cl) => ({ state: 'needs-you', ...cl, status: { key, agents: 0, commands: 0, queued: 0, quietSince: null, ...more } });
const boot = ({ phone = false, roots = [], plan = null } = {}) => {
  const ctx = {
    FEAT: { plan2: { planOf: () => plan } },
    S: { wip: { roots } },
    IS_PHONE: phone,
    Date: { now: () => NOW },
    ago: ts => Math.round((NOW - ts) / 60000) + 'm',
  };
  vm.runInNewContext(`${line('plural')}\n${words}\n${src}`, ctx);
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
  const m = boot({ plan, roots: [root({ changed: 2 }), root({ changed: 5, live: ['claude-b'] })] })
    .model('claude-a', chat('working', {}, { state: 'working', since: NOW - 240000 }));
  assert.deepStrictEqual({ ...m.state }, { css: 'working', word: 'Working', age: '4m', quiet: '' });
  assert.strictEqual(m.task.id, 'T4');
  assert.strictEqual(m.git.text, '2 uncommitted files');
});

test('the phone has the short git form and no task', () => {
  const m = boot({ phone: true, plan: { next: { id: 'T4', title: 'x' } }, roots: [root({ unpushed: 2 })] })
    .model('claude-a', chat('working', {}, { state: 'working', since: NOW - 30000 }));
  assert.strictEqual(m.task, null);
  assert.strictEqual(m.git.text, '2 not pushed');
  assert.strictEqual(m.state.age, '');
});

test('a finished chat that was already opened still says Done', () => {
  const m = boot().model('claude-a', chat('idle', {}, { unseen: false, doneAt: NOW - 720000 }));
  assert.deepStrictEqual({ ...m.state }, { css: 'done', word: 'Done', age: '12m', quiet: '' });
  assert.strictEqual(m.other, null);
  assert.strictEqual(boot().model('claude-a', chat('idle', {}, { unseen: false, interrupted: true, since: NOW })).state.word, 'Stopped');
});

test('an idle chat has no state word and other states keep their chip', () => {
  assert.strictEqual(boot().model('claude-a', chat('idle', {}, { state: 'idle' })).other, null);
  assert.strictEqual(boot().model('claude-a', chat('ended', {}, { state: 'ended' })).other, 'ended');
});

test('every status key of the server has a full word, a short word and a state class', () => {
  const { STATUS_WORDS, STATE_CSS, statusWord } = helpers();
  assert.deepStrictEqual(Object.keys(STATUS_WORDS).sort(), [...KEYS].sort());
  assert.deepStrictEqual(Object.keys(STATE_CSS).sort(), [...KEYS].sort());
  for (const key of KEYS) for (const short of [false, true]) assert.ok(statusWord(chat(key, { agents: 1, commands: 1 }), short), key);
});

test('a session without a status is unknown', () => {
  const { statusWord, statusTitle, quietText } = helpers();
  for (const cl of [undefined, null, { state: 'working' }]) {
    assert.strictEqual(statusWord(cl), 'No signal yet');
    assert.strictEqual(statusTitle(cl), 'No signal yet');
    assert.strictEqual(quietText(cl), '');
  }
});

test('agents and commands are singular or plural, and queued messages are still named', () => {
  const { statusWord, statusTitle } = helpers();
  assert.strictEqual(statusWord(chat('agents', { agents: 1 })), '1 agent working');
  assert.strictEqual(statusWord(chat('agents', { agents: 2 })), '2 agents working');
  assert.strictEqual(statusWord(chat('agents', { agents: 2 }), true), '2 agents');
  assert.strictEqual(statusWord(chat('command', { commands: 1 })), 'Command running');
  assert.strictEqual(statusWord(chat('command', { commands: 1 }), true), 'Command');
  assert.strictEqual(statusWord(chat('command', { commands: 2 })), '2 commands running');
  assert.strictEqual(statusTitle(chat('agents', { agents: 2, commands: 1, queued: 1 })), '2 agents working · Command running · 1 queued');
  assert.strictEqual(statusTitle(chat('waiting', { queued: 2 })), '2 queued');
  assert.strictEqual(statusWord(chat('waiting', { queued: 2 })), 'Queued');
  assert.strictEqual(statusTitle(chat('waiting')), 'Waiting');
  assert.strictEqual(statusTitle(chat('done', { queued: 1 })), 'Done');
});

test('a quiet working chat says for how long, in the title bar too', () => {
  const cl = chat('working', { quietSince: NOW - 12 * 60000 }, { state: 'working', since: NOW - 840000 });
  assert.strictEqual(helpers().quietText(cl), 'Quiet for 12 min');
  assert.strictEqual(boot().model('claude-a', cl).state.quiet, 'Quiet for 12 min');
});

test('background work does not count as needing the user, in the title and on the app icon', () => {
  const { needsYou } = helpers();
  const sessions = ['permission', 'question', 'done', 'agents', 'command', 'waiting'].map(key => ({ claude: chat(key, {}, { needsYou: true }) }));
  sessions.push({ claude: chat('idle', {}, { needsYou: false }) }, { claude: null });
  const calls = [];
  const ctx = { S: { runtime: { sessions } }, needsYou, document: {}, navigator: { setAppBadge: async n => calls.push(n), clearAppBadge: async () => calls.push('clear') } };
  const showNeed = app.match(/^function showNeed[\s\S]*?^}$/m)[0];
  vm.runInNewContext(`${line('needCount')}\n${line('titleOf')}\n${showNeed}\nshowNeed(needCount()); showNeed(0);`, ctx);
  assert.deepStrictEqual(calls, [3, 'clear']);
  assert.strictEqual(ctx.document.title, 'Beast Code');
  vm.runInNewContext(`${line('needCount')}\n${line('titleOf')}\n${showNeed}\nshowNeed(needCount());`, { ...ctx, navigator: {} });
  assert.strictEqual(ctx.document.title, '(3) Beast Code');
});

test('a card that waits needs the user whatever the chat does', () => {
  const { needsYou, statusTitle } = helpers();
  for (const key of ['working', 'agents', 'command', 'waiting', 'idle']) assert.strictEqual(needsYou(chat(key, { needs: true })), true, key);
  assert.strictEqual(needsYou(chat('working', { needs: false })), false);
  assert.strictEqual(statusTitle(chat('working', { needs: true })), 'Needs you · Working');
  assert.strictEqual(statusTitle(chat('permission', { needs: true })), helpers().statusWord(chat('permission')));
});

test('no view keeps its own status words', () => {
  const own = ['f-bots.js', 'f-bot-settings.js', 'f-setup.js'];
  for (const file of fs.readdirSync(pub).filter(f => f.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(pub, file), 'utf8');
    if (own.includes(file)) continue;
    assert.doesNotMatch(code, /\bSTATE_LABEL\b/, file);
    if (file !== 'app.js') assert.doesNotMatch(code, /['"](Needs permission|Needs answer|Needs input|Usage limit)['"]/, file);
  }
});
