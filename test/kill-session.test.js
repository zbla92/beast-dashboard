const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-kill-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
const bin = path.join(tmp, 'bin'), alive = path.join(tmp, 'alive');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'tmux'), `#!/bin/sh
case "$1" in
  has-session) [ "$3" = "=claude-stuck" ] || [ -e '${alive}' ] ;;
  kill-session) [ "$3" = "=claude-app:" ] && rm -f '${alive}' ;;
esac
`, { mode: 0o755 });
process.env.PATH = bin + path.delimiter + process.env.PATH;
const actions = require('../lib/actions');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('stop reports an error when the session survives the forced kill', async () => {
  const r = await actions.stop('claude-stuck', true);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /still running/);
});

test('stop is ok when the forced kill ends the session', async () => {
  fs.writeFileSync(alive, '');
  assert.deepStrictEqual(await actions.stop('claude-app', true), { ok: true, forced: true });
});

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const cut = (from, to) => appSrc.slice(appSrc.indexOf(from), appSrc.indexOf(to));
const src = cut('function applyState(', 'function reconnect(') + cut('async function killSession(', 'const fmtTok =') + cut('const atRest =', 'const MODEL_OPTS =');
const state = (...names) => ({ projects: [], runtime: { sessions: names.map(name => ({ name })) }, settings: {}, host: {} });
const settle = () => new Promise(r => setImmediate(r));

function boot(...names) {
  const t = { toasts: [], closed: [], calls: [], timers: new Map(), renders: 0, status: { key: 'done' }, yes: true, asked: [], opened: [], cl: {} };
  let id = 0;
  const S = {}, LIVE = { base: state(...names) };
  const ctx = vm.createContext({
    S, LIVE, UI: {}, TERM: { active: names[0] }, IS_PHONE: false, isCodexChat: cl => cl.account === 'codex', modelAlias: id => /opus/.test(id) ? 'opus' : null, document: { hidden: false }, structuredClone, render: () => t.renders++,
    claudeOf: name => S.runtime.sessions.some(s => s.name === name) ? { ...t.cl, status: t.status } : null, isBusy: () => false, sessWho: () => null, confirmBox: async box => { t.asked.push(box.text[0]); return t.yes; },
    statusKey: cl => cl?.status?.key || 'unknown', statusTitle: cl => cl?.status?.key || 'No signal yet', FEAT: { newchat: { typeInto() {} } },
    openTerm: (name, o) => { t.opened.push([name, o.replace, t.shown()]); ctx.TERM.active = name; },
    closeView: name => t.closed.push(name), toast: (msg, kind) => t.toasts.push([msg, kind]),
    api: (route, body) => new Promise((resolve, reject) => t.calls.push({ route, body, resolve, reject })),
    setTimeout: (fn, ms) => { t.timers.set(++id, { fn, ms }); return id; }, clearTimeout: n => t.timers.delete(n),
  });
  vm.runInContext(src, ctx);
  t.update = (...list) => { LIVE.base = state(...list); ctx.applyState(structuredClone(LIVE.base)); };
  t.shown = () => S.runtime.sessions.map(s => s.name).join();
  t.kill = name => ctx.killSession(name);
  t.look = name => { ctx.TERM.active = name; };
  t.here = async (name, answer = { name: 'new' }) => {
    const done = ctx.newChatHere(name);
    await settle();
    const call = t.calls.find(c => c.route === 'chat-new' && !c.answered);
    if (call) { call.answered = true; t.waiting?.(); answer instanceof Error ? call.reject(answer) : call.resolve(answer); }
    await done;
  };
  t.update(...names);
  return t;
}

test('a killed session leaves the list and its view closes before the server answers', async () => {
  const t = boot('a', 'b');
  const before = t.renders;
  await t.kill('a');
  assert.strictEqual(t.shown(), 'b');
  assert.deepStrictEqual(t.closed, ['a']);
  assert.ok(t.renders > before);
  assert.deepStrictEqual([t.calls[0].route, t.calls[0].body.session], ['stop', 'a']);
});

test('state updates during the shutdown do not bring killed sessions back', async () => {
  const t = boot('a', 'b', 'c');
  await t.kill('a');
  await t.kill('b');
  t.update('a', 'b', 'c');
  assert.strictEqual(t.shown(), 'c');
  t.update('b', 'c');
  assert.strictEqual(t.shown(), 'c');
});

test('once the session is gone its name is free again and nothing fails later', async () => {
  const t = boot('a', 'b');
  await t.kill('a');
  t.update('b');
  assert.strictEqual(t.timers.size, 0);
  t.calls[0].reject(new Error('network'));
  await settle();
  assert.deepStrictEqual(t.toasts, []);
  t.update('a', 'b');
  assert.strictEqual(t.shown(), 'a,b');
});

test('a failed kill brings the row back with one error', async () => {
  const t = boot('a', 'b');
  await t.kill('a');
  t.calls[0].reject(Object.assign(new Error('session is still running'), { status: 500, refused: true }));
  await settle();
  assert.strictEqual(t.shown(), 'a,b');
  assert.deepStrictEqual(t.toasts, [['Kill failed: session is still running', 'err']]);
  assert.strictEqual(t.timers.size, 0);
});

