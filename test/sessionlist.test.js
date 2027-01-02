const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SHARED_CHAT = require('../public/shared-chat.js');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = read('app.js'), railflat = read('f-signal.js') + read('f-railflat.js'), phonelist = read('f-phonelist.js');
const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const line = name => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];
const fn = name => app.match(new RegExp(`^function ${name}\\(.*?^\\}$`, 'ms'))?.[0] || '';

class El {
  constructor(tag) { this.tag = tag; this.nodeType = 1; this.childNodes = []; this.attrs = {}; this.className = ''; this.title = ''; this.style = {}; this.parent = null; this.on = {}; }
  get children() { return this.childNodes.filter(c => c instanceof El); }
  get classList() {
    const list = () => this.className.split(' ').filter(Boolean);
    return Object.assign(list(), { add: c => { if (!list().includes(c)) this.className = [...list(), c].join(' '); }, remove: c => { this.className = list().filter(x => x !== c).join(' '); }, toggle(c, on) { this[on ? 'add' : 'remove'](c); } });
  }
  setAttribute(k, v) { if (k === 'title') this.title = v; else this.attrs[k] = v; }
  addEventListener(type, f) { this.on[type] = f; }
  append(...k) { for (const c of k) this.insertBefore(c, null); }
  insertBefore(c, ref) { c.remove?.(); if (c instanceof El) c.parent = this; const i = ref ? this.childNodes.indexOf(ref) : -1; this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c); }
  remove() { if (!this.parent) return; this.parent.childNodes.splice(this.parent.childNodes.indexOf(this), 1); this.parent = null; }
  replaceChildren(...k) { for (const c of this.children) c.parent = null; this.childNodes = []; this.append(...k); }
  get outerHTML() { return `<${this.tag} class="${this.className}" title="${this.title}" ${JSON.stringify(this.attrs)}>${this.childNodes.map(c => c instanceof El ? c.outerHTML : c.text).join('')}</${this.tag}>`; }
  querySelector(sel) { for (const c of this.children) { if (c.className.split(' ').includes(sel.slice(1))) return c; const d = c.querySelector(sel); if (d) return d; } return null; }
}

const boot = ({ narrow = false } = {}) => {
  const rail = new El('div'), list = new El('div');
  const media = { matches: narrow };
  const pills = ['all', 'active', 'inactive'].map(show => Object.assign(new El('button'), { className: 'segb', dataset: { show } }));
  const ctx = vm.createContext({
    SHARED_CHAT, signalOf: SHARED_CHAT.signalOf, signalTitle: SHARED_CHAT.signalTitle, setTimeout: () => 1, clearTimeout() {},
    FEAT: {}, UI: { railShow: 'all' }, S: { settings: {}, projects: [], runtime: { sessions: [] } }, TERM: { open: false, active: null, focus: false, showList: true }, PHONE_MQ: media, matchMedia: () => media,
    document: { createElement: t => new El(t), createTextNode: text => ({ text }), addEventListener() {}, querySelectorAll: s => s.startsWith('.sgt') ? [] : pills }, $: s => s === '#rail-list' ? rail : list,
    isNewChat: () => false, chatTitle: cl => cl.label, instOf: () => ({ wt: null, n: null }), home: p => p, ago: () => '1m', rowAge: () => '1m', withoutLeadingPaths: s => s, orgGroups: items => [{ org: '', items }],
    ico: () => new El('svg'), avatar: () => new El('span'), feat: () => [], openTerm: name => { ctx.opened.push(name); }, railMenu() {}, openMenu() {}, plusClaude() {}, renameDialog() {}, multiAcct: () => false, sessCount: () => ctx.S.runtime.sessions.length, opened: [],
    termSessions: () => { const claude = ctx.S.runtime.sessions.map(s => ({ name: s.name, pid: 'p', project: 'proj', ports: [], claude: s.claude })); return { claude, dev: [], other: [], all: claude }; },
  });
  const h = part('const h = (tag', 'const esc =');
  const words = line('plural') + '\n' + part('const STATUS_WORDS', '// which Claude on a project');
  const kept = part('function syncChildren', 'const elapsedTxt');
  vm.runInContext([h, words, kept, part("let railKey = ''", '// ---------- events ----------'), fn('renderSessionList'), railflat, phonelist].join('\n'), ctx);
  const chat = (name, key, label = name) => ({ name, claude: { label, state: 'working', since: 1, status: { key, agents: 0, commands: 0, queued: 0 } } });
  return { ctx, rail, list, pills, chat, show: (...sessions) => { ctx.S.runtime.sessions = sessions; vm.runInContext('renderRail()', ctx); } };
};
const rowsOf = card => card.children.filter(c => c.className.split(' ').includes('titem'));
const rows = box => box.children.filter(c => c.className.split(' ').includes('rrow'));

