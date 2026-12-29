const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const appSrc = pub('app.js');
const mdLiteSrc = appSrc.slice(appSrc.indexOf('function chatFilePath('), appSrc.indexOf('// A past conversation from search'));
const escSrc = appSrc.slice(appSrc.indexOf('const esc = s =>'), appSrc.indexOf('const fmtB ='));

const mdCtx = vm.createContext({ LANG: {}, S: { host: { home: '/home/u', devRoot: '/home/u/dev' }, projects: [{ path: '/home/u/dev/acme/app', worktreePaths: ['/home/u/dev/acme/app-wt'] }] }, fileIcon: () => ({ outerHTML: '<i></i>' }), ico: () => ({ outerHTML: '<i></i>' }), hlLines: code => code.split('\n').map(l => l.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))) });
vm.runInContext(escSrc + mdLiteSrc + ';this.mdLite = mdLite;', mdCtx);
const mdLite = mdCtx.mdLite;

const fakeStorage = (init = {}) => {
  const data = new Map(Object.entries(init));
  return { data, getItem: k => data.has(k) ? data.get(k) : null, setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k) };
};

const fakeH = (tag, attrs, ...kids) => {
  if (attrs && 'html' in attrs) throw new Error('chips must not use html');
  const el = { tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k != null), classList: { toggle() {} } };
  el.append = (...more) => el.kids.push(...more.filter(k => k != null));
  el.closest = () => null;
  return el;
};

const boot = (localStorage = fakeStorage()) => {
  const on = () => {};
  const ctx = {
    FEAT: {}, localStorage, h: fakeH, ico: n => ({ icon: n }), console, setTimeout, clearTimeout,
    document: { addEventListener: on, querySelectorAll: () => [] }, window: { addEventListener: on }, getSelection: () => null,
  };
  vm.createContext(ctx);
  vm.runInContext(pub('f-quotes.js'), ctx);
  return { Q: ctx.FEAT.quotes, localStorage };
};
const plain = v => JSON.parse(JSON.stringify(v));

test('compose: quotes, then their question, then the typed text, separated by blank lines', () => {
  const { Q } = boot();
  assert.strictEqual(Q.compose([{ quote: 'one\ntwo', ask: ' why? ' }, { quote: 'three', ask: '' }], ' and this '), '> one\n> two\n\nwhy?\n\n> three\n\nand this');
});

test('compose: every quote line is prefixed, blank lines too, and an empty box is fine', () => {
  const { Q } = boot();
  assert.strictEqual(Q.compose([{ quote: 'a\n\nb', ask: '' }], ''), '> a\n> \n> b');
  assert.strictEqual(Q.compose([], 'just text'), 'just text');
  assert.strictEqual(Q.compose([], '   '), '');
});

test('a message that opens with a file path is not a slash command: quotes go with it, and the marker keeps the CLI from holding it to the end of the turn', () => {
  const { Q } = boot(fakeStorage());
  Q.add('s', 'quoted');
  Q.setAsk('s', Q.load('s')[0].id, 'why');
  const typed = '/home/me/.pasted/shot.jpg look';
  assert.strictEqual(Q.message('s', typed), `> quoted\n\nwhy\n\n${typed}`);
  assert.strictEqual(Q.take('s', typed).length, 1);
  assert.strictEqual(Q.message('s', typed), `📎 ${typed}`);
  assert.strictEqual(Q.message('s', '/plugin:cmd arg'), '/plugin:cmd arg');
  assert.strictEqual(Q.message('s', '/compact'), '/compact');
});

test('message: empty without chips, the quote alone with chips and an empty box', () => {
  const { Q } = boot();
  assert.strictEqual(Q.message('s', ''), '');
  assert.strictEqual(Q.has('s'), false);
  Q.add('s', 'quoted');
  assert.strictEqual(Q.has('s'), true);
  assert.strictEqual(Q.message('s', ''), '> quoted');
});

test('persistence: chips and questions are stored per session and read back after a reload', () => {
  const store = fakeStorage();
  const first = boot(store).Q;
  const chip = first.add('s1', 'quote one');
  first.setAsk('s1', chip.id, 'what is this');
  first.add('s2', 'other session');
  const again = boot(store).Q;
  assert.deepStrictEqual(plain(again.load('s1')).map(c => [c.quote, c.ask]), [['quote one', 'what is this']]);
  assert.deepStrictEqual(plain(again.load('s2')).map(c => c.quote), ['other session']);
  assert.ok(store.data.has('bd.quotes.s1'));
});

