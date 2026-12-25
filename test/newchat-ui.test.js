const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = read('app.js'), src = read('f-newchat.js'), html = read('index.html');
const helpers = src.slice(src.indexOf('  const sameFolder ='), src.indexOf('  const ST ='));
const { sameFolder, uniqueFolders, startFolder, suggestion, loginFor, joinText, nameIn, findProjects, groupTabs } =
  vm.runInNewContext(`${helpers};({ sameFolder, uniqueFolders, startFolder, suggestion, loginFor, joinText, nameIn, findProjects, groupTabs })`);

const alpha = { kind: 'project', id: 'alpha' }, beta = { kind: 'project', id: 'beta' }, root = { kind: 'root' };

test('a new chat starts where you are, then where you last started one, then in no project', () => {
  assert.strictEqual(startFolder(alpha, [beta], root), alpha);
  assert.strictEqual(startFolder(null, [beta], root), beta);
  assert.strictEqual(startFolder(undefined, [], root), root);
});

test('recent folders are listed once', () => {
  assert.ok(sameFolder(alpha, { ...alpha, name: 'Alpha' }));
  assert.ok(!sameFolder({ kind: 'org', org: 'one' }, { kind: 'org', org: 'two' }));
  assert.deepStrictEqual([...uniqueFolders([alpha, beta, { ...alpha }, null])], [alpha, beta]);
});

test('the text only suggests another folder, and never after a folder was picked by hand', () => {
  const guess = { confident: true, best: beta };
  assert.strictEqual(suggestion(guess, alpha, false), beta);
  assert.strictEqual(suggestion(guess, alpha, true), null);
  assert.strictEqual(suggestion(guess, beta, false), null);
  assert.strictEqual(suggestion({ confident: false, best: beta }, alpha, false), null);
  assert.strictEqual(suggestion({ confident: true, best: root }, alpha, false), null);
  assert.strictEqual(suggestion(null, alpha, false), null);
});

test('a folder tied to a login wins over the usual login', () => {
  assert.strictEqual(loginFor('company', ['company'], 'personal'), 'company');
  assert.strictEqual(loginFor(null, ['personal', 'company'], 'company'), 'company');
  assert.strictEqual(loginFor(null, ['personal'], 'company'), 'personal');
});

test('the searched words are marked in the found line, with and without marks on the letters', () => {
  const code = src.slice(src.indexOf('  const LETTERS ='), src.indexOf('  function histRow('));
  const marked = vm.runInNewContext(`${code};marked`, { h: (tag, _, text) => `<${text}>` });
  assert.strictEqual(marked('Šta čuva đubrivo (a+b)?', ['cuva', 'djubrivo', 'a+b', 'x']).join(''), 'Šta <čuva> <đubrivo> (<a+b>)?');
  assert.strictEqual(marked('plain', []).join(''), 'plain');
});

test('Cmd/Ctrl+K lists old chats under the rest, without open ones already listed and without near misses', async () => {
  const code = app.slice(app.indexOf('const PAST ='), app.indexOf('function fuzzy('));
  const chat = (id, o) => ({ id, named: false, found: { missing: 0 }, live: null, ...o });
  const answers = [
    { items: [chat('old')], total: 1, loading: true },
    { items: [chat('old'), chat('open', { live: 'chat-1' }), chat('other', { live: 'chat-2' }), chat('near', { found: { missing: 1 } })], total: 30 },
  ];
  const timers = [], asked = [], opened = [];
  const ctx = { api: async url => { asked.push(url); return answers.shift(); }, setTimeout: (f, ms) => timers.push([f, ms]), clearTimeout() {}, renderPalette() {}, encodeURIComponent, newSessionModal: (...a) => opened.push(a), FEAT: { newchat: { paletteItem: (it, q) => ({ label: it.id, q }) } } };
  const { pastItems, stopPast } = vm.runInNewContext(`${code};({ pastItems, stopPast })`, ctx);
  const labels = q => [...pastItems(q, new Set(['chat-1']))].map(it => it.label);
  assert.deepStrictEqual(labels('p'), []);
  assert.deepStrictEqual(labels('pump'), []);
  await timers[0][0]();
  assert.deepStrictEqual(asked, ['history?limit=8&q=pump']);
  assert.deepStrictEqual(labels('pump'), ['old', 'Still loading old chats…']);
  assert.strictEqual(timers[1][1], 1500);
  await timers[1][0]();
  assert.deepStrictEqual(labels('pump'), ['old', 'other', 'All 30 old chats']);
  pastItems('pump', new Set()).at(-1).run();
  assert.strictEqual(JSON.stringify(opened), '[["resume","",{"find":"pump"}]]');
  stopPast();
  assert.deepStrictEqual(labels(''), []);
  assert.strictEqual(timers.length, 2);
});