test('a changed chat leaves the other rows and its own unchanged parts in place', () => {
  const { rail, show, chat } = boot();
  show(chat('claude-a', 'working'), chat('claude-b', 'working'));
  const [a, b] = rows(rail);
  const icon = b.children[0], nameOfB = b.children[1], status = b.children[2], inside = [...a.children];
  show(chat('claude-a', 'working'), chat('claude-b', 'permission'));
  assert.strictEqual(rows(rail)[0], a);
  assert.strictEqual(rows(rail)[1], b);
  assert.deepStrictEqual(a.children, inside);
  assert.strictEqual(b.children[0], icon);
  assert.strictEqual(b.children[1], nameOfB);
  assert.notStrictEqual(b.children[2], status);
  assert.match(b.className, /sig-you/);
});

test('only a new row or a really changed status fades in', () => {
  const { rail, show, chat } = boot();
  show(chat('claude-a', 'working'));
  assert.doesNotMatch(rail.children[0].outerHTML, /fresh/);
  show(chat('claude-a', 'working', 'renamed'), chat('claude-b', 'working'));
  const [a, b] = rows(rail);
  assert.doesNotMatch(a.outerHTML, /fresh/);
  assert.match(b.className, /fresh/);
  b.on.animationend();
  show(chat('claude-a', 'permission'), chat('claude-b', 'working'));
  assert.doesNotMatch(a.className, /fresh/);
  assert.match(a.querySelector('.rst').className, /fresh/);
  assert.doesNotMatch(b.outerHTML, /fresh/);
});

test('rows follow the given order, leave with their chat and open it', () => {
  const { ctx, rail, show, chat } = boot();
  show(chat('claude-b', 'working'));
  const [b] = rows(rail);
  show(chat('claude-a', 'working'), chat('claude-b', 'working'));
  assert.strictEqual(rows(rail)[1], b);
  show(chat('claude-a', 'working'));
  assert.strictEqual(rows(rail).length, 1);
  rows(rail)[0].on.click();
  assert.deepStrictEqual([...ctx.opened], ['claude-a']);
  show();
  assert.deepStrictEqual(rail.children.map(c => c.className.split(' ')[0]), ['rempty']);
});

test('the filter above the rail keeps only the chats it names and marks its button', () => {
  const { ctx, rail, pills, show, chat } = boot();
  const old = chat('claude-b', 'idle'); Object.assign(old.claude, { state: 'idle', workedAt: 1 });
  const seen = filter => { ctx.UI.railShow = filter; show(chat('claude-a', 'working'), old); return [rows(rail).map(r => r.attrs['data-session']), pills.filter(p => p.classList.includes('on')).map(p => p.dataset.show)]; };
  assert.deepStrictEqual(seen('all'), [['claude-a', 'claude-b'], ['all']]);
  assert.deepStrictEqual(seen('active'), [['claude-a'], ['active']]);
  assert.deepStrictEqual(seen('inactive'), [['claude-b'], ['inactive']]);
  show(chat('claude-a', 'working'));
  assert.match(rail.children[0].outerHTML, /No inactive sessions\./);
});

test('the hidden rail is not drawn, and is drawn when it shows again', () => {
  const phone = boot({ narrow: true });
  phone.show(phone.chat('claude-a', 'working'));
  assert.strictEqual(phone.rail.children.length, 0);
  const focus = boot();
  Object.assign(focus.ctx.TERM, { open: true, focus: true });
  focus.show(focus.chat('claude-a', 'working'));
  assert.strictEqual(focus.rail.children.length, 0);
  focus.ctx.TERM.focus = false;
  focus.show(focus.chat('claude-a', 'working'));
  assert.strictEqual(rows(focus.rail).length, 1);
});