test('persistence: removing the last chip removes the key', () => {
  const store = fakeStorage();
  const { Q } = boot(store);
  const a = Q.add('s', 'a'), b = Q.add('s', 'b');
  Q.remove('s', a.id);
  assert.deepStrictEqual(plain(Q.load('s')).map(c => c.id), [b.id]);
  Q.remove('s', b.id);
  assert.ok(!store.data.has('bd.quotes.s'));
});

test('persistence: corrupted or wrong-shaped storage reads as no chips', () => {
  for (const raw of ['{not json', 'null', '42', '{"a":1}', '[null,1,{"id":"x"},{"id":1,"quote":"q"},{"id":"y","quote":""}]']) {
    const { Q } = boot(fakeStorage({ 'bd.quotes.s': raw }));
    assert.deepStrictEqual(plain(Q.load('s')), [], raw);
    assert.strictEqual(Q.has('s'), false);
  }
  const { Q } = boot(fakeStorage({ 'bd.quotes.s': '[{"id":"y","quote":"kept","ask":7}]' }));
  assert.deepStrictEqual(plain(Q.load('s')), [{ id: 'y', quote: 'kept', ask: '' }]);
});

test('persistence: storage that throws still keeps the chips in this tab', () => {
  const boom = () => { throw new Error('denied'); };
  const { Q } = boot({ getItem: boom, setItem: boom, removeItem: boom });
  Q.add('s', 'q');
  assert.strictEqual(Q.message('s', ''), '> q');
});

test('take clears the chips; restore after a failed send puts them back with their questions', () => {
  const store = fakeStorage();
  const { Q } = boot(store);
  const chip = Q.add('s', 'quote');
  Q.setAsk('s', chip.id, 'question');
  const before = Q.message('s', 'typed');
  const taken = Q.take('s');
  assert.strictEqual(Q.has('s'), false);
  assert.ok(!store.data.has('bd.quotes.s'));
  Q.restore('s', taken);
  assert.strictEqual(Q.message('s', 'typed'), before);
  assert.ok(store.data.has('bd.quotes.s'));
});

test('a slash command goes out alone and the chips wait', () => {
  const { Q } = boot(fakeStorage());
  Q.add('s', 'quote');
  assert.strictEqual(Q.message('s', '/compact'), '/compact');
  assert.strictEqual(Q.take('s', '/compact').length, 0);
  assert.strictEqual(Q.has('s'), true);
});

test('restore keeps chips added while the send was in flight, after the restored ones', () => {
  const { Q } = boot();
  Q.add('s', 'first');
  const taken = Q.take('s');
  Q.add('s', 'second');
  Q.restore('s', taken);
  assert.deepStrictEqual(plain(Q.load('s')).map(c => c.quote), ['first', 'second']);
});

test('cap: short quotes stay whole and are only tidied', () => {
  const { Q } = boot();
  assert.strictEqual(Q.capQuote('\r\n  a\r\nb\n\n\n\nc  \n'), '  a\nb\n\nc');
  const exact = 'x'.repeat(4000);
  assert.strictEqual(Q.capQuote(exact), exact);
});

test('cap: a long quote is cut at the last line break in range and marked', () => {
  const { Q } = boot();
  const cut = Q.capQuote('a'.repeat(3000) + '\n' + 'b'.repeat(500) + '\n' + 'c'.repeat(3000));
  assert.strictEqual(cut, 'a'.repeat(3000) + '\n' + 'b'.repeat(500) + '…');
  assert.ok(cut.length <= 4000);
});

test('cap: without a line break in range it cuts at the cap, never inside a surrogate pair', () => {
  const { Q } = boot();
  const cut = Q.capQuote('y'.repeat(5000));
  assert.strictEqual(cut.length, 4000);
  assert.ok(cut.endsWith('y…'));
  const emoji = Q.capQuote('z'.repeat(3998) + '😀' + 'z'.repeat(50));
  assert.strictEqual(emoji, 'z'.repeat(3998) + '…');
});

