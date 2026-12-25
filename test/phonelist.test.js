const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = read('app.js');
const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
const line = name => app.match(new RegExp(`^const ${name} = .*$`, 'm'))[0];

class El {
  constructor(tag) { this.tag = tag; this.nodeType = 1; this.childNodes = []; this.attrs = {}; this.className = ''; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...k) { this.childNodes.push(...k); }
  get text() { return this.childNodes.map(c => c.text).join(''); }
  find(cls) { if (this.className.split(' ').includes(cls)) return this; for (const c of this.childNodes) { const found = c instanceof El && c.find(cls); if (found) return found; } return null; }
}

const boot = () => {
  const plans = {};
  const ctx = vm.createContext({
    document: { createElement: t => new El(t), createTextNode: text => ({ text }) },
    isNewChat: () => false, chatTitle: cl => cl.label, withoutLeadingPaths: s => s, home: p => p,
    instOf: it => ({ wt: null, n: +it.name.match(/-(\d+)$/)?.[1] || null }),
  });
  const words = line('plural') + '\n' + line('ago') + '\n' + part('const STATUS_WORDS', '// which Claude on a project');
  vm.runInContext(['const FEAT = {};', part('const h = (tag', 'const esc ='), words, read('f-railflat.js'), read('f-phonelist.js')].join('\n'), ctx);
  const FEAT = vm.runInContext('FEAT', ctx);
  FEAT.problems = { previewOf: t => t.replace(/^\[away\] /, '') };
  FEAT.plan2 = { planOf: name => plans[name] };
  return { ...FEAT.phonelist, plans };
};

const chat = (key, claude = {}, it = {}) => ({ name: 'claude-shop', project: 'storefront', pid: 'p', ports: [], claude: { label: 'Cart quantities', since: Date.now() - 180000, status: { key, agents: 1, commands: 1, queued: 0 }, ...claude }, ...it });
const shown = (pl, it, kind = 'claude') => { const p = pl.preview(it, kind); return [p.word, p.text]; };

test('every state says its word and what matters in that chat', () => {
  const pl = boot();
  const last = { lastMessage: '**All** 9 tests pass', lastPrompt: 'add a CSV export' };
  const cases = [
    ['permission', { ask: { what: 'npm run migrate | tee __log__' } }, 'Allow', 'npm run migrate | tee __log__'],
    ['question', { ask: { questions: [{ question: 'Which `database`?' }] } }, 'Answer', 'Which database?'],
    ['limit', { limitText: 'resets 3pm' }, 'Limit', 'resets 3pm'],
    ['error', {}, 'Failed', 'All 9 tests pass'],
    ['working', {}, 'Working', 'You: add a CSV export'],
    ['agents', {}, '1 agent', 'All 9 tests pass'],
    ['command', {}, 'Command', 'All 9 tests pass'],
    ['waiting', {}, 'Waiting', 'All 9 tests pass'],
    ['done', {}, 'Done', 'All 9 tests pass'],
    ['stopped', {}, 'Stopped', 'All 9 tests pass'],
    ['ended', {}, 'Ended', 'All 9 tests pass'],
    ['idle', {}, '', 'All 9 tests pass'],
    ['unknown', {}, '', 'All 9 tests pass'],
  ];
  for (const [key, more, word, text] of cases) assert.deepStrictEqual(shown(pl, chat(key, { ...last, ...more })), [word, text], key);
});

test('a working chat says it is quiet, and an automatic prompt is never shown', () => {
  const pl = boot();
  assert.deepStrictEqual(shown(pl, chat('working', { lastPrompt: 'go', status: { key: 'working', quietSince: Date.now() - 600000 } })), ['Working', 'Quiet for 10 min']);
  const auto = '<task-notification> <task-id>b1</task-id> </task-notification>';
  assert.deepStrictEqual(shown(pl, chat('working', { lastPrompt: auto, lastMessage: 'Watching the build' })), ['Working', 'Watching the build']);
  assert.deepStrictEqual(shown(pl, chat('done', { lastPrompt: auto })), ['Done', 'storefront']);
  assert.deepStrictEqual(shown(pl, chat('done', { lastPrompt: '[away] ship it' })), ['Done', 'You: ship it']);
});

