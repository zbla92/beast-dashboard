const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SHARED_CHAT = require('../public/shared-chat.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = read('app.js'), css = read('f-nextchat.css');
const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));

class El {
  constructor(tag) { this.tag = tag; this.nodeType = 1; this.childNodes = []; this.attrs = {}; this.className = ''; this.on = {}; this.parentElement = null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, f) { this.on[type] = f; }
  append(...k) { for (const c of k) { if (c instanceof El) { c.remove(); c.parentElement = this; } this.childNodes.push(c); } }
  after(el) { el.remove(); const list = this.parentElement.childNodes; list.splice(list.indexOf(this) + 1, 0, el); el.parentElement = this.parentElement; }
  remove() { if (!this.parentElement) return; const list = this.parentElement.childNodes; list.splice(list.indexOf(this), 1); this.parentElement = null; }
  get nextElementSibling() { const list = this.parentElement.childNodes; return list[list.indexOf(this) + 1] || null; }
  get isConnected() { return !!this.parentElement; }
  get textContent() { return this.childNodes.map(c => c.nodeType ? c.textContent : c.text).join(''); }
  set textContent(v) { this.childNodes = [{ text: v }]; }
}

const boot = () => {
  const sessions = [], opened = [], pinned = [], timers = new Map();
  let now = 1000, taps = 0, ids = 0;
  const ctx = vm.createContext({
    SHARED_CHAT, signalOf: SHARED_CHAT.signalOf,
    document: { createElement: t => new El(t), createTextNode: text => ({ text }) }, ico: name => { const el = new El('svg'); el.className = name; return el; },
    S: { runtime: { sessions } }, TERM: { active: 'claude-b' }, Date: { now: () => now }, queueMicrotask: f => f(),
    setTimeout: f => { timers.set(++ids, f); return ids; }, clearTimeout: id => timers.delete(id),
    termSessions: () => ({ claude: sessions.filter(s => !s.bot) }), sessTitle: s => s.claude.label,
    openTerm: name => { opened.push(name); ctx.TERM.active = name; show(); },
  });
  vm.runInContext(['const FEAT = {};', part('const h = (tag', 'const esc ='), app.match(/^const plural = .*$/m)[0], part('const STATUS_WORDS', '// which Claude on a project'), read('f-nextchat.js')].join('\n'), ctx);
  const FEAT = vm.runInContext('FEAT', ctx);
  FEAT.phonelist = { waiting: () => ctx.termSessions().claude.filter(s => SHARED_CHAT.signalOf(s.claude).counts) };
  FEAT.gestures = { haptic: () => { taps++; } };
  const next = FEAT.nextchat;
  const add = (name, key = 'working', label = name) => sessions.push({ name, claude: { label, status: { key } } });
  const set = (name, key) => { const cl = sessions.find(s => s.name === name).claude; cl.status = { key }; next.onState(); };
  const drop = name => sessions.splice(sessions.findIndex(s => s.name === name), 1);
  let scroller, conv;
  const show = (box = { id: 'term-chat' }) => { scroller = Object.assign(new El('div'), { _scroll: { pin() { pinned.push(this.of); } } }); scroller._scroll.of = scroller; conv = new El('div'); scroller.append(conv); next.conversation(ctx.TERM.active, conv, box); };
  const row = () => conv.nextElementSibling;
  const btn = () => row().childNodes[0];
  const text = () => btn().className.includes('none') ? null : btn().childNodes.slice(1, 3).map(x => x.textContent).join(' / ');
  return { ctx, next, add, set, drop, show, row, btn, text, opened, pinned, timers, scroller: () => scroller, pass: ms => { now += ms; }, tap: () => btn().on.click(), taps: () => taps };
};

const list = (...waiting) => ['a', 'b', 'c', 'd'].map(name => ({ name, waits: waiting.includes(name) }));

test('the next chat is the first one after the open chat, then from the top', () => {
  const { pick } = boot().next;
  assert.strictEqual(pick(list('a', 'c', 'd'), 'b', null), 'c');
  assert.strictEqual(pick(list('a', 'b'), 'b', null), 'a');
  assert.strictEqual(pick(list('a', 'c'), 'd', null), 'a');
  assert.strictEqual(pick(list(), 'b', null), null);
  assert.strictEqual(pick(list('b'), 'b', null), null);
  assert.strictEqual(pick([], 'b', null), null);
});

test('an open chat that is not in the list leads to the first one that waits', () => {
  assert.strictEqual(boot().next.pick(list('b', 'd'), 'bot', null), 'b');
});

test('the offered chat stays while it waits, and changes when it was answered or has ended', () => {
  const { pick } = boot().next;
  assert.strictEqual(pick(list('c', 'd'), 'b', 'd'), 'd');
  assert.strictEqual(pick(list('c'), 'b', 'd'), 'c');
  assert.strictEqual(pick(list('a').slice(0, 3), 'b', 'd'), 'a');
  assert.strictEqual(pick(list('a', 'b'), 'b', 'b'), 'a');
});

