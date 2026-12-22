'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const accesses = require('../lib/accesses');
const { createBotAccess, loginCard } = require('../lib/bot-access');

const CHAT = 'claude-chat-261210-0700', CALL = 'claude-spec-writer-261210-0900', OWN = 'claude-spec-writer';
const VALUE = 'value-example-5d7e';
const LOGIN = { bot: 'writer', site: 'example.com', user: 'EXAMPLE_COM_USER', password: 'EXAMPLE_COM_PASSWORD' };

const until = async f => {
  for (const end = Date.now() + 3000; !f() && Date.now() < end;) await new Promise(r => setTimeout(r, 5));
  assert.ok(f(), 'condition not reached');
};

function setup(t, over = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-bot-access-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const raised = [], sent = [], restarted = [], open = [];
  const x = { run: { runId: CALL, verified: true, caller: CHAT, callerCwd: '/work/shop' }, provider: 'claude', idle: [true], started: false, restart: { ok: true }, send: { ok: true } };
  const bots = { [CALL]: 'writer', [OWN]: 'writer' };
  const records = { [CALL]: { specialist: 'writer' }, [OWN]: { specialist: 'writer' }, [CHAT]: {}, 'claude-spec-odd': { specialist: 'writer' } };
  const access = createBotAccess({
    store: {
      specialistOfTmux: n => bots[n] || null,
      threadOfTmux: n => n === OWN ? 'writer' : null,
      botOfThread: n => n === OWN ? 'writer' : null,
      getRun: n => n === CALL ? x.run : null,
      get: () => ({ name: 'writer', dir, provider: x.provider }),
    },
    training: { accessList: () => ({ accesses: accesses.list(dir) }), setAccess: async (bot, body) => ({ access: accesses.set(dir, body) }) },
    claudeGet: n => records[n],
    raise: p => raised.push(p),
    hasOpenCard: session => open.includes(session),
    openChat: async () => ({ started: x.started, thread: { tmux: OWN } }),
    isIdle: async () => x.idle.length > 1 ? x.idle.shift() : x.idle[0],
    restart: async n => { restarted.push(n); return x.restart; },
    send: async (n, text) => { sent.push([n, text]); return x.send; },
    pollMs: 5,
    waitMs: 40,
    ...over,
  });
  const settle = async (p, answered) => { const r = await answered; if (r.body.ok) access.settled(p); return r; };
  return { access, dir, raised, sent, restarted, open, x, save: (p, values) => settle(p, access.save(p, values)), loggedIn: p => settle(p, access.loggedIn(p)) };
}

test('a bot called from a chat asks for a key on a card in that chat, its own chat asks in its own chat', t => {
  const s = setup(t);
  assert.deepEqual(s.access.ask(CALL, '/bots/writer', 'API_KEY', 'for the list'), { status: 200, body: { ok: true, bot: 'writer', name: 'API_KEY' } });
  assert.equal(s.access.ask(OWN, '/bots/writer', 'API_KEY', null).status, 200);
  assert.deepEqual(s.raised, [
    { session: CHAT, cwd: '/work/shop', kind: 'credential', access: { bot: 'writer', name: 'API_KEY' }, text: 'writer needs API_KEY: for the list' },
    { session: OWN, cwd: '/bots/writer', kind: 'credential', access: { bot: 'writer', name: 'API_KEY' }, text: 'writer needs API_KEY' },
  ]);
});

test('a call without a known chat, a bad name, another provider and an unknown bot session get no card', t => {
  const s = setup(t);
  assert.match(s.access.ask(CALL, '/x', 'lower_case', null).body.error, /capital letters/);
  assert.match(s.access.ask(CALL, '/x', 'PATH', null).body.error, /reserved/);
  assert.equal(s.access.ask('claude-spec-odd', '/x', 'API_KEY', null).status, 409);
  for (const run of [null, { ...s.x.run, verified: false }, { ...s.x.run, caller: null }, { ...s.x.run, caller: OWN }]) {
    s.x.run = run;
    const r = s.access.ask(CALL, '/x', 'API_KEY', null);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /nobody is watching this call.*you need API_KEY/);
  }
  s.x.provider = 'openai';
  assert.match(s.access.ask(OWN, '/x', 'API_KEY', null).body.error, /only Claude bots/);
  assert.deepEqual(s.raised, []);
  assert.ok(s.access.isBot('claude-spec-odd') && s.access.isBot(CALL) && !s.access.isBot(CHAT));
});

