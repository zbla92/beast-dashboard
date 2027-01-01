'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(pub, f), 'utf8');
const app = read('app.js');
const hSrc = app.slice(app.indexOf('const h = '), app.indexOf('\n};', app.indexOf('const h = ')) + 3);

class El {
  constructor(tag) { this.tag = tag; this.nodeType = 1; this.children = []; this.attrs = {}; this.className = ''; this.innerHTML = ''; this.style = {}; }
  addEventListener() {}
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...k) { this.children.push(...k); }
  appendChild(k) { this.children.push(k); return k; }
  replaceChildren(...k) { this.children = k; }
  classes() { return this.className.split(/\s+/); }
  all() { return this.children.flatMap(c => c instanceof El ? [c, ...c.all()] : []); }
  text() { return this.children.map(c => c instanceof El ? c.text() : String(c)).join('') + this.innerHTML; }
  find(cls) { return this.all().filter(e => e.classes().includes(cls)); }
}

const boot = reply => {
  const HELP_LIVE = {};
  const document = { createElement: t => new El(t), createTextNode: s => String(s), addEventListener() {} };
  const ctx = vm.createContext({
    document, HELP_LIVE, HELP: [], ICONS: {}, FEAT: {}, window: { addEventListener() {} }, matchMedia: () => ({ matches: false }),
    $: (sel, el) => (el ? el.find(sel.slice(1))[0] || null : null),
    ico: () => null, mdLite: s => '<p>' + s + '</p>', api: async () => reply(), pushLayer() {}, popLayer() {},
  });
  vm.runInContext(hSrc + '\n' + read('f-help.js'), ctx);
  return HELP_LIVE['whats-new'];
};

const item = (lead, removed = false) => ({ lead, md: `**${lead}.** text`, removed });
const data = (over = {}) => ({
  version: '4.3.0', seen: '4.2.1', fresh: false, pending: true,
  sections: [
    { version: '4.3.0', upTo: '4.3.0', isNew: true, items: [item('Setup page'), item('Removed old thing', true)], upgrading: 'Upgrading: restart.' },
    { version: '4.2.1', upTo: '4.2.1', isNew: false, items: [item('Older')], upgrading: null },
    { version: '3.9', upTo: '3.22', isNew: false, items: [item('Oldest')], upgrading: null },
  ],
  ...over,
});
const render = async reply => {
  const body = new El('div');
  await boot(reply)(body);
  return body;
};

test('new sections come first, open and tagged; older ones are folded', async () => {
  const body = await render(() => data());
  const vers = body.find('hp-ver');
  assert.equal(vers.length, 3);
  assert.deepStrictEqual(vers.map(v => v.attrs.open === true || v.attrs.open === ''), [true, false, false]);
  assert.equal(body.find('hp-new').length, 1);
  assert.match(vers[0].text(), /4\.3\.0new/);
  assert.match(vers[2].text(), /3\.9 – 3\.22/);
  assert.match(body.text(), /you last saw 4\.2\.1/);
});

test('removed items are marked and the upgrading text shows under its section', async () => {
  const body = await render(() => data());
  const removed = body.find('removed');
  assert.equal(removed.length, 1);
  assert.match(removed[0].text(), /Removed old thing/);
  assert.match(body.find('hp-ver')[0].text(), /Upgrading: restart\./);
});

test('single asterisk italics are stripped, but not in code, bold or globs', async () => {
  const d = data();
  d.sections[0].items = [{ md: 'With *Settings →\n  Sessions* on, **bold** stays, `f-*.js` and *.css and src/* stay, *3 need you*.', removed: false }];
  const body = await render(() => d);
  assert.match(body.find('hp-ver')[0].text(), /With Settings →\n {2}Sessions on, \*\*bold\*\* stays, `f-\*\.js` and \*\.css and src\/\* stay, 3 need you\./);
});

test('a new section listed after an old one still goes first', async () => {
  const d = data();
  d.sections.reverse();
  const body = await render(() => d);
  assert.match(body.find('hp-ver')[0].text(), /4\.3\.0/);
});

test('fresh install opens the newest section and tags nothing as new', async () => {
  const fresh = data({ seen: null, fresh: true });
  fresh.sections.forEach(s => { s.isNew = false; });
  const body = await render(() => fresh);
  const vers = body.find('hp-ver');
  assert.deepStrictEqual(vers.map(v => v.attrs.open === true || v.attrs.open === ''), [true, false, false]);
  assert.equal(body.find('hp-new').length, 0);
  assert.match(body.text(), /first install/);
});

test('an api failure shows a short message', async () => {
  const body = await render(() => { throw new Error('boom'); });
  assert.match(body.find('hp-err')[0].text(), /boom/);
  assert.equal(body.find('hp-ver').length, 0);
});

test('showing the page again refreshes the same container', async () => {
  const boot2 = boot(() => data());
  const body = new El('div');
  await boot2(body);
  await boot2(body);
  assert.equal(body.find('hp-wn').length, 1);
  assert.equal(body.find('hp-ver').length, 3);
});
