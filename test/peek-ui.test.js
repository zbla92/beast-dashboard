const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'public');
const src = fs.readFileSync(path.join(pub, 'f-peek.js'), 'utf8');
const constSource = name => {
  const start = src.indexOf(`  const ${name} = `);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n', start) + 1);
};
const sandbox = { MIN_W: 480, MAX_DEFAULT: 1100, MIN_CHAT: 360, EDITS: ['Edit', 'MultiEdit', 'Write'] };
vm.runInNewContext(['defaultWidth', 'clampWidth', 'insetOf', 'firstScope', 'editCounts', 'cardSig', 'closing', 'pillText', 'readsOf', 'groupsOf', 'barLines', 'blockStarts', 'nextBlock'].map(constSource).join('\n') + 'Object.assign(this, { defaultWidth, clampWidth, insetOf, firstScope, editCounts, cardSig, closing, pillText, readsOf, groupsOf, barLines, blockStarts, nextBlock });', sandbox);
const { defaultWidth, clampWidth, insetOf, firstScope, editCounts, cardSig, closing, pillText, readsOf, groupsOf, barLines, blockStarts, nextBlock } = sandbox;

test('the default width leaves 400px for the chat, between 480 and 1100', () => {
  assert.strictEqual(defaultWidth(1000), 600);
  assert.strictEqual(defaultWidth(700), 480);
  assert.strictEqual(defaultWidth(2400), 1100);
});

test('a dragged width stays between the minimum and the room left for a 360px chat', () => {
  assert.strictEqual(clampWidth(200, 1200), 480);
  assert.strictEqual(clampWidth(900, 1200), 840);
  assert.strictEqual(clampWidth(undefined, 1440), 1040);
});

test('the chat inset never takes more than the frame minus 360px', () => {
  assert.strictEqual(insetOf(600, 1200), 600);
  assert.strictEqual(insetOf(1100, 1200), 840);
});

test('the panel opens on the last finished turn when there is one, else on uncommitted changes', () => {
  const items = [{ kind: 'undo', id: 'u', endAt: 5 }, { kind: 'turn', id: 't2', endAt: 9 }, { kind: 'turn', id: 't1', endAt: 4 }];
  assert.deepEqual(firstScope(items, false), { kind: 'turn', id: 't2' });
  assert.deepEqual(firstScope([], false), { kind: 'wip' });
});

test('the panel opens on Now while a turn runs and ignores an open turn when the chat is idle', () => {
  const items = [{ kind: 'turn', id: 't3', endAt: null }, { kind: 'turn', id: 't2', endAt: 9 }];
  assert.deepEqual(firstScope(items, true), { kind: 'turn', id: 't3' });
  assert.deepEqual(firstScope(items, false), { kind: 'turn', id: 't2' });
  assert.deepEqual(firstScope(items.slice(0, 1), false), { kind: 'wip' });
});

test('edit counts per file cover finished edits only', () => {
  const steps = [
    { k: 'tool', name: 'Edit', file: '/r/a.js', done: true }, { k: 'tool', name: 'Write', file: '/r/a.js', done: true }, { k: 'tool', name: 'MultiEdit', file: '/r/b.js', done: true },
    { k: 'tool', name: 'Edit', file: '/r/b.js', done: false }, { k: 'tool', name: 'Read', file: '/r/a.js', done: true }, { k: 'text' },
  ];
  assert.deepEqual([...editCounts(steps)], [['/r/a.js', 2], ['/r/b.js', 1]]);
});

test('a card reloads only when its own edit count or numbers change', () => {
  const e = { id: 't1', endAt: null };
  const before = cardSig(e, { a: 1, d: 1 }, 1);
  assert.strictEqual(cardSig(e, { a: 1, d: 1 }, 1), before);
  assert.notStrictEqual(cardSig(e, { a: 1, d: 1 }, 2), before);
  assert.notStrictEqual(cardSig(e, { a: 2, d: 1 }, 1), before);
  assert.notStrictEqual(cardSig({ id: 't1', endAt: 7 }, { a: 1, d: 1 }, 1), before);
});

