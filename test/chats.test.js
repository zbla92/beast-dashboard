const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const chatsSrc = pub('f-chats.js');
const appSrc = pub('app.js');
const apiSrc = appSrc.slice(appSrc.indexOf('async function api('), appSrc.indexOf('function toast('));
const cacheGlue = appSrc.slice(appSrc.indexOf('const CHAT_FIRST_N'), appSrc.indexOf('async function transcriptOf('));

const fakeLocal = () => {
  const data = new Map();
  const calls = { put: [], del: [] };
  return {
    data, calls,
    LOCAL: {
      get: async key => data.has(key) ? structuredClone(data.get(key)) : null,
      put: async (key, d, ver) => {
        if (JSON.stringify(d).length > 1048576) return false;
        calls.put.push(key);
        data.set(key, { f: 1, at: Date.now(), ver: ver || null, data: structuredClone(d) });
        return true;
      },
      del: async key => { calls.del.push(key); data.delete(key); },
      keys: async () => [...data.keys()],
    },
  };
};

const boot = () => {
  const fl = fakeLocal();
  const window = {};
  const ctx = { window, LOCAL: fl.LOCAL, structuredClone, JSON, Date, Promise, Map, Set, TextEncoder, setTimeout, clearTimeout, Array };
  vm.createContext(ctx);
  vm.runInContext(chatsSrc, ctx);
  return { CHATS: window.CHATS, ...fl };
};

const page = (n, extra = {}) => ({ sig: 's' + n, total: 3, turns: [{ role: 'user', text: 'hi ' + n }], ...extra });
const names = fl => fl.data.get('chats').data.map(e => e.name);

test('save stores the page as received and the name in the MRU list', async () => {
  const t = boot();
  const p = page(1);
  await t.CHATS.save('a', p, 'v1');
  assert.deepStrictEqual(t.data.get('chat:a').data, p);
  assert.strictEqual(t.data.get('chat:a').ver, 'v1');
  assert.deepStrictEqual(names(t), ['a']);
});

test('load returns the cached payload and null for unknown or malformed entries', async () => {
  const t = boot();
  await t.CHATS.save('a', page(1), 'v');
  assert.deepStrictEqual(await t.CHATS.load('a', 300), page(1));
  assert.strictEqual(await t.CHATS.load('zzz', 300), null);
  t.data.set('chat:bad', { f: 1, at: 1, ver: null, data: { nothing: true } });
  assert.strictEqual(await t.CHATS.load('bad', 300), null);
});

test('the 11th chat evicts the oldest and its chat key', async () => {
  const t = boot();
  for (const i of Array.from({ length: 11 }, (_, k) => k)) await t.CHATS.save('c' + i, page(i), 'v');
  assert.strictEqual(names(t).length, 10);
  assert.strictEqual(names(t)[0], 'c10');
  assert.ok(!names(t).includes('c0'));
  assert.ok(!t.data.has('chat:c0'));
  assert.ok(t.data.has('chat:c1'));
});

test('saving an existing chat moves it to the front without duplicating', async () => {
  const t = boot();
  for (const n of ['a', 'b', 'c']) await t.CHATS.save(n, page(n.charCodeAt(0)), 'v');
  await t.CHATS.save('a', page(99), 'v');
  assert.deepStrictEqual(names(t), ['a', 'c', 'b']);
});

test('an unchanged payload is not rewritten within a minute', async () => {
  const t = boot();
  await t.CHATS.save('a', page(1), 'v');
  const n = t.calls.put.length;
  await t.CHATS.save('a', page(1), 'v');
  assert.strictEqual(t.calls.put.length, n);
  await t.CHATS.save('a', page(2), 'v');
  assert.ok(t.calls.put.length > n);
});

test('a payload over 512 KB is not stored and removes the older copy', async () => {
  const t = boot();
  await t.CHATS.save('a', page(1), 'v');
  const big = page(2, { turns: [{ role: 'user', text: 'x'.repeat(524288) }] });
  assert.strictEqual(await t.CHATS.save('a', big, 'v'), false);
  assert.ok(!t.data.has('chat:a'));
  assert.deepStrictEqual(names(t), []);
});

test('the size limit counts bytes, not characters', async () => {
  const t = boot();
  const wide = page(1, { turns: [{ role: 'user', text: 'š'.repeat(300000) }] });
  await t.CHATS.save('a', wide, 'v');
  assert.ok(!t.data.has('chat:a'));
});

