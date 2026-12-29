const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const from = src.indexOf('let firstDone = false;'), to = src.indexOf('let takingOpen = false', from);
assert.ok(from >= 0 && to > from);

const boot = search => {
  const opened = [], features = [];
  const location = { search, pathname: '/', origin: 'http://dash.test' };
  const ctx = vm.createContext({
    URL, URLSearchParams, location, LAYERS: {}, PAL: {}, UI: {}, $: () => null,
    history: { state: null, replaceState: (state, title, url) => { location.search = url.includes('?') ? url.slice(url.indexOf('?')) : ''; } },
    openTerm: name => opened.push(name), feat: (hook, q) => features.push([hook, String(q)]), pushStatus() {}, takePendingOpen() {},
  });
  vm.runInContext(src.slice(from, to) + ';this.firstState = firstState; this.openFromUrl = openFromUrl;', ctx);
  return { ctx, opened, features, location };
};

test('an old ?session= link opens the chat, like ?term=, and leaves the address clean', () => {
  for (const search of ['?session=claude-x', '?session=claude-x&tab=log', '?term=claude-x']) {
    const { ctx, opened, location } = boot(search);
    ctx.firstState();
    assert.deepStrictEqual(opened, ['claude-x'], search);
    assert.strictEqual(location.search, '');
  }
});

test('a Code link with a chat in it still goes to Code', () => {
  const { ctx, opened, features } = boot('?view=code&session=claude-x');
  ctx.firstState();
  assert.deepStrictEqual(opened, []);
  assert.deepStrictEqual(features, [['deepLink', 'view=code&session=claude-x']]);
});

test('a notification with an old ?session= address opens the chat', () => {
  const { ctx, opened } = boot('');
  ctx.firstState();
  ctx.openFromUrl('/?session=claude-y');
  assert.deepStrictEqual(opened, ['claude-y']);
});
