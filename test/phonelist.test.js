const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SHARED_CHAT = require('../public/shared-chat.js');
const fixture = require('./fixtures/signals-state.json');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = read('app.js');
const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const line = name => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

class El {
  constructor(tag) { this.tag = tag; this.nodeType = 1; this.childNodes = []; this.attrs = {}; this.className = ''; this.on = {}; this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, f) { this.on[type] = f; }
  append(...k) { for (const c of k) { if (c instanceof El) c.parent = this; this.childNodes.push(c); } }
  replaceChildren(...k) { this.childNodes = []; this.append(...k.map(c => c instanceof El ? c : { text: c })); }
  remove() { this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1); }
  querySelector(sel) { return this.find(sel.slice(1)); }
  get text() { return this.childNodes.map(c => c.text).join(''); }
  get textContent() { return this.text; }
  set textContent(v) { this.childNodes = [{ text: v }]; }
  find(cls) { if (this.className.split(' ').includes(cls)) return this; for (const c of this.childNodes) { const found = c instanceof El && c.find(cls); if (found) return found; } return null; }
}

const boot = () => {
  const plans = {}, sheets = [];
  const ctx = vm.createContext({
    SHARED_CHAT, signalOf: SHARED_CHAT.signalOf, TERM: {}, setTimeout: () => 1, clearTimeout() {},
    document: { createElement: t => new El(t), createTextNode: text => ({ text }), addEventListener() {}, querySelectorAll: () => [] },
    isNewChat: () => false, chatTitle: cl => cl.label, withoutLeadingPaths: s => s, home: p => p,
    instOf: it => ({ wt: null, n: +it.name.match(/-(\d+)$/)?.[1] || null }),
  });
  const words = line('plural') + '\n' + line('ago') + '\n' + line('rowAge') + '\n' +part('const STATUS_WORDS', '// which Claude on a project');
  vm.runInContext(['const FEAT = {};', part('const h = (tag', 'const esc ='), words, read('f-signal.js'), read('f-railflat.js'), read('f-phonelist.js')].join('\n'), ctx);
  const FEAT = vm.runInContext('FEAT', ctx);
  FEAT.glance = { sheet: name => sheets.push(name) };
  FEAT.problems = { previewOf: t => t.replace(/^\[away\] /, '') };
  FEAT.plan2 = { planOf: name => plans[name], termItem: name => plans[name] ? new El('ring') : null };
  return { ...FEAT.phonelist, FEAT, plans, sheets };
};

const chat = (key, claude = {}, it = {}) => ({ name: 'claude-shop', project: 'storefront', pid: 'p', ports: [], claude: { label: 'Cart quantities', since: Date.now() - 180000, status: { key, agents: 1, commands: 1, queued: 0 }, ...claude }, ...it });
const shown = (pl, it, kind = 'claude') => { const p = pl.preview(it, kind); return [p.word, p.text]; };

test('every state says its word and what matters in that chat', () => {
  const last = { lastMessage: '**All** 9 tests pass', lastPrompt: 'add a CSV export' };
  const cases = [
    ['permission', { ask: { what: 'npm run migrate | tee __log__' } }, 'Allow', 'npm run migrate | tee __log__'],
    ['question', { ask: { questions: [{ question: 'Which `database`?' }] } }, 'Answer', 'Which database?'],
    ['limit', { limitText: 'resets 3pm' }, 'Limit', 'resets 3pm'],
    ['error', {}, 'Failed', 'All 9 tests pass'],
    ['working', {}, 'Working', 'add a CSV export'],
    ['agents', {}, '1 agent · 1 command', 'All 9 tests pass'],
    ['done', {}, 'Done', 'All 9 tests pass'],
    ['done', { status: { key: 'done', asks: 'Should I push?' } }, 'Question', 'Should I push?'],
    ['stopped', { interrupted: true }, '', 'Stopped · All 9 tests pass'],
    ['idle', {}, '', 'All 9 tests pass'],
    ['unknown', {}, '', 'All 9 tests pass'],
  ];
  for (const [key, more, word, text] of cases) assert.deepStrictEqual(shown(boot(), chat(key, { ...last, ...more })), [word, text], key);
});