test('empty and failed payloads are never stored', async () => {
  const t = boot();
  await t.CHATS.save('a', { total: 0, turns: [], empty: true }, 'v');
  await t.CHATS.save('b', null, 'v');
  await t.CHATS.save('c', { sig: 1 }, 'v');
  assert.strictEqual(t.data.size, 0);
});

test('prune deletes entries whose session is gone and keeps the rest', async () => {
  const t = boot();
  for (const n of ['a', 'b', 'c']) await t.CHATS.save(n, page(n.charCodeAt(0)), 'v');
  await t.CHATS.prune(['a', 'c', 'other']);
  assert.deepStrictEqual(names(t).sort(), ['a', 'c']);
  assert.ok(!t.data.has('chat:b'));
  assert.ok(t.data.has('chat:a'));
});

test('drop removes the key and the list entry', async () => {
  const t = boot();
  await t.CHATS.save('a', page(1), 'v');
  await t.CHATS.save('b', page(2), 'v');
  await t.CHATS.drop('a');
  assert.ok(!t.data.has('chat:a'));
  assert.deepStrictEqual(names(t), ['b']);
});

const bootGlue = (over = {}) => {
  const log = { saved: [], painted: [], dropped: [], bars: [], off: 0 };
  const CHATS = {
    load: async () => over.cached === undefined ? { turns: [1] } : over.cached,
    save: (n, t, v) => log.saved.push([n, v]),
    drop: n => log.dropped.push(n),
    barOn: (b, text) => log.bars.push(text),
    barOff: () => log.off++,
  };
  const api = over.api || (async () => ({ turns: [] }));
  const box = { replaceChildren() {}, dataset: { chat: 'x' } };
  const clock = { now: 1e12 };
  const ctx = { window: { CHATS }, CHATS, api, MY_VER: 'ver', Date: { now: () => clock.now } };
  vm.createContext(ctx);
  vm.runInContext(cacheGlue, ctx);
  return { ctx, log, box, clock };
};

test('fetchTranscript saves only the first page', async () => {
  const t = bootGlue();
  await t.ctx.fetchTranscript('a', 40);
  await t.ctx.fetchTranscript('a', 80);
  assert.deepStrictEqual(t.log.saved, [['a', 'ver']]);
});

test('two reads of a page that is still on its way share one request', async () => {
  const asked = [];
  const t = bootGlue({ api: async path => { asked.push(path); return { turns: [] }; } });
  const [a, b] = await Promise.all([t.ctx.fetchTranscript('a', 40), t.ctx.fetchTranscript('a', 40), t.ctx.fetchTranscript('a', 80)]);
  assert.strictEqual(a, b);
  assert.deepStrictEqual(asked, ['transcript/a?n=40', 'transcript/a?n=80']);
  await t.ctx.fetchTranscript('a', 40);
  assert.strictEqual(asked.length, 3);
});

test('a forced read shares a request that has just left, and replaces one that hangs; a late older answer does not replace the newer one', async () => {
  const asked = [];
  const t = bootGlue({ api: path => new Promise(done => asked.push({ path, done })) });
  const old = t.ctx.fetchTranscript('a', 40);
  t.clock.now += 999;
  assert.strictEqual(t.ctx.fetchTranscript('a', 40, true), old);
  t.clock.now += 1;
  const forced = t.ctx.fetchTranscript('a', 40, true);
  assert.strictEqual(asked.length, 2);
  assert.strictEqual(t.ctx.fetchTranscript('a', 40), forced);
  asked[1].done({ ver: 'new', turns: [] });
  await forced;
  asked[0].done({ ver: 'old', turns: [] });
  await old;
  assert.strictEqual(t.log.saved.length, 1);
  t.ctx.fetchTranscript('a', 40);
  assert.match(asked[2].path, /&v=new$/);
});

test('an older read that ends first leaves the forced one in place', async () => {
  const asked = [];
  const t = bootGlue({ api: () => new Promise(done => asked.push(done)) });
  const old = t.ctx.fetchTranscript('a', 40);
  t.clock.now += 5000;
  const forced = t.ctx.fetchTranscript('a', 40, true);
  asked[0]({ ver: 'old', turns: [] });
  await old;
  assert.strictEqual(t.ctx.fetchTranscript('a', 40), forced);
  assert.strictEqual(asked.length, 2);
});

