const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SHARED_CHAT = require('../public/shared-chat.js');

const src = ['f-signal.js', 'f-glance.js'].map(f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8')).join('\n');

class El {
  constructor(tag, attrs, kids) {
    this.tag = tag; this.attrs = {}; this.on = {}; this.style = {}; this.dataset = {}; this.kids = []; this.parentElement = null; this.isConnected = true; this.offsetWidth = 300; this.offsetHeight = 200;
    const on = this.names = new Set();
    this.classList = { add: c => on.add(c), remove: c => on.delete(c), contains: c => on.has(c), toggle: (c, yes) => on[yes ? 'add' : 'delete'](c) };
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') v.split(' ').forEach(c => on.add(c)); else if (k.startsWith('on')) this.on[k.slice(2)] = v;
      else { this.attrs[k] = String(v); if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v); }
    }
    this.append(...kids.flat(Infinity).filter(k => k != null && k !== false));
  }
  append(...kids) { for (const k of kids) { if (k instanceof El) k.parentElement = this; this.kids.push(k); } }
  replaceChildren(...kids) { this.kids = []; this.append(...kids); }
  get firstElementChild() { return this.kids[0] || null; }
  get textContent() { return this.kids.map(k => k.textContent ?? String(k)).join(''); }
  set textContent(v) { this.kids = [v]; }
  get outerHTML() { return `<${this.tag} ${[...this.names].join(' ')} ${JSON.stringify(this.attrs)}>${this.kids.map(k => k.outerHTML ?? k).join('')}`; }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, f) { this.on[type] = f; }
  matches(sel) { return sel === ':focus-visible' || (sel.includes('.sgp') && this.names.has('sgp')) || (sel.includes('.rrow') && this.names.has('rrow')); }
  closest(sel) { return this.matches(sel) ? this : this.parentElement?.closest(sel) || null; }
  getBoundingClientRect() { return { left: 0, right: 240, top: 100, bottom: 136 }; }
  focus() {}
  all(cls) { return [...(this.names.has(cls) ? [this] : []), ...this.kids.flatMap(k => k instanceof El ? k.all(cls) : [])]; }
}

const boot = ({ phone = false } = {}) => {
  let now = 1e12, ids = 0;
  const timers = new Map(), on = {}, sent = [], posts = [], opened = [], layers = [];
  const listen = (type, f) => { (on[type] ||= []).push(f); };
  const h = (tag, attrs, ...kids) => new El(tag, attrs, kids);
  const body = h('body');
  const sessions = ['claude-a', 'claude-b', 'claude-c'].map(name => ({ name, claude: { label: name, lastPrompt: 'make it green', status: { key: 'working', since: now - 60000 } } }));
  const rows = Object.fromEntries(sessions.map(s => [s.name, h('div', { class: 'rrow', 'data-session': s.name }, h('span', { class: 'rname' }))]));
  const ctx = vm.createContext({
    FEAT: {}, SHARED_CHAT, h, $: () => h('div', { id: 'rail' }), hm: () => '14:02', rowAge: () => '1m', sessTitle: s => s.claude.label, instNum: (s, name) => s.copies ? s.copies.indexOf(name) + 1 : null,
    Date: { now: () => now }, AbortController, encodeURIComponent, innerWidth: 1400, innerHeight: 900,
    setTimeout: (f, ms) => { timers.set(++ids, { f, at: now + ms }); return ids; }, clearTimeout: id => timers.delete(id),
    document: { body, documentElement: h('html'), activeElement: null, hidden: false, addEventListener: listen, querySelectorAll: () => [] }, addEventListener: listen,
    S: { runtime: { sessions } }, TERM: { open: false, active: null }, UI: { menuOpen: false }, PAL: { open: false }, LIVE: { connected: true, base: 1, lastMsg: now }, PHONE_MQ: { matches: phone },
    modalOpen: () => false, isPhone: () => phone, renderRail() {}, renderTermPanel() {}, pushLayer: l => layers.push(l), popLayer: () => layers.pop(), openTerm: n => opened.push(n),
    api: async (what, b) => { posts.push([what, b.session]); }, toast() {}, ico: () => h('svg'),
    fetch: (url, { signal }) => new Promise((answer, fail) => {
      sent.push({ url, signal, reply: (status, data) => answer({ status, ok: status === 200, json: async () => data }) });
      signal.addEventListener('abort', () => fail(new Error('aborted')));
    }),
  });
  vm.runInContext(src, ctx);
  const glance = ctx.FEAT.glance;
  const card = body.kids[0], [, , sheet] = body.kids;
  const fire = (type, ev) => { for (const f of on[type] || []) f({ target: body, stopPropagation() {}, preventDefault() {}, ...ev }); };
  const pass = ms => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = Math.max(now, next[1].at); timers.delete(next[0]); next[1].f();
    }
    now = end;
  };
  const over = (name, more) => fire('pointerover', { pointerType: 'mouse', buttons: 0, target: name ? rows[name].kids[0] : body, ...more });
  const settle = () => new Promise(r => setImmediate(r));
  const set = (name, status) => { sessions.find(s => s.name === name).claude.status = status; glance.onState(); };
  return { ctx, glance, card, sheet, fire, pass, over, settle, set, sent, posts, opened, layers, rows, shown: () => card.names.has('on'), name: () => card.all('glance-h')[0].kids[0].textContent };
};