test('a chat with a card that waits says Needs you and what for', () => {
  const pl = boot();
  const status = key => ({ key, agents: 1, commands: 1, queued: 0, needs: true });
  assert.deepStrictEqual(shown(pl, chat('working', { lastPrompt: 'clean the cache', status: status('working') })), ['Needs you', 'storefront']);
  assert.deepStrictEqual(shown(pl, chat('idle', { lastMessage: 'Done', status: { ...status('idle'), needsKind: 'sudo' } })), ['Needs you', 'sudo password']);
  assert.deepStrictEqual(shown(pl, chat('permission', { ask: { what: 'ls' }, status: status('permission') })), ['Allow', 'ls']);
});

test('a working chat that is quiet says so, and an automatic prompt is never shown', () => {
  const pl = boot();
  assert.deepStrictEqual(shown(pl, chat('working', { lastPrompt: 'go', status: { key: 'working', quietSince: Date.now() - 600000 } })), ['Quiet', 'go']);
  const auto = '<task-notification> <task-id>b1</task-id> </task-notification>';
  assert.deepStrictEqual(shown(pl, chat('working', { lastPrompt: auto, lastMessage: 'Watching the build' })), ['Working', 'Watching the build']);
  assert.deepStrictEqual(shown(pl, chat('done', { lastPrompt: auto })), ['Done', 'storefront']);
  assert.deepStrictEqual(shown(pl, chat('working', { lastPrompt: '[away] ship it' })), ['Working', 'ship it']);
});

test('a chat with nothing to say falls back to the place, then an empty line', () => {
  const pl = boot();
  assert.deepStrictEqual(shown(pl, chat('question', { ask: null })), ['Answer', 'storefront']);
  assert.deepStrictEqual(shown(pl, chat('done')), ['Done', 'storefront']);
  const bare = chat('done', { label: '' });
  assert.deepStrictEqual(shown(pl, bare), ['Done', '']);
  const [, second] = pl.lines(bare, 'claude');
  assert.strictEqual(second.className, 'ts');
  assert.strictEqual(second.find('rst').text, 'Done');
  assert.strictEqual(second.childNodes.length, 1);
});

test('an idle chat with an open plan question says so', () => {
  const pl = boot();
  pl.plans['claude-shop'] = { waiting: ['T2'] };
  const p = pl.preview(chat('idle', { lastMessage: 'Phase done' }), 'claude');
  assert.deepStrictEqual([p.word, p.css, p.text], ['Plan question', 'rst rplan', 'Phase done']);
  assert.strictEqual(pl.preview(chat('done'), 'claude').word, 'Done');
  pl.plans['claude-shop'] = { waiting: [] };
  assert.strictEqual(pl.preview(chat('idle', { lastMessage: 'Phase done' }), 'claude').word, '');
});

test('a chat with a plan has its ring at the end of the second line, and the list is drawn again when the plan moves', () => {
  const pl = boot();
  const second = (it, kind = 'claude') => pl.lines(it, kind)[1].childNodes.map(n => n.tag);
  const keyNow = () => pl.key({ claude: [chat('idle')] });
  assert.ok(!second(chat('idle')).includes('ring'));
  const without = keyNow();
  pl.plans['claude-shop'] = { pct: 25, complete: false, waiting: [] };
  assert.strictEqual(second(chat('idle', { lastMessage: 'Phase done' })).at(-1), 'ring');
  const started = keyNow();
  assert.notStrictEqual(started, without);
  pl.plans['claude-shop'] = { pct: 50, complete: false, waiting: [] };
  assert.notStrictEqual(keyNow(), started);
});

test('a row is the name and age over the word and text, dev servers only say where', () => {
  const pl = boot();
  const [first, second] = pl.lines(chat('done', { lastMessage: 'Ready', doneAt: 5 }), 'claude');
  assert.deepStrictEqual([first.find('tn').text, first.find('sgt').attrs['data-fmt']], ['Cart quantities', 'row']);
  assert.deepStrictEqual([second.find('rst').text, second.childNodes[1].text], ['Done', 'Ready']);
  const busy = chat('working', { status: { key: 'working', since: 5 } });
  const [head, under] = pl.lines(busy, 'claude');
  assert.deepStrictEqual([head.find('sgt'), under.find('rst').text, under.find('rwk')], [null, 'Working', null]);
  const btn = pl.button(busy);
  assert.deepStrictEqual([btn.find('rwk').childNodes.length, btn.find('sgt').attrs['data-since'], btn.find('sgt').attrs['data-fmt']], [3, 5, 'going']);
  const dev = { name: 'bd_shop', project: 'storefront', label: 'dev', ports: [{ port: 3000 }] };
  const [name, where] = pl.lines(dev, 'dev');
  assert.strictEqual(name.text, 'storefront');
  assert.strictEqual(where.text, 'dev :3000');
  assert.strictEqual(where.find('rst'), null);
  assert.strictEqual(pl.button(dev), null);
});