test('pill position: above the first visible line on desktop, inside the viewport', () => {
  const { Q } = boot();
  const view = { left: 0, top: 0, right: 1000, bottom: 800 }, box = { left: 100, top: 50, right: 1000, bottom: 700 };
  const rects = [{ left: 200, right: 400, top: 200, bottom: 220, width: 200 }, { left: 200, right: 600, top: 220, bottom: 240, width: 400 }];
  assert.deepStrictEqual(plain(Q.pillPos(rects, view, box, 100, 32)), { left: 250, top: 160 });
  const edge = plain(Q.pillPos([{ left: 980, right: 1000, top: 52, bottom: 70, width: 20 }], view, box, 100, 32));
  assert.ok(edge.left + 100 <= 1000 && edge.top >= 50, JSON.stringify(edge));
});

test('phone pill: stays above the composer, away from the native menu, and moves to the top when the selection ends low', () => {
  const { Q } = boot();
  const view = { left: 0, top: 0, right: 390, bottom: 844 }, box = { left: 0, top: 100, right: 390, bottom: 600 };
  const line = (top, bottom) => [{ left: 20, right: 200, top, bottom, width: 180 }];
  assert.deepStrictEqual(plain(Q.dockPos(line(200, 220), view, box, 110, 40)), { left: 140, top: 552 });
  assert.deepStrictEqual(plain(Q.dockPos(line(500, 520), view, box, 110, 40)), { left: 140, top: 108 });
  assert.deepStrictEqual(plain(Q.dockPos(line(200, 220), { ...view, bottom: 400 }, box, 110, 40)), { left: 140, top: 108 + 244 });
  assert.strictEqual(Q.dockPos(line(20, 40), view, box, 110, 40), null);
  assert.strictEqual(Q.dockPos(line(500, 520), { ...view, bottom: 400 }, box, 110, 40), null, 'the selected line is below the keyboard');
  assert.strictEqual(Q.dockPos(line(110, 130), view, { ...box, bottom: 140 }, 110, 40), null, 'no room for the pill');
  assert.strictEqual(plain(Q.dockPos(line(170, 520), view, box, 110, 40)).top, 552, 'a long selection takes the spot further from it');
  const lowFirst = [{ left: 20, right: 200, top: 490, bottom: 510, width: 180 }, { left: 220, right: 300, top: 450, bottom: 470, width: 80 }];
  assert.strictEqual(plain(Q.dockPos(lowFirst, view, box, 110, 40)).top, 108, 'the lowest line counts, not the last one');
});

test('pill position: null when every selected line has scrolled out of the chat', () => {
  const { Q } = boot();
  const view = { left: 0, top: 0, right: 1000, bottom: 800 }, box = { left: 0, top: 100, right: 1000, bottom: 700 };
  assert.strictEqual(Q.pillPos([{ left: 0, right: 90, top: 20, bottom: 40, width: 90 }], view, box, 100, 32), null);
  assert.strictEqual(Q.pillPos([{ left: 0, right: 90, top: 710, bottom: 730, width: 90 }], view, box, 100, 32), null);
  assert.strictEqual(Q.pillPos([], view, box, 100, 32), null);
});

const textOf = el => typeof el === 'string' ? el : (el.kids || []).map(textOf).join('');

test('tray label and the search for a quote in the chat', () => {
  const { Q } = boot();
  assert.strictEqual(Q.quotesLabel(1), '1 quote');
  assert.strictEqual(Q.quotesLabel(3), '3 quotes');
  assert.strictEqual(Q.needleOf('a line\n\nthe next  one…'), 'alinethenextone');
  assert.strictEqual(Q.nearestMatch('abcxabcxabc', 'abc', 5), 4);
  assert.strictEqual(Q.nearestMatch('abcxabcxabc', 'abc', 100), 8);
  assert.strictEqual(Q.nearestMatch('abcxabcxabc', 'abc', undefined), 8);
  assert.strictEqual(Q.nearestMatch('abcxabc', 'zzz', 0), -1);
  assert.strictEqual(Q.nearestMatch('abc', '', 0), -1);
});

test('a position in the text without spaces maps back to the place in the page text', () => {
  const { Q } = boot();
  const first = { nodeValue: '  ab c\n' }, second = { nodeValue: 'd  e' };
  const parts = [{ node: first, start: 0, size: 3 }, { node: second, start: 3, size: 2 }];
  assert.deepStrictEqual(plain(Q.pointAt(parts, 2)).offset, 5);
  assert.strictEqual(Q.pointAt(parts, 3).node, second);
  assert.strictEqual(Q.pointAt(parts, 4).offset, 3);
});

