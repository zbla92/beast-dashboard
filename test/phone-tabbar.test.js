const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = read('app.js'), css = read('style.css'), pinCss = read('f-pin.css');
const markTabSrc = app.slice(app.indexOf('function markTab'), app.indexOf("for (const b of document.querySelectorAll('#tabbar .tb')) b.onclick"));
const tabHandler = app.slice(app.indexOf("for (const b of document.querySelectorAll('#tabbar .tb')) b.onclick"), app.indexOf("$('#btn-shell').onclick"));

const marked = (term, view) => {
  const tabs = [{ dataset: { view: 'home' } }, { dataset: { act: 'sessions' } }, { dataset: { view: 'code' } }];
  const on = new Set();
  for (const t of tabs) t.classList = { toggle: (_, yes) => { if (yes) on.add(t.dataset.view || t.dataset.act); } };
  const ctx = vm.createContext({ TERM: term, UI: { view }, $: () => ({ classList: { toggle() {} } }), document: { querySelectorAll: () => tabs } });
  vm.runInContext(markTabSrc + ';markTab();', ctx);
  return [...on];
};

test('Sessions is the active tab only while the session list shows', () => {
  assert.deepStrictEqual(marked({ open: true, showList: true }, 'code'), ['sessions']);
  assert.deepStrictEqual(marked({ open: true, showList: false }, 'code'), ['code']);
  assert.deepStrictEqual(marked({ open: false, showList: true }, 'code'), ['code']);
});

test('the tab bar stays over the session list and stays hidden inside a chat', () => {
  assert.match(css, /body\.term-open:not\(\.sess-list\) \.tabbar \{ display: none; \}/);
  assert.match(css, /body\.sess-list \.tabbar \{ z-index: 46; \}/);
  assert.doesNotMatch(css, /body\.term-open \.tabbar/);
});

test('the session list ends above the tab bar', () => {
  assert.match(css, /\.termpanel\.showlist \.termside \{[^}]*inset: 0 0 calc\(var\(--tab-h\) \+ env\(safe-area-inset-bottom\)\) 0;/);
});

test('a page tab leaves the session list', () => {
  const tabs = [{ dataset: { view: 'code' } }];
  const calls = [];
  const ctx = vm.createContext({ TERM: { open: true }, UI: { view: 'home' }, document: { querySelectorAll: () => tabs }, closeTermPanel: pop => { calls.push(['close', pop]); ctx.TERM.open = false; }, goView: view => calls.push(['go', view]) });
  vm.runInContext(tabHandler, ctx);
  tabs[0].onclick();
  assert.deepStrictEqual(calls, [['close', false], ['go', 'code']]);
});

test('the pinned question hides while the phone keyboard is open', () => {
  assert.match(pinCss, /body\.kb-open \.qpin \{ display: none; \}/);
});

test('showing the steps lives in the chat options and never narrows the drawer', () => {
  const menu = app.slice(app.indexOf('function sessMenu'), app.indexOf("label: 'Compact context'"));
  assert.match(menu, /chat && !logOn \? \{ label: CHAT\.focus \? 'Show all steps' : 'Hide steps'[^\n]*onclick: toggleChatFocus \}/);
  assert.match(app, /conv\.classList\.toggle\('focus', CHAT\.focus\)/);
});

test('every glyph points at an icon that exists', () => {
  const objectAfter = marker => { const start = app.indexOf(marker) + marker.length; return vm.runInNewContext('(' + app.slice(start, app.indexOf('\n};', start) + 2) + ')'); };
  const icons = objectAfter('const ICONS = '), glyphs = objectAfter('const GLYPH = ');
  assert.ok(Object.keys(glyphs).length > 5);
  assert.deepStrictEqual(Object.values(glyphs).filter(name => !icons[name]), []);
});

test('nothing behind the chat shows between the message field and the keyboard', () => {
  assert.match(css, /\.termpanel \{ left: 0;[^}]*box-shadow: 0 50vh 0 50vh var\(--bg\);/);
});