test('the card opens after a rest on a row, and a quick pass opens nothing', () => {
  const { over, pass, shown, name, sent } = boot();
  over('claude-a');
  pass(349);
  assert.strictEqual(shown(), false);
  over(null);
  pass(1000);
  assert.deepStrictEqual([shown(), sent.length], [false, 0]);
  over('claude-a');
  pass(350);
  assert.deepStrictEqual([shown(), name()], [true, 'claude-a']);
});

test('down the list the same card changes at once and never closes, with one request at a time', () => {
  const { over, pass, shown, name, sent, card } = boot();
  const lost = [];
  const { remove } = card.classList;
  card.classList.remove = c => { lost.push(c); remove(c); };
  over('claude-a');
  pass(350);
  over(null);
  pass(50);
  over('claude-b');
  assert.deepStrictEqual([shown(), name(), lost], [true, 'claude-b', []]);
  over('claude-c');
  assert.strictEqual(name(), 'claude-c');
  assert.deepStrictEqual(sent.map(s => [s.url, s.signal.aborted]), [['/api/glance/claude-a', true], ['/api/glance/claude-b', true], ['/api/glance/claude-c', false]]);
});

test('leaving closes the card after a moment, and soon after the next one opens at once', () => {
  const { over, pass, shown, rows } = boot();
  over('claude-a');
  pass(350);
  assert.strictEqual(rows['claude-a'].attrs['aria-describedby'], 'glance');
  over(null);
  pass(99);
  assert.strictEqual(shown(), true);
  pass(1);
  assert.deepStrictEqual([shown(), rows['claude-a'].attrs['aria-describedby']], [false, undefined]);
  pass(300);
  over('claude-b');
  assert.strictEqual(shown(), true);
});

test('Escape, a click and a scroll close the card at once, and the row stays quiet until the pointer leaves', () => {
  const { over, pass, shown, fire, rows } = boot();
  const open = () => { over(null); over('claude-a'); pass(350); assert.strictEqual(shown(), true); };
  open();
  fire('keydown', { key: 'Escape' });
  assert.strictEqual(shown(), false);
  over('claude-a');
  pass(1000);
  assert.strictEqual(shown(), false);
  open();
  fire('pointerdown', { target: rows['claude-a'].kids[0] });
  assert.strictEqual(shown(), false);
  over('claude-a');
  pass(1000);
  assert.strictEqual(shown(), false);
  open();
  fire('scroll', { target: { id: 'rail-list' } });
  assert.strictEqual(shown(), false);
});

test('a finger, a held button and an open menu open no card', () => {
  const { ctx, over, pass, shown } = boot();
  over('claude-a', { pointerType: 'touch' });
  pass(1000);
  over('claude-a', { buttons: 1 });
  pass(1000);
  ctx.UI.menuOpen = true;
  over('claude-a');
  pass(1000);
  assert.strictEqual(shown(), false);
});

test('the card closes when a dialog or the palette opens over it, and the phone sheet stays', () => {
  const { ctx, glance, over, pass, shown } = boot();
  over('claude-a');
  pass(350);
  ctx.PAL.open = true;
  glance.onState();
  assert.strictEqual(shown(), false);
  ctx.PAL.open = false;
  glance.sheet('claude-a');
  glance.onState();
  assert.strictEqual(glance.sheetOpen(), true);
});

test('a hidden tab asks nothing, and asks at once when it is shown again', async () => {
  const { ctx, fire, over, pass, settle, sent } = boot();
  over('claude-a');
  pass(350);
  sent[0].reply(200, { now: null, steps: [], agents: [], commands: [], servers: [] });
  await settle();
  ctx.document.hidden = true;
  fire('visibilitychange');
  pass(60000);
  assert.strictEqual(sent.length, 1);
  ctx.document.hidden = false;
  fire('visibilitychange');
  assert.strictEqual(sent.length, 2);
});

test('the card of one of several copies says which one it is', () => {
  const { ctx, over, pass, name } = boot();
  ctx.S.runtime.sessions[1].copies = ['claude-a', 'claude-b'];
  over('claude-b');
  pass(350);
  assert.strictEqual(name(), 'claude-b #2');
});

