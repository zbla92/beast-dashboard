'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const src = [
  part('const h = (tag', 'const esc = '),
  part('function syncChildren', 'const elapsedTxt'),
  part('function renderConversation', 'const trim1'),
].join('\n');

const matches = (el, sel) => sel.startsWith('.') && el.classList.contains(sel.slice(1));
class El {
  constructor(tag) {
    Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), className: '', kids: [], parentElement: null, dataset: {}, style: {}, on: {}, value: '', scrollTop: 0, scrollHeight: 0, clientHeight: 0, clientWidth: 0, disabled: false, title: '', placeholder: '' });
    const names = () => this.className.split(' ').filter(Boolean);
    this.classList = {
      contains: c => names().includes(c),
      add: c => { if (!names().includes(c)) this.className = [...names(), c].join(' '); },
      remove: c => { this.className = names().filter(x => x !== c).join(' '); },
      toggle: (c, on = !names().includes(c)) => { this.classList[on ? 'add' : 'remove'](c); return on; },
    };
  }
  get children() { return this.kids.filter(k => k instanceof El); }
  get firstChild() { return this.kids[0] || null; }
  setAttribute(k, v) { if (k.startsWith('data-')) this.dataset[k.slice(5)] = String(v); else this[k] = v; }
  addEventListener(type, fn) { (this.on[type] ||= []).push(fn); }
  fire(type, ev = {}) { for (const fn of this.on[type] || []) fn({ preventDefault() {}, stopPropagation() {}, target: this, currentTarget: this, ...ev }); }
  adopt(nodes) { return nodes.map(n => { if (!(n instanceof El)) return n; n.remove(); n.parentElement = this; return n; }); }
  append(...n) { this.kids.push(...this.adopt(n)); }
  prepend(...n) { this.kids.unshift(...this.adopt(n)); }
  insertBefore(n, at) { const [x] = this.adopt([n]); const i = at ? this.kids.indexOf(at) : -1; this.kids.splice(i < 0 ? this.kids.length : i, 0, x); }
  replaceChildren(...n) { for (const k of this.children) k.parentElement = null; this.kids = []; this.append(...n); }
  replaceWith(n) { const p = this.parentElement; p.insertBefore(n, this); this.remove(); }
  before(n) { this.parentElement.insertBefore(n, this); }
  remove() { const p = this.parentElement; if (p) { p.kids.splice(p.kids.indexOf(this), 1); this.parentElement = null; } }
  set innerHTML(v) { this.replaceChildren(); }
  get isConnected() { let el = this; while (el.parentElement) el = el.parentElement; return el.id === 'term-chat'; }
  closest(sel) { let el = sel === '[data-chat]' ? this : null; while (el && !el.dataset.chat) el = el.parentElement; return el; }
  focus() {}
  walk() { return this.children.flatMap(c => [c, ...c.walk()]); }
  querySelector(sel) {
    const own = sel.startsWith(':scope > ');
    const chain = (own ? sel.slice(9) : sel).split(' > ');
    const last = chain.pop();
    return (own ? this.children : this.walk()).find(el => matches(el, last) && chain.every(s => el.parentElement && matches(el.parentElement, s))) || null;
  }
}

const boot = () => {
  const cl = { mode: 'chat', state: 'idle' };
  const calls = [], uploads = [], sends = [], drafts = {};
  const document = { createElement: tag => new El(tag), createTextNode: t => t, activeElement: null, body: new El('body'), querySelectorAll: () => box.walk().filter(el => el.classList.contains('cbox2')) };
  const ctx = vm.createContext({
    document, window: {}, setTimeout: () => 0, ResizeObserver: class { observe() {} }, IS_PHONE: false, CHAT: { focus: false }, PENDING: {}, HL: { seen: new Set() }, S: { claude: { schedule: [] } },
    FEAT: { past: { merge: (box, name, t) => ({ turns: t.turns, el: null, count: 0, more: false }), watch() {}, check() {}, measure() {} } },
    feat: () => [], claudeOf: () => cl, liveOf: () => null, loadDraft: n => drafts[n] || '', saveDraft(n, v) { drafts[n] = v; }, takeRefocus: () => false, following: () => true, pinBottom() {}, followChat() {}, fillCtx() {},
    turnAt: () => 0, waitingIn: () => [], inBackground: () => false, statusTitle: () => '', followUp: () => 'queue', isBusy: c => c.state === 'working', isCodexChat: () => false, isCodexLogin: () => false, canSwitchModel: () => true, multiAcct: () => false, modelName: m => m,
    modelPicker: () => new El('span'), voiceButton: () => new El('button'), requestTail: () => new El('div'), gl: s => [s], ico: () => null, mdLite: s => s, userBody: () => new El('div'), hhmm: () => null, elapsedTxt: () => '1s', toast() {}, PASTE_AS_FILE: 32768,
    api: (ep, body) => { calls.push({ ep, body }); return new Promise((ok, fail) => sends.push({ ok: () => ok({}), fail: () => fail(new Error('no connection')) })); },
    uploadFile: () => new Promise(res => uploads.push(res)),
  });
  vm.runInContext(src + ';this.renderConversation = renderConversation;', ctx);
  const box = new El('div'); box.id = 'term-chat';
  const paint = (more, name = 'claude-a') => { Object.assign(cl, more); ctx.renderConversation(box, name, { turns: [], pending: null }, { refresh() {} }); };
  paint();
  return { box, paint, calls, uploads, sends, drafts, ta: () => box.querySelector('.creply'), stop: () => box.querySelector('.cstop') };
};
const settle = () => new Promise(res => setImmediate(res));