test('the bar under the full-width panel says Waiting on you while the chat has an open request', () => {
  const start = src.indexOf('  function paintRet(cl) {');
  const shown = open => {
    const R = { ret: { replaceChildren(...els) { R.text = els.map(e => e.text).join('|'); } } };
    const ctx = vm.createContext({ R, FEAT: { pin: { waiting: name => (name === 'claude-x' ? open : 0) } }, TERM: { active: 'claude-x' }, statusKey: () => 'idle', statusTitle: () => 'Done', chatTitle: () => 'Shop', stCss: () => 'idle', icon: () => ({ text: '' }), h: (tag, props, text = '') => ({ text }) });
    vm.runInContext(src.slice(start, src.indexOf('\n  }\n', start) + 5) + 'paintRet({});', ctx);
    return [R.text, R.ret.className];
  };
  assert.deepStrictEqual(shown(1), ['|Shop|Waiting on you|', 'pk-ret st-idle waiting']);
  assert.deepStrictEqual(shown(0), ['|Shop|Done|', 'pk-ret st-idle']);
});

test('the follow pill says Following, or counts the edits that landed out of view', () => {
  assert.strictEqual(pillText(true, 3), 'Following');
  assert.strictEqual(pillText(false, 0), 'Follow');
  assert.strictEqual(pillText(false, 2), 'Follow ↓ 2');
});

test('the rail splits the changed files into edited and other, and lists reads and outside edits apart', () => {
  const items = [{ root: '/r', rel: 'a.js' }, { root: '/r', rel: 'b.js' }, { root: '/r', rel: 'c.js', live: true }];
  const steps = [{ k: 'tool', name: 'Read', file: '/r/a.js' }, { k: 'tool', name: 'Read', file: '/r/d.js' }, { k: 'tool', name: 'Read', file: '/r/d.js' }, { k: 'tool', name: 'Read', file: '/r/e.js' }, { k: 'tool', name: 'Edit', file: '/r/a.js' }, { k: 'text' }];
  assert.deepEqual(readsOf(steps), ['/r/a.js', '/r/d.js', '/r/e.js']);
  const g = groupsOf(items, { edited: new Set(['/r/a.js']), reads: readsOf(steps), outside: ['/x/z.js'] });
  assert.deepEqual(g.edited.map(x => x.rel), ['a.js', 'c.js']);
  assert.deepEqual(g.other.map(x => x.rel), ['b.js']);
  assert.deepEqual(g.reads, ['/r/d.js', '/r/e.js']);
  assert.deepEqual(g.outside, ['/x/z.js']);
});

test('the change bar marks the new-side numbers of added rows only', () => {
  const p = { hunks: [{ rows: [{ t: 'ctx', n: 3 }, { t: 'add', n: 4 }, { t: 'del', n: '' }, { t: 'add', n: 5 }] }, { rows: [{ t: 'add', n: 20 }] }] };
  assert.deepEqual([...barLines(p)], [4, 5, 20]);
});

test('N and P jump between blocks of added lines and wrap around', () => {
  const starts = blockStarts(new Set([20, 4, 5, 6, 21, 40]));
  assert.deepEqual(starts, [4, 20, 40]);
  assert.strictEqual(nextBlock(starts, 0, 1), 4);
  assert.strictEqual(nextBlock(starts, 4, 1), 20);
  assert.strictEqual(nextBlock(starts, 40, 1), 4);
  assert.strictEqual(nextBlock(starts, 20, -1), 4);
  assert.strictEqual(nextBlock(starts, 4, -1), 40);
  assert.strictEqual(nextBlock(starts, 0, -1), 40);
});