test('a failed read is not shared with the next one', async () => {
  let asks = 0;
  const t = bootGlue({ api: async () => { if (!asks++) throw new Error('down'); return { turns: [] }; } });
  await assert.rejects(t.ctx.fetchTranscript('a', 40), /down/);
  await t.ctx.fetchTranscript('a', 40);
  assert.strictEqual(asks, 2);
});

test('cachedFirst paints the cached page and shows the updating bar', async () => {
  const t = bootGlue();
  const run = t.ctx.cachedFirst(t.box, 'a', 40, () => true, ct => t.log.painted.push(ct));
  await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(run.shown, true);
  assert.deepStrictEqual(t.log.painted, [{ turns: [1] }]);
  assert.deepStrictEqual(t.log.bars, ['updating…']);
});

test('cachedFirst ignores the cache once the network answered', async () => {
  const t = bootGlue();
  const run = t.ctx.cachedFirst(t.box, 'a', 40, () => true, ct => t.log.painted.push(ct));
  run.open = false;
  await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(run.shown, false);
  assert.deepStrictEqual(t.log.painted, []);
});

test('cachedFirst skips pages other than the first and a changed view', async () => {
  const t = bootGlue();
  const later = t.ctx.cachedFirst(t.box, 'a', 80, () => true, ct => t.log.painted.push(ct));
  const moved = t.ctx.cachedFirst(t.box, 'a', 40, () => false, ct => t.log.painted.push(ct));
  await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(later.open, false);
  assert.strictEqual(moved.shown, false);
  assert.deepStrictEqual(t.log.painted, []);
});

test('a cached payload whose render throws is deleted and not marked shown', async () => {
  const t = bootGlue();
  const run = t.ctx.cachedFirst(t.box, 'a', 40, () => true, () => { throw new Error('old build'); });
  await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(run.shown, false);
  assert.deepStrictEqual(t.log.dropped, ['a']);
  assert.deepStrictEqual(t.log.bars, []);
});

test('a missing cache entry paints nothing', async () => {
  const t = bootGlue({ cached: null });
  const run = t.ctx.cachedFirst(t.box, 'a', 40, () => true, ct => t.log.painted.push(ct));
  await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(run.shown, false);
  assert.deepStrictEqual(t.log.bars, []);
});

test('prune also removes chat keys that are not in the list', async () => {
  const t = boot();
  await t.CHATS.save('a', page(1), 'v1');
  t.data.set('chat:orphan', { f: 1, at: 1, ver: 'v1', data: page(2) });
  t.data.set('other', { f: 1, at: 1, ver: 'v1', data: {} });
  await t.CHATS.prune(['a', 'orphan']);
  assert.ok(t.data.has('chat:a'));
  assert.ok(!t.data.has('chat:orphan'));
  assert.ok(t.data.has('other'));
});

test('cachedFirst skips the paint when the box already holds a live render of that chat', async () => {
  const t = bootGlue();
  t.box.dataset.chat = 'a';
  const run = t.ctx.cachedFirst(t.box, 'a', 40, () => true, ct => t.log.painted.push(ct));
  await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(run.shown, false);
  assert.deepStrictEqual(t.log.painted, []);
  assert.deepStrictEqual(t.log.bars, []);
});

const bootApi = stale => {
  const calls = [];
  const ctx = { SAVED: { stale }, fetch: async (u, o) => { calls.push([u, o && o.method]); return { ok: true, json: async () => ({ ok: true }) }; }, AbortSignal, JSON, Object, Error };
  vm.createContext(ctx);
  vm.runInContext(apiSrc, ctx);
  return { ctx, calls };
};

test('while the state is a cached one, api writes except typed replies are refused and reads still work', async () => {
  const t = bootApi(true);
  await assert.rejects(t.ctx.api('settings', { a: 1 }), /Still connecting/);
  await assert.rejects(t.ctx.api('key', { session: 's', key: '1' }), /Still connecting/);
  await t.ctx.api('state');
  await t.ctx.api('send', { session: 's', text: 'hi' });
  assert.deepStrictEqual(t.calls, [['/api/state', undefined], ['/api/send', 'POST']]);
});

test('once live state arrived, api writes go through', async () => {
  const t = bootApi(false);
  await t.ctx.api('settings', { a: 1 });
  assert.deepStrictEqual(t.calls, [['/api/settings', 'POST']]);
});

const selectionSrc = appSrc.slice(appSrc.indexOf('function chatSelected('), appSrc.indexOf('async function renderChatPane('));

