const test = require('node:test');
const vm = require('node:vm');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-side-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
process.env.HOME = tmp;
fs.writeFileSync(path.join(tmp, 'claude-sessions.json'), '{}');

const settled = () => new Promise(setImmediate);
function sideChat({ sides = {}, api, now = () => 1000 } = {}) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-side.js'), 'utf8');
  const streams = [], timers = [], toasts = [];
  let n = 0;
  class EventSource {
    constructor(url) { Object.assign(this, { url, heard: {}, readyState: 1 }); streams.push(this); }
    addEventListener(ev, fn) { this.heard[ev] = o => fn({ data: JSON.stringify(o) }); }
    close() { this.readyState = 2; }
  }
  EventSource.CLOSED = 2;
  const ctx = vm.createContext({
    S: { runtime: { sides } }, FEAT: { outbox: { newId: () => 'id' + ++n } }, Date: { now }, api: Object.assign(api, { ahead: 0 }), EventSource, SHARED_CHAT: require('../public/shared-chat'), patch() {}, grow() {}, toast: m => toasts.push(m),
    HL_QUIET: 40000, LIVE_BACKOFF: [1000, 2000, 5000, 10000], setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout() {},
  });
  vm.runInContext(src.slice(src.indexOf('  const blank = '), src.indexOf('  const panelEl = ')) + src.slice(src.indexOf('  function closeStream('), src.indexOf('  async function discard(')) + '; this.ST = ST; this.UNSENT = UNSENT; this.working = working;', ctx);
  const later = () => { for (const t of timers.splice(0)) if (t.ms < 40000) t.fn(); return settled(); };
  return { ...ctx, ctx, streams, timers, toasts, later, say: (ev, o = {}) => streams.at(-1).heard[ev](o) };
}
const user = (text, ts, id = 'u' + ts) => ({ role: 'user', id, text, ts });
const answer = (text, ts) => ({ role: 'assistant', id: 'a' + ts, ts, steps: [{ k: 'text', text }] });

test('a side question that failed keeps its message id for a short while only', async () => {
  const clock = { now: 1000 }, sent = [];
  const ctx = sideChat({ now: () => clock.now, sides: { 'claude-a': { name: 'claude-a-side' } }, api: async (route, body) => { sent.push(body.msgId); throw new Error('no answer'); } });
  ctx.ST.parent = 'claude-a';
  await ctx.ask('why?');
  clock.now += 60000;
  await ctx.ask('why?');
  await ctx.ask('how?');
  clock.now += 600000;
  await ctx.ask('how?');
  assert.deepStrictEqual(sent, ['id1', 'id1', 'id2', 'id3']);
});

test('the first side question stays on screen while the side chat opens and answers', async () => {
  const reply = { name: 'claude-a-side', turns: [] };
  const { ST, ask, stream, say, working } = sideChat({ api: async () => reply });
  ST.parent = 'claude-a';
  await ask('why?');
  stream('claude-a-side');
  say('snapshot', { state: 'idle' });
  await settled();
  say('state', { state: 'working', since: 1000 });
  assert.strictEqual(ST.asked['claude-a'].text, 'why?');
  reply.turns = [user('why?', 1000), answer('because', 1001)];
  say('delta', { text: 'because' });
  say('result');
  await settled();
  assert.strictEqual(ST.asked['claude-a'], undefined);
  assert.strictEqual(ST.turns.length, 2);
  assert.strictEqual(ST.snap.turn, null);
  assert.strictEqual(working(), false);
});

test('a side question goes to the side chat of the chat it was asked in, also after a switch', async () => {
  const sent = [];
  let opened;
  const { ST, ask } = sideChat({ sides: { 'claude-b': { name: 'claude-b-side' } }, api: (route, body) => route === 'side-open' ? new Promise(r => { opened = () => r({ name: 'claude-a-side' }); }) : (sent.push(body.session), Promise.resolve({ turns: [] })) });
  ST.parent = 'claude-a';
  const asked = ask('why?');
  ST.parent = 'claude-b';
  opened();
  await asked;
  assert.deepStrictEqual(sent, ['claude-a-side']);
  assert.deepStrictEqual(Object.keys(ST.asked), ['claude-a']);
});

test('a failed side question goes back to its own chat, above what was typed there', async () => {
  const { ST, UNSENT, ask, toasts } = sideChat({ sides: { 'claude-a': { name: 'claude-a-side' } }, api: async () => { throw new Error('no answer'); } });
  ST.parent = 'claude-a';
  const asked = ask('why?');
  UNSENT['claude-a'] = { typed: 'next' };
  ST.parent = 'claude-b';
  await asked;
  assert.strictEqual(UNSENT['claude-a'].typed, 'why?\nnext');
  assert.strictEqual(UNSENT['claude-b'], undefined);
  assert.deepStrictEqual(toasts, ['no answer']);
});