test('persistence: where the quote started is stored and a bad value is dropped', () => {
  const { Q } = boot();
  assert.strictEqual(plain(Q.add('s', 'text', 42)).at, 42);
  assert.strictEqual('at' in plain(Q.add('s', 'text')), false);
  assert.deepStrictEqual(plain(Q.parse(JSON.stringify([{ id: 'a', quote: 'q', at: 7 }, { id: 'b', quote: 'q', at: 'x' }]))), [{ id: 'a', quote: 'q', ask: '', at: 7 }, { id: 'b', quote: 'q', ask: '' }]);
});

test('chips: a <script> quote stays literal text and never reaches html', () => {
  const { Q } = boot();
  const evil = '<script>window.PWNED=1</script><img src=x onerror=alert(1)>';
  const el = Q.chipEl('s', { id: 'i', quote: evil, ask: '' });
  assert.ok(textOf(el).includes(evil));
});

test('mdLite: consecutive quote lines become one blockquote and text after it is outside', () => {
  assert.strictEqual(mdLite('> one\n> two\n\nquestion'), '<blockquote class="mquote">one<br>two</blockquote>question');
  assert.strictEqual(mdLite('before\n\n> q\n\nafter'), 'before<blockquote class="mquote">q</blockquote>after');
  assert.strictEqual(mdLite('> a\n> \n> b'), '<blockquote class="mquote">a<br><br>b</blockquote>');
});

test('mdLite: a line starting with > and no space is not swallowed into the quote', () => {
  assert.strictEqual(mdLite('> a\n>b\nc'), '<blockquote class="mquote">a</blockquote>&gt;b<br>c');
});

test('mdLite: two quotes separated by a question stay two blockquotes', () => {
  assert.strictEqual(mdLite('> a\n\nwhy\n\n> b'), '<blockquote class="mquote">a</blockquote>why<blockquote class="mquote">b</blockquote>');
});

test('mdLite: <script> and event handlers inside a quote are escaped', () => {
  const out = mdLite('> <script>window.PWNED=1</script>\n> <img src=x onerror=alert(1)>\n\n<b>hi</b>');
  assert.ok(!/<script|<img|<b>hi/.test(out), out);
  assert.ok(out.includes('&lt;script&gt;window.PWNED=1&lt;/script&gt;'), out);
  assert.ok(out.includes('&lt;b&gt;hi&lt;/b&gt;'), out);
});

test('mdLite: a literal blockquote tag in the text cannot open a real one', () => {
  const out = mdLite('<blockquote class="mquote">x</blockquote>\n> y');
  assert.ok(out.startsWith('&lt;blockquote'), out);
  assert.strictEqual(out.match(/<blockquote/g).length, 1);
  assert.ok(!mdLite('> [a](javascript:alert(1))').includes('href'));
});

test('mdLite: inline formatting and links still work inside a quote', () => {
  const out = mdLite('> **bold** and `code` and [site](https://a.example/x)\n> - item');
  assert.ok(out.includes('<b>bold</b>') && out.includes('<code>code</code>'), out);
  assert.ok(out.includes('<a href="https://a.example/x"'), out);
  assert.ok(out.includes('<span class="mli">• item</span>'), out);
  assert.ok(out.endsWith('</blockquote>'), out);
  assert.ok(mdLite('> see https://a.example/x\n> next').includes('<a href="https://a.example/x" target="_blank" rel="noopener noreferrer">https://a.example/x</a><br>next'));
});

test('mdLite: a code fence keeps its > lines as code, and fence markers inside a quote stay in the quote', () => {
  const fenced = mdLite('```\n> not a quote\n```');
  assert.ok(!fenced.includes('<blockquote'), fenced);
  assert.ok(fenced.includes('&gt; not a quote'), fenced);
  const quoted = mdLite('> ```\n> code\n> ```\n\nafter');
  assert.ok(quoted.startsWith('<blockquote class="mquote">```<br>code<br>```</blockquote>'), quoted);
  assert.ok(!quoted.includes('<pre'), quoted);
});

