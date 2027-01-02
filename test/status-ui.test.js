const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SHARED_CHAT = require('../public/shared-chat.js');
const { signalOf, rollupOf } = SHARED_CHAT;

const pub = path.join(__dirname, '..', 'public');
const src = ['f-signal.js', 'f-status.js'].map(f => fs.readFileSync(path.join(pub, f), 'utf8')).join('\n');
const app = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
const line = name => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const words = app.slice(app.indexOf('const STATUS_WORDS'), app.indexOf('// which Claude on a project'));
const { KEYS } = require('../lib/chatstatus');

const NOW = 1e12;
const helpers = () => {
  const ctx = { Date: { now: () => NOW }, signalOf };
  vm.runInNewContext(`${line('plural')}\n${words}\nObject.assign(this, { STATUS_WORDS, STATE_CSS, statusWord, statusTitle, needsYou });`, ctx);
  return ctx;
};
const chat = (key, more, cl) => ({ state: 'needs-you', ...cl, status: { key, agents: 0, commands: 0, queued: 0, quietSince: null, ...more } });
const boot = ({ phone = false, roots = [], plan = null, posts = [] } = {}) => {
  const ctx = {
    FEAT: { plan2: { planOf: () => plan } },
    S: { wip: { roots } },
    IS_PHONE: phone,
    Date: { now: () => NOW },
    SHARED_CHAT, signalOf, document: { addEventListener() {} }, setTimeout: () => 1, clearTimeout() {},
    isPhone: () => phone, fadeIn() {}, ico: name => name, api: async (path, body) => posts.push([path, body.session]), toast() {},
    h: (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter(Boolean) }),
  };
  vm.runInNewContext(`${line('plural')}\n${words}\n${src}`, ctx);
  return ctx.FEAT.status;
};
const find = (el, cls) => !el?.attrs ? null : el.attrs.class?.split(' ').includes(cls) ? el : el.kids.map(k => find(k, cls)).find(Boolean) || null;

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
    .model('claude-a', chat('working', { since: NOW - 240000 }, { state: 'working' }));
  assert.deepStrictEqual([...m.state], ['working', 'Working', true, NOW - 240000, false]);
  assert.strictEqual(m.task.id, 'T4');
  assert.strictEqual(m.git.text, '2 uncommitted files');
});

test('the phone has the short git form and no task', () => {
  const m = boot({ phone: true, plan: { next: { id: 'T4', title: 'x' } }, roots: [root({ unpushed: 2 })] })
    .model('claude-a', chat('working', { since: NOW - 30000 }, { state: 'working' }));
  assert.strictEqual(m.task, null);
  assert.strictEqual(m.git.text, '2 not pushed');
});

test('the title bar says the state with its words and time, and a quiet chat only when it ended', () => {
  const pill = (key, more, cl) => find(boot().titleLine('claude-a', chat(key, more, cl)), 'sgp');
  const working = pill('working', { since: NOW - 240000 });
  assert.deepStrictEqual([find(working, 'sgw').kids[0], find(working, 'sgt').attrs['data-fmt'], !!find(working, 'rwk')], ['Working', 'going', true]);
  assert.strictEqual(find(pill('limit', { since: 1 }, { limitText: 'Usage limit reached. Resets at 15:00.' }), 'sgt').kids[0], 'resets 15:00');
  const rest = pill('idle', {}, { lastMessage: 'x', doneAt: 5 });
  assert.deepStrictEqual([rest.attrs.class, rest.kids[0].attrs['data-since'], rest.kids[0].attrs['data-fmt']], ['sgp quiet', 5, 'ago']);
  assert.strictEqual(boot().titleLine('claude-a', chat('idle')), null);
});

test('No reply needed stands beside an open question only, and the phone has it in the sheet', () => {
  const posts = [], open = chat('idle', { asks: 'Push it?', open: 'question' });
  const x = find(boot({ posts }).titleLine('claude-a', open), 'sgx');
  assert.strictEqual(x.attrs['aria-label'], 'No reply needed');
  x.attrs.onclick();
  assert.deepStrictEqual(posts, [['claude-handled', 'claude-a']]);
  assert.strictEqual(find(boot({ phone: true }).titleLine('claude-a', open), 'sgx'), null);
  assert.strictEqual(find(boot().titleLine('claude-a', chat('done', { asks: 'Push it?' })), 'sgx'), null);
});

test('every status key of the server has a full word, a short word and a state class', () => {
  const { STATUS_WORDS, STATE_CSS, statusWord } = helpers();
  assert.deepStrictEqual(Object.keys(STATUS_WORDS).sort(), [...KEYS].sort());
  assert.deepStrictEqual(Object.keys(STATE_CSS).sort(), [...KEYS].sort());
  for (const key of KEYS) for (const short of [false, true]) assert.ok(statusWord(chat(key, { agents: 1, commands: 1 }), short), key);
});

test('a session without a status is unknown', () => {
  const { statusWord, statusTitle } = helpers();
  for (const cl of [undefined, null, { state: 'working' }]) {
    assert.strictEqual(statusWord(cl), 'No signal yet');
    assert.strictEqual(statusTitle(cl), 'No signal yet');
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

test('a quiet working chat says since when, in the title bar too', () => {
  const line = boot().titleLine('claude-a', chat('working', { quietSince: NOW - 12 * 60000, since: NOW - 840000 }));
  assert.deepStrictEqual([find(line, 'sgw').kids[0], find(line, 'sgt').attrs['data-since']], ['Quiet', NOW - 12 * 60000]);
});

test('background work does not count as needing the user, in the title and on the app icon', () => {
  const { needsYou } = helpers();
  const sessions = ['permission', 'question', 'error', 'done', 'limit', 'agents', 'command', 'waiting', 'idle'].map(key => ({ claude: chat(key) }));
  sessions.push({ claude: null });
  const calls = [];
  const ctx = { S: { runtime: { sessions } }, needsYou, rollupOf, document: {}, navigator: { setAppBadge: async n => calls.push(n), clearAppBadge: async () => calls.push('clear') } };
  const showNeed = app.match(/^function showNeed[\s\S]*?^}$/m)[0];
  vm.runInNewContext(`${line('needCount')}\n${line('titleOf')}\n${showNeed}\nshowNeed(needCount()); showNeed(0);`, ctx);
  assert.deepStrictEqual(calls, [3, 'clear']);
  assert.strictEqual(ctx.document.title, '• Beast Code');
  vm.runInNewContext(`${line('needCount')}\n${line('titleOf')}\n${showNeed}\nshowNeed(needCount());`, { ...ctx, navigator: {} });
  assert.strictEqual(ctx.document.title, '(3) Beast Code');
  const quiet = { ...ctx, S: { runtime: { sessions: [{ claude: chat('working') }, { claude: null }] } } };
  vm.runInNewContext(`${line('needCount')}\n${line('titleOf')}\n${showNeed}\nshowNeed(needCount());`, quiet);
  assert.strictEqual(quiet.document.title, 'Beast Code');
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