test('a saved credential never shows in the reason of a card', t => {
  const s = setup(t);
  accesses.set(s.dir, { name: 'OLD_KEY', value: VALUE });
  s.access.ask(CALL, '/x', 'API_KEY', `${VALUE} is refused`);
  s.access.chatAnswered(OWN, `login needed: example.com with ${VALUE}`);
  assert.equal(s.raised[0].text, 'writer needs API_KEY: [OLD_KEY] is refused');
  assert.equal(s.raised[1].text, 'writer needs a login: login needed: example.com with [OLD_KEY]');
});

test('a key saved for a call is stored under its name and the calling chat is told to call again, without the value', async t => {
  const s = setup(t);
  const card = { session: CHAT, cwd: '/work/shop', kind: 'credential', access: { bot: 'writer', name: 'API_KEY' } };
  assert.deepEqual(await s.save(card, { API_KEY: VALUE }), { status: 200, body: { ok: true } });
  assert.equal(accesses.read(s.dir).API_KEY.value, VALUE);
  assert.deepEqual(s.sent, [[CHAT, "API_KEY is saved in the writer bot's credentials. Call the writer bot again with the same task."]]);
  assert.deepEqual(s.restarted, []);
});

test('changing a key keeps its note', async t => {
  const s = setup(t);
  accesses.set(s.dir, { name: 'API_KEY', value: 'old-example', note: 'read only' });
  await s.save({ session: CHAT, kind: 'credential', access: { bot: 'writer', name: 'API_KEY' } }, { API_KEY: VALUE });
  assert.deepEqual([accesses.read(s.dir).API_KEY.value, accesses.read(s.dir).API_KEY.note], [VALUE, 'read only']);
});

test('a login is saved as two named credentials', async t => {
  const s = setup(t);
  await s.save({ session: CHAT, kind: 'login', login: LOGIN }, { EXAMPLE_COM_USER: 'me@example.com', EXAMPLE_COM_PASSWORD: VALUE });
  assert.deepEqual(accesses.list(s.dir).map(a => [a.name, a.note]), [['EXAMPLE_COM_PASSWORD', 'example.com password'], ['EXAMPLE_COM_USER', 'example.com login']]);
  assert.ok(!s.sent[0][1].includes(VALUE) && s.sent[0][1].includes('EXAMPLE_COM_PASSWORD'));
});

test('only the names on the card can be saved, each with a value', async t => {
  const s = setup(t);
  const key = { session: CHAT, kind: 'credential', access: { bot: 'writer', name: 'API_KEY' } };
  for (const values of [undefined, null, [], {}, { API_KEY: '' }, { API_KEY: 5 }, { OTHER: VALUE }, { API_KEY: VALUE, OTHER: VALUE }]) assert.equal((await s.save(key, values)).status, 400, JSON.stringify(values));
  for (const values of [{ EXAMPLE_COM_USER: 'me' }, { EXAMPLE_COM_USER: 'me', OTHER: VALUE }]) assert.equal((await s.save({ session: CHAT, kind: 'login', login: LOGIN }, values)).status, 400);
  assert.equal((await s.save({ session: CHAT, kind: 'login', login: { bot: 'writer', site: null } }, {})).status, 400);
  assert.equal((await s.save({ session: CHAT, kind: 'tool', text: 'x' }, { API_KEY: VALUE })).status, 400);
  assert.deepEqual([accesses.list(s.dir), s.sent], [[], []]);
});

test('the own chat of a bot is restarted when its turn is over and then goes on', async t => {
  const s = setup(t);
  s.x.idle = [false, false, true];
  await s.save({ session: OWN, kind: 'credential', access: { bot: 'writer', name: 'API_KEY' } }, { API_KEY: VALUE });
  assert.deepEqual(s.restarted, []);
  await until(() => s.sent.length);
  assert.deepEqual([s.restarted, s.sent], [[OWN], [[OWN, "API_KEY is saved in the writer bot's credentials. Go on with the task."]]]);
});

test('an own chat that had ended is opened again and needs no restart', async t => {
  const s = setup(t);
  s.x.started = true;
  await s.save({ session: OWN, kind: 'credential', access: { bot: 'writer', name: 'API_KEY' } }, { API_KEY: VALUE });
  await until(() => s.sent.length);
  assert.deepEqual(s.restarted, []);
});