test('a kill that meets a restarting dashboard is sent again and does not count as failed', async () => {
  for (const lost of [new TypeError('Failed to fetch'), Object.assign(new Error('Bad Gateway'), { status: 502, refused: false })]) {
    const t = boot('a', 'b');
    await t.kill('a');
    t.calls[0].reject(lost);
    await settle();
    assert.deepStrictEqual([t.toasts, t.shown()], [[], 'b']);
    [...t.timers.values()].find(x => x.ms === 2000).fn();
    assert.deepStrictEqual(t.calls.map(c => [c.route, c.body.session]), [['stop', 'a'], ['stop', 'a']]);
    t.calls[1].resolve({ ok: true, note: 'not running' });
    await settle();
    t.update('b');
    assert.deepStrictEqual([t.toasts, t.shown()], [[], 'b']);
  }
});

test('a kill the dashboard never answers says why, and one it confirmed never shows an error', async () => {
  const wait = t => [...t.timers.values()].find(x => x.ms === 15000).fn();
  const lost = boot('a', 'b');
  await lost.kill('a');
  lost.calls[0].reject(new TypeError('Failed to fetch'));
  await settle();
  wait(lost);
  assert.deepStrictEqual([lost.toasts, lost.shown()], [[['Kill failed: Failed to fetch', 'err']], 'a,b']);
  const done = boot('a', 'b');
  await done.kill('a');
  done.calls[0].resolve({ ok: true });
  await settle();
  wait(done);
  assert.deepStrictEqual(done.toasts, []);
});

test('closing the chat on screen goes back to the page below, on the phone to the list, and another chat stays open', () => {
  const close = (IS_PHONE, name) => {
    const did = [], TERM = { open: true, active: 'a', showList: false };
    const ctx = vm.createContext({ IS_PHONE, TERM, renderTermPanel: () => did.push('render'), closeTermPanel: () => did.push('page'), retop: () => did.push('retop') });
    vm.runInContext(cut('function closeView(', 'const PANE ='), ctx);
    ctx.closeView(name);
    return [TERM.active, TERM.showList, did.join()];
  };
  assert.deepStrictEqual(close(false, 'a'), [null, false, 'page']);
  assert.deepStrictEqual(close(true, 'a'), [null, true, 'render,retop']);
  assert.deepStrictEqual(close(false, 'b'), ['a', false, 'render']);
});

test('a session still alive after 15 s comes back with an error', async () => {
  const t = boot('a', 'b');
  await t.kill('a');
  const [timer] = t.timers.values();
  assert.strictEqual(timer.ms, 15000);
  timer.fn();
  assert.strictEqual(t.shown(), 'a,b');
  assert.strictEqual(t.toasts.length, 1);
  assert.match(t.toasts[0][0], /^Kill failed/);
});

test('New chat here opens an empty chat in the place of one at rest without a question, then closes it', async () => {
  for (const key of ['done', 'idle', 'stopped', 'error']) {
    const t = boot('a', 'b');
    t.status = { key, servers: 0 };
    await t.here('a');
    assert.deepStrictEqual(t.asked, []);
    assert.deepStrictEqual(t.opened, [['new', true, 'a,b']]);
    assert.deepStrictEqual(t.calls.map(c => [c.route, c.body.session]), [['chat-new', undefined], ['stop', 'a']]);
    assert.strictEqual(t.shown(), 'b');
  }
});

test('New chat here keeps the folder, login, model and effort', async () => {
  const sent = async cl => { const t = boot('a'); t.cl = cl; t.status = { key: 'done', servers: 0 }; await t.here('a'); return JSON.parse(JSON.stringify(t.calls[0].body)); };
  assert.deepStrictEqual(await sent({ cwd: '/dev/shop-fix', account: 'company', model: 'claude-opus-5-6', effort: 'low' }), { empty: true, cwd: '/dev/shop-fix', account: 'company', model: 'opus', effort: 'low' });
  assert.deepStrictEqual(await sent({ cwd: '/dev/shop', account: 'codex', model: 'gpt-x', effort: 'ultra' }), { empty: true, cwd: '/dev/shop', account: 'codex', model: 'gpt-x', effort: 'ultra' });
  assert.deepStrictEqual(await sent({ cwd: '/dev/shop', account: 'personal', model: null, effort: null }), { empty: true, cwd: '/dev/shop', account: 'personal' });
});

test('New chat here asks first when the chat still has something to do', async () => {
  for (const status of [{ key: 'working' }, { key: 'agents' }, { key: 'command' }, { key: 'waiting' }, { key: 'question' }, { key: 'permission' }, { key: 'limit' }, { key: 'unknown' }, { key: 'done', servers: 1 }]) {
    const t = boot('a', 'b');
    t.status = status;
    t.yes = false;
    await t.here('a');
    assert.strictEqual(t.asked.length, 1, status.key);
    assert.deepStrictEqual([t.opened, t.calls, t.shown()], [[], [], 'a,b']);
    t.yes = true;
    await t.here('a');
    assert.strictEqual(t.opened.length, 1);
    assert.deepStrictEqual(t.calls.map(c => c.route), ['chat-new', 'stop']);
  }
});

test('New chat here keeps the chat and says why when no new one opens', async () => {
  const t = boot('a', 'b');
  t.status = { key: 'done', servers: 0 };
  await t.here('a', new Error('unknown target'));
  assert.deepStrictEqual([t.opened, t.calls.map(c => c.route), t.shown()], [[], ['chat-new'], 'a,b']);
  assert.deepStrictEqual(t.toasts.at(-1), ['Could not open the chat: unknown target', 'err']);
});

test('New chat here opens one chat on a double click and does not pull you back from another chat', async () => {
  const t = boot('a', 'b');
  t.status = { key: 'done', servers: 0 };
  t.waiting = () => { t.look('b'); t.here('a'); };
  await t.here('a');
  await settle();
  assert.deepStrictEqual([t.opened, t.calls.map(c => c.route), t.shown()], [[], ['chat-new', 'stop'], 'b']);
});