test('every signal has its word, glyph and time on the phone row, and its name for a screen reader', () => {
  for (const { label, claude, load } of fixture) {
    const pl = boot(), it = { name: 'claude-shop', project: 'storefront', pid: 'p', ports: [], claude, load };
    const sig = SHARED_CHAT.signalOf(claude);
    const [first, second] = pl.lines(it, 'claude'), btn = pl.button(it);
    assert.strictEqual(second.find('rst')?.text || '', sig.long, label);
    assert.strictEqual(!!btn.find('rwk'), sig.id === 'working', label);
    assert.strictEqual(!!btn.find('sgl'), !['working', 'rest'].includes(sig.id), label);
    assert.strictEqual(!!btn.find('sgt'), sig.going, label);
    assert.strictEqual(!!first.find('sgt'), !sig.going && !!sig.since, label);
    assert.strictEqual(first.find('sgc')?.text || '', load?.chip ? `CPU ${load.pct}%` : '', label);
    assert.ok(btn.attrs['aria-label'].startsWith(`${claude.label}, `), label);
    assert.ok(btn.attrs['aria-label'].length > claude.label.length + 2, label);
  }
});

test('the status button opens the sheet and not the chat, and a swipe that starts on it opens nothing', () => {
  const pl = boot(), btn = pl.button(chat('working'));
  let through = 0;
  const touch = (up, click = up) => {
    btn.on.pointerdown({ clientX: 0, clientY: 0 });
    btn.on.pointerup({ clientX: up, clientY: 0 });
    btn.on.click({ clientX: click, clientY: 0, stopPropagation: () => { through++; } });
  };
  touch(3);
  assert.deepStrictEqual([pl.sheets, through], [['claude-shop'], 1]);
  touch(40);
  assert.deepStrictEqual([pl.sheets.length, through], [1, 2]);
  touch(0, 14);
  assert.deepStrictEqual([pl.sheets.length, through], [2, 3], 'a browser moves the click of a tap beside the button onto it');
});

test('two untitled chats of one project stay apart', () => {
  const pl = boot();
  const names = ['claude-shop', 'claude-shop-2'].map(name => pl.lines(chat('idle', { label: '' }, { name }), 'claude')[0].find('tn').text);
  assert.deepStrictEqual(names, ['storefront', 'storefront #2']);
});