const bootSelection = ({ text = 'picked', collapsed = false, ancestor, active = null } = {}) => {
  const sel = { isCollapsed: collapsed, rangeCount: 1, toString: () => text, getRangeAt: () => ({ commonAncestorContainer: ancestor }) };
  const ctx = { getSelection: () => sel, document: { activeElement: active }, getComputedStyle: el => ({ paddingTop: el.paddingTop || '0px' }) };
  vm.createContext(ctx);
  vm.runInContext(selectionSrc, ctx);
  return ctx;
};

const paneOf = (...inside) => ({ contains: n => inside.includes(n) });

test('a selection inside the chat pane holds the rebuild', () => {
  const answer = {};
  assert.strictEqual(bootSelection({ ancestor: answer }).chatSelected(paneOf(answer)), true);
});

test('a collapsed or empty selection does not hold the rebuild', () => {
  const answer = {};
  assert.strictEqual(bootSelection({ ancestor: answer, collapsed: true }).chatSelected(paneOf(answer)), false);
  assert.strictEqual(bootSelection({ ancestor: answer, text: '' }).chatSelected(paneOf(answer)), false);
});

test('a selection outside the chat pane does not hold the rebuild', () => {
  assert.strictEqual(bootSelection({ ancestor: {} }).chatSelected(paneOf({})), false);
});

const bootFollow = (more = {}) => {
  const t = bootSelection(), on = {}, sized = [], timers = new Map(), nested = { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };
  t.ResizeObserver = class { constructor(fn) { sized.push(fn); } observe() {} };
  t.getComputedStyle = el => ({ overflowY: 'auto', paddingTop: el.paddingTop || '0px', getPropertyValue: () => '' });
  t.setTimeout = fn => { const id = {}; timers.set(id, fn); return id; };
  t.clearTimeout = id => { timers.delete(id); };
  const sc = {
    scrollHeight: 2000, clientHeight: 500, y: 1500,
    get scrollTop() { return this.y; }, set scrollTop(v) { this.y = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); },
    addEventListener: (ev, fn) => { on[ev] = fn; }, getBoundingClientRect: () => ({ top: 0 }), ...more,
  };
  const row = at => ({ isConnected: true, getBoundingClientRect: () => ({ top: at - sc.y }) });
  nested.parentElement = sc;
  const chat = t.followChat(sc, row(0)), laidOut = () => sized.forEach(fn => fn());
  laidOut();
  return {
    sc, nested, chat, row, laidOut,
    follows: () => chat.following,
    readAt: top => { chat.release(); sc.scrollTop = top; on.scroll(); },
    resize: to => { Object.assign(sc, to); sc.scrollTop = sc.y; laidOut(); },
    fire: (ev, e = {}) => on[ev](e),
    scroll: top => { sc.scrollTop = top; on.scroll(); },
    grow: by => { sc.scrollHeight += by; laidOut(); on.scroll(); },
    rest: () => { const due = [...timers.values()]; timers.clear(); due.forEach(fn => fn()); },
  };
};

test('a chat follows a live reply as it grows and when the browser clamps a shrinking reply', () => {
  const f = bootFollow();
  f.grow(400);
  assert.strictEqual(f.sc.scrollTop, 1900);
  f.sc.scrollHeight = 2100; f.scroll(f.sc.scrollTop);
  assert.strictEqual(f.follows(), true);
  f.grow(300);
  assert.strictEqual(f.sc.scrollTop, 1900);
});

test('scrolling up stops following at once, before the scroll lands, and reaching the bottom again resumes it', () => {
  const f = bootFollow();
  f.fire('wheel', { deltaY: -40, target: f.sc });
  assert.strictEqual(f.follows(), false);
  f.grow(200);
  assert.strictEqual(f.sc.scrollTop, 1500);
  f.scroll(1400);
  f.scroll(f.sc.scrollHeight - f.sc.clientHeight - 2);
  assert.strictEqual(f.follows(), true);
  f.grow(100);
  assert.strictEqual(f.sc.scrollTop, 1800);
});

test('a scroll up that never leaves the bottom does not resume following while the wheel still turns', () => {
  const f = bootFollow();
  f.fire('wheel', { deltaY: -1, target: f.sc });
  f.scroll(1499);
  assert.strictEqual(f.follows(), false);
  f.scroll(1500);
  assert.strictEqual(f.follows(), false);
});

test('a slip of a few pixels follows again once the wheel rests, also when the reply grew meanwhile', () => {
  const f = bootFollow();
  f.fire('wheel', { deltaY: -3, target: f.sc });
  f.scroll(1497);
  f.grow(200);
  assert.strictEqual(f.sc.scrollTop, 1497);
  f.rest();
  assert.strictEqual(f.follows(), true);
  assert.strictEqual(f.sc.scrollTop, 1700);
});

