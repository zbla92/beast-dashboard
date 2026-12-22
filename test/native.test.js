const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const src = read('f-native.js');
const ORIGIN = 'https://beast.test';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

const build = (userAgent = SAFARI) => {
  const sent = [];
  class BroadcastChannel {
    constructor(name) { this.name = name; }
    postMessage(m) { sent.push([this.name, m.open]); }
    close() {}
  }
  const sandbox = { FEAT: {}, window: {}, navigator: { userAgent }, location: { origin: ORIGIN }, URL, BroadcastChannel };
  vm.runInNewContext(src, sandbox);
  return { sent, open: sandbox.window.BD_NATIVE_OPEN, pushRow: () => sandbox.FEAT.native.pushRow((label, hint, ctl) => ({ label, hint, ctl })) };
};

test('only a user agent that ends with the app mark gets the app push row', () => {
  const row = build(`${SAFARI} BeastDashApp/1.0.2`).pushRow();
  assert.strictEqual(row.label, 'Push');
  assert.strictEqual(row.ctl, null);
  assert.match(row.hint, /app handles notifications/);
  for (const ua of [SAFARI, `BeastDashApp/1.0 ${SAFARI}`, `${SAFARI} BeastDashApp`]) assert.strictEqual(build(ua).pushRow(), null, ua);
});

test('a same-origin link goes out the way the service worker sends a tapped notification', () => {
  const t = build();
  t.open('/?term=claude-a');
  t.open(`${ORIGIN}/?view=home&plan=p1`);
  assert.deepStrictEqual(t.sent, [['bd-nav', `${ORIGIN}/?term=claude-a`], ['bd-nav', `${ORIGIN}/?view=home&plan=p1`]]);
});

test('anything else is ignored', () => {
  const t = build();
  for (const u of ['https://other.test/?term=a', '//other.test/?term=a', 'https://beast.test:8443/?term=a', 'http://beast.test/?term=a', 'javascript:alert(1)', 'data:text/html,a', 'http://[', undefined, null, 7, {}]) t.open(u);
  assert.deepStrictEqual(t.sent, []);
});

test('the chat and the plan listeners are on that channel', () => {
  assert.match(read('app.js'), /new BroadcastChannel\('bd-nav'\); bc\.onmessage = ev => \{ if \(ev\.data && ev\.data\.open\) navOnce/);
  assert.match(read('f-plan2.js'), /new BroadcastChannel\('bd-nav'\)\.onmessage = ev => \{ if \(ev\.data && ev\.data\.open\) openFromLink/);
});

test('Settings asks the app for the push row before the browser one', () => {
  assert.match(read('app.js'), /feat\('pushRow', row\)\[0\] \|\| row\('Push', PUSH\.supported/);
  assert.match(read('index.html'), /<script src="\/f-native\.js"><\/script>/);
});
