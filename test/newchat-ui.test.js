const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = read('app.js'), src = read('f-newchat.js'), html = read('index.html');
const helpers = src.slice(src.indexOf('  const sameFolder ='), src.indexOf('  const ST ='));
const { sameFolder, uniqueFolders, startFolder, suggestion, loginFor, joinText, withFiles, nameIn, findProjects, groupTabs } =
  vm.runInNewContext(`${helpers};({ sameFolder, uniqueFolders, startFolder, suggestion, loginFor, joinText, withFiles, nameIn, findProjects, groupTabs })`);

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

test('text handed to the screen is added to an unsent message', () => {
  assert.strictEqual(joinText('', 'new'), 'new');
  assert.strictEqual(joinText('half a thought\n', 'new'), 'half a thought\n\nnew');
});

test('attached files go with the first message', () => {
  assert.strictEqual(withFiles('look', []), 'look');
  assert.strictEqual(withFiles('look', ['/a', '/b']), 'look\n\n/a\n/b');
  assert.strictEqual(withFiles('', ['/a']), '📎 /a');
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

test('nothing starts before the message is sent', () => {
  const send = src.slice(src.indexOf('async function send()'), src.indexOf('function composer()'));
  assert.strictEqual(src.split("'chat-new'").length, 2);
  assert.match(send, /api\('chat-new'/);
  assert.match(send, /openTerm\(r\.name, \{ chat: true, replace: true \}\)/);
});

test('the empty chat is its own place in the history and survives a reload', () => {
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

test('New chat is a labelled button in the rail, the phone list and the tab bar', () => {
  assert.match(html, /<button class="btn primary newchat" id="btn-newterm"[^\n]*New chat<\/button>/);
  assert.match(html, /<button class="tb tb-new" data-act="new">[^\n]*<span>New chat<\/span><\/button>/);
  const list = app.slice(app.indexOf("h('div', { class: 'termside-head' }"), app.indexOf("h('div', { id: 'term-list' })"));
  assert.match(list, /class: 'btn primary newchat'[^\n]*'New chat'/);
});