test('the bounce past the end in Safari does not stop following, also when the finger moves back during it', () => {
  const f = bootFollow();
  const bounce = top => { f.sc.y = top; f.fire('scroll'); };
  for (const top of [1520, 1537, 1524, 1506, 1500]) bounce(top);
  assert.strictEqual(f.follows(), true);
  f.grow(200);
  assert.strictEqual(f.sc.scrollTop, 1700);
  bounce(1730);
  f.fire('wheel', { deltaY: -3, target: f.sc });
  bounce(1700);
  f.rest();
  assert.strictEqual(f.follows(), true);
});

test('a slow scroll up made of small steps stays where the reader stopped', () => {
  const f = bootFollow();
  for (let top = 1498; top >= 1470; top -= 2) { f.fire('wheel', { deltaY: -2, target: f.sc }); f.scroll(top); }
  f.rest();
  assert.strictEqual(f.follows(), false);
  f.scroll(1494);
  f.grow(300);
  f.rest();
  assert.strictEqual(f.follows(), false);
  assert.strictEqual(f.sc.scrollTop, 1494);
});

test('a finger that slips on the chat follows again after it lifts, not before', () => {
  const f = bootFollow();
  f.fire('touchstart', { touches: [{ clientY: 300 }] });
  f.fire('touchmove', { touches: [{ clientY: 304 }], target: f.sc });
  f.scroll(1496);
  f.rest();
  f.fire('touchend', { touches: [] });
  assert.strictEqual(f.follows(), false);
  f.rest();
  assert.strictEqual(f.follows(), true);
});

test('scrolling up inside a code block keeps following, a scrollbar drag up stops it', () => {
  const f = bootFollow();
  Object.assign(f.nested, { scrollTop: 20, scrollHeight: 400, clientHeight: 200 });
  f.fire('wheel', { deltaY: -40, target: f.nested });
  assert.strictEqual(f.follows(), true);
  f.scroll(900);
  assert.strictEqual(f.follows(), false);
});

test('a finger on the chat holds the follow scroll, and dragging the reply down stops following', () => {
  const f = bootFollow();
  f.fire('touchstart', { touches: [{ clientY: 300 }] });
  assert.strictEqual(f.follows(), false);
  f.grow(100);
  assert.strictEqual(f.sc.scrollTop, 1500);
  f.fire('touchmove', { touches: [{ clientY: 290 }], target: f.sc });
  f.fire('touchend', { touches: [] });
  assert.strictEqual(f.follows(), true);
  f.fire('touchstart', { touches: [{ clientY: 300 }] });
  f.fire('touchmove', { touches: [{ clientY: 320 }], target: f.sc });
  f.fire('touchend', { touches: [] });
  assert.strictEqual(f.follows(), false);
});

test('a finger that rested at the end while the reply grew gets the new text once it lifts', () => {
  const f = bootFollow();
  f.fire('touchstart', { touches: [{ clientY: 300 }] });
  f.grow(104);
  assert.strictEqual(f.sc.scrollTop, 1500);
  f.fire('touchend', { touches: [] });
  f.rest();
  assert.strictEqual(f.sc.scrollTop, 1604);
});

test('reaching the end follows again also when the reply grew before the browser told about the scroll', () => {
  const f = bootFollow();
  f.readAt(1200);
  f.sc.scrollTop = 1500; f.sc.scrollHeight += 80; f.fire('scroll');
  f.laidOut();
  assert.strictEqual(f.follows(), true);
  assert.strictEqual(f.sc.scrollTop, 1580);
});

test('a jump up stays when the reply grows before its scroll event, and a jump that goes nowhere keeps following', () => {
  const f = bootFollow();
  f.chat.by(-600);
  f.sc.scrollHeight += 80; f.laidOut();
  assert.strictEqual(f.sc.scrollTop, 900);
  const g = bootFollow();
  g.chat.jump(() => {});
  assert.strictEqual(g.follows(), true);
  g.chat.jump(() => { g.sc.scrollTop = 700; });
  g.grow(80);
  assert.strictEqual(g.sc.scrollTop, 700);
});

