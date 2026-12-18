'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const src = appSrc.slice(appSrc.indexOf('const CODEX_SHOWN'), appSrc.indexOf('function pickRailAcct('));
const plain = v => JSON.parse(JSON.stringify(v));

const build = folderAccounts => {
  const sandbox = {
    S: { settings: { folderAccounts } }, renders: 0,
    isCodexLogin: a => a.startsWith('cx'), acct: a => a,
    renderRailUsage: () => { sandbox.renders++; }, renderStats: () => {},
    ico: n => n, h: (tag, attrs, ...kids) => ({ tag, attrs, kids: kids.flat() }),
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox;
};

test('a Codex login shares the tab of the Claude login allowed in the same folder, whichever is the default', () => {
  const sb = build([{ path: '~/dev/work', account: 'cxwork', accounts: ['cxwork', 'work'] }]);
  assert.deepStrictEqual(plain(sb.loginGroups(['personal', 'work', 'cxwork', 'cxother'])), [['personal'], ['work', 'cxwork'], ['cxother']]);
});

test('a login without limits or without a shared folder keeps its own tab', () => {
  assert.deepStrictEqual(plain(build([{ path: '~/dev/work', account: 'work', accounts: ['work', 'cxwork'] }]).loginGroups(['personal', 'cxwork'])), [['personal'], ['cxwork']]);
  assert.deepStrictEqual(plain(build([]).loginGroups(['personal', 'cxwork'])), [['personal'], ['cxwork']]);
});

test('a Codex login allowed in several folders joins only one tab', () => {
  const sb = build([{ path: '~/a', account: 'work', accounts: ['work', 'cxwork'] }, { path: '~/b', account: 'personal', accounts: ['personal', 'cxwork'] }]);
  assert.deepStrictEqual(plain(sb.loginGroups(['personal', 'work', 'cxwork'])), [['personal'], ['work', 'cxwork']]);
});

test('Claude shows first, and the icons switch to Codex and back', () => {
  const sb = build([]); const shown = () => vm.runInContext("shownLogin(['work', 'cxwork'])", sb);
  const buttons = () => sb.toolSwitch(['work', 'cxwork']).kids;
  assert.strictEqual(shown(), 'work');
  assert.deepStrictEqual(buttons().map(b => [b.kids[0], b.attrs['aria-pressed']]), [['claude', 'true'], ['gpt', 'false']]);
  buttons()[1].attrs.onclick();
  assert.strictEqual(shown(), 'cxwork');
  buttons()[0].attrs.onclick();
  assert.strictEqual(shown(), 'work');
  assert.strictEqual(sb.renders, 2);
});