class El {
  constructor(tag, props = {}, kids = []) {
    Object.assign(this, { tag, attrs: {}, on: {}, dataset: {}, style: { setProperty() {} }, className: '', kids: [], hidden: false, clientWidth: 1400, scrollTop: 0 });
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') this.className = v;
      else if (k === 'data-seg') this.dataset.seg = v;
      else if (k.startsWith('on')) this.on[k.slice(2)] = [v];
      else this.attrs[k] = v;
    }
    this.append(...kids);
    const names = () => this.className.split(' ').filter(Boolean);
    this.classList = {
      contains: c => names().includes(c),
      add: c => { if (!names().includes(c)) this.className = [...names(), c].join(' '); },
      remove: c => { this.className = names().filter(x => x !== c).join(' '); },
      toggle: (c, on = !names().includes(c)) => { this.classList[on ? 'add' : 'remove'](c); return on; },
    };
  }
  get children() { return this.kids.filter(k => k instanceof El); }
  get childElementCount() { return this.children.length; }
  get text() { return this.textContent ?? this.kids.map(k => (k instanceof El ? k.text : String(k))).join(''); }
  append(...k) { this.kids.push(...k.filter(x => x != null && x !== false)); }
  replaceChildren(...k) { this.kids = []; this.textContent = undefined; this.append(...k); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { (this.on[type] ||= []).push(fn); }
  fire(type, ev = {}) { for (const fn of this.on[type] || []) fn({ target: this, preventDefault() {}, stopPropagation() {}, ...ev }); }
  contains(el) { return el === this || this.children.some(c => c.contains(el)); }
  querySelectorAll(sel) { const all = sel.slice(1).split('.'); return this.children.flatMap(c => [...(all.every(n => c.classList.contains(n)) ? [c] : []), ...c.querySelectorAll(sel)]); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); };
const turn = (more = {}) => ({ id: 't2', kind: 'turn', startAt: 1000, endAt: null, repos: [{ top: '/r', post: null, list: [] }], ...more });
const file = f => ({ f, s: 'M', a: 1, d: 0 });

async function boot({ state = 'working', ck = [turn()] } = {}) {
  const env = { ck, clock: 10000, lists: [file('a.js')], listFails: false, steps: [], transcript: null, calls: [], opened: [], menu: [], found: [], trees: [], timers: new Map(), keys: [] };
  const claude = { state, lastEventAt: 1 };
  const frames = new El('div');
  let nextTimer = 0;
  const stack = () => ({ list: new El('div'), items: [], set(items) { env.items = items; }, mark() {}, scrollTo() {}, total: () => ({ add: 0, del: 0 }), setAll() {}, allClosed: () => false, repaintAll() {}, reload() {} });
  const code = {
    stack, stat: () => Object.assign(new El('span'), { set() {} }), letter: () => new El('span'), icon: () => new El('i'), lines: () => new El('div'), parse: () => ({ hunks: [] }), changed: () => new Set(), hunks: () => new El('div'),
    rootForPath: p => (p.startsWith('/r/') ? { root: 'r', rel: p.slice(3) } : null), rootInfo: () => ({ path: '/r', name: 'r', branch: 'main' }), sessionRoots: () => ['r'], wsOf: () => ({}), pending: () => 0, detail: () => ({ files: [] }),
    quickOpen: (roots, anchor, pick) => env.found.push({ roots: [...roots], anchor, pick }), tree: (p, o) => env.trees.push({ id: p.id, open: o.onFile }), open: o => env.opened.push({ ...o }),
  };
  const ctx = vm.createContext({
    FEAT: { code, pane: { glide: change => change() }, pin: { waiting: () => 0 } }, S: { runtime: { sessions: [{ name: 'claude-a', claude }] } }, TERM: { open: true, active: 'claude-a' }, UI: {}, CHAT_FIRST_N: 40,
    document: { getElementById: () => frames, addEventListener: (type, fn) => env.keys.push(fn), activeElement: null, body: new El('body') },
    isPhone: () => false, hm: () => '12:00', loadShared: url => ctx.api(url), localStorage: { getItem: k => (k === 'bd.peek' ? '{"on":true}' : null), setItem() {} }, ResizeObserver: class { observe() {} },
    setTimeout: (fn, ms) => { env.timers.set(++nextTimer, { fn, ms }); return nextTimer; }, clearTimeout: id => env.timers.delete(id), queueMicrotask, clock: () => env.clock,
    h: (tag, props, ...kids) => new El(tag, props, kids.flat()), icon: () => new El('svg'), ico: () => new El('svg'), isBusy: c => c?.state === 'working', statusKey: () => 'idle', statusTitle: () => '', statusWord: () => 'Working', chatTitle: () => 'Shop', stCss: () => 'idle',
    durTxt: () => '1s', withoutLeadingPaths: s => s, plural: (n, w) => `${n} ${w}`, langOf: () => '', toast() {}, openMenu: (ev, items) => { env.menu = items; }, pushLayer() {}, popLayer() {}, feat() {}, renderTermPanel() {}, $: () => new El('div'),
    api: async url => {
      env.calls.push(url);
      if (url.startsWith('checkpoints/')) return { items: structuredClone(env.ck) };
      if (url.startsWith('turn-diff?')) { if (env.listFails) throw new Error('no diff'); return { list: env.lists }; }
      return url.startsWith('read/') ? { text: 'x', mtime: 1 } : null;
    },
    fetchTranscript: () => { env.calls.push('transcript'); return env.transcript ? env.transcript() : Promise.resolve({ turns: [{ role: 'assistant', steps: env.steps }] }); },
  });
  vm.runInContext('Date.now = () => clock();', ctx);
  vm.runInContext(src, ctx);
  const peek = vm.runInContext('FEAT.peek', ctx);
  const by = cls => frames.querySelector('.' + cls);
  peek.paint();
  await settle();
  const change = async more => { env.clock += 5000; claude.lastEventAt++; Object.assign(claude, more); peek.onState(); await settle(); };
  const run = async () => { const due = [...env.timers.values()]; env.timers.clear(); env.clock += 5000; due.forEach(t => t.fn()); await settle(); };
  const click = el => el.fire('click');
  const rels = () => [...env.items].map(x => x.rel);
  return { env, ctx, peek, claude, by, change, run, click, rels, follow: () => by('pk-follow').textContent, scope: () => by('pk-scope').children[0].textContent };
}