test('the line names the chat and its state, and passes over a chat at its limit', () => {
  const { add, set, show, btn, text } = boot();
  add('claude-a', 'question', 'Login form');
  add('claude-b', 'permission');
  add('claude-c', 'limit', 'Order export');
  show();
  assert.strictEqual(text(), 'Login form / Answer');
  assert.strictEqual(btn().className, 'nx sig-you');
  assert.strictEqual(btn().attrs['aria-label'], 'Next chat that waits: Login form, answer');
  assert.strictEqual(btn().childNodes[0].textContent, 'Next');
  set('claude-c', 'error');
  assert.strictEqual(text(), 'Login form / Answer');
  set('claude-a', 'working');
  assert.strictEqual(text(), 'Order export / Failed');
});

test('the line follows the chat in the main view only and brings a new chat to its end', () => {
  const { add, show, row, pinned, scroller, next } = boot();
  add('claude-b');
  show({ id: 'drawer-body' });
  assert.strictEqual(row(), null);
  show();
  assert.strictEqual(row().className, 'nxrow');
  assert.deepStrictEqual(pinned, [scroller()]);
  next.conversation('claude-b', scroller().childNodes[0], { id: 'term-chat' });
  assert.strictEqual(pinned.length, 1);
  assert.strictEqual(scroller().childNodes.length, 2);
});

test('with nobody waiting the line stays in place and only the button is hidden', () => {
  const { add, set, show, row, btn, text } = boot();
  add('claude-b');
  add('claude-c', 'error');
  show();
  const was = row(), button = btn();
  assert.ok(text());
  set('claude-c', 'working');
  assert.strictEqual(text(), null);
  assert.strictEqual(row(), was);
  assert.strictEqual(btn(), button);
  assert.match(css, /\.nxrow \{ display: block; height: 44px;/);
  assert.match(css, /\.nx\.none \{ visibility: hidden; \}/);
});

test('the line takes no place with the keyboard open and on the laptop', () => {
  const [laptop, phone] = css.split('@media (max-width: 900px) {');
  assert.strictEqual(laptop.trim(), '.nxrow { display: none; }');
  assert.match(phone, /body\.kb-open \.nxrow \{ display: none; \}/);
});

test('a double tap opens one chat', () => {
  const { add, show, tap, pass, opened, taps } = boot();
  add('claude-b');
  add('claude-c', 'error');
  add('claude-d', 'error');
  show();
  pass(600);
  tap();
  pass(300);
  tap();
  assert.deepStrictEqual(opened, ['claude-c']);
  assert.strictEqual(taps(), 1);
  pass(600);
  tap();
  assert.deepStrictEqual(opened, ['claude-c', 'claude-d']);
});

test('the second tap of a double tap in the list does not land on the line', () => {
  const { add, show, tap, pass, opened } = boot();
  add('claude-b');
  add('claude-c', 'error');
  show();
  pass(200);
  tap();
  assert.deepStrictEqual(opened, []);
  pass(600);
  tap();
  assert.deepStrictEqual(opened, ['claude-c']);
});

test('a tap on a chat that has ended opens nothing and shows the next one', () => {
  const { add, drop, show, tap, pass, text, opened, taps } = boot();
  add('claude-b');
  add('claude-c', 'error');
  add('claude-d', 'error');
  show();
  pass(600);
  drop('claude-c');
  tap();
  assert.deepStrictEqual(opened, []);
  assert.strictEqual(taps(), 0);
  assert.strictEqual(text(), 'claude-d / Failed');
});

test('under a finger the line keeps its chat, also when that chat was just answered', () => {
  const { add, set, show, btn, tap, pass, text, opened, timers } = boot();
  add('claude-b');
  add('claude-c', 'error');
  add('claude-d', 'error');
  show();
  pass(600);
  btn().on.pointerdown();
  set('claude-c', 'working');
  assert.strictEqual(text(), 'claude-c / Failed');
  tap();
  assert.deepStrictEqual(opened, ['claude-c']);
  btn().on.pointerdown();
  set('claude-d', 'working');
  assert.strictEqual(text(), 'claude-d / Failed');
  for (const f of [...timers.values()]) f();
  assert.strictEqual(text(), null);
});

test('back in the chat before, the line starts again from that chat', () => {
  const { ctx, add, show, text } = boot();
  add('claude-a', 'error');
  add('claude-b');
  add('claude-c', 'error');
  show();
  assert.strictEqual(text(), 'claude-c / Failed');
  ctx.TERM.active = 'claude-c';
  show();
  assert.strictEqual(text(), 'claude-a / Failed');
  ctx.TERM.active = 'claude-b';
  show();
  assert.strictEqual(text(), 'claude-c / Failed');
});

test('the back button shows how many other chats wait, and no zero', () => {
  const src = app.match(/^ {2}const others = .*\n {2}barAdd\((h\('button'.*ico\('back', 17\), others \|\| null\)),$/m);
  const back = (...names) => {
    const { ctx } = boot();
    vm.runInContext(`FEAT.phonelist.waiting = () => ${JSON.stringify(names.map(name => ({ name })))}; const toList = () => {};`, ctx);
    return vm.runInContext(`(() => { ${src[0].split('\n')[0]} return ${src[1]}; })()`, ctx);
  };
  const two = back('claude-a', 'claude-b', 'claude-limit');
  assert.strictEqual(two.textContent, '2');
  assert.match(two.className, /\bnback\b/);
  assert.strictEqual(two.attrs['aria-label'], 'Back to the sessions, 2 waiting');
  const none = back('claude-b');
  assert.strictEqual(none.textContent, '');
  assert.doesNotMatch(none.className, /nback/);
  assert.strictEqual(none.attrs['aria-label'], undefined);
});