test('a turn starting and ending keeps the same message box with its text', () => {
  const { box, paint, ta, stop } = boot();
  const first = ta();
  first.value = 'half a sentence';
  assert.strictEqual(stop(), null);
  paint({ state: 'working' });
  assert.strictEqual(ta(), first);
  assert.strictEqual(first.value, 'half a sentence');
  assert.ok(stop());
  paint({ state: 'permission' });
  assert.strictEqual(first.placeholder, 'answer above, or type a message…');
  paint({ state: 'idle' });
  assert.strictEqual(ta(), first);
  assert.strictEqual(first.placeholder, 'Message Claude…');
  assert.strictEqual(stop(), null);
  assert.strictEqual(box.querySelector('.csend').classList.contains('hidden'), false);
});

test('a file still uploading when the turn starts lands in the box on screen', async () => {
  const { box, paint, ta, uploads } = boot();
  box.querySelector('.cbox2')._c.attachFiles([{ name: 'a.txt', type: 'text/plain', size: 1 }]);
  paint({ state: 'working' });
  uploads[0]('/p/a.txt');
  await settle();
  assert.strictEqual(ta().value, '/p/a.txt ');
});

test('Enter does what the state on screen says, not what it said when the box was made', async () => {
  const { paint, ta, calls } = boot();
  paint({ state: 'working' });
  ta().value = 'later';
  ta().fire('keydown', { key: 'Enter' });
  await settle();
  assert.deepStrictEqual(calls.map(c => c.ep), ['schedule']);
  paint({ state: 'idle' });
  ta().value = 'now';
  ta().fire('keydown', { key: 'Enter' });
  await settle();
  assert.deepStrictEqual(calls.map(c => c.ep), ['schedule', 'send']);
});

test('another chat in the same box gets its own message box', () => {
  const { paint, ta } = boot();
  const first = ta();
  paint({}, 'claude-b');
  assert.notStrictEqual(ta(), first);
});

const type = (ta, text) => { ta.value = text; ta.fire('input'); };
const enter = ta => ta.fire('keydown', { key: 'Enter' });
const words = el => el.kids.map(k => k instanceof El ? words(k) : k || '').join('');

test('a file that finishes uploading after a look at another chat lands in the box on screen and in the draft', async () => {
  const { box, paint, ta, uploads, drafts } = boot();
  box.querySelector('.cbox2')._c.attachFiles([{ name: 'a.txt', type: 'text/plain', size: 1 }]);
  paint({}, 'claude-b');
  paint({}, 'claude-a');
  type(ta(), 'see the file');
  uploads[0]('/p/a.txt');
  await settle();
  assert.strictEqual(ta().value, 'see the file /p/a.txt ');
  assert.strictEqual(drafts['claude-a'], 'see the file /p/a.txt ');
});

test('a file that finishes uploading while another chat is open goes to the draft of its own chat', async () => {
  const { box, paint, ta, uploads, drafts } = boot();
  type(ta(), 'look');
  box.querySelector('.cbox2')._c.attachFiles([{ name: 'a.txt', type: 'text/plain', size: 1 }]);
  paint({}, 'claude-b');
  uploads[0]('/p/a.txt');
  await settle();
  assert.strictEqual(ta().value, '');
  assert.strictEqual(drafts['claude-a'], 'look /p/a.txt ');
});

for (const [what, state] of [['sent', 'idle'], ['queued', 'working']]) test('a message that could not be ' + what + ' comes back above what was typed since', async () => {
  const { paint, ta, sends } = boot();
  paint({ state });
  type(ta(), 'first');
  enter(ta());
  type(ta(), 'second');
  sends[0].fail();
  await settle();
  assert.strictEqual(ta().value, 'first\nsecond');
});

test('a message that could not be sent comes back to its own chat, on screen or not', async () => {
  const { paint, ta, sends, drafts } = boot();
  type(ta(), 'one');
  enter(ta());
  paint({}, 'claude-b');
  paint({}, 'claude-a');
  sends[0].fail();
  await settle();
  assert.strictEqual(ta().value, 'one');
  enter(ta());
  paint({}, 'claude-b');
  type(ta(), 'other chat');
  sends[1].fail();
  await settle();
  assert.strictEqual(ta().value, 'other chat');
  assert.strictEqual(drafts['claude-a'], 'one');
});

test('a message says sent only once the server has it', async () => {
  const { box, paint, ta, sends } = boot();
  type(ta(), 'hello');
  enter(ta());
  paint({ state: 'idle' });
  assert.match(words(box), /sending…/);
  sends[0].ok();
  await settle();
  paint({ state: 'idle' });
  assert.doesNotMatch(words(box), /sending…/);
  assert.match(words(box), / sent/);
});
