'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
const app = read('app.js'), src = app.slice(app.indexOf('const insetOf ='), app.indexOf('async function renderChatPane(')) + read('f-past.js');
const CHAT = 9000, VIEW = 900, PAD = 30000;

function boot({ more, pad: height, scrollTop }) {
  const pad = { style: { set height(v) { height = parseFloat(v); } }, get offsetHeight() { return height; } };
  const scroller = {
    clientHeight: VIEW, y: scrollTop, style: {}, addEventListener() {},
    get scrollHeight() { return height + CHAT; },
    get scrollTop() { return Math.min(this.y, this.scrollHeight - this.clientHeight); }, set scrollTop(v) { this.y = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); },
    getBoundingClientRect: () => ({ top: 0 }), querySelectorAll: () => [], querySelector: s => s === ':scope > .cpad' ? pad : null,
  };
  const box = { _past: { more, loading: true, scrolledAt: 0 }, querySelector: s => s === '.cscroll' ? scroller : null };
  const FEAT = {};
  const conv = { isConnected: true, getBoundingClientRect: () => ({ top: height - scroller.scrollTop }) };
  const ctx = vm.createContext({
    FEAT, ResizeObserver: class { observe() {} }, getComputedStyle: () => ({ paddingTop: '0px' }), setTimeout: () => 0, clearTimeout() {}, document: { body: { classList: { contains: () => false } } },
  });
  vm.runInContext(src, ctx);
  const chat = ctx.followChat(scroller, conv);
  chat.release();
  return { scroller, pad, chat, check: () => FEAT.past.check(box) };
}

test('older messages all loaded: the free space above stays while the reader is at the bottom', () => {
  const c = boot({ more: false, pad: PAD, scrollTop: PAD + CHAT - VIEW });
  c.chat.follow();
  c.check();
  assert.strictEqual(c.pad.offsetHeight, PAD);
  assert.strictEqual(c.scroller.scrollTop, PAD + CHAT - VIEW);
});

test('older messages all loaded: the free space goes once the reader scrolls above the first message', () => {
  const c = boot({ more: false, pad: PAD, scrollTop: PAD });
  c.check();
  assert.strictEqual(c.pad.offsetHeight, PAD);
  c.scroller.scrollTop = PAD - 1;
  c.check();
  assert.strictEqual(c.pad.offsetHeight, 0);
});

test('older messages all loaded: a chat shorter than the screen keeps no free space', () => {
  const c = boot({ more: false, pad: PAD, scrollTop: PAD + CHAT - VIEW });
  c.scroller.clientHeight = CHAT + 500;
  c.scroller.scrollTop = PAD - 500;
  c.chat.follow();
  c.check();
  assert.strictEqual(c.pad.offsetHeight, 0);
});

test('more older messages to load: the free space is filled up again', () => {
  const c = boot({ more: true, pad: 0, scrollTop: CHAT - VIEW });
  c.chat.follow();
  c.check();
  assert.strictEqual(c.pad.offsetHeight, PAD);
  assert.strictEqual(c.scroller.scrollTop, PAD + CHAT - VIEW);
});