test('the text of a row is plain', () => {
  const { plain } = boot();
  assert.strictEqual(plain('Run this: ```sh rm -rf build``` then retry'), 'Run this: then retry');
  assert.strictEqual(plain('Run this: ```sh npm test'), 'Run this: sh npm test');
  assert.strictEqual(plain('See [the guide](https://example.com/a) and ![the chart](chart.png)'), 'See the guide and the chart');
  assert.strictEqual(plain('See [the guide](https://example.com/very/lo…'), 'See the guide');
  assert.strictEqual(plain('| Name | Count | |---|:---:| | cart | 2 |'), 'Name Count cart 2');
  assert.strictEqual(plain('## Summary. - **Renamed** `user_id` in C# > done'), 'Summary. Renamed user_id in C# > done');
  assert.strictEqual(plain('> quoted\n- first\n1. second'), 'quoted first second');
  assert.strictEqual(plain('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>');
  assert.strictEqual(plain('x'.repeat(400)), 'x'.repeat(119) + '…');
});

test('markup in a message stays text, and the key changes with the text', () => {
  const pl = boot();
  const it = chat('done', { lastMessage: '<img onerror=alert(1)>' });
  assert.strictEqual(pl.lines(it, 'claude')[1].find('ts').childNodes[1].text, '<img onerror=alert(1)>');
  const before = pl.key({ claude: [it] });
  assert.strictEqual(pl.key({ claude: [it] }), before);
  it.claude.lastMessage = 'Ready';
  assert.notStrictEqual(pl.key({ claude: [it] }), before);
});

const bootList = () => {
  const sessions = [];
  const head = new El('div'), title = new El('span');
  title.className = 'termside-title';
  head.append(title);
  const list = { scrollTop: 0 };
  const rows = [], seen = [];
  const row = name => ({ dataset: { session: name }, scrollIntoView: o => seen.push([name, o.block]) });
  const ctx = vm.createContext({
    SHARED_CHAT, signalOf: SHARED_CHAT.signalOf, setTimeout: () => 1, clearTimeout() {},
    document: { createElement: t => new El(t), createTextNode: text => ({ text }), addEventListener() {}, querySelectorAll: () => rows },
    $: s => s === '.termside-head' ? head : list,
    S: { runtime: { sessions } }, TERM: { active: null }, renderTermPanel: () => ctx.draw(),
    isNewChat: () => false, chatTitle: cl => cl.label, withoutLeadingPaths: s => s, home: p => p, instOf: () => ({ wt: null, n: null }),
    byId: () => ({ shop: { name: 'storefront', org: 'Work' }, ops: { name: 'reports', org: 'Ops' } }), acctOfName: () => 'personal',
  });
  const words = line('plural') + '\n' + line('ago') + '\n' + line('rowAge') + '\n' +part('const STATUS_WORDS', '// which Claude on a project');
  const terms = [app.match(/^function claudeGroups\(.*?^\}$/ms)[0], line('isSpecRun'), line('isClaudeSession'), part('function termSessions', 'function orgGroups'), part('function orgGroups', 'const STATUS_WORDS')];
  vm.runInContext(['const FEAT = {};', part('const h = (tag', 'const esc ='), words, ...terms, read('f-signal.js'), read('f-railflat.js'), read('f-phonelist.js')].join('\n'), ctx);
  const FEAT = vm.runInContext('FEAT', ctx);
  const pl = FEAT.phonelist;
  const names = () => [...FEAT.railflat.sections(pl.shown(ctx.termSessions())).flatMap(s => s.items.map(it => it.name))];
  ctx.draw = () => { names(); pl.termRows(); };
  const add = (name, waits, more = {}, project = 'shop') => sessions.push({ name, project, ports: [], claude: { state: 'x', status: { key: waits ? 'permission' : 'working' } }, ...more });
  const set = (name, waits) => { sessions.find(s => s.name === name).claude.status = { key: waits ? 'permission' : 'working' }; };
  const drop = name => sessions.splice(sessions.findIndex(s => s.name === name), 1);
  const pill = () => head.childNodes.find(c => c.className.includes('waitpill'));
  const tap = () => pill().on.click();
  return { ctx, FEAT, pl, add, set, drop, names, pill, tap, title, list, rows, row, seen };
};

test('the header counts the chats that need you, and with none there is no pill', () => {
  const { ctx, add, set, pill, title } = bootList();
  add('claude-a', false);
  ctx.draw();
  assert.strictEqual(pill(), undefined);
  assert.strictEqual(title.textContent, 'Sessions');
  add('claude-b', true);
  ctx.draw();
  assert.strictEqual(pill().textContent, '1 needs you');
  assert.strictEqual(pill().attrs['aria-label'], 'Show only the chat that needs you');
  add('claude-c', true);
  ctx.draw();
  assert.strictEqual(pill().textContent, '2 need you');
  assert.strictEqual(pill().attrs['aria-pressed'], 'false');
  assert.strictEqual(pill().attrs['aria-label'], 'Show only the 2 chats that need you');
  set('claude-b', false);
  set('claude-c', false);
  ctx.draw();
  assert.strictEqual(pill(), undefined);
});

test('a tap leaves the waiting chats in list order, a second one brings all back with the scroll position', () => {
  const { ctx, add, names, pill, tap, title, list } = bootList();
  add('claude-a', true);
  add('claude-b', false);
  add('claude-c', true, {}, 'ops');
  add('bd_dev', false, { claude: null, managed: true });
  const full = names();
  ctx.draw();
  list.scrollTop = 300;
  tap();
  assert.deepStrictEqual(names(), full.filter(n => n === 'claude-a' || n === 'claude-c'));
  assert.deepStrictEqual([title.textContent, pill().textContent, pill().attrs['aria-pressed'], pill().attrs['aria-label']], ['Waiting', 'Show all', 'true', 'Show all sessions']);
  assert.match(pill().className, /\bon\b/);
  assert.strictEqual(list.scrollTop, 0);
  tap();
  assert.deepStrictEqual(names(), full);
  assert.strictEqual(title.textContent, 'Sessions');
  assert.strictEqual(list.scrollTop, 300);
});

test('the filtered rows stay as they are until the list opens again', () => {
  const { ctx, pl, add, set, names, tap, pill, title } = bootList();
  add('claude-a', true);
  add('claude-b', false);
  add('claude-c', true);
  ctx.draw();
  tap();
  const before = pl.key(ctx.termSessions());
  set('claude-a', false);
  set('claude-b', true);
  ctx.draw();
  assert.deepStrictEqual(names(), ['claude-a', 'claude-c']);
  set('claude-c', false);
  assert.notStrictEqual(pl.key(ctx.termSessions()), before);
  set('claude-c', true);
  pl.opening();
  assert.deepStrictEqual(names(), ['claude-b', 'claude-c']);
  set('claude-b', false);
  set('claude-c', false);
  pl.opening();
  ctx.draw();
  assert.deepStrictEqual(names(), ['claude-a', 'claude-b', 'claude-c']);
  assert.strictEqual(title.textContent, 'Sessions');
  assert.strictEqual(pill(), undefined);
});

test('an ended chat leaves the filtered list, and when all have ended the whole list shows', () => {
  const { ctx, add, drop, names, tap, title } = bootList();
  add('claude-a', true);
  add('claude-b', false);
  add('claude-c', true);
  ctx.draw();
  tap();
  drop('claude-a');
  ctx.draw();
  assert.deepStrictEqual(names(), ['claude-c']);
  drop('claude-c');
  ctx.draw();
  assert.deepStrictEqual(names(), ['claude-b']);
  assert.strictEqual(title.textContent, 'Sessions');
});

test('a failed chat and an unread question count, a limit, a finished one, a bot run and an open plan question do not', () => {
  const { FEAT, pl, add } = bootList();
  FEAT.plan2 = { planOf: () => ({ waiting: ['T2'] }) };
  add('claude-failed', true, { claude: { status: { key: 'error' } } });
  add('claude-asks', true, { claude: { status: { key: 'done', asks: 'Push it?' } } });
  add('claude-read', false, { claude: { status: { key: 'idle', asks: 'Push it?', open: 'question' } } });
  add('claude-done', false, { claude: { status: { key: 'done' } } });
  add('claude-limit', false, { claude: { status: { key: 'limit' } } });
  add('claude-plan', false, { claude: { state: 'idle', status: { key: 'idle' } } });
  add('claude-bot', true, { claude: { state: 'x', specialist: 'helper', status: { key: 'permission' } } });
  assert.deepStrictEqual([...pl.waiting().map(it => it.name)], ['claude-failed', 'claude-asks']);
});

test('the filter also keeps the questions that were read and are still open', () => {
  const { ctx, add, names, tap, pill } = bootList();
  add('claude-read', false, { claude: { status: { key: 'idle', asks: 'Push it?', open: 'question' } } });
  add('claude-snoozed', false, { claude: { settled: true, status: { key: 'idle', asks: 'Push it?', open: 'question' } } });
  add('claude-work', false);
  add('claude-b', true);
  ctx.draw();
  assert.strictEqual(pill().textContent, '1 needs you');
  tap();
  assert.deepStrictEqual(names(), ['claude-b', 'claude-read']);
});

test('the opened list brings the row of the chat you came from into view once', () => {
  const { ctx, pl, add, rows, row, seen } = bootList();
  add('claude-a', false);
  rows.push(row('claude-a'), row('claude-b'));
  pl.opening();
  ctx.draw();
  assert.deepStrictEqual(seen, []);
  ctx.TERM.active = 'claude-b';
  pl.opening();
  ctx.draw();
  ctx.draw();
  assert.deepStrictEqual(seen, [['claude-b', 'nearest']]);
});

test('the Sessions tab gives the whole list, and its badge counts the same chats', () => {
  const { ctx, add, names, tap } = bootList();
  add('claude-a', true);
  add('claude-b', false);
  ctx.draw();
  tap();
  const tab = { dataset: { act: 'sessions' } };
  ctx.navTo = () => {};
  ctx.document.querySelectorAll = () => [tab];
  vm.runInContext(part("for (const b of document.querySelectorAll('#tabbar .tb')) b.onclick", "$('#btn-shell').onclick"), ctx);
  tab.onclick();
  assert.deepStrictEqual(names(), ['claude-a', 'claude-b']);
  assert.match(app, /tbn\('#tb-sess', FEAT\.phonelist\.waiting\(\)\.length\);/);
  assert.match(app, /const opens = TERM\.open && TERM\.showList && !document\.body\.classList\.contains\('sess-list'\);/);
  assert.match(app, /if \(opens\) FEAT\.phonelist\.opening\(\);/);
});