test('a swiped row of the session list keeps its buttons through an update', () => {
  const { ctx, list, chat } = boot({ narrow: true });
  const draw = (...sessions) => { ctx.S.runtime.sessions = sessions; vm.runInContext('renderSessionList(termSessions())', ctx); };
  draw(chat('claude-a', 'working'));
  const card = list.children[0], row = card.children[0];
  const swiped = new El('div'); swiped.className = 'gs-acts'; row.append(swiped); row.classList.add('gs-row');
  draw(chat('claude-a', 'permission'));
  assert.strictEqual(list.children[0], card);
  assert.strictEqual(card.children[0], row);
  assert.strictEqual(row.children.at(-1), swiped);
  assert.match(row.className, /sig-you.* gs-row/);
});

test('a new last message replaces only the text of that one row of the session list', () => {
  const { ctx, list, chat } = boot({ narrow: true });
  const draw = (...sessions) => { ctx.S.runtime.sessions = sessions; vm.runInContext('renderSessionList(termSessions())', ctx); };
  const said = (name, lastMessage) => { const s = chat(name, 'done'); s.claude.lastMessage = lastMessage; return s; };
  draw(said('claude-a', 'one'), said('claude-b', 'two'));
  const [a, b] = list.children[0].children;
  assert.strictEqual(b.querySelector('.tmore'), null);
  const swiped = new El('div'); swiped.className = 'gs-acts'; b.append(swiped);
  const inside = [...a.children], [icon, text, button] = b.children;
  draw(said('claude-a', 'one'), said('claude-b', 'three'));
  assert.deepStrictEqual(list.children[0].children, [a, b]);
  assert.deepStrictEqual(a.children, inside);
  assert.strictEqual(b.children[0], icon);
  assert.notStrictEqual(b.children[1], text);
  assert.strictEqual(b.children[2], button);
  assert.strictEqual(b.children[3], swiped);
  assert.match(b.children[1].outerHTML, /three/);
});

test('a group keeps its counts of all its chats while the list shows only the waiting ones', () => {
  const { ctx, list, chat } = boot({ narrow: true });
  ctx.orgGroups = items => [{ org: 'acme', items }];
  ctx.FEAT.phonelist.shown = S3 => ({ ...S3, claude: S3.claude.slice(0, 1) });
  ctx.S.runtime.sessions = [chat('claude-a', 'permission'), chat('claude-b', 'working'), chat('claude-c', 'done')];
  vm.runInContext('renderSessionList(termSessions())', ctx);
  const [head, card] = list.children;
  assert.strictEqual(rowsOf(card).length, 1);
  assert.deepStrictEqual(head.querySelector('.sgr').children.map(c => c.attrs['aria-label']), ['1 needs you', '1 done', '1 working']);
});

test('the session list is drawn only while it shows on a narrow screen', () => {
  const drawn = [];
  const media = { matches: true, on: {}, addEventListener(type, f) { this.on[type] = f; } };
  const classes = new Set();
  const el = { classList: { toggle: (c, on) => classes[on ? 'add' : 'delete'](c), contains: c => classes.has(c) }, textContent: '' };
  let rowsOf = 'a';
  const ctx = vm.createContext({
    matchMedia: () => media, $: () => el, document: { body: el }, window: {}, S: { settings: {}, claude: {}, runtime: { sessions: [] } }, CLAUDE_UPGRADING: false,
    TERM: { open: true, showList: true, view: {}, active: null }, FEAT: { railflat: {}, phonelist: { opening() {}, key: () => rowsOf } },
    sessCount: () => 0, markTab() {}, fitTermPanel() {}, syncPane() {}, trackVV() {}, chatMode: () => false, feat: () => [], termSessions: () => ({ all: [] }),
    renderSessionList: () => drawn.push('list'), render: () => drawn.push('render'),
  });
  const panel = part('function renderTermPanel', '  if (!force && key === TERM.listKey) return;') + '}';
  vm.runInContext([...app.match(/^(const )?PHONE_MQ\b.*$/gm), panel].join('\n'), ctx);
  const draws = (change = () => {}) => { drawn.length = 0; change(); vm.runInContext('renderTermPanel()', ctx); return drawn.length; };
  assert.strictEqual(draws(), 1);
  assert.strictEqual(draws(), 0);
  assert.strictEqual(draws(() => { rowsOf = 'b'; }), 1);
  assert.strictEqual(draws(() => { rowsOf = 'c'; media.matches = false; }), 0);
  assert.strictEqual(draws(() => { media.matches = true; ctx.TERM.showList = false; }), 0);
  drawn.length = 0;
  media.on.change();
  assert.deepStrictEqual(drawn, ['render']);
});