test('a message that is held stays in place while the text above it grows, until it is let go or the end is reached', () => {
  const f = bootFollow();
  let at = 812;
  f.chat.hold(() => f.row(at), 4000);
  assert.deepStrictEqual([f.sc.scrollTop, f.follows()], [800, false]);
  at += 150; f.grow(150);
  assert.strictEqual(f.sc.scrollTop, 950);
  f.chat.jump(() => { f.sc.scrollTop = 300; });
  at += 50; f.grow(50);
  assert.strictEqual(f.sc.scrollTop, 300);
  f.chat.hold(() => f.row(2190), 4000);
  assert.deepStrictEqual([f.sc.scrollTop, f.follows(), f.chat.held], [1700, true, null]);
});

test('measuring the message box does not move the chat, also when the browser cuts the scroll meanwhile', () => {
  const measure = f => f.chat.keep(() => { f.sc.clientHeight = 600; f.sc.scrollTop = f.sc.y; f.sc.clientHeight = 500; });
  const f = bootFollow();
  measure(f); f.fire('scroll');
  assert.deepStrictEqual([f.sc.scrollTop, f.follows()], [1500, true]);
  f.readAt(1450);
  measure(f); f.fire('scroll');
  assert.deepStrictEqual([f.sc.scrollTop, f.follows()], [1450, false]);
});

test('a chat that gets shorter or taller keeps its bottom edge where it was', () => {
  const f = bootFollow();
  f.readAt(1500);
  f.resize({ clientHeight: 260 });
  assert.strictEqual(f.sc.scrollTop, 1740);
  f.sc.clientHeight = 0; f.laidOut();
  assert.strictEqual(f.sc.scrollTop, 1740);
  f.resize({ clientHeight: 500, y: 1200 });
  assert.strictEqual(f.sc.scrollTop, 1200);
  f.resize({ clientHeight: 260 });
  assert.strictEqual(f.sc.scrollTop, 1440);
  f.chat.follow();
  f.resize({ clientHeight: 400 });
  assert.strictEqual(f.sc.scrollTop, 1600);
});

test('a banner that appears in the middle of a scroll does not take that scroll back', () => {
  const f = bootFollow();
  f.readAt(800);
  f.sc.scrollTop = 900; f.sc.clientHeight = 440; f.fire('scroll');
  f.laidOut();
  assert.strictEqual(f.sc.scrollTop, 960);
  f.sc.scrollTop = 700; f.sc.clientHeight = 500; f.fire('scroll');
  f.laidOut();
  assert.strictEqual(f.sc.scrollTop, 640);
});

test('a composer that grows over the chat pushes what you were reading up by as much, and keeps a followed chat at its end', () => {
  let tall = 100;
  const set = {}, el = cls => ({ offsetHeight: 40, matches: s => s.includes(cls) });
  const box = { matches: s => s === '.chatpane', style: { setProperty: (k, v) => { set[k] = v; } }, children: [el('.act-strip'), el('.qpin'), el('.fnd'), { matches: s => s.includes('.cbox2'), get offsetHeight() { return tall; } }] };
  const f = bootFollow({ clientHeight: 600, parentElement: box });
  f.readAt(900);
  assert.deepStrictEqual([f.sc.scrollTop, set['--chat-foot']], [900, '140px']);
  tall = 180; f.resize({ scrollHeight: 2080 });
  assert.deepStrictEqual([f.sc.scrollTop, set['--chat-foot']], [980, '220px']);
  f.chat.follow(); tall = 100; f.resize({});
  assert.deepStrictEqual([f.sc.scrollTop, set['--chat-foot']], [1480, '140px']);
});

test('opening and closing the keyboard leaves a chat you scrolled up in exactly where it was', () => {
  const f = bootFollow({ scrollHeight: 2110, clientHeight: 800, paddingTop: '110px' });
  f.readAt(1100);
  for (let i = 0; i < 3; i++) {
    f.resize({ clientHeight: 400, scrollHeight: 2000, paddingTop: '0px' }); f.fire('scroll');
    assert.strictEqual(f.sc.scrollTop, 1390);
    Object.assign(f.sc, { clientHeight: 800, scrollHeight: 2110, paddingTop: '110px', y: 1310 }); f.fire('scroll');
    f.laidOut();
    assert.strictEqual(f.sc.scrollTop, 1100);
  }
});

test('a selection in the composer does not hold the rebuild', () => {
  const box = { tagName: 'TEXTAREA' };
  const t = bootSelection({ ancestor: {}, active: box });
  assert.strictEqual(t.chatSelected(paneOf(box, t.getSelection().getRangeAt(0).commonAncestorContainer)), false);
});