test('mdLite: tables work next to and inside a quote', () => {
  const table = '| a | b |\n| --- | --- |\n| 1 | 2 |\n';
  const beside = mdLite('> q\n\n' + table);
  assert.ok(beside.includes('</blockquote><div class="mtbl-wrap"><table'), beside);
  assert.ok(beside.includes('<td>1</td>'), beside);
  const inside = mdLite(table.trimEnd().split('\n').map(l => '> ' + l).join('\n'));
  assert.ok(inside.startsWith('<blockquote class="mquote"><div class="mtbl-wrap"><table'), inside);
  assert.ok(inside.endsWith('</button></div></blockquote>'), inside);
});

test('mdLite: > in the middle of a line, or without a space, is not a quote', () => {
  assert.strictEqual(mdLite('a > b'), 'a &gt; b');
  assert.strictEqual(mdLite('>nope'), '&gt;nope');
  assert.strictEqual(mdLite('plain\ntext'), 'plain<br>text');
});

const fileLinks = text => [...mdLite(text).matchAll(/<a href="#" class="mpath" data-path="([^"]+)"(?: data-line="(\d+)")?/g)].map(m => m[2] ? `${m[1]}:${m[2]}` : m[1]);

test('mdLite: a file path in a known place becomes a preview link', () => {
  assert.deepStrictEqual(fileLinks('/home/u/Downloads/a.png'), ['/home/u/Downloads/a.png']);
  assert.deepStrictEqual(fileLinks('~/Downloads/report-1.pdf.'), ['/home/u/Downloads/report-1.pdf']);
  assert.deepStrictEqual(fileLinks('see (/home/u/dev/.pasted/teamx/b.jpg), ok'), ['/home/u/dev/.pasted/teamx/b.jpg']);
  assert.deepStrictEqual(fileLinks('`/home/u/dev/acme/app/src/x.js:12`'), ['/home/u/dev/acme/app/src/x.js:12']);
  assert.deepStrictEqual(fileLinks('/home/u/dev/acme/app-wt/y.md'), ['/home/u/dev/acme/app-wt/y.md']);
  assert.deepStrictEqual(fileLinks('[the report](/home/u/Downloads/r.pdf)'), ['/home/u/Downloads/r.pdf']);
  assert.deepStrictEqual(fileLinks('| /home/u/Downloads/t.csv | x |\n|---|---|\n| a | b |\n'), ['/home/u/Downloads/t.csv']);
});

test('mdLite: anything else stays plain text', () => {
  for (const t of ['/etc/hosts.txt', '/api/foo.json', 'public/a.js', 'and/or', '/home/u/dev/.pasted', '/home/u/Downloads/', '/home/u/.claude/x.md', '/home/u/dev/other/z.md', '/home/u/Downloads/../.ssh/id.pem', 'https://x.io/home/u/Downloads/a.png', 'file:///home/u/Downloads/a.png']) assert.deepStrictEqual(fileLinks(t), [], t);
  assert.ok(mdLite('```\n/home/u/Downloads/a.png\n```').includes('<pre class="mcode hljs">/home/u/Downloads/a.png</pre>'));
});

