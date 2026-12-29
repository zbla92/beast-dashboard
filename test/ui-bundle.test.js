const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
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

test('a change in any file of the page, also in a new script, gives a new version', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-ui-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const page = source.replace('</body>', '<script src="/brand-new.js"></script>\n</body>');
  const files = ['index.html', 'sw.js', ...[...page.matchAll(/(?:src|href)="\/([^"]+\.(?:js|css))"/g)].map(m => m[1])];
  for (const file of ['shared-chat.js', 'key-shapes.js', 'app.js', 'style.css', 'brand-new.js']) assert.ok(files.includes(file), file);
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), file === 'index.html' ? page : '');
    fs.utimesSync(path.join(root, file), 1000, 1000);
  }
  const { version } = createBundle(root);
  files.forEach((file, i) => {
    const before = version();
    fs.utimesSync(path.join(root, file), 2000 + i, 2000 + i);
    assert.notStrictEqual(version(), before, file);
  });
});

test('only the two bundle paths are bundles', () => {
  assert.strictEqual(bundle.has('/f-all.css'), true);
  assert.strictEqual(bundle.has('/app.js'), false);
  assert.strictEqual(bundle.has('constructor'), false);
});
