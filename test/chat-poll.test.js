const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const appSrc = read('app.js'), subSrc = read('f-subagents.js');
const between = (from, to) => { const a = appSrc.indexOf(from), b = appSrc.indexOf(to, a); assert.ok(a >= 0 && b > a, `${from} … ${to}`); return appSrc.slice(a, b); };
const busySrc = between('const isBusy =', 'const needsYou =');
const pollSrc = between('const liveOf =', 'const turnAt =') + busySrc + between('const CHAT_SETTLE =', '// Tell the server which chat you are reading');

const boot = () => {
  const ticks = [], fetched = [], clock = { now: 1e6 }, chat = { state: 'idle', coff: false, recording: false };
  const ctx = vm.createContext({
    Date: { now: () => clock.now }, document: { hidden: false, body: { classList: { contains: () => chat.recording } } }, setInterval: (fn, ms) => { assert.strictEqual(ms, 2000); ticks.push(fn); },
    HL: { name: 'claude-x', up: true, snap: { state: 'idle' } }, TERM: { open: true, active: 'claude-x', chatEv: {} }, UI: {}, SESS: {},
    $: () => ({ querySelector: () => chat.coff ? {} : null }), chatMode: () => true, claudeOf: () => ({ mode: 'chat', state: chat.state }),
    renderChatPane: () => fetched.push(ctx.TERM.active), renderSessionDrawer: () => fetched.push('drawer:' + ctx.SESS.name),
  });
  vm.runInContext(pollSrc, ctx);
  const during = ms => { fetched.length = 0; for (let t = 0; t < ms; t += 2000) { clock.now += 2000; for (const fn of ticks) fn(); } return fetched.length; };
  return { ctx, clock, chat, fetched, during };
};

test('an idle chat with its live stream up is fetched about every 15 s instead of every 2 s', () => {
  const { during } = boot();
  during(20000);
  const n = during(60000);
  assert.ok(n >= 3 && n <= 4, `${n} fetches in a minute`);
});

test('a working chat, one without a live stream and one whose runner is gone are fetched every 2 s', () => {
  const { ctx, chat, during } = boot();
  ctx.HL.snap.state = 'working';
  assert.strictEqual(during(60000), 30);
  ctx.HL.snap.state = 'idle'; chat.state = 'background';
  assert.strictEqual(during(60000), 30);
  chat.state = 'idle'; ctx.HL.up = false;
  assert.strictEqual(during(60000), 30);
  ctx.HL.up = true; ctx.HL.snap.stale = true;
  assert.strictEqual(during(60000), 30);
});

test('the fetches go on for a few seconds after a turn, also after one that fits between two ticks', () => {
  const { ctx, clock, during } = boot();
  ctx.HL.snap.state = 'working';
  during(10000);
  ctx.HL.snap.state = 'idle';
  assert.strictEqual(during(8000), 4);
  during(20000);
  ctx.HL.snap.lastResult = { at: clock.now };
  assert.strictEqual(during(8000), 4);
});

test('a chat that shows the offline notice is fetched again on the next tick', () => {
  const { chat, during } = boot();
  during(20000);
  chat.coff = true;
  assert.strictEqual(during(2000), 1);
});

test('a reply held back by a voice recording is fetched on the next tick after it', () => {
  const { chat, during } = boot();
  during(20000);
  chat.recording = true;
  during(60000);
  chat.recording = false;
  assert.strictEqual(during(2000), 1);
});

test('the chat pane and the session drawer are timed apart, and a hidden page fetches nothing', () => {
  const { ctx, fetched, during } = boot();
  during(20000);
  ctx.UI.drawer = 'session:claude-y'; Object.assign(ctx.SESS, { name: 'claude-y', tab: 'transcript' });
  during(60000);
  assert.strictEqual(fetched.filter(x => x === 'drawer:claude-y').length, 30);
  assert.ok(fetched.filter(x => x === 'claude-x').length <= 4);
  ctx.document.hidden = true;
  assert.strictEqual(during(60000), 0);
});

test('the subagent chip asks every 5 s while an agent runs or the chat works, otherwise every 30 s', async () => {
  const clock = { now: 1e6 }, ticks = [], calls = [], chat = { state: 'idle' }, reply = { agents: [] };
  const el = () => ({ isConnected: true, style: {}, classList: { toggle() {} }, replaceChildren() {} });
  const ctx = vm.createContext({
    Date: { now: () => clock.now }, document: { hidden: false }, FEAT: {}, h: el, ico: () => '', claudeOf: () => chat,
    api: async p => { calls.push(p); return reply; }, setTimeout: fn => { fn(); }, setInterval: fn => ticks.push(fn), clearInterval() {},
  });
  vm.runInContext(busySrc + subSrc, ctx);
  const settled = () => new Promise(r => setImmediate(r));
  const during = async ms => { calls.length = 0; for (let t = 0; t < ms; t += 5000) { clock.now += 5000; for (const fn of ticks) fn(); await settled(); } return calls.length; };
  ctx.FEAT.subagents.chatBar('claude-x');
  await settled();
  assert.strictEqual(await during(60000), 2);
  chat.state = 'working';
  assert.strictEqual(await during(60000), 12);
  reply.agents = [{ running: true, cost: 0 }];
  await during(5000);
  chat.state = 'idle';
  assert.strictEqual(await during(60000), 12);
  reply.agents = [{ running: false, cost: 0 }];
  await during(5000);
  assert.strictEqual(await during(60000), 2);
});
