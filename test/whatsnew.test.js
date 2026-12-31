const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const wn = require('../lib/whatsnew');

const FIXTURE = [
  '# What\'s new',
  '',
  '## 4.3',
  '',
  '- **Setup page.** Features, rules and',
  '  preferences in one place.',
  '- Plain bullet without a lead.',
  '',
  'Not an upgrading line.',
  '',
  '## 4.1',
  '',
  '- **Removed:** the old view, and',
  '  its drawer.',
  '- **Faster.** Quicker start.',
  '',
  'Upgrading from 4.0: `git pull`,',
  'then reload the page.',
  '',
  '## 3.9 – 3.22',
  '',
  '- **Many small things:** all of them.',
  '',
  '## 3.0 - 3.8',
  '',
  '- **Old.** Older.',
  ''
].join('\n');

test('compare: numeric per part, missing parts are 0', () => {
  assert.strictEqual(wn.compare('4.3', '4.3.0'), 0);
  assert.strictEqual(wn.compare('4.10', '4.9'), 1);
  assert.strictEqual(wn.compare('4.2.1', '4.3'), -1);
  assert.strictEqual(wn.compare('3.22', '3.9'), 1);
});

test('parse: headings, ranges, items, continuation lines and the upgrading paragraph', () => {
  const s = wn.parse(FIXTURE);
  assert.deepStrictEqual(s.map(x => [x.version, x.upTo]), [['4.3', '4.3'], ['4.1', '4.1'], ['3.9', '3.22'], ['3.0', '3.8']]);
  assert.deepStrictEqual(s[0].items, [
    { lead: 'Setup page', md: '**Setup page.** Features, rules and preferences in one place.', removed: false },
    { lead: null, md: 'Plain bullet without a lead.', removed: false }
  ]);
  assert.strictEqual(s[0].upgrading, null);
  assert.deepStrictEqual(s[1].items.map(i => [i.lead, i.removed]), [['Removed', true], ['Faster', false]]);
  assert.strictEqual(s[1].items[0].md, '**Removed:** the old view, and its drawer.');
  assert.strictEqual(s[1].upgrading, 'Upgrading from 4.0: `git pull`, then reload the page.');
  assert.strictEqual(s[2].items[0].lead, 'Many small things');
});

test('body: a fresh install has nothing new and is pending', () => {
  const b = wn.body(FIXTURE, '4.3.0', '');
  assert.strictEqual(b.fresh, true);
  assert.strictEqual(b.seen, null);
  assert.strictEqual(b.pending, true);
  assert.ok(b.sections.every(s => s.isNew === false));
});

test('body: an update from 4.0 marks the newer sections', () => {
  const b = wn.body(FIXTURE, '4.3.0', '4.0');
  assert.strictEqual(b.seen, '4.0');
  assert.strictEqual(b.fresh, false);
  assert.strictEqual(b.pending, true);
  assert.deepStrictEqual(b.sections.map(s => s.isNew), [true, true, false, false]);
});

test('body: a range counts as new by its upper end', () => {
  const b = wn.body(FIXTURE, '4.3.0', '3.10');
  assert.deepStrictEqual(b.sections.map(s => s.isNew), [true, true, true, false]);
});

test('body: nothing pending once the current version is seen', () => {
  const b = wn.body(FIXTURE, '4.3.0', '4.3');
  assert.strictEqual(b.pending, false);
  assert.ok(b.sections.every(s => s.isNew === false));
});

test('the real whats-new.md parses into sections with items', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'docs', 'guide', 'whats-new.md'), 'utf8');
  const s = wn.parse(text);
  assert.ok(s.length >= 5);
  assert.ok(s.every(x => x.version && x.upTo && x.items.length));
  for (const x of s) for (const v of [x.version, x.upTo]) assert.match(v, /^\d+(\.\d+)+$/);
  const range = s.find(x => x.version === '3.9');
  assert.strictEqual(range.upTo, '3.22');
  assert.ok(s.some(x => x.items.some(i => i.removed)));
  assert.match(s.find(x => x.version === '4.2.1').upgrading, /^Upgrading from 4\.2: .*`\.\/install\.sh --update` does it\.$/);
  assert.ok(s.every(x => x.items.every(i => !i.md.includes('\n'))));
});
