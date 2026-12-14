const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const mdLiteSrc = appSrc.slice(appSrc.indexOf('function chatFilePath('), appSrc.indexOf('// A past conversation from search'));
const escSrc = appSrc.slice(appSrc.indexOf('const esc = s =>'), appSrc.indexOf('const fmtB ='));
const ctx = vm.createContext({ LANG: {}, S: { host: { home: '/home/u', devRoot: '/home/u/dev' }, projects: [{ path: '/home/u/dev/app', worktreePaths: [] }] }, fileIcon: () => ({ outerHTML: '<i></i>' }), ico: () => ({ outerHTML: '<i></i>' }), hlLines: code => code.split('\n').map(l => l.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))) });
vm.runInContext(escSrc + mdLiteSrc + ';this.mdLite = mdLite; this.liveCut = liveCut;', ctx);
const { mdLite, liveCut } = ctx;

const stream = text => {
  const chunks = []; let done = 0;
  for (let k = 1; k <= text.length; k++) {
    const seen = text.slice(0, k), cut = liveCut(seen, done);
    assert.ok(cut >= done && cut <= k, `cut ${cut} outside ${done}..${k}`);
    if (cut > done) { chunks.push(mdLite(seen.slice(done, cut))); done = cut; }
    assert.strictEqual(chunks.join('') + mdLite(seen.slice(cut)), mdLite(seen), `differs after ${JSON.stringify(seen)}`);
  }
  return chunks.length;
};

const replies = {
  paragraphs: 'First **bold** line\nsecond line\n\nNext paragraph with `code` and https://example.com/x.\n\n\nThird after two blanks',
  'quote before and after': 'before\n\n> quoted\n> more\n\nafter the quote\n\n> again\n\nend',
  'quote right after a fence': 'see\n\n```js\nconst a = 1;\n```\n\n> note\n\ndone',
  tables: 'intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nafter table\n\n| x |\n|--|\n\n| y |\n\ntail',
  'open and closed fences': 'text\n\n```py\ndef f():\n\n    return 1\n```\n\nmiddle ``` inline\n\nstill open\n\n```\n\nafter',
  'quote right after a closing fence on the same line': 'a\n\n```x```> note\n\nNext\n\n```y```\n\n> q\n\nmore',
  'unclosed fence inside a quote-led part': 'a\n\n```x```> n ``` open\n> q\n\nlater\n\n```\n\nend',
  'four backticks': 'a\n\n````\nb\n\nc\n````\n\nd',
  'fence inside a quote line': '> use ```x\n\nmore ``` code ```\n\nend',
  'lists and headings': '## Plan\n\n- one\n- two\n\n1. first\n2. second\n\n### Done\n\nok',
  'file paths and links': 'Edit /home/u/dev/app/src/a.js:12 and [docs](https://x.dev/a).\n\nThen `~/dev/app/b.ts`.\n\nfin',
  'blocks joined by the block event': 'one block\n\ntwo block\n\n',
};

for (const [name, text] of Object.entries(replies)) test(`live stream matches a full render: ${name}`, () => { stream(text); });

test('a long reply is cut into finished blocks, so only the open block is re-rendered', () => {
  const text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} with some words.`).join('\n\n');
  assert.ok(stream(text) >= 39);
  assert.strictEqual(liveCut(text, 0), text.lastIndexOf('Paragraph 39'));
});

test('nothing inside an unclosed code fence is finished', () => {
  const text = 'one\n\ntwo ```js\nconst a = 1;\n\nconst b = 2;\n\n';
  assert.strictEqual(liveCut(text, 0), 'one\n\n'.length);
  assert.strictEqual(liveCut(text + '```\n\nnext', 0), (text + '```\n\n').length);
});
