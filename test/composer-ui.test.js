'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const pub = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const src = [
  part('const h = (tag', 'const esc = '),
  'const FEAT = globalThis.FEAT;', pub('key-shapes.js'), pub('f-keys.js'), pub('f-suggest.js'), pub('f-outbox.js'), pub('f-quotes.js'), pub('f-files.js'), pub('f-dots.js'), pub('f-clearing.js'),
  part('function syncChildren', 'const elapsedTxt'),
  part('function renderConversation', 'const trim1'),
].join('\n');

const matches = (el, sel) => sel.startsWith('.') && el.classList.contains(sel.slice(1));
class El {
  constructor(tag) {
    Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), className: '', kids: [], parentElement: null, dataset: {}, style: {}, on: {}, value: '', selectionStart: 0, selectionEnd: 0, scrollTop: 0, scrollHeight: 0, clientHeight: 0, clientWidth: 0, disabled: false, title: '', placeholder: '' });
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
  closest(sel) { let el = this; while (el && !(sel === '[data-chat]' ? el.dataset.chat : matches(el, sel))) el = el.parentElement; return el; }
  setRangeText(text, from, to) { this.value = this.value.slice(0, from) + text + this.value.slice(to); }
  focus() { this.focused?.push(this); }
  animate(frames) { this.frames = frames; return { pause() {} }; }
  walk() { return this.children.flatMap(c => [c, ...c.walk()]); }
  querySelector(sel) {
    const own = sel.startsWith(':scope > ');
    const chain = (own ? sel.slice(9) : sel).split(' > ');
    const last = chain.pop();
    return (own ? this.children : this.walk()).find(el => matches(el, last) && chain.every(s => el.parentElement && matches(el.parentElement, s))) || null;
  }
}

const boot = ({ phone = false, agent = 'claude', follow = 'queue' } = {}) => {
  const cl = { mode: 'chat', state: 'idle', agent };
  const lv = { state: 'idle', pending: [], inbox: [] }, asks = [], focused = [];
  const calls = [], uploads = [], breaks = [], progress = [], files = [], sends = [], drafts = {}, toasts = [];
  const document = { createElement: tag => new El(tag), createTextNode: t => t, activeElement: null, body: new El('body'), addEventListener() {}, querySelectorAll: sel => sel === '[data-chat]' ? [box] : box.walk().filter(el => matches(el, sel.split(' ').pop())) };
  const ctx = vm.createContext({
    SHARED_CHAT: require('../public/shared-chat'), document, window: { addEventListener() {} }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, fileIcon: () => null, matchMedia: () => ({ matches: false }), setTimeout: () => 0, ResizeObserver: class { observe() {} }, IS_PHONE: phone, CHAT: { focus: false }, PENDING: {}, READ_AT: new Map(), HL: { seen: new Set() }, navigator: { onLine: true }, S: { claude: { schedule: [] }, settings: { promptSuggestions: true } }, requests: () => asks,
    FEAT: { past: { merge: (box, name, t) => ({ turns: t.turns, el: null, count: 0, more: false }), watch() {}, check() {}, measure() {} }, openat: { place() {} }, pin: { waiting: () => 0 } },
    feat: (hook, ...a) => { ctx.FEAT.suggest?.[hook]?.(...a); return []; }, claudeOf: () => cl, liveOf: () => phone ? lv : null, loadDraft: n => ctx.FEAT.keys.back(n, drafts[n] || ''), saveDraft(n, v) { drafts[n] = ctx.FEAT.keys.keep(n, v); }, takeRefocus: () => false, chatSelected: () => false, fitFoot() {}, followChat: sc => { sc._scroll = { following: true, follow() {}, keep: change => change() }; }, fillCtx() {},
    turnAt: () => 0, waitingIn: () => [], inBackground: () => false, statusTitle: () => '', followUp: () => follow, isBusy: c => c.state === 'working', isCodexChat: c => c.agent === 'codex', isCodexLogin: () => false, canSwitchModel: () => true, multiAcct: () => false, modelName: m => m,
    modelPicker: () => new El('span'), voiceButton: () => new El('button'), requestTail: () => new El('div'), gl: s => [s], ico: () => null, mdLite: s => s, userBody: () => new El('div'), hhmm: () => null, elapsedTxt: () => '1s', toast: m => toasts.push(m), PASTE_AS_FILE: 32768, File: class { constructor([text], name) { Object.assign(this, { text, name, size: text.length, type: 'text/plain' }); } },
    api: (ep, body) => { calls.push({ ep, body }); return new Promise((ok, fail) => sends.push({ ok: (v = { ok: true }) => ok(v), fail: () => fail(Object.assign(new Error('no connection'), { status: 409 })), lose: () => fail(new Error('failed to fetch')) })); },
    uploadFile: (f, where) => { files.push(f); progress.push(where.onProgress); return new Promise((res, rej) => { uploads.push(res); breaks.push(() => rej(new Error('no connection'))); where.signal?.addEventListener('abort', () => rej(new Error('stopped'))); }); }, tooBigToUpload: f => f.size > 100e6 ? 'too big' : null, AbortController,
  });
  vm.runInContext(src + ';this.renderConversation = renderConversation;', ctx);
  const box = new El('div'); box.id = 'term-chat';
  const paint = (more, name = 'claude-a') => { Object.assign(cl, more); ctx.renderConversation(box, name, { turns: [], pending: null }, { refresh() {} }); };
  paint();
  return { box, paint, lv, asks, ctx, focused, calls, uploads, breaks, progress, files, sends, drafts, toasts, keys: ctx.FEAT.keys, ta: () => box.querySelector('.creply'), stop: () => box.querySelector('.cstop') };
};
const settle = () => new Promise(res => setImmediate(res));
const attached = (env, name = 'claude-a') => Array.from(env.ctx.FEAT.quotes.load(name), c => c.file);
const tiles = box => box.querySelector('.cfiles').children.map(el => el.classList.contains('up') ? 'uploading' : el.querySelector('.cfile-open').dataset.path);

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

