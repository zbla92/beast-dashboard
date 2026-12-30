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
  const t = { toasts: [], closed: [], calls: [], timers: new Map(), renders: 0, status: { key: 'done' }, yes: true, held: false, asked: [], opened: [] };
  let id = 0;
  const S = {}, LIVE = { base: state(...names) };
  const ctx = vm.createContext({
    S, LIVE, UI: {}, document: { hidden: false }, structuredClone, render: () => t.renders++,
    claudeOf: name => S.runtime.sessions.some(s => s.name === name) ? { status: t.status } : null, isBusy: () => false, sessWho: () => null, confirmBox: async box => { t.asked.push(box.text[0]); return t.yes; },
    statusKey: cl => cl?.status?.key || 'unknown', statusTitle: cl => cl?.status?.key || 'No signal yet', FEAT: { newchat: { holds: () => t.held } },
    newSessionModal: (view, text, { here }) => t.opened.push([here, t.shown()]),
    closeView: name => t.closed.push(name), toast: (msg, kind) => t.toasts.push([msg, kind]),
    api: (route, body) => new Promise((resolve, reject) => t.calls.push({ route, body, resolve, reject })),
    setTimeout: (fn, ms) => { t.timers.set(++id, { fn, ms }); return id; }, clearTimeout: n => t.timers.delete(n),
  });
  vm.runInContext(src, ctx);
  t.update = (...list) => { LIVE.base = state(...list); ctx.applyState(structuredClone(LIVE.base)); };
  t.shown = () => S.runtime.sessions.map(s => s.name).join();
  t.kill = name => ctx.killSession(name);
  t.here = name => ctx.newChatHere(name);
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
  t.calls[0].reject(new Error('session is still running'));
  await settle();
  assert.strictEqual(t.shown(), 'a,b');
  assert.deepStrictEqual(t.toasts, [['Kill failed: session is still running', 'err']]);
  assert.strictEqual(t.timers.size, 0);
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

test('New chat here closes a chat that is at rest without a question, after the new one took its folder', async () => {
  for (const key of ['done', 'idle', 'stopped', 'error']) {
    const t = boot('a', 'b');
    t.status = { key, servers: 0 };
    await t.here('a');
    assert.deepStrictEqual(t.asked, []);
    assert.deepStrictEqual(t.opened, [['a', 'a,b']]);
    assert.deepStrictEqual(t.calls.map(c => [c.route, c.body.session]), [['stop', 'a']]);
    assert.strictEqual(t.shown(), 'b');
  }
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
    assert.deepStrictEqual(t.calls.map(c => c.route), ['stop']);
  }
});

test('New chat here leaves the chat open while another one is still opening', async () => {
  const t = boot('a', 'b');
  t.held = true;
  await t.here('a');
  assert.strictEqual(t.opened.length, 1);
  assert.deepStrictEqual([t.calls, t.shown()], [[], 'a,b']);
});