test('the same side question asked again waits for its own turn', async () => {
  const reply = { turns: [user('why?', 990), answer('because', 991)] };
  const { ST, ask, stream, say } = sideChat({ sides: { 'claude-a': { name: 'claude-a-side' } }, api: async () => reply });
  ST.parent = 'claude-a';
  stream('claude-a-side');
  say('snapshot', { state: 'idle' });
  await settled();
  await ask('why?');
  await settled();
  assert.strictEqual(ST.asked['claude-a'].text, 'why?');
});

test('a side answer stays until the transcript has it, also when reading it fails, and the next question can be sent', async () => {
  const reply = { turns: [] };
  let down = true;
  const { ST, ask, stream, say, later, working } = sideChat({ sides: { 'claude-a': { name: 'claude-a-side' } }, api: async route => { if (down && route.startsWith('transcript')) throw new Error('offline'); return reply; } });
  ST.parent = 'claude-a';
  stream('claude-a-side');
  say('snapshot', { state: 'idle' });
  await ask('why?');
  say('state', { state: 'working', since: 1000 });
  say('delta', { text: 'first\n\nlast' });
  say('result');
  say('state', { state: 'idle' });
  await settled();
  assert.strictEqual(working(), false);
  assert.strictEqual(ST.snap.turn.text, 'first\n\nlast');
  down = false;
  reply.turns = [user('why?', 1000), answer('first', 1001)];
  await later();
  assert.strictEqual(ST.snap.turn.text, 'first\n\nlast');
  reply.turns = [user('why?', 1000), answer('first\n\nlast', 1001)];
  await later();
  assert.strictEqual(ST.snap.turn, null);
  assert.strictEqual(ST.asked['claude-a'], undefined);
});

test('a closed side stream opens again and keeps the answer it had', async () => {
  const { ST, stream, say, streams, later } = sideChat({ sides: { 'claude-a': { name: 'claude-a-side' } }, api: async () => ({ turns: [] }) });
  ST.parent = 'claude-a';
  stream('claude-a-side');
  say('snapshot', { state: 'working', since: 1000, turn: { startedAt: 1000, text: 'half' } });
  await settled();
  streams[0].close();
  say('error');
  await later();
  assert.strictEqual(streams.length, 2);
  assert.strictEqual(ST.snap.turn.text, 'half');
  say('snapshot', { state: 'idle' });
  assert.deepStrictEqual([ST.snap.state, ST.snap.turn.text, ST.snap.turn.over], ['idle', 'half', true]);
});

test('a side question that Claude never took in goes back to the box', async () => {
  const { ST, UNSENT, ask, stream, say, working } = sideChat({ sides: { 'claude-a': { name: 'claude-a-side' } }, api: async () => ({ turns: [] }) });
  ST.parent = 'claude-a';
  stream('claude-a-side');
  say('snapshot', { state: 'idle' });
  await ask('why?');
  say('inbox', { dropped: [{ msgId: 'id1' }] });
  assert.strictEqual(UNSENT['claude-a'].typed, 'why?');
  assert.strictEqual(working(), false);
});

const claude = require('../lib/claude');
const history = require('../lib/history');
const side = require('../lib/side');

const SID = '33333333-3333-4333-8333-333333333333';
const HOUR = 3600e3;
const rec = (tmux, extra = {}) => ({ tmux, gone: null, state: 'needs-you', firstSeen: 0, lastEventAt: 0, ...extra });
const session = (name, extra = {}) => ({ name, claude: { side: null, ...extra } });

test('markChat stores the parent of a side chat and a later update keeps it', () => {
  claude.markChat('claude-main-1', { cwd: tmp, account: 'personal', sessionId: SID });
  claude.markChat('claude-side-1', { cwd: tmp, account: 'personal', sessionId: SID, side: 'claude-main-1', runner: { permissionMode: 'plan' } });
  claude.markChat('claude-side-1', { cwd: tmp, account: 'personal', sessionId: SID });
  assert.strictEqual(claude.get('claude-side-1').side, 'claude-main-1');
  assert.strictEqual(claude.get('claude-side-1').runner.permissionMode, 'plan');
  assert.strictEqual(claude.get('claude-main-1').side, undefined);
});

test('a side chat opened after the sessions were listed is not taken for gone', () => {
  claude.markChat('claude-main-1', { cwd: tmp, account: 'personal', sessionId: SID });
  claude.markChat('claude-side-new', { cwd: tmp, account: 'personal', sessionId: SID, side: 'claude-main-1' });
  const born = claude.get('claude-side-new').firstSeen;
  claude.reconcile(['claude-main-1'], born);
  assert.strictEqual(claude.get('claude-side-new').gone, null);
  assert.deepStrictEqual(side.abandoned({ 'claude-main-1': claude.get('claude-main-1'), 'claude-side-new': claude.get('claude-side-new') }), []);
  claude.reconcile(['claude-main-1'], born + 1);
  assert.ok(claude.get('claude-side-new').gone);
  claude.forget('claude-side-new');
});

