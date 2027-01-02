const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SHARED_CHAT = require('../public/shared-chat.js');
const states = require('./fixtures/signals-state.json');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-home.js'), 'utf8');
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k != null), replaceChildren(...k) { this.kids = k; } });
const boot = sessions => {
  const opened = [];
  const ctx = vm.createContext({
    FEAT: { signal: { glyph: sig => sig.shape } }, SHARED_CHAT, h: node, S: { runtime: { sessions, idle: {}, external: [], containers: [] }, settings: {} },
    localStorage: { getItem: () => null }, isSpecRun: () => false, sessTitle: x => x.claude.label, openTerm: name => opened.push(name), plural: (n, w) => `${n} ${w}s`,
  });
  vm.runInContext(src, ctx);
  const now = cpuBy => ctx.FEAT.home.homeNow({ cpuBy });
  return { opened, now, card: cpuBy => now(cpuBy)[1] };
};
const session = label => ({ name: `claude-${label}`, claude: states.find(s => s.label === label).claude });
const sessions = states.map(s => session(s.label));
const lines = card => card.kids.filter(k => k.attrs.class === 'hm-cq').map(k => k.tag === 'button' ? k.kids.slice(1).map(x => String(x.kids[0])) : k.kids);

test('the Chats now card counts who needs you, who is new, what works and what is unanswered', () => {
  const { card } = boot(sessions);
  const got = lines(card(null));
  const { you, fresh, machine, open } = SHARED_CHAT.rollupOf(sessions.map(s => s.claude));
  assert.deepStrictEqual(got.map(l => l[1]), ['need you', 'new', 'working', 'unanswered', 'at the limit']);
  assert.deepStrictEqual([got[0][0], got[1][0], got[3][0]], [you, fresh, open].map(String));
  const rest = [...got[2][2].matchAll(/(\d+)/g)].map(m => Number(m[1]));
  assert.strictEqual(rest.reduce((a, b) => a + b, Number(got[2][0])), machine);
  assert.match(got[2][2], /^\d+ quiet · \d+ in background$/);
});

test('a line opens the first chat of its kind, with the glyph of the signal feature', () => {
  const { card, opened } = boot(sessions);
  const buttons = card(null).kids.filter(k => k.tag === 'button');
  for (const b of buttons) b.attrs.onclick();
  const first = id => sessions.find(s => SHARED_CHAT.signalOf(s.claude).id === id).name;
  assert.strictEqual(opened[1], first('done'));
  assert.strictEqual(opened[2], first('working'));
  assert.deepStrictEqual(buttons.map(b => b.kids[0].kids[0]), ['bang', 'check', 'dots', 'ask', 'bars']);
});

test('the counts stand in the card alone, and a page with no numbers to show has no empty row', () => {
  const { now } = boot(sessions);
  assert.strictEqual(now()[0], null);
});

test('with nothing open the card says so, and the CPU line shows only for a busy chat', () => {
  const { card } = boot([]);
  const el = card({ used: 77, chats: [], other: { pct: 77, top: null } });
  assert.deepStrictEqual(lines(el), [['Nothing is running and nothing waits for you']]);
  assert.strictEqual(el.kids.at(-1).textContent, '');
  assert.strictEqual(card({ used: 84, chats: [{ name: 'claude-a', title: 'worker-api', pct: 58, top: 'vitest', n: 14 }], other: { pct: 26, top: null } }), el);
  assert.strictEqual(el.kids.at(-1).textContent, '84% used: worker-api 58% (vitest ×14)');
});