test('quick open and the Files tree open through the functions of the Code view', async () => {
  const t = await boot();
  t.click(t.by('pk-head').children.find(b => /^Open any file/.test(b.attrs.title)));
  assert.deepStrictEqual(t.env.found[0].roots, ['r']);
  t.env.found[0].pick('r', 'a.js');
  assert.ok(t.env.calls.includes('read/r?path=a.js'));
  t.env.keys[0]({ metaKey: true, code: 'KeyP', preventDefault() {}, stopPropagation() {} });
  assert.strictEqual(t.env.found.length, 2);
  t.click(t.by('pk-segs').children.find(b => b.dataset.seg === 'files'));
  assert.deepStrictEqual(t.env.trees.map(x => x.id), ['r']);
  t.env.trees[0].open({ path: 'b.js' });
  assert.ok(t.env.calls.includes('read/r?path=b.js'));
});

test('the Code view draws its own tree and quick open with the functions it hands the panel', () => {
  const code = fs.readFileSync(path.join(pub, 'f-code.js'), 'utf8');
  assert.match(code, /return \{ tabFiles, quickOpen, tree: treeRows,/);
  assert.match(code, /const loadDir = \(rel, box, depth\) => treeRows\(p, rows, rel, box, depth\);/);
  assert.match(code, /quickOpen\(\[C\.root\], D\.findBtn/);
});

test('follow turns off on the reader\'s own input and never on a scroll event', async () => {
  const t = await boot();
  await t.change();
  const scroll = t.by('pk-scroll'), host = t.by('pk');
  const after = act => { t.click(t.by('pk-follow')); assert.strictEqual(t.follow(), 'Following'); act(); return t.follow(); };
  assert.strictEqual(after(() => scroll.fire('wheel')), 'Follow');
  assert.strictEqual(after(() => scroll.fire('touchmove')), 'Follow');
  assert.strictEqual(after(() => scroll.fire('pointerdown')), 'Follow');
  assert.strictEqual(after(() => host.fire('keydown', { key: 'PageUp' })), 'Follow');
  assert.strictEqual(after(() => t.click(t.by('pk-row'))), 'Follow');
  assert.strictEqual(after(() => scroll.fire('scroll')), 'Following');
  assert.strictEqual(after(() => scroll.fire('pointerdown', { target: new El('div') })), 'Following');
  assert.strictEqual(after(() => host.fire('keydown', { key: 'a' })), 'Following');
});

test('a turn that is still being snapshotted keeps its live list and is asked for again until every repo has its post', async () => {
  const t = await boot();
  await t.change();
  t.env.ck = [turn({ endAt: 5000 })];
  await t.change({ state: 'needs-you' });
  assert.deepStrictEqual(t.rels(), ['a.js']);
  assert.ok(t.env.items[0].url.startsWith('turn-diff?'));
  assert.deepStrictEqual([...t.env.timers.values()].map(x => x.ms), [2500]);
  t.env.ck = [turn({ endAt: 5000, repos: [{ top: '/r', post: 'p', list: [file('b.js')] }] })];
  await t.run();
  assert.deepStrictEqual(t.rels(), ['b.js']);
  assert.ok(t.env.items[0].url.startsWith('checkpoint-diff?'));
  assert.strictEqual(t.env.timers.size, 0);
});

test('a failed turn diff list keeps the previous list and a failed transcript leaves the state alone', async () => {
  const t = await boot();
  await t.change();
  assert.deepStrictEqual(t.rels(), ['a.js']);
  const asked = () => t.env.calls.filter(c => c.startsWith('turn-diff?')).length;
  t.env.listFails = true;
  await t.change();
  assert.strictEqual(asked(), 2);
  assert.deepStrictEqual(t.rels(), ['a.js']);
  t.env.listFails = false;
  t.env.lists = [file('b.js')];
  t.env.transcript = () => Promise.reject(new Error('gone'));
  await t.change();
  assert.strictEqual(asked(), 2);
  assert.deepStrictEqual(t.rels(), ['a.js']);
});

test('closing the panel stops the Now refresh and nothing fetches while it is closed', async () => {
  const t = await boot();
  await t.change();
  t.claude.lastEventAt++;
  t.peek.onState();
  assert.strictEqual(t.env.timers.size, 1);
  t.peek.rightOpen('plan');
  assert.strictEqual(t.env.timers.size, 0);
  t.env.calls.length = 0;
  t.peek.paint();
  await t.change();
  assert.deepStrictEqual(t.env.calls, []);
});

test('a refresh that answers after the panel closed does not schedule another', async () => {
  const t = await boot();
  await t.change();
  t.env.steps = [{ k: 'tool', id: 's1', name: 'Edit', done: true, file: '/r/a.js' }];
  let answer;
  t.env.transcript = () => new Promise(r => { answer = r; });
  await t.change();
  t.peek.rightOpen('plan');
  answer({ turns: [{ role: 'assistant', steps: t.env.steps }] });
  await settle();
  assert.strictEqual(t.env.timers.size, 0);
});

test('a closed panel does not ask again for a turn that was still being snapshotted', async () => {
  const t = await boot({ state: 'needs-you', ck: [turn({ endAt: 5000 })] });
  assert.strictEqual(t.env.timers.size, 1);
  t.peek.rightOpen('plan');
  t.env.calls.length = 0;
  await t.run();
  assert.deepStrictEqual(t.env.calls, []);
});

test('Now only takes over the scope while the chat is busy and the reader has not picked one', async () => {
  const done = turn({ id: 't1', endAt: 5, repos: [{ top: '/r', post: 'p', list: [file('a.js')] }] });
  for (const [state, pick, want, dot] of [['needs-you', false, 'Last turn', true], ['working', false, 'Now', false], ['working', true, 'Uncommitted', true]]) {
    const t = await boot({ state: 'idle', ck: [done] });
    if (pick) { t.click(t.by('pk-scope')); t.env.menu.find(i => i.label === 'Uncommitted').onclick(); }
    t.env.ck = [turn(), done];
    await t.change({ state });
    assert.strictEqual(t.scope(), want);
    assert.strictEqual(t.by('pk-scope').classList.contains('new'), dot, want);
  }
});

test('the tool card open button opens the file as a plain path', async () => {
  const t = await boot();
  assert.strictEqual(t.peek.toolOpen({ name: 'Read', file: '/r/a.js' }), null);
  t.peek.toolOpen({ name: 'Edit', file: '/r/a.js' }).on.click[0]({ stopPropagation() {} });
  await settle();
  assert.ok(t.env.calls.includes('read/r?path=a.js'));
});
