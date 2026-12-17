const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = path.join(__dirname, '..', 'public');
const src = fs.readFileSync(path.join(pub, 'f-peek.js'), 'utf8');
const constSource = name => {
  const start = src.indexOf(`  const ${name} = `);
  assert.ok(start >= 0, name);
  return src.slice(start, src.indexOf('\n', start) + 1);
};
const sandbox = { MIN_W: 480, MAX_DEFAULT: 1100, MIN_CHAT: 360 };
vm.runInNewContext(['defaultWidth', 'clampWidth', 'insetOf', 'firstScope'].map(constSource).join('\n') + 'Object.assign(this, { defaultWidth, clampWidth, insetOf, firstScope });', sandbox);
const { defaultWidth, clampWidth, insetOf, firstScope } = sandbox;

test('the default width leaves 400px for the chat, between 480 and 1100', () => {
  assert.strictEqual(defaultWidth(1000), 600);
  assert.strictEqual(defaultWidth(700), 480);
  assert.strictEqual(defaultWidth(2400), 1100);
});

test('a dragged width stays between the minimum and the room left for a 360px chat', () => {
  assert.strictEqual(clampWidth(200, 1200), 480);
  assert.strictEqual(clampWidth(900, 1200), 840);
  assert.strictEqual(clampWidth(undefined, 1440), 1040);
});

test('the chat inset never takes more than the frame minus 360px', () => {
  assert.strictEqual(insetOf(600, 1200), 600);
  assert.strictEqual(insetOf(1100, 1200), 840);
});

test('the panel opens on the last turn when there is one, else on uncommitted changes', () => {
  assert.deepEqual(firstScope([{ kind: 'undo', id: 'u' }, { kind: 'turn', id: 't2' }, { kind: 'turn', id: 't1' }]), { kind: 'turn', id: 't2' });
  assert.deepEqual(firstScope([]), { kind: 'wip' });
});

test('the tool card open button opens the file as a plain path', () => {
  assert.match(src, /openFile\(t\.file\); \}/);
});

test('nothing outside the panel reaches into the old panel API on the Code view', () => {
  const files = fs.readdirSync(pub).filter(f => f.endsWith('.js')).map(f => fs.readFileSync(path.join(pub, f), 'utf8')).join('\n');
  assert.doesNotMatch(files, /FEAT\.code\??\.(peek|openDiff|openFile|closeSheet|filesOn|toChat|showFiles|sheetOpen)\b/);
});