test('the arrows step through the places in a chat and leave out one that cannot be shown', async () => {
  const code = app.slice(app.indexOf('async function pastPlaces('), app.indexOf('// ---------- drawer ----------'));
  const run = async (uuids, uuid) => {
    const shown = [], head = { append(el) { head.nav = el; } };
    const h = (tag, props, ...kids) => ({ tag, ...props, kids });
    await vm.runInNewContext(`${code};pastPlaces`, { api: async () => ({ uuids }), h, ico() {}, toast() {}, encodeURIComponent })({ file: 'f', words: 'pump', uuid }, head, async u => ({ at: u === 'gone' ? null : { id: u } }), page => shown.push(page.at.id));
    const [, where, up, down] = head.nav ? head.nav.kids : [];
    return { shown, where, up, down };
  };
  const { shown, where, up, down } = await run(['a', 'gone', 'b', 'c'], 'c');
  assert.deepStrictEqual([where.textContent, up.disabled, down.disabled], ['4 / 4', false, true]);
  await up.onclick(); await up.onclick();
  assert.deepStrictEqual([shown.join(), where.textContent, up.disabled, down.disabled], ['b,a', '1 / 3', true, false]);
  await down.onclick();
  assert.strictEqual(where.textContent, '2 / 3');
  assert.strictEqual((await run(['a'], 'a')).where, undefined);
  assert.strictEqual((await run([], 'a')).where, undefined);
});

test('text handed to the screen is added to an unsent message', () => {
  assert.strictEqual(joinText('', 'new'), 'new');
  assert.strictEqual(joinText('half a thought\n', 'new'), 'half a thought\n\nnew');
});

test('projects are found by any words of their folder, and same names are told apart', () => {
  const p = (path, name, org, group) => ({ path: '/dev/' + path, name, dirName: name, org, group });
  const list = [p('one/shop/web', 'web', 'one', 'shop'), p('one/blog/web', 'web', 'one', 'blog'), p('one/webhooks', 'webhooks', 'one'), p('two/tools', 'tools', 'two'), p('notes', 'notes', 'notes')];
  const names = q => Array.from(findProjects(list, q, '/dev'), x => nameIn(x, list, '/dev'));
  assert.deepStrictEqual(names('shop web'), ['shop/web']);
  assert.deepStrictEqual(names('dev'), []);
  assert.deepStrictEqual(names('blog'), ['blog/web']);
  assert.deepStrictEqual(names('tools'), ['tools']);
  assert.deepStrictEqual(Array.from(groupTabs(list), t => [t.name, t.list.length].join(' ')), ['one 3', 'two 1', 'Other 1']);
});

const openChat = async ({ draft = '', answer = { name: 'chat-1' }, away = false, picked = { model: 'default', effort: null } } = {}) => {
  const body = src.slice(src.indexOf('  async function openChat()'), src.indexOf('  function dayGroup('));
  const log = [], drafts = { _new: draft }, folder = { ...alpha, name: 'Alpha' };
  const ctx = {
    ST: { busy: false, folder, error: '', seq: 0 }, DRAFT: '_new', RECENT: 'r', CARDS: 12, IS_PHONE: false, F: { targetOf: c => ({ kind: c.kind, id: c.id }) },
    login: () => 'personal', picked: () => picked, loadDraft: k => drafts[k] || '', saveDraft: (k, v) => { drafts[k] = v; }, clearTimeout() {}, typeInto() {}, paint() {}, write() {}, uniqueFolders, recentUsed: () => [],
    onScreen: () => !away, forgetChoices() {}, toast: (...a) => log.push(['toast', ...a]), openTerm: (name, o) => log.push(['open', name, { ...o }]),
    api: async (path, b) => { log.push([path, JSON.parse(JSON.stringify(b))]); if (answer instanceof Error) throw answer; return answer; },
  };
  await vm.runInNewContext(`${body};openChat()`, ctx);
  return { log, drafts, ST: ctx.ST };
};

