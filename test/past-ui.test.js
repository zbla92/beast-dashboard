'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-past.js'), 'utf8');
const CHAT = 9000, VIEW = 900, PAD = 30000;

function boot({ more, pad: height, scrollTop }) {
  const pad = { style: { set height(v) { height = parseFloat(v); } }, get offsetHeight() { return height; } };
  const scroller = {
    clientHeight: VIEW, scrollTop, style: {}, _touch: null, _follow: false,
    get scrollHeight() { return height + CHAT; },
    getBoundingClientRect: () => ({ top: 0 }), querySelectorAll: () => [], querySelector: s => s === ':scope > .cpad' ? pad : null,
  };
  const box = { _past: { more, loading: true, scrolledAt: 0 }, querySelector: s => s === '.cscroll' ? scroller : null };
  const FEAT = {};
  vm.runInNewContext(src, {
    FEAT, setTimeout: () => 0, clearTimeout() {}, document: { body: { classList: { contains: () => false } } },
    following: sc => sc._follow, pinBottom: sc => { sc.scrollTop = sc.scrollHeight - VIEW; },
  });
  return { scroller, pad, check: () => FEAT.past.check(box) };
}

test('older messages all loaded: the free space above stays while the reader is at the bottom', () => {
  const c = boot({ more: false, pad: PAD, scrollTop: PAD + CHAT - VIEW });
  c.scroller._follow = true;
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
  c.scroller._follow = true;
  c.check();
  assert.strictEqual(c.pad.offsetHeight, 0);
});

test('more older messages to load: the free space is filled up again', () => {
  const c = boot({ more: true, pad: 0, scrollTop: CHAT - VIEW });
  c.scroller._follow = true;
  c.check();
  assert.strictEqual(c.pad.offsetHeight, PAD);
  assert.strictEqual(c.scroller.scrollTop, PAD + CHAT - VIEW);
});