test('a working turn is one row with the logo and the time, and a second row only names a real step', () => {
  const { box, paint } = boot();
  paint({ state: 'working' });
  assert.ok(box.querySelector('.lwork'));
  assert.strictEqual(box.querySelector('.ag-now'), null);
  assert.strictEqual(box.querySelector('.lmark').classList.contains('tool'), false);
  paint({ lastTool: 'npm test' });
  assert.strictEqual(box.querySelector('.ag-now').querySelector('.swp-t').kids[0], 'npm test');
  assert.strictEqual(box.querySelector('.lmark').classList.contains('tool'), true);
});

test('the dots of Claude end each loop where another dot of the same mark began', () => {
  const { box, paint } = boot();
  paint({ state: 'working' });
  for (const [name, count] of [['.ring', 3], ['.square', 4]]) {
    const dots = box.querySelector(name).children, place = f => f.transform.replace(/-0\.00px/g, '0.00px');
    assert.strictEqual(dots.length, count);
    assert.deepStrictEqual(dots.map(d => place(d.frames.at(-1))).sort(), dots.map(d => place(d.frames[0])).sort());
  }
  paint({ agent: 'codex' });
  assert.strictEqual(box.querySelector('.dots'), null);
});

test('a chat that clears itself shows one loader with the note, and nothing about it in the message box', () => {
  const { box, paint, ctx, calls } = boot();
  const job = { id: 'j1', session: 'claude-a', state: 'running', idx: 1, prompts: ['/clear', 'Go on with step 3'] };
  const words = () => box.walk().flatMap(el => el.kids.filter(k => typeof k === 'string')).join(' | ');
  ctx.S.claude.schedule = [job];
  paint({ state: 'working' });
  const loader = box.querySelector('.clearing');
  assert.strictEqual(loader.querySelector('.clr-n').kids[0], 'Then: Go on with step 3');
  assert.strictEqual(box.querySelector('.lwork'), null);
  assert.strictEqual(words().match(/Clearing the chat/g).length, 1);
  assert.doesNotMatch(words(), /New conversation/);
  paint({ state: 'idle' });
  assert.strictEqual(box.querySelector('.clearing'), loader);
  loader.querySelector('.btn').fire('click');
  assert.deepStrictEqual(calls.map(c => [c.ep, c.body.id]), [['schedule-remove', 'j1']]);
  ctx.S.claude.schedule = [{ ...job, state: 'sent', idx: 2 }];
  paint({ state: 'working' });
  assert.strictEqual(box.querySelector('.clearing'), null);
  assert.ok(box.querySelector('.lwork'));
});

test('a clear that belongs to a plan has no button, because the plan goes on by itself', () => {
  const { box, paint, ctx } = boot();
  ctx.S.claude.schedule = [{ id: 'j1', key: 'plan', session: 'claude-a', state: 'running', idx: 1, prompts: ['/clear', 'next task'] }];
  paint({ state: 'idle' });
  assert.strictEqual(box.querySelector('.clearing').querySelector('.btn'), null);
});

