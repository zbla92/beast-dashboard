const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SHARED_CHAT = require('../public/shared-chat.js');
const { signalOf } = SHARED_CHAT;

const pub = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(pub, f), 'utf8');
const app = read('app.js'), html = read('index.html');
const line = name => app.match(new RegExp(`^const ${name} = .*$`, 'm'))?.[0] || '';
const fn = name => app.match(new RegExp(`^function ${name}\\(.*?^\\}$`, 'ms'))?.[0] || '';
const words = app.slice(app.indexOf('const STATUS_WORDS'), app.indexOf('// which Claude on a project'));

const chat = (name, key, cl) => ({ name, claude: { state: key === 'done' ? 'needs-you' : 'working', label: name, status: { key: key === 'done' ? 'idle' : key, agents: 0, commands: 0, queued: 0 }, ...cl } });
const boot = () => {
  const live = { textContent: '' };
  const ctx = vm.createContext({ signalOf, S: { runtime: { sessions: [] } }, TERM: { open: false, active: null }, $: () => live, sessTitle: s => s.name });
  vm.runInContext([line('plural'), words, app.match(/^const announced = .*$/m)?.[0], fn('announce')].join('\n'), ctx);
  return { ctx, live, say: (...sessions) => { live.textContent = ''; ctx.S.runtime.sessions = sessions; vm.runInContext('announce()', ctx); return live.textContent; } };
};

test('a chat that starts to need the user is announced once', () => {
  const { say } = boot();
  assert.strictEqual(say(chat('claude-a', 'permission')), '');
  assert.strictEqual(say(chat('claude-a', 'working')), '');
  assert.strictEqual(say(chat('claude-a', 'permission')), 'claude-a: Needs permission');
  assert.strictEqual(say(chat('claude-a', 'permission')), '');
});

test('work in the background is silent, a chat that finished is announced', () => {
  const { ctx, say } = boot();
  say(chat('claude-a', 'working'), chat('claude-b', 'working'));
  assert.strictEqual(say(chat('claude-a', 'working'), chat('claude-b', 'command')), '');
  assert.strictEqual(say(chat('claude-a', 'done'), chat('claude-b', 'command')), 'claude-a: Done');
  Object.assign(ctx.TERM, { open: true, active: 'claude-b' });
  assert.strictEqual(say(chat('claude-a', 'done'), chat('claude-b', 'limit')), 'claude-b: Usage limit');
});

test('the title bar pill fades in only when the status of its chat changed', () => {
  const faded = [];
  const ctx = vm.createContext({
    FEAT: {}, SHARED_CHAT, signalOf, S: { wip: { roots: [] } }, IS_PHONE: false, isPhone: () => false, Date, ico: () => null, document: { addEventListener() {} }, setTimeout: () => 1, clearTimeout() {},
    h: (tag, attrs, ...kids) => ({ tag, ...attrs, kids }), fadeIn: el => faded.push(el.class),
  });
  vm.runInContext([line('plural'), words, read('f-signal.js'), read('f-status.js')].join('\n'), ctx);
  const title = key => ctx.FEAT.status.titleLine('claude-a', chat('claude-a', key).claude);
  title('working'); title('working');
  assert.deepStrictEqual(faded, []);
  title('permission');
  assert.deepStrictEqual(faded, ['sgp sig-you sig-tag sig-bold']);
  title('permission');
  assert.strictEqual(faded.length, 1);
});

test('toasts and the hidden announcer are live regions', () => {
  assert.match(html, /id="toasts" role="status"/);
  assert.match(html, /class="sr-only" id="announce" role="status"/);
  assert.match(read('style.css'), /\.sr-only \{[^}]*clip-path: inset\(50%\)/);
});

test('pressed rows, touch areas of 44 px and a fade that respects reduced motion', () => {
  const flat = read('f-railflat.css'), style = read('style.css'), inputs = read('f-inputs.css');
  assert.match(flat, /\.rrow:active, \.titem:not\(\.gs-row\):active/);
  assert.match(style, /\.tb:active/);
  assert.match(style, /\.tg-sum:active/);
  assert.match(inputs, /\.hm-rng > \.segb\)::after \{[^}]*44px/);
  assert.match(style, /prefers-reduced-motion: no-preference\) \{ \.fresh \{ animation: fresh \.16s/);
});

test('the touch area of a copy button stays on the button, so a wide table can be dragged sideways', () => {
  assert.match(read('f-inputs.css'), /:is\(\[aria-label\^='copy' i\][^{]*::after \{[^}]*position: absolute/);
  assert.match(read('f-preview.css'), /^\.mcopy \{ position: absolute;/m);
  assert.match(read('f-table.css'), /^\.mtcopy \{ position: relative;/m);
});

test('working dots breathe with opacity and transform only, and the avatar stays square', () => {
  const rail = read('f-railflat.css'), style = read('style.css');
  assert.match(style, /@keyframes rot \{ from \{ transform: rotate\(0deg\); \} to \{ transform: rotate\(360deg\); \} \}/);
  assert.match(rail, /\.rwk i \{[^}]*animation: rwk [\d.]+s ease-in-out infinite/);
  const frames = rail.match(/@keyframes rwk \{(.*)\}$/m)[1];
  assert.deepStrictEqual([...new Set([...frames.matchAll(/([a-z-]+):/g)].map(m => m[1]))], ['opacity', 'transform']);
  assert.doesNotMatch(rail, /\.av[^{]*\{[^}]*border-radius: 50%/);
  assert.doesNotMatch(rail, /animation: rot/);
});

test('a side panel moves only what is on screen, and not when the chat was switched', () => {
  const moved = [];
  const part = (name, top) => ({ name, left: 400, box: () => ({ left: el(name).left, right: el(name).left + 600, top, bottom: top + 50, width: 600, height: 50 }) });
  const parts = [part('seen', 100), part('below', 5000)];
  const el = name => parts.find(p => p.name === name);
  for (const p of parts) Object.assign(p, { getBoundingClientRect: p.box, matches: () => false, parentElement: { matches: s => s === '.conv' }, animate: frames => { moved.push([p.name, frames[0].transform]); return { cancel() {} }; } });
  const classes = new Set();
  const main = { offsetWidth: 1, classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) } };
  const kept = [], scroller = { _scroll: { following: true, keep: (change, el) => { change(); kept.push(el.name); } } };
  const chat = { classList: { contains: () => false }, getBoundingClientRect: () => ({ top: 0, bottom: 800 }), querySelectorAll: () => parts, querySelector: () => scroller };
  const ctx = vm.createContext({ FEAT: {}, TERM: { active: 'a' }, $: sel => sel === '.termmain' ? main : chat, matchMedia: () => ({ matches: false }), isPhone: () => false });
  vm.runInContext(read('f-pane.js'), ctx);
  const open = () => { for (const p of parts) p.left -= 80; };
  ctx.FEAT.pane.glide(open);
  assert.deepStrictEqual([moved.length, classes.has('pane-still')], [0, true]);
  ctx.FEAT.pane.termShown();
  assert.strictEqual(classes.has('pane-still'), false);
  ctx.FEAT.pane.glide(open);
  assert.deepStrictEqual(moved, [['seen', 'translate(80px, 0px)']]);
  assert.deepStrictEqual(kept, ['seen']);
});

test('opening the side chat focuses its field without scrolling the chat away', () => {
  assert.match(read('f-side.js'), /side-ta.{0,10}focus\(\{ preventScroll: true \}\)/);
});