test('mdLite: a path cannot break out of its link', () => {
  const html = mdLite('/home/u/Downloads/a"onclick="x.png /home/u/Downloads/<img>.png');
  assert.ok(!/onclick="x/.test(html.replace(/&quot;onclick=&quot;x/g, '')));
  assert.ok(!html.includes('<img>'));
});

const shots = text => [...mdLite(text).matchAll(/class="mpath chat-shot" data-path="([^"]+)"/g)].map(m => m[1]);

test('mdLite: a picture named by its path shows small under its line, once per message', () => {
  const html = mdLite('- /home/u/Downloads/a.png\n- `~/Downloads/b.jpg`: the grid\n- /home/u/Downloads/notes.md');
  assert.ok(/^<span class="mli">• <a [^>]+>.*?a\.png<\/a><span class="chat-shots"><a [^>]+><img [^>]+alt="a\.png"><\/a><\/span><\/span><br>/.test(html), html);
  assert.ok(html.includes('the grid<span class="chat-shots">'), html);
  assert.deepStrictEqual(shots('- /home/u/Downloads/a.png\n- `~/Downloads/b.jpg`\n- /home/u/Downloads/notes.md'), ['/home/u/Downloads/a.png', '/home/u/Downloads/b.jpg']);
  assert.deepStrictEqual(shots('~/Downloads/a.png and ~/Downloads/b.png\n\nagain ~/Downloads/a.png'), ['/home/u/Downloads/a.png', '/home/u/Downloads/b.png']);
  assert.deepStrictEqual(shots('~/Downloads/a.png\n```\ncode\n```\n~/Downloads/a.png'), ['/home/u/Downloads/a.png']);
  assert.deepStrictEqual(shots('~/Downloads/a.png\n\n![a](~/Downloads/a.png)'), []);
});

test('mdLite: a picture path in a table, a code block or outside the known places gets no picture', () => {
  for (const t of ['| file |\n|---|\n| ~/Downloads/a.png |\n', '```\n/home/u/Downloads/a.png\n```', '/etc/a.png', 'https://x.io/home/u/Downloads/a.png']) assert.deepStrictEqual(shots(t), [], t);
});

test('mdLite: a code block gets a copy button beside it', () => {
  assert.strictEqual(mdLite('```\nabc\n```'), '<div class="mcode-wrap"><button type="button" class="mcopy" title="copy" aria-label="copy"><i></i></button><pre class="mcode hljs">abc</pre></div>');
});

test('mdLite: control-like line separators in a code span do not break rendering', () => {
  for (const c of ['\r', '\u2028', '\u2029']) {
    assert.ok(mdLite('`50%' + c + '100%` done').includes('<code>'));
    assert.deepStrictEqual(fileLinks('`/home/u/Downloads/a' + c + 'b.png`'), []);
  }
});

const answerChip = (q, ask, topic = 'one') => ({ id: q, quote: `${q}: Why?`, ask, plan: { id: 'web/' + topic, topic, q } });

const RECORD = 'Record each answer above with plan answer <qN> "<that answer>" --plan <its plan>, then carry on with the plan.';

test('compose: answers go out quoted with their plan and question, then one line telling Claude to record them', () => {
  const { Q } = boot();
  assert.strictEqual(Q.compose([answerChip('q1', 'Yes'), answerChip('q2', 'No')], ' and this '),
    `> Plan one, q1: Why?\n\nYes\n\n> Plan one, q2: Why?\n\nNo\n\n${RECORD}\n\nand this`);
});

test('compose: the same question id in two plans stays apart', () => {
  const { Q } = boot();
  assert.strictEqual(Q.compose([answerChip('q1', 'Yes', 'one'), answerChip('q1', 'Ok', 'two')], ''),
    `> Plan one, q1: Why?\n\nYes\n\n> Plan two, q1: Why?\n\nOk\n\n${RECORD}`);
});

test('compose: an answer emptied in the tray goes out as a plain quote, with nothing to record', () => {
  const { Q } = boot();
  assert.strictEqual(Q.compose([answerChip('q1', '  ')], ''), '> Plan one, q1: Why?');
});

test('parse keeps a well formed plan tag and drops a broken one', () => {
  const { Q } = boot();
  const raw = JSON.stringify([answerChip('q1', 'Yes'), { id: 'x', quote: 'q', ask: '', plan: { id: 'a', topic: 7, q: 'q1' } }]);
  assert.deepStrictEqual(plain(Q.parse(raw)), [answerChip('q1', 'Yes'), { id: 'x', quote: 'q', ask: '' }]);
});

test('addAnswer stacks with the quotes, survives a reload and is found by plan and question', () => {
  const store = fakeStorage();
  const first = boot(store).Q;
  first.add('s', 'a quote');
  first.addAnswer('s', answerChip('q1', 'Yes'));
  const again = boot(store).Q;
  assert.strictEqual(again.answerOf('s', 'web/one', 'q1').ask, 'Yes');
  assert.strictEqual(again.answerOf('s', 'web/one', 'q2'), null);
  assert.strictEqual(again.trayLabel(again.load('s')), '1 answer · 1 quote');
  assert.strictEqual(again.trayLabel([answerChip('q1', 'a'), answerChip('q2', 'b')]), '2 answers');
  assert.strictEqual(again.trayLabel([{ quote: 'x' }]), '1 quote');
});

test('keepAnswers drops only the answers it rejects and never a plain quote', () => {
  const { Q } = boot();
  Q.add('s', 'a quote');
  Q.addAnswer('s', answerChip('q1', 'Yes'));
  Q.addAnswer('s', answerChip('q2', 'No'));
  Q.keepAnswers('s', c => c.plan.q === 'q2');
  assert.deepStrictEqual(plain(Q.load('s').map(c => c.plan ? c.plan.q : c.quote)), ['a quote', 'q2']);
});

test('a slash command leaves stacked answers in place', () => {
  const { Q } = boot();
  Q.addAnswer('s', answerChip('q1', 'Yes'));
  assert.deepStrictEqual(plain(Q.take('s', '/compact')), []);
  assert.strictEqual(Q.load('s').length, 1);
});

test('mdLite renders local Markdown pictures within preview roots only', () => {
  const html = mdLite('![Бараћи](~/Downloads/a&b.png)');
  assert.ok(html.includes('alt="Бараћи"'));
  assert.ok(html.includes('/api/locate-file?image=1&amp;p=%2Fhome%2Fu%2FDownloads%2Fa%26b.png'));
  assert.deepStrictEqual(fileLinks('![](/home/u/dev/.pasted/x.jpg)'), ['/home/u/dev/.pasted/x.jpg']);
  for (const path of ['/home/u/private.png', '~/Downloads/../private.png', '~/Downloads/a.svg', 'https://example.org/x.png'])
    assert.ok(!mdLite('![x](' + path + ')').includes('<img'));
  assert.ok(!mdLite('`![x](~/Downloads/x.png)`').includes('<img'));
});

test('a Markdown picture that is not an image file stays a link, and odd file names do not break the chat', () => {
  for (const file of ['a.pdf', 'a.md', 'a.svg']) {
    const html = mdLite(`![report](~/Downloads/${file})`);
    assert.ok(html.startsWith('!<a ') && html.endsWith('report</a>'));
    assert.deepStrictEqual(fileLinks(`![report](~/Downloads/${file})`), ['/home/u/Downloads/' + file]);
  }
  assert.ok(mdLite('[](~/Downloads/a.pdf)').endsWith('~/Downloads/a.pdf</a>'));
  assert.ok(mdLite('![x](~/Downloads/a"b.png)').includes('p=%2Fhome%2Fu%2FDownloads%2Fa%22b.png"'));
  assert.ok(!mdLite('![x](~/Downloads/\ud83d.png)').includes('<a'));
  assert.ok(mdLite('![x](~/Downloads/😀.png)').includes('<img'));
});

test('adjacent image previews wrap naturally while prose retains line breaks', () => {
  const pic = '![chart](~/Downloads/chart.png)';
  const html = mdLite([pic, pic, pic, 'caption', pic].join('\n\n'));
  assert.equal(html.split('</a> <a').length, 3);
  assert.ok(html.includes('</a><br><br>caption<br><br><a'));
});

test('a NUL in a message cannot stand in for a piece of the page', () => {
  const html = mdLite('a \u00000\u0000 [x](https://a.example) b');
  assert.ok(!html.includes('\0') && html.split('<a ').length === 2, html);
});

const planUpdate = (topic = 'one') => ({ id: 'web/' + topic, topic, line: `Update ${topic} with the CLI.` });

test('a plan update goes out as its title, the typed text, then the line telling Claude how', () => {
  const { Q } = boot();
  Q.addUpdate('s', planUpdate());
  Q.add('s', 'a quote');
  assert.strictEqual(Q.message('s', ' add dark mode '), '> a quote\n\n> Update plan one\n\nadd dark mode\n\nUpdate one with the CLI.');
});

test('a plan update stands once per plan, survives a reload and goes with the plan', () => {
  const store = fakeStorage();
  const first = boot(store).Q;
  first.addUpdate('s', planUpdate());
  first.addUpdate('s', planUpdate());
  const { Q } = boot(store);
  assert.deepStrictEqual(plain(Q.load('s').map(c => c.update)), [planUpdate()]);
  assert.strictEqual(Q.trayLabel(Q.load('s')), 'Update plan');
  Q.addUpdate('s', planUpdate('two'));
  Q.add('s', 'a quote');
  assert.strictEqual(Q.trayLabel(Q.load('s')), '2 plan updates · 1 quote');
  Q.keepAnswers('s', c => c.update.id === 'web/two');
  assert.deepStrictEqual(plain(Q.load('s').map(c => c.update ? c.update.topic : c.quote)), ['two', 'a quote']);
});

test('a plan update chip has a title and a remove button, and no field of its own', () => {
  const { Q } = boot();
  const el = Q.chipEl('s', Q.addUpdate('s', planUpdate()));
  assert.strictEqual(textOf(el), 'Update plan one');
  assert.strictEqual(el._input, undefined);
});