test('a file still uploading when the turn starts becomes a tile in the box on screen', async () => {
  const { box, paint, ta, uploads } = boot();
  box.querySelector('.cbox2')._c.attachFiles([{ name: 'a.txt', type: 'text/plain', size: 1 }]);
  paint({ state: 'working' });
  uploads[0]('/p/a.txt');
  await settle();
  assert.deepStrictEqual(tiles(box), ['/p/a.txt']);
  assert.strictEqual(ta().value, '');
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

test('a file that finishes uploading after a look at another chat becomes a tile and leaves the text alone', async () => {
  const { box, paint, ta, uploads, drafts } = boot();
  box.querySelector('.cbox2')._c.attachFiles([{ name: 'a.txt', type: 'text/plain', size: 1 }]);
  paint({}, 'claude-b');
  paint({}, 'claude-a');
  type(ta(), 'see the file');
  uploads[0]('/p/a.txt');
  await settle();
  assert.deepStrictEqual(tiles(box), ['/p/a.txt']);
  assert.strictEqual(ta().value, 'see the file');
  assert.strictEqual(drafts['claude-a'], 'see the file');
});

test('a file that finishes uploading while another chat is open stays with its own chat', async () => {
  const { box, paint, ta, uploads, drafts } = boot();
  type(ta(), 'look');
  box.querySelector('.cbox2')._c.attachFiles([{ name: 'a.txt', type: 'text/plain', size: 1 }]);
  paint({}, 'claude-b');
  uploads[0]('/p/a.txt');
  await settle();
  assert.deepStrictEqual(tiles(box), []);
  paint({}, 'claude-a');
  assert.deepStrictEqual(tiles(box), ['/p/a.txt']);
  assert.strictEqual(drafts['claude-a'], 'look');
});

const PICS = [{ name: 'a.png', type: 'image/png', size: 1 }, { name: 'b.pdf', type: 'application/pdf', size: 1 }];
test('attached files go out behind the text, and a refused send brings the tiles back', async () => {
  const env = boot(), { box, ta, uploads, calls, sends } = env;
  box.querySelector('.cbox2')._c.attachFiles(PICS);
  type(ta(), 'look');
  assert.deepStrictEqual(tiles(box), ['uploading', 'uploading']);
  uploads[0]('/p/a.jpg');
  await settle();
  uploads[1]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(tiles(box), ['/p/a.jpg', '/p/b.pdf']);
  enter(ta());
  assert.strictEqual(calls[0].body.text, 'look\n\n/p/a.jpg /p/b.pdf');
  assert.deepStrictEqual(tiles(box), []);
  sends[0].fail();
  await settle();
  assert.strictEqual(ta().value, 'look');
  assert.deepStrictEqual(attached(env), ['/p/a.jpg', '/p/b.pdf']);
});

const shows = (box, sel) => !!box.querySelector(sel) && !box.querySelector(sel).classList.contains('hidden');
test('a message sent while files upload goes out by itself once they are all in, with the text as it is then', async () => {
  const env = boot(), { box, ta, uploads, calls, sends } = env;
  box.querySelector('.cbox2')._c.attachFiles(PICS);
  type(ta(), 'look');
  enter(ta());
  enter(ta());
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(ta().value, 'look');
  assert.ok(shows(box, '.cwait') && !shows(box, '.csend'));
  assert.deepStrictEqual(tiles(box), ['uploading', 'uploading']);
  uploads[0]('/p/a.jpg');
  await settle();
  assert.deepStrictEqual(calls, []);
  type(ta(), 'look here');
  uploads[1]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(calls.map(c => [c.ep, c.body.text]), [['send', 'look here\n\n/p/a.jpg /p/b.pdf']]);
  assert.strictEqual(ta().value, '');
  assert.deepStrictEqual(tiles(box), []);
  assert.ok(!shows(box, '.cwait') && shows(box, '.csend'));
  sends[0].fail();
  await settle();
  assert.strictEqual(ta().value, 'look here');
  assert.deepStrictEqual(attached(env), ['/p/a.jpg', '/p/b.pdf']);
});

test('a message waiting for its file goes out from its own chat, also while another chat is open', async () => {
  const { box, paint, ta, uploads, calls, drafts } = boot();
  box.querySelector('.cbox2')._c.attachFiles([PICS[1]]);
  type(ta(), 'look');
  enter(ta());
  paint({}, 'claude-b');
  type(ta(), 'for b');
  uploads[0]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(calls.map(c => [c.body.session, c.body.text]), [['claude-a', 'look\n\n/p/b.pdf']]);
  assert.strictEqual(ta().value, 'for b');
  assert.strictEqual(drafts['claude-a'], '');
});

test('a message waiting for its file goes out once after a look at another chat and back', async () => {
  const { box, paint, ta, uploads, calls } = boot();
  box.querySelector('.cbox2')._c.attachFiles([PICS[1]]);
  type(ta(), 'look');
  enter(ta());
  paint({}, 'claude-b');
  paint({}, 'claude-a');
  assert.ok(shows(box, '.cwait'));
  uploads[0]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(calls.map(c => c.body.text), ['look\n\n/p/b.pdf']);
  assert.strictEqual(ta().value, '');
});

test('a message queued while its file uploads is still queued once the file is in', async () => {
  const { box, paint, ta, uploads, calls } = boot();
  paint({ state: 'working' });
  box.querySelector('.cbox2')._c.attachFiles([PICS[1]]);
  enter(ta());
  paint({ state: 'idle' });
  uploads[0]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(calls.map(c => c.ep), ['schedule']);
});

for (const [what, stop] of [['Cancel', '.cwait'], ['× on a file', '.cfile-x']]) test(what + ' keeps a waiting message in the box', async () => {
  const { box, ta, uploads, calls } = boot();
  box.querySelector('.cbox2')._c.attachFiles(PICS);
  type(ta(), 'look');
  enter(ta());
  box.querySelector(stop).fire('click');
  uploads[0]('/p/a.jpg');
  await settle();
  uploads[1]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(ta().value, 'look');
  assert.ok(shows(box, '.csend') && !shows(box, '.cwait'));
});

test('a failed upload keeps its tile and holds the message until it is tried again or removed', async () => {
  const env = boot(), { box, ta, uploads, breaks, files, calls, toasts, ctx } = env;
  box.querySelector('.cbox2')._c.attachFiles([PICS[1]]);
  type(ta(), 'look');
  enter(ta());
  breaks[0]();
  await settle();
  assert.deepStrictEqual(toasts, ['upload failed: no connection. Your message was not sent']);
  assert.strictEqual(box.querySelector('.cfile-err').kids[0], 'no connection');
  assert.strictEqual(ctx.FEAT.files.holds(), true);
  assert.ok(shows(box, '.csend') && !shows(box, '.cwait'));
  enter(ta());
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(toasts.length, 2);
  box.querySelector('.cfile-again').fire('click');
  assert.deepStrictEqual(tiles(box), ['uploading']);
  assert.strictEqual(files[1], files[0]);
  enter(ta());
  uploads[1]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(calls.map(c => c.body.text), ['look\n\n/p/b.pdf']);
  assert.strictEqual(ctx.FEAT.files.holds(), false);
});

test('a file that is too big has no Try again and does not hold a new version of the page', async () => {
  const { box, uploads, ctx } = boot();
  box.querySelector('.cbox2')._c.attachFiles([{ name: 'film.mp4', type: 'video/mp4', size: 200e6 }]);
  assert.strictEqual(uploads.length, 0);
  assert.ok(box.querySelector('.cfile-err'));
  assert.strictEqual(box.querySelector('.cfile-again'), null);
  assert.strictEqual(ctx.FEAT.files.holds(), false);
  box.querySelector('.cfile-x').fire('click');
  assert.deepStrictEqual(tiles(box), []);
});

test('a failed upload of a chat that is gone does not hold a new version of the page', async () => {
  const { box, breaks, ctx } = boot();
  box.querySelector('.cbox2')._c.attachFiles([PICS[1]]);
  breaks[0]();
  await settle();
  assert.strictEqual(ctx.FEAT.files.holds(), true);
  ctx.claudeOf = () => null;
  assert.strictEqual(ctx.FEAT.files.holds(), false);
});

test('a waiting message with a key in it is not sent from a chat that is not on screen, and says so', async () => {
  const { box, paint, ta, uploads, calls, toasts } = boot();
  box.querySelector('.cbox2')._c.attachFiles([PICS[1]]);
  type(ta(), 'look');
  enter(ta());
  type(ta(), 'look ' + 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8');
  paint({}, 'claude-b');
  uploads[0]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(calls, []);
  assert.match(toasts[0], /^Not sent: there is a key/);
  paint({}, 'claude-a');
  assert.match(ta().value, /^look ghp_/);
});

test('a built-in command goes out at once while a file uploads or has failed, and the file stays', async () => {
  const env = boot(), { box, ta, uploads, breaks, calls } = env;
  box.querySelector('.cbox2')._c.attachFiles(PICS);
  type(ta(), '/context');
  enter(ta());
  assert.deepStrictEqual(calls.map(c => c.body.text), ['/context']);
  breaks[0]();
  await settle();
  uploads[1]('/p/b.pdf');
  await settle();
  type(ta(), '/usage');
  enter(ta());
  assert.deepStrictEqual(calls.map(c => c.body.text), ['/context', '/usage']);
  assert.deepStrictEqual(attached(env), ['/p/b.pdf']);
});

test('a waiting message that became a shell command is not run by itself', async () => {
  const { box, ta, uploads, calls, ctx, toasts } = boot(), ran = [];
  ctx.FEAT.shell = { is: v => v.startsWith('!'), bar: () => null, run: async (name, v) => { ran.push(v); return true; } };
  box.querySelector('.cbox2')._c.attachFiles([PICS[1]]);
  type(ta(), 'look');
  enter(ta());
  type(ta(), '!ls');
  uploads[0]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual([calls, ran, ta().value, toasts.length], [[], [], '!ls', 1]);
});

test('a tile shows how far its upload is, also after a look at another chat', async () => {
  const { box, paint, uploads, progress } = boot();
  const loads = () => box.querySelector('.cfiles').children.map(el => el.querySelector('.cfile-pct')?.kids[0] || (el.querySelector('.spin') ? 'spinner' : 'done'));
  box.querySelector('.cbox2')._c.attachFiles(PICS);
  assert.deepStrictEqual(loads(), ['spinner', 'spinner']);
  progress[0](0.426);
  assert.deepStrictEqual(loads(), ['42%', 'spinner']);
  assert.strictEqual(box.querySelector('.cfile-fill').style.width, '42.6%');
  paint({}, 'claude-b');
  progress[0](0.8);
  paint({}, 'claude-a');
  assert.deepStrictEqual(loads(), ['80%', 'spinner']);
  progress[0](1);
  assert.deepStrictEqual(loads(), ['spinner', 'spinner']);
  uploads[0]('/p/a.jpg');
  await settle();
  assert.deepStrictEqual(loads(), ['done', 'spinner']);
  box.querySelector('.cfiles').children[1].querySelector('.cfile-x').fire('click');
  progress[1](0.5);
  assert.deepStrictEqual(loads(), ['done']);
});

test('× stops an upload that hangs, so the next file starts and the message can go out', async () => {
  const env = boot(), { box, uploads, toasts, ctx } = env;
  box.querySelector('.cbox2')._c.attachFiles(PICS);
  box.querySelector('.cfile-x').fire('click');
  await settle();
  assert.strictEqual(uploads.length, 2);
  uploads[1]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(attached(env), ['/p/b.pdf']);
  assert.deepStrictEqual(toasts, []);
  assert.strictEqual(ctx.FEAT.files.holds(), false);
});

test('× takes a tile off, also while it uploads', async () => {
  const env = boot(), { box, uploads } = env;
  box.querySelector('.cbox2')._c.attachFiles(PICS);
  const drop = () => box.querySelector('.cfile-x').fire('click');
  drop();
  uploads[0]('/p/a.jpg');
  await settle();
  uploads[1]('/p/b.pdf');
  await settle();
  assert.deepStrictEqual(tiles(box), ['/p/b.pdf']);
  drop();
  assert.deepStrictEqual(attached(env), []);
});

test('a drawing takes the place of its picture, and is added when that is gone', async () => {
  const env = boot(), { uploads, ctx } = env, { files, quotes } = ctx.FEAT;
  quotes.addFile('claude-a', '/p/a.jpg', 'a.png');
  files.upload('claude-a', [{ name: 'drawn.png', type: 'image/png', size: 1 }], '/p/a.jpg');
  assert.strictEqual(files.holds(), true);
  uploads[0]('/p/drawn.jpg');
  await settle();
  assert.deepStrictEqual(attached(env), ['/p/drawn.jpg']);
  assert.strictEqual(files.holds(), false);
  files.upload('claude-a', [{ name: 'drawn.png', type: 'image/png', size: 1 }], '/p/drawn.jpg');
  quotes.remove('claude-a', quotes.load('claude-a')[0].id);
  uploads[1]('/p/again.jpg');
  await settle();
  assert.deepStrictEqual(attached(env), ['/p/again.jpg']);
});

test('in shell mode a dropped file is an argument of the command', async () => {
  const { box, ta, uploads, ctx } = boot();
  ctx.FEAT.shell = { is: v => v.startsWith('!'), bar: () => null };
  type(ta(), '!ls');
  box.querySelector('.cbox2')._c.attachFiles([PICS[1]]);
  uploads[0]('/p/b.pdf');
  await settle();
  assert.strictEqual(ta().value, '!ls /p/b.pdf ');
  assert.deepStrictEqual(tiles(box), []);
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

test('a refused send takes its echo out even while a selection holds the chat repaint', async () => {
  const { box, ta, sends, ctx } = boot();
  ctx.chatSelected = () => true;
  const echoes = () => box.walk().filter(el => el.classList.contains('pending'));
  type(ta(), 'hello');
  enter(ta());
  assert.strictEqual(echoes().length, 1);
  sends[0].fail();
  await settle();
  assert.strictEqual(echoes().length, 0);
});

test('the context meter is a line filled to the used share, with a notch only for an auto-compact point', () => {
  const document = { createElement: tag => new El(tag), createTextNode: t => t };
  const ctx = vm.createContext({ document, feat: () => [] });
  vm.runInContext(part('const h = (tag', 'const esc = ') + part('const fmtTok', 'const restingState') + ';this.ctxMeter = ctxMeter;', ctx);
  const meter = c => ctx.ctxMeter('claude-a', { ctx: c });
  const el = meter({ used: 130000, window: 200000, compactAt: 184000 });
  assert.ok(el.classList.contains('warn'));
  assert.strictEqual(el.querySelector('.cx-line').style.cssText, '--p:65');
  assert.strictEqual(el.querySelector('.cx-m').style.cssText, 'left:92%');
  assert.strictEqual(meter({ used: 1000, window: 200000 }).querySelector('.cx-line').style.cssText, '--p:2');
  assert.strictEqual(meter({ used: 1000, window: 200000 }).querySelector('.cx-m'), null);
  assert.strictEqual(meter({ used: 0, window: 200000 }), null);
});

test('the placeholder and the send button name the agent of the chat', () => {
  for (const [agent, name, reads] of [['claude', 'Claude', 'right away'], ['codex', 'Codex', 'when the turn ends']]) {
    const { box, paint, ta } = boot({ agent, follow: 'steer' });
    assert.strictEqual(ta().placeholder, `Message ${name}…`);
    paint({ state: 'working' });
    assert.strictEqual(box.walk().find(el => el.classList.contains('csend') && !el.classList.contains('cstop')).title, `send now — ${name} reads it ${reads} (Enter)`);
  }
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

const button = (box, label) => box.walk().find(el => el.tagName === 'BUTTON' && words(el) === label);

test('a message whose answer was lost says so, then offers Send again, and a double press sends once', async () => {
  const { box, paint, ta, ctx, sends, calls, toasts } = boot();
  type(ta(), 'look /p/a.png');
  enter(ta());
  type(ta(), 'next thought');
  sends[0].lose();
  await settle();
  assert.match(words(box), /Not confirmed · checking…/);
  assert.strictEqual(button(box, 'Send again'), undefined);
  assert.strictEqual(ta().value, 'next thought');
  assert.deepStrictEqual(toasts, []);
  ctx.READ_AT.set('claude-a', Date.now() + 40000);
  paint({});
  const again = button(box, 'Send again');
  again.fire('click'); again.fire('click');
  assert.deepStrictEqual(calls.map(c => c.body.text), ['look /p/a.png', 'look /p/a.png']);
  assert.match(words(box), /sending…/);
  sends[1].ok();
  await settle();
  assert.match(words(box), / sent/);
  assert.strictEqual(button(box, 'Send again'), undefined);
});

test('a look at another chat keeps a message that is not confirmed in its own', async () => {
  const { box, paint, ta, sends, toasts } = boot();
  type(ta(), 'one');
  enter(ta());
  paint({}, 'claude-b');
  sends[0].lose();
  await settle();
  assert.doesNotMatch(words(box), /Not confirmed/);
  assert.match(toasts[0], /^Not confirmed/);
  paint({}, 'claude-a');
  assert.match(words(box), /Not confirmed/);
});

test('a refused Send again puts the text back in the box, and Discard forgets the message', async () => {
  const { box, paint, ta, ctx, sends, calls } = boot();
  const lose = async text => { type(ta(), text); enter(ta()); sends.at(-1).lose(); await settle(); ctx.READ_AT.set('claude-a', Date.now() + 40000); paint({}); };
  await lose('one');
  button(box, 'Send again').fire('click');
  sends[1].fail();
  await settle();
  assert.strictEqual(ta().value, 'one');
  assert.doesNotMatch(words(box), /Not confirmed/);
  await lose('two');
  button(box, 'Discard').fire('click');
  assert.doesNotMatch(words(box), /Not confirmed/);
  assert.strictEqual(calls.length, 3);
});

const KEY = 'ghp_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6', OTHER = 'npm_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6';
const pasteInto = (ta, text) => { const got = { stopped: false }; ta.fire('paste', { clipboardData: { getData: () => text, files: [] }, preventDefault() { got.stopped = true; } }); if (!got.stopped) type(ta, ta.value + text); return got.stopped; };
const card = box => box.querySelector('.kcard');
const press = (box, label) => box.walk().find(el => el.tagName === 'BUTTON' && (words(el) || el.textContent) === label || el.textContent === label).fire('click');
const nameInputs = box => box.walk().filter(el => el.classList.contains('kc-name'));

test('a pasted key opens a card, and the text gets the name instead of the key', async () => {
  const { box, ta, calls, sends, drafts } = boot();
  type(ta(), 'here: ');
  ta().selectionStart = ta().selectionEnd = 6;
  assert.strictEqual(pasteInto(ta(), `use ${KEY} now`), true);
  assert.strictEqual(ta().value, 'here: ');
  assert.ok(!words(box).includes(KEY));
  enter(ta());
  assert.deepStrictEqual(calls, []);
  nameInputs(box)[0].value = 'MY_TOKEN';
  press(box, 'Save to .env');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(calls)), [{ ep: 'secret/save', body: { session: 'claude-a', items: [{ name: 'MY_TOKEN', value: KEY }], replace: [] } }]);
  sends[0].ok();
  await settle();
  assert.strictEqual(card(box), null);
  assert.strictEqual(ta().value, 'here: use MY_TOKEN is saved in .env now');
  assert.ok(!JSON.stringify(drafts).includes(KEY));
});

test('several keys in one paste get their own names, and the same key asks once', () => {
  const { box, ta } = boot();
  pasteInto(ta(), `${KEY} ${OTHER} ${KEY} ${KEY.replace('a1', 'z9')}`);
  assert.deepStrictEqual(nameInputs(box).map(i => i.value), ['GITHUB_TOKEN', 'NPM_TOKEN', 'GITHUB_TOKEN_2']);
});

test('a name already in the file is replaced only after a second press', async () => {
  const { box, ta, calls, sends } = boot();
  pasteInto(ta(), KEY);
  press(box, 'Save to .env');
  sends[0].ok({ ok: false, exists: ['GITHUB_TOKEN'] });
  await settle();
  assert.match(box.querySelector('.kc-note').textContent, /GITHUB_TOKEN is already in \.env/);
  press(box, 'Replace in .env');
  assert.deepStrictEqual([...calls[1].body.replace], ['GITHUB_TOKEN']);
});

test('a failed save keeps the card, and the key can still go in as text', async () => {
  const { box, ta, calls, sends } = boot();
  pasteInto(ta(), KEY);
  press(box, 'Save to .env');
  sends[0].fail();
  await settle();
  assert.strictEqual(box.querySelector('.kc-note').textContent, 'no connection');
  press(box, 'Paste as text');
  assert.strictEqual(ta().value, KEY);
  enter(ta());
  assert.strictEqual(calls.at(-1).body.text, KEY);
});

test('a key that came in without a paste is stopped on send and stays out of the draft', async () => {
  const { box, ta, calls, sends, drafts } = boot();
  type(ta(), `run it with ${KEY}`);
  assert.strictEqual(drafts['claude-a'], 'run it with [hidden]');
  enter(ta());
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(ta().value, `run it with ${KEY}`);
  press(box, 'Save to .env');
  sends[0].fail();
  await settle();
  assert.strictEqual(ta().value, `run it with ${KEY}`);
  press(box, 'Send as text');
  assert.strictEqual(calls.at(-1).body.text, `run it with ${KEY}`);
});

test('a look at another chat keeps an open card and a typed key', () => {
  const { box, paint, ta, keys } = boot();
  type(ta(), `try ${OTHER}`);
  assert.strictEqual(keys.holds(), true);
  paint({}, 'claude-b');
  assert.strictEqual(card(box), null);
  assert.strictEqual(keys.holds(), true);
  paint({}, 'claude-a');
  assert.strictEqual(ta().value, `try ${OTHER}`);
  type(ta(), '');
  assert.strictEqual(keys.holds(), false);
  pasteInto(ta(), KEY);
  nameInputs(box)[0].value = 'MINE';
  paint({}, 'claude-b');
  assert.strictEqual(card(box), null);
  assert.strictEqual(keys.holds(), true);
  paint({}, 'claude-a');
  assert.strictEqual(nameInputs(box)[0].value, 'MINE');
  press(box, 'Paste as text');
  assert.strictEqual(ta().value, KEY);
  assert.strictEqual(keys.holds(), false);
});

test('a save that ends while another chat is open reaches the text of its own chat', async () => {
  const { box, paint, ta, sends, drafts, keys } = boot();
  pasteInto(ta(), `use ${KEY}`);
  press(box, 'Save to .env');
  paint({}, 'claude-b');
  sends[0].ok();
  await settle();
  assert.strictEqual(ta().value, '');
  paint({}, 'claude-a');
  assert.strictEqual(ta().value, 'use GITHUB_TOKEN is saved in .env');
  type(ta(), `run ${KEY}`);
  enter(ta());
  press(box, 'Save to .env');
  paint({}, 'claude-b');
  sends[1].ok();
  await settle();
  assert.strictEqual(drafts['claude-a'], 'run GITHUB_TOKEN is saved in .env');
  paint({}, 'claude-a');
  assert.strictEqual(ta().value, 'run GITHUB_TOKEN is saved in .env');
  assert.strictEqual(keys.holds(), false);
});

test('a save that fails while another chat is open says so and keeps the paste', async () => {
  const { box, paint, ta, sends, toasts } = boot();
  pasteInto(ta(), KEY);
  press(box, 'Save to .env');
  paint({}, 'claude-b');
  sends[0].fail();
  await settle();
  assert.deepStrictEqual(toasts, ['The key was not saved: no connection']);
  paint({}, 'claude-a');
  assert.strictEqual(box.querySelector('.kc-note').textContent, 'no connection');
  press(box, 'Paste as text');
  assert.strictEqual(ta().value, KEY);
});

test('a paste large enough for a file is checked first and uploaded without the key', async () => {
  const { box, ta, sends, files } = boot();
  const long = 'log line\n'.repeat(5000);
  assert.strictEqual(pasteInto(ta(), long + KEY), true);
  assert.deepStrictEqual(files, []);
  press(box, 'Save to .env');
  sends[0].ok();
  await settle();
  assert.strictEqual(files.length, 1);
  assert.strictEqual(files[0].text, long + 'GITHUB_TOKEN is saved in .env');
});

test('a paste without a key goes in as before', () => {
  const { box, ta } = boot();
  assert.strictEqual(pasteInto(ta(), 'plain words'), false);
  assert.strictEqual(card(box), null);
});

const line = box => box.querySelector('.sugline');
const offered = (text = 'Run the tests', id = 's1') => {
  const env = boot({ phone: true });
  env.lv.suggestion = { id, text };
  env.ctx.FEAT.suggest.onState();
  return env;
};

test('on the phone a suggestion shows as plain text, and a tap puts it in the box without sending', () => {
  const { box, ta, calls, drafts } = offered('<b>Run</b> the tests');
  const tap = line(box);
  assert.deepStrictEqual(tap.kids, ['<b>Run</b> the tests']);
  ta().focused = [];
  tap.fire('click');
  assert.strictEqual(ta().value, '<b>Run</b> the tests');
  assert.strictEqual(drafts['claude-a'], '<b>Run</b> the tests');
  assert.strictEqual(ta().focused.length, 1);
  assert.strictEqual(line(box), null);
  tap.fire('click');
  assert.strictEqual(ta().value, '<b>Run</b> the tests');
  assert.deepStrictEqual(calls, []);
});

test('typing drops the suggestion for good, and the next one shows again', () => {
  const { box, ta, lv, ctx } = offered();
  ta().value = 'n';
  ta().fire('input');
  assert.strictEqual(line(box), null);
  ta().value = '';
  ta().fire('input');
  assert.strictEqual(line(box), null);
  lv.suggestion = { id: 's2', text: 'Commit it' };
  ctx.FEAT.suggest.onState();
  assert.deepStrictEqual(line(box).kids, ['Commit it']);
});

test('no suggestion over a draft or an attached file, a card, a queued message, a running turn or with the switch off', () => {
  const none = change => {
    const env = offered();
    assert.ok(line(env.box));
    change(env);
    env.ctx.FEAT.suggest.boxChanged(env.box.querySelector('.cbox2'));
    assert.strictEqual(line(env.box), null, String(change));
  };
  none(({ ta }) => { ta().value = '/p/shot.png '; });
  none(({ asks }) => asks.push({ id: 'q:1' }));
  none(({ lv }) => lv.inbox.push({ id: 'm-1', text: 'x', at: 0 }));
  none(({ ctx }) => ctx.S.claude.schedule.push({ session: 'claude-a', whenFree: true, state: 'waiting' }));
  none(({ ctx }) => { ctx.PENDING['claude-a'] = [{ text: 'x' }]; });
  none(({ lv }) => { lv.state = 'working'; });
  none(({ lv }) => { lv.stale = true; });
  none(({ lv }) => { delete lv.suggestion; });
  none(({ ctx }) => { ctx.S.settings.promptSuggestions = false; });
  none(({ ctx }) => { ctx.claudeOf('claude-a').state = 'working'; });
});

test('on the computer there is no suggestion line', () => {
  const env = boot();
  env.lv.suggestion = { id: 's1', text: 'Run the tests' };
  env.ctx.FEAT.suggest.onState();
  assert.strictEqual(line(env.box), null);
});

test('Stop says stopped only when the request got through', async () => {
  const env = boot();
  env.paint({ state: 'working' });
  env.stop().fire('click'); env.sends.at(-1).fail(); await settle();
  assert.deepStrictEqual(env.toasts, ['no connection']);
  env.stop().fire('click'); env.sends.at(-1).ok(); await settle();
  assert.deepStrictEqual(env.toasts, ['no connection', 'stopped']);
});
