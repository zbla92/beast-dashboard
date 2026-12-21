const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createBundle } = require('../lib/ui-bundle');

const PUBLIC = path.join(__dirname, '..', 'public');
const bundle = createBundle(PUBLIC);
const source = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const html = bundle.html('abc1');

test('the page asks for one stylesheet and one script of its own', () => {
  assert.deepStrictEqual([...html.matchAll(/rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]), ['/f-all.css?v=abc1']);
  assert.deepStrictEqual([...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]).filter(s => !s.startsWith('/vendor/')), ['/f-all.js?v=abc1']);
  assert.match(html, /<meta name="bd-ver" content="abc1"><\/head>/);
});

test('the dark cover comes before the stylesheet, so there is something to paint while it loads', () => {
  assert.ok(html.indexOf('class="boot"') > 0);
  assert.ok(html.indexOf('class="boot"') < html.indexOf('/f-all.css'));
});

test('every stylesheet and script of the page is in the bundle, in the same order', () => {
  for (const [name, pattern] of [['/f-all.css', /<link rel="stylesheet" href="\/([^"]+)">/g], ['/f-all.js', /<script src="\/([^"]+)"><\/script>/g]]) {
    const all = bundle.read(name);
    let at = 0;
    for (const [, file] of source.matchAll(pattern)) {
      const text = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
      const found = all.indexOf(text, at);
      assert.ok(found >= 0, `${file} is missing or out of order in ${name}`);
      at = found + text.length;
    }
  }
});

test('only the two bundle paths are bundles', () => {
  assert.strictEqual(bundle.has('/f-all.css'), true);
  assert.strictEqual(bundle.has('/app.js'), false);
  assert.strictEqual(bundle.has('constructor'), false);
});