test('restorable skips side chats', () => {
  for (const name of ['claude-main-1', 'claude-side-1']) claude.get(name).gone = Date.now();
  const names = claude.restorable().map(r => r.tmux);
  assert.ok(names.includes('claude-main-1'));
  assert.ok(!names.includes('claude-side-1'));
});

test('hide removes side chats from the sessions list and maps each parent to its side chat', () => {
  const snap = { sessions: [session('claude-main'), session('claude-side', { side: 'claude-main' }), session('claude-other')], ports: [] };
  const out = side.hide(snap, name => ({ 'claude-side': { firstSeen: 1234 } })[name]);
  assert.deepStrictEqual(out.sessions.map(s => s.name), ['claude-main', 'claude-other']);
  assert.deepStrictEqual(out.sides, { 'claude-main': { name: 'claude-side', at: 1234 } });
  assert.deepStrictEqual(out.ports, []);
});

test('hide with no side chats leaves the list as it was', () => {
  const snap = { sessions: [session('claude-main')] };
  const out = side.hide(snap, () => null);
  assert.deepStrictEqual(out.sessions, snap.sessions);
  assert.deepStrictEqual(out.sides, {});
});

test('abandoned: a side chat goes when it is gone, its parent is gone or missing, or it sat idle too long', () => {
  const now = 100 * HOUR;
  const all = {
    'claude-main': rec('claude-main', { lastEventAt: now }),
    'claude-dead-main': rec('claude-dead-main', { gone: 5 }),
    'claude-s-fresh': rec('claude-s-fresh', { side: 'claude-main', lastEventAt: now - HOUR }),
    'claude-s-gone': rec('claude-s-gone', { side: 'claude-main', gone: 9, lastEventAt: now }),
    'claude-s-orphan': rec('claude-s-orphan', { side: 'claude-nowhere', lastEventAt: now }),
    'claude-s-parent-gone': rec('claude-s-parent-gone', { side: 'claude-dead-main', lastEventAt: now }),
    'claude-s-idle': rec('claude-s-idle', { side: 'claude-main', lastEventAt: now - side.IDLE_MS - 1 }),
    'claude-s-busy': rec('claude-s-busy', { side: 'claude-main', state: 'working', lastEventAt: now - side.IDLE_MS - 1 }),
  };
  assert.deepStrictEqual(side.abandoned(all, now).sort(), ['claude-s-gone', 'claude-s-idle', 'claude-s-orphan', 'claude-s-parent-gone']);
});

test('history hide: the side transcript stays out of past chats, survives a restart', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-side-hist-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const roots = { personal: path.join(root, 'p'), company: path.join(root, 'c') };
  const dir = path.join(roots.personal, 'x'); fs.mkdirSync(dir, { recursive: true });
  const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
  ids.forEach((id, i) => fs.writeFileSync(path.join(dir, id + '.jsonl'), JSON.stringify({ parentUuid: null, isSidechain: false, promptId: 'p', type: 'user', message: { role: 'user', content: 'question ' + i }, timestamp: new Date(1000 + i).toISOString(), cwd: root }) + '\n'));
  const start = () => history.init({ roots: () => roots, file: path.join(root, 'history.json'), labelsFile: path.join(root, 'labels.json'), hiddenFile: path.join(root, 'hidden.json'), projects: () => [], live: () => null, every: 60e3 });
  start();
  assert.strictEqual((await history.query({})).total, 2);
  assert.deepStrictEqual(history.hide(ids[1]), { ok: true });
  assert.deepStrictEqual((await history.query({})).items.map(e => e.id), [ids[0]]);
  start();
  assert.deepStrictEqual((await history.query({})).items.map(e => e.id), [ids[0]]);
  assert.strictEqual(history.hide('nope').ok, false);
});

test('a dragged side chat stays between 320px and the room left for a 360px chat', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-side.js'), 'utf8');
  const line = name => new RegExp(`  const ${name} = .*`).exec(src)[0];
  const ctx = vm.createContext({});
  vm.runInContext(['MIN_W', 'MIN_CHAT', 'maxWidth', 'clampWidth'].map(line).join('\n') + '\nthis.clampWidth = clampWidth;', ctx);
  assert.strictEqual(ctx.clampWidth(200, 1200), 320);
  assert.strictEqual(ctx.clampWidth(600, 1200), 600);
  assert.strictEqual(ctx.clampWidth(1100, 1200), 840);
  assert.strictEqual(ctx.clampWidth(500, 600), 320);
});