test('Open chat opens an empty chat with the picked folder, login, model and effort', async () => {
  const { log, ST } = await openChat({ picked: { model: 'opus', effort: 'high' } });
  assert.deepStrictEqual(log, [
    ['chat-new', { empty: true, account: 'personal', target: { kind: 'project', id: 'alpha' }, model: 'opus', effort: 'high' }],
    ['open', 'chat-1', { chat: true, replace: true }],
  ]);
  assert.strictEqual(ST.busy, false);
  assert.deepStrictEqual((await openChat()).log[0][1], { empty: true, account: 'personal', target: { kind: 'project', id: 'alpha' } });
});

test('text handed to the screen waits in the opened chat and is never sent by itself', async () => {
  const { log, drafts } = await openChat({ draft: 'look at the logs' });
  assert.ok(!('text' in log[0][1]));
  assert.deepStrictEqual(drafts, { _new: '', 'chat-1': 'look at the logs' });
});

test('a chat that does not open keeps the text and says why, and one that opens after you left does not pull you back', async () => {
  const failed = await openChat({ draft: 'keep me', answer: new Error('the chat did not start') });
  assert.strictEqual(failed.drafts._new, 'keep me');
  assert.strictEqual(failed.ST.error, 'Could not open the chat: the chat did not start');
  assert.strictEqual(failed.ST.busy, false);
  assert.deepStrictEqual((await openChat({ away: true })).log.at(-1), ['toast', 'Chat opened in Alpha', 'ok']);
});

test('the opened chat takes the typing as soon as its box is drawn, unless you went to another chat', () => {
  const body = src.slice(src.indexOf('  function typeInto('), src.indexOf('  async function openChat()'));
  const focusedAfter = (drawnAt, active = 'chat-1') => {
    let looks = 0, focused = 0;
    const box = { focus() { focused = looks; } };
    vm.runInNewContext(`${body};typeInto('chat-1')`, { TERM: { active }, $: () => ++looks >= drawnAt ? box : null, setTimeout: f => f() });
    return focused;
  };
  assert.strictEqual(focusedAfter(1), 1);
  assert.strictEqual(focusedAfter(5), 5);
  assert.strictEqual(focusedAfter(1e6), 0);
  assert.strictEqual(focusedAfter(1, 'chat-2'), 0);
});

test('the screen has no message box of its own', () => {
  assert.doesNotMatch(src, /h\('textarea'|cbox2/);
});

test('the New chat screen is its own place in the history and survives a reload', () => {
  const from = app.indexOf("const NEW_CHAT = '+new'");
  const curLoc = app.slice(from, app.indexOf('\n}', from) < 0 ? undefined : app.indexOf('\n', app.indexOf('function curLoc()')));
  const at = (TERM, IS_PHONE = false) => vm.runInNewContext(`${curLoc};curLoc().t`, { TERM, IS_PHONE, UI: { view: 'home' } });
  assert.strictEqual(at({ open: true, draft: true, active: null }), '+new');
  assert.strictEqual(at({ open: true, draft: false, active: 'chat-1' }), 'chat-1');
  assert.strictEqual(at({ open: true, draft: true, showList: true }, true), '');
  assert.strictEqual(at({ open: false, draft: true }), null);
  const gone = app.match(/const goneChat = .*/)[0];
  const isGone = t => vm.runInNewContext(`${gone};goneChat(t)`, { t, NEW_CHAT: '+new', S: { runtime: { sessions: [{ name: 'chat-1' }] } } });
  assert.strictEqual(isGone('+new'), false);
  assert.strictEqual(isGone('chat-2'), true);
  assert.match(app, /TERM\.draft\) u\.search = '\?new=chat&back=1'/);
});

test('New chat is a labelled button in the rail and the tab bar, not above the phone list', () => {
  assert.match(html, /<button class="btn primary newchat" id="btn-newterm"[^\n]*New chat<\/button>/);
  assert.match(html, /<button class="tb tb-new" data-act="new">[^\n]*<span>New chat<\/span><\/button>/);
  const list = app.slice(app.indexOf("h('div', { class: 'termside-head' }"), app.indexOf("h('div', { id: 'term-list' })"));
  assert.match(list, /'Sessions'/);
  assert.doesNotMatch(list, /newchat|New chat/);
});