test('a chat with nothing to say falls back to the prompt, then the place, then an empty line', () => {
  const pl = boot();
  assert.deepStrictEqual(shown(pl, chat('permission', { lastPrompt: 'run it' })), ['Allow', 'You: run it']);
  assert.deepStrictEqual(shown(pl, chat('question', { ask: null })), ['Answer', 'storefront']);
  assert.deepStrictEqual(shown(pl, chat('done')), ['Done', 'storefront']);
  const bare = chat('done', { label: '' });
  assert.deepStrictEqual(shown(pl, bare), ['Done', '']);
  const [, second] = pl.lines(bare, 'claude');
  assert.strictEqual(second.className, 'ts');
  assert.strictEqual(second.find('rst').text, 'Done');
  assert.strictEqual(second.childNodes.length, 1);
});

test('an idle chat with an open plan question says so', () => {
  const pl = boot();
  pl.plans['claude-shop'] = { waiting: ['T2'] };
  const p = pl.preview(chat('idle', { lastMessage: 'Phase done' }), 'claude');
  assert.deepStrictEqual([p.word, p.css, p.text], ['Plan question', 'rst rplan', 'Phase done']);
  assert.strictEqual(pl.preview(chat('done'), 'claude').word, 'Done');
  pl.plans['claude-shop'] = { waiting: [] };
  assert.strictEqual(pl.preview(chat('idle'), 'claude').word, '');
});

test('a row is the name and age over the word and text, dev servers only say where', () => {
  const pl = boot();
  const [first, second] = pl.lines(chat('done', { lastMessage: 'Ready' }), 'claude');
  assert.deepStrictEqual([first.find('tn').text, first.find('rage').text], ['Cart quantities', '3m']);
  assert.deepStrictEqual([second.find('rst').text, second.childNodes[1].text], ['Done', 'Ready']);
  assert.strictEqual(pl.lines(chat('unknown'), 'claude')[0].find('rage'), null);
  const dev = { name: 'bd_shop', project: 'storefront', label: 'dev', ports: [{ port: 3000 }] };
  const [name, where] = pl.lines(dev, 'dev');
  assert.strictEqual(name.text, 'storefront');
  assert.strictEqual(where.text, 'dev :3000');
  assert.strictEqual(where.find('rst'), null);
});

test('two untitled chats of one project stay apart', () => {
  const pl = boot();
  const names = ['claude-shop', 'claude-shop-2'].map(name => pl.lines(chat('idle', { label: '' }, { name }), 'claude')[0].find('tn').text);
  assert.deepStrictEqual(names, ['storefront', 'storefront #2']);
});

test('the text of a row is plain', () => {
  const { plain } = boot();
  assert.strictEqual(plain('Run this: ```sh rm -rf build``` then retry'), 'Run this: then retry');
  assert.strictEqual(plain('Run this: ```sh npm test'), 'Run this: sh npm test');
  assert.strictEqual(plain('See [the guide](https://example.com/a) and ![the chart](chart.png)'), 'See the guide and the chart');
  assert.strictEqual(plain('See [the guide](https://example.com/very/lo…'), 'See the guide');
  assert.strictEqual(plain('| Name | Count | |---|:---:| | cart | 2 |'), 'Name Count cart 2');
  assert.strictEqual(plain('## Summary. - **Renamed** `user_id` in C# > done'), 'Summary. Renamed user_id in C# > done');
  assert.strictEqual(plain('> quoted\n- first\n1. second'), 'quoted first second');
  assert.strictEqual(plain('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>');
  assert.strictEqual(plain('x'.repeat(400)), 'x'.repeat(119) + '…');
});

test('markup in a message stays text, and the key changes with the text', () => {
  const pl = boot();
  const it = chat('done', { lastMessage: '<img onerror=alert(1)>' });
  assert.strictEqual(pl.lines(it, 'claude')[1].find('ts').childNodes[1].text, '<img onerror=alert(1)>');
  const before = pl.key({ claude: [it] });
  assert.strictEqual(pl.key({ claude: [it] }), before);
  it.claude.lastMessage = 'Ready';
  assert.notStrictEqual(pl.key({ claude: [it] }), before);
});