test('when the chat cannot be told, a report says what is saved and what to do', async t => {
  const s = setup(t);
  const key = { session: OWN, cwd: '/bots/writer', kind: 'credential', access: { bot: 'writer', name: 'API_KEY' } };
  s.x.idle = [false];
  await s.save(key, { API_KEY: VALUE });
  await until(() => s.raised.length === 1);
  s.x.idle = [true]; s.x.restart = { ok: false, error: 'claude did not start' };
  await s.save(key, { API_KEY: VALUE });
  await until(() => s.raised.length === 2);
  s.x.send = { ok: false, error: 'the chat is gone' };
  await s.save({ ...key, session: CHAT }, { API_KEY: VALUE });
  await until(() => s.raised.length === 3);
  assert.deepEqual(s.raised.map(r => r.text), [
    "API_KEY is saved in the writer bot's credentials. The chat could not be told: the chat was busy for too long. Tell it yourself after restarting it.",
    "API_KEY is saved in the writer bot's credentials. The chat could not be told: claude did not start. Tell it yourself after restarting it.",
    "API_KEY is saved in the writer bot's credentials. The chat could not be told: the chat is gone. Tell it yourself.",
  ]);
  assert.ok(s.raised.every(r => r.kind === 'other' && !r.access));
});

test('with two cards open the chat is told once, after the last one is answered or closed', async t => {
  const s = setup(t);
  const key = name => ({ session: CHAT, kind: 'credential', access: { bot: 'writer', name } });
  s.open.push(CHAT);
  await s.save(key('API_USER'), { API_USER: 'me' });
  await s.save(key('API_TOKEN'), { API_TOKEN: VALUE });
  assert.deepEqual(s.sent, []);
  s.open.pop();
  s.access.settled(key('OTHER_KEY'));
  s.access.settled(key('OTHER_KEY'));
  assert.deepEqual(s.sent, [[CHAT, "API_USER is saved in the writer bot's credentials. API_TOKEN is saved in the writer bot's credentials. Call the writer bot again with the same task."]]);
});

test('a card closed without an answer sends nothing', t => {
  const s = setup(t);
  s.access.settled({ session: CHAT, kind: 'credential', access: { bot: 'writer', name: 'API_KEY' } });
  s.access.settled({ session: CHAT, kind: 'tool', text: 'x' });
  assert.deepEqual(s.sent, []);
});

test('a second key asked for before the turn of the own chat ends is waited for', async t => {
  const s = setup(t);
  const key = name => ({ session: OWN, kind: 'credential', access: { bot: 'writer', name } });
  s.x.idle = [false, false, true];
  await s.save(key('API_USER'), { API_USER: 'me' });
  s.open.push(OWN);
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual([s.restarted, s.sent], [[], []]);
  s.open.pop();
  await s.save(key('API_TOKEN'), { API_TOKEN: VALUE });
  await until(() => s.sent.length);
  assert.deepEqual([s.restarted.length, s.sent.length, /API_USER.*API_TOKEN.*Go on/.test(s.sent[0][1])], [1, 1, true]);
});

test('a login done by hand sends the chat on without a restart', async t => {
  const s = setup(t);
  assert.equal((await s.loggedIn({ session: CHAT, kind: 'login', login: LOGIN })).status, 200);
  assert.equal((await s.loggedIn({ session: OWN, kind: 'login', login: { bot: 'writer', site: null } })).status, 200);
  await until(() => s.sent.length === 2);
  assert.deepEqual(s.sent, [[CHAT, 'I logged in to example.com in the bot browser. Call the writer bot again with the same task.'], [OWN, 'I logged in in the bot browser. Go on with the task.']]);
  assert.deepEqual(s.restarted, []);
  assert.equal((await s.loggedIn({ session: CHAT, kind: 'credential', access: { bot: 'writer', name: 'A_KEY' } })).status, 400);
});

test("a bot's own chat that ends with login needed gets the card, other chats and answers do not", t => {
  const s = setup(t);
  s.access.chatAnswered(OWN, 'Login needed: https://example.com/board\nI could not read it.');
  s.access.chatAnswered(CHAT, 'login needed: example.com');
  s.access.chatAnswered(OWN, 'All good, no login needed');
  s.access.chatAnswered(OWN, null);
  assert.deepEqual(s.raised.map(r => [r.session, r.kind, r.login]), [[OWN, 'login', LOGIN]]);
});

test('credential names of a login are always allowed ones', () => {
  for (const [host, user] of [['1password.com', 'SITE_1PASSWORD_COM_USER'], ['git.example.com', 'SITE_GIT_EXAMPLE_COM_USER'], ['www.example.com', 'EXAMPLE_COM_USER'], [`${'a'.repeat(60)}.example.com`, `${'A'.repeat(50)}_USER`]]) {
    const { login } = loginCard('writer', 'login needed: ' + host);
    assert.equal(login.user, user);
    assert.equal(accesses.nameError(login.user) || accesses.nameError(login.password), null);
  }
  assert.deepEqual(loginCard('writer', 'login needed for the admin page').login, { bot: 'writer', site: null });
  assert.equal(loginCard('writer', 'fine'), null);
});