test('the open card follows its chat, and closes when the chat has ended', () => {
  const { ctx, glance, over, pass, set, shown, card } = boot();
  over('claude-a');
  pass(350);
  assert.ok(card.all('rwk').length);
  set('claude-a', { key: 'done', since: 5 });
  assert.strictEqual(card.all('rwk').length, 0);
  assert.ok(card.all('g-check').length);
  ctx.S.runtime.sessions = [];
  glance.onState();
  assert.strictEqual(shown(), false);
});

test('a working chat is asked again every 3 seconds, and the answer is kept for the way back', async () => {
  const { over, pass, settle, sent, card } = boot();
  over('claude-a');
  pass(350);
  assert.strictEqual(card.all('glance-sk').length, 2);
  sent[0].reply(200, { now: 'Running the tests', nowAt: 1e12, steps: [], turnAt: 1e12 - 60000, agents: [], commands: [], servers: [] });
  await settle();
  assert.strictEqual(card.all('glance-sk').length, 0);
  assert.match(card.textContent, /Running the tests/);
  pass(2999);
  assert.strictEqual(sent.length, 1);
  pass(1);
  assert.strictEqual(sent.length, 2);
  over('claude-b');
  over('claude-a');
  assert.strictEqual(sent.length, 3);
  assert.match(card.textContent, /Running the tests/);
});

test('without the route of an older server the card shows what it has and asks once', async () => {
  const { over, pass, settle, sent, card } = boot();
  over('claude-a');
  pass(350);
  sent[0].reply(404);
  await settle();
  assert.strictEqual(card.all('glance-sk').length, 0);
  assert.match(card.textContent, /Turn1 min/);
  pass(20000);
  assert.strictEqual(sent.length, 1);
});

test('looking at the card never marks a chat as read', async () => {
  const { ctx, over, pass, settle, sent, posts, set } = boot();
  set('claude-a', { key: 'done', since: 5 });
  over('claude-a');
  pass(5000);
  sent[0].reply(200, { now: null, steps: [], agents: [], commands: [], servers: [] });
  await settle();
  ctx.FEAT.glance.sheet('claude-b');
  pass(5000);
  assert.deepStrictEqual(posts, []);
  assert.ok(sent.every(s => s.url.startsWith('/api/glance/')));
});

test('the phone sheet says what the chat does, and closes before its chat opens', () => {
  const { ctx, glance, sheet, layers, opened, posts, set } = boot({ phone: true });
  set('claude-a', { key: 'idle', asks: 'Push it?', open: 'question' });
  const press = text => sheet.all('glance-btns')[0].kids.find(b => b.textContent === text).on.click();
  glance.sheet('claude-a');
  assert.deepStrictEqual([glance.sheetOpen(), layers, sheet.attrs['aria-label']], [true, ['glance'], 'claude-a']);
  press('No reply needed');
  assert.deepStrictEqual([glance.sheetOpen(), layers, posts], [false, [], [['claude-handled', 'claude-a']]]);
  glance.sheet('claude-b');
  assert.deepStrictEqual(sheet.all('glance-btns')[0].kids.map(b => b.textContent), ['Open chat']);
  press('Open chat');
  assert.deepStrictEqual([glance.sheetOpen(), layers, opened], [false, [], ['claude-b']]);
  glance.tap('claude-c', null);
  assert.strictEqual(sheet.all('glance-btns')[0].kids.length, 0);
  glance.closeSheet();
  assert.strictEqual(ctx.FEAT.glance.sheetOpen(), false);
});

test('offline the time stands still and the card says as of when, without asking', () => {
  const { ctx, over, pass, card, sent } = boot();
  ctx.LIVE.connected = false;
  ctx.FEAT.signal.liveDown();
  pass(1999);
  assert.strictEqual(ctx.FEAT.signal.bar(), null);
  pass(1);
  assert.strictEqual(ctx.FEAT.signal.bar().textContent, 'Offline · showing 14:02');
  const at = ctx.FEAT.signal.clock();
  over('claude-a');
  pass(5000);
  assert.strictEqual(ctx.FEAT.signal.clock(), at);
  assert.deepStrictEqual([sent.length, /Offline · as of 14:02/.test(card.textContent)], [0, true]);
  ctx.LIVE.connected = true;
  ctx.FEAT.signal.onState();
  ctx.FEAT.glance.onState();
  assert.deepStrictEqual([ctx.FEAT.signal.offline(), sent.length], [false, 1]);
});

test('a short break of the connection does not show as offline', () => {
  const { ctx, pass } = boot();
  ctx.FEAT.signal.liveDown();
  pass(1000);
  ctx.FEAT.signal.onState();
  pass(5000);
  assert.strictEqual(ctx.FEAT.signal.offline(), false);
});
