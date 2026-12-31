const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const pub = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const appSrc = pub('app.js');
const mdLiteSrc = appSrc.slice(appSrc.indexOf('function chatFilePath('), appSrc.indexOf('// A past conversation from search'));
const escSrc = appSrc.slice(appSrc.indexOf('const esc = s =>'), appSrc.indexOf('const fmtB ='));

const mdCtx = vm.createContext({ FEAT: { pulls: { link: () => '' } }, SHARED_CHAT: require('../public/shared-chat'), Image: class {}, LANG: {},S: { host: { home: '/home/u', devRoot: '/home/u/dev' }, projects: [{ path: '/home/u/dev/acme/app', worktreePaths: ['/home/u/dev/acme/app-wt'] }] }, fileIcon: () => ({ outerHTML: '<i></i>' }), ico: () => ({ outerHTML: '<i></i>' }), hlLines: code => code.split('\n').map(l => l.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))) });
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

test('files: behind the text, kept over a reload, arguments of a slash command, and held back by /clear', () => {
  const store = fakeStorage();
  const { Q } = boot(store);
  Q.addFile('s', '/u/.pasted/a.jpg', 'image.png');
  assert.strictEqual(Q.message('s', ''), '📎 /u/.pasted/a.jpg');
  Q.add('s', 'quote');
  assert.strictEqual(Q.message('s', 'look'), '> quote\n\nlook\n\n/u/.pasted/a.jpg');
  assert.strictEqual(boot(store).Q.message('s', 'look'), Q.message('s', 'look'));
  assert.strictEqual(Q.message('s', '/clear'), '/clear');
  assert.deepStrictEqual(plain(Q.take('s', '/clear')), []);
  assert.strictEqual(Q.message('s', '/context'), '/context');
  assert.strictEqual(Q.message('s', '/review'), '/review /u/.pasted/a.jpg');
  assert.deepStrictEqual(plain(Q.take('s', '/review')).map(c => c.file), ['/u/.pasted/a.jpg']);
  assert.deepStrictEqual(plain(Q.load('s')).map(c => c.quote), ['quote']);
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
  assert.ok(out.includes('<a class="mlink" href="https://a.example/x"'), out);
  assert.ok(out.includes('<span class="mli">• item</span>'), out);
  assert.ok(out.endsWith('</blockquote>'), out);
  assert.ok(mdLite('> see https://a.example/x\n> next').includes('<a class="mlink" href="https://a.example/x" target="_blank" rel="noopener noreferrer" title="https://a.example/x"><span class="lico" aria-hidden="true"><i></i></span>a.example/x</a><br>next'));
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

const fileLinks = text => [...new Set([...mdLite(text).matchAll(/<a href="#" class="mpath (?:mlink|cpic)" data-path="([^"]+)"(?: data-line="(\d+)")?/g)].map(m => m[2] ? `${m[1]}:${m[2]}` : m[1]))];

test('mdLite: a file path in a known place becomes a preview link', () => {
  assert.deepStrictEqual(fileLinks('/home/u/Downloads/a.png'), ['/home/u/Downloads/a.png']);
  assert.deepStrictEqual(fileLinks('~/Downloads/report-1.pdf.'), ['/home/u/Downloads/report-1.pdf']);
  assert.deepStrictEqual(fileLinks('see (/home/u/dev/.pasted/teamx/b.jpg), ok'), ['/home/u/dev/.pasted/teamx/b.jpg']);
  assert.deepStrictEqual(fileLinks('`/home/u/dev/acme/app/src/x.js:12`'), ['/home/u/dev/acme/app/src/x.js:12']);
  assert.deepStrictEqual(fileLinks('/home/u/dev/acme/app-wt/y.md'), ['/home/u/dev/acme/app-wt/y.md']);
  assert.deepStrictEqual(fileLinks('[the report](/home/u/Downloads/r.pdf)'), ['/home/u/Downloads/r.pdf']);
  assert.deepStrictEqual(fileLinks('| /home/u/Downloads/t.csv | x |\n|---|---|\n| a | b |\n'), ['/home/u/Downloads/t.csv']);
});

test('mdLite: a markdown link to a folder opens the folder', () => {
  const folders = text => [...mdLite(text).matchAll(/data-path="([^"]+)" data-folder="1"[^>]*>.*?<\/span>(.*?)<\/a>/g)].map(m => [m[1], m[2]]);
  assert.deepStrictEqual(folders('In [~/dev/acme](/home/u/dev/acme) we have:\n\n- [app](/home/u/dev/acme/app) — panel\n- [`src`](~/dev/acme/app/src/)'), [['/home/u/dev/acme', '~/dev/acme'], ['/home/u/dev/acme/app', 'app'], ['/home/u/dev/acme/app/src', '<code>src</code>']]);
  assert.deepStrictEqual(folders('[d](~/Downloads) [w](</home/u/dev/acme/app-wt/a b>)'), [['/home/u/Downloads', 'd'], ['/home/u/dev/acme/app-wt/a b', 'w']]);
  for (const dir of ['/etc', '/home/u', '/home/u/.ssh', '/home/u/dev/other', '/home/u/dev/.pasted', '/home/u/dev/acme/app/../../..', '/home/u/dev/acme/application']) assert.deepStrictEqual(folders(`[x](${dir})`), [], dir);
  for (const text of ['/home/u/dev/acme/app', '`/home/u/dev/acme/app`', '![x](/home/u/dev/acme/app)']) assert.deepStrictEqual(folders(text), [], text);
});

test('mdLite: anything else stays plain text', () => {
  for (const t of ['/etc/hosts.txt', '/api/foo.json', 'public/a.js', 'and/or', '/home/u/dev/.pasted', '/home/u/Downloads/', '/home/u/.claude/x.md', '/home/u/dev/other/z.md', '/home/u/Downloads/../.ssh/id.pem', 'https://x.io/home/u/Downloads/a.png', 'file:///home/u/Downloads/a.png']) assert.deepStrictEqual(fileLinks(t), [], t);
  assert.ok(mdLite('```\n/home/u/Downloads/a.png\n```').includes('<pre class="mcode hljs">/home/u/Downloads/a.png</pre>'));
});

test('mdLite: a markdown link to a path that cannot open shows its name, not the markdown', () => {
  const shut = text => [...mdLite(text).matchAll(/<span class="mshut" title="([^"]*)"><span class="lico"[^>]*>.*?<\/span>((?:(?!<\/?span).)*)<\/span>/g)].map(m => [m[1], m[2]]);
  assert.deepStrictEqual(shut('Read [backlog.md](/home/u/dev/other/backlog.md).'), [['/home/u/dev/other/backlog.md', 'backlog.md']]);
  assert.deepStrictEqual(shut('[`b`](</etc/a "b.md>) [](/etc/hosts.txt:3) [](/etc/ssl/)'), [['/etc/a &quot;b.md', '<code>b</code>'], ['/etc/hosts.txt:3', 'hosts.txt:3'], ['/etc/ssl/', 'ssl']]);
  assert.ok(!mdLite('[backlog.md](/home/u/dev/other/backlog.md)').includes(']('));
  assert.strictEqual(mdLite('`[x](/etc/x.md)`'), '<code>[x](/etc/x.md)</code>');
});

test('mdLite: a path cannot break out of its link', () => {
  const html = mdLite('/home/u/Downloads/a"onclick="x.png /home/u/Downloads/<img>.png');
  assert.ok(!/onclick="x/.test(html.replace(/&quot;onclick=&quot;x/g, '')));
  assert.ok(!html.includes('<img>'));
});

const shots = (text, ...args) => [...mdLite(text, ...args).matchAll(/class="mpath cpic" data-path="([^"]+)"/g)].map(m => m[1]);
const groups = text => [...mdLite(text).matchAll(/<bd-pics class="cpics">(.*?)<\/bd-pics>/g)].map(m => m[1].split('<figure ').length - 1);
const A = '/home/u/Downloads/a.png', B = '/home/u/Downloads/b.jpg';

test('mdLite: every way of writing a picture gives the same tile', () => {
  const tile = `<bd-pics class="cpics"><figure class="cfig"><a href="#" class="mpath cpic" data-path="${A}" title="${A}" aria-label="Picture: a.png"><img class="chat-image" loading="lazy" src="/api/locate-file?image=1&amp;p=%2Fhome%2Fu%2FDownloads%2Fa.png" alt="a.png"></a></figure></bd-pics>`;
  for (const text of [A, `\`${A}\``, `- ${A}`, '![](~/Downloads/a.png)', '![a.png](~/Downloads/a.png)', '[a.png](~/Downloads/a.png)', `![](<${A}>)`, `${A}.`]) assert.strictEqual(mdLite(text), tile, text);
  assert.ok(mdLite('![The **cart** page](~/Downloads/a.png)').includes('aria-label="Picture: The cart page"'));
  assert.ok(mdLite('![The cart page](~/Downloads/a.png)').endsWith('</a><figcaption>The cart page</figcaption></figure></bd-pics>'));
});

test('mdLite: a picture in a dev folder that is not a project is a tile, other files and hidden folders there are not', () => {
  assert.deepStrictEqual(shots('Look:\n\n![The still](/home/u/dev/loose/out/a.png)\n\nNext'), ['/home/u/dev/loose/out/a.png']);
  for (const path of ['/home/u/dev/.hidden/a.png', '/home/u/dev/loose/.cache/a.png', '/home/u/dev/loose/../../x/a.png', '/home/u/dev2/a.png', '/home/u/dev/loose/a.md']) assert.ok(!mdLite(`![x](${path})`).includes('data-path'), path);
  mdCtx.S.host.devRootReal = '/disk/dev';
  assert.deepStrictEqual(shots('Look:\n\n![The still](/disk/dev/loose/a.png)\n\nNext'), ['/disk/dev/loose/a.png']);
  for (const path of ['/disk/dev/.hidden/a.png', '/disk/dev/loose/a.md', '/disk/a.png']) assert.ok(!mdLite(`![x](${path})`).includes('data-path'), path);
  delete mdCtx.S.host.devRootReal;
});

test('mdLite: a video is a tile with a play button and never a player', () => {
  const html = mdLite('![The demo](~/Downloads/a.mp4)');
  for (const part of ['class="mpath cpic clip"', 'aria-label="Video: The demo"', 'src="/api/locate-file?image=1&amp;p=%2Fhome%2Fu%2FDownloads%2Fa.mp4"', '<span class="cplay" aria-hidden="true">']) assert.ok(html.includes(part), part);
  assert.ok(!html.includes('<video'));
});

test('mdLite: a path with spaces is one picture in angle brackets or in code', () => {
  const path = '/home/u/Downloads/My shot (1).png';
  for (const text of [`![](<${path}>)`, `\`${path}\``, `See ![shot](<${path}>) here`]) assert.deepStrictEqual(shots(text), [path], text);
  assert.ok(mdLite(`![](<${path}>)`).includes('p=%2Fhome%2Fu%2FDownloads%2FMy%20shot%20(1).png'));
});

test('mdLite: a picture shows once in a text, also when the text is drawn in parts', () => {
  assert.deepStrictEqual(shots(`${A}\n\n![again](${A})\n\nSaved to ${A} too`), [A]);
  assert.deepStrictEqual(shots(`Saved to ${A} now\n\n${A}`), [A]);
  assert.deepStrictEqual(shots(`${A}\n\`\`\`\ncode\n\`\`\`\n${A}`), [A]);
  const done = new Set();
  assert.deepStrictEqual(shots(`Saved to ${A} now`, false, done), [A]);
  for (let i = 0; i < 3; i++) assert.deepStrictEqual(shots(`${A}\n\nand ${B}`, true, new Set(done)), [B]);
  assert.deepStrictEqual([...done], [A]);
});

test('mdLite: a path in a sentence stays a link and its tile follows the paragraph once', () => {
  const html = mdLite(`Saved ${A} and ${B} now,\nwith more words.\n\nThen ${A} again.`);
  assert.ok(/words\.<bd-pics [^]*<\/bd-pics><br>Then <a href="#" class="mpath mlink"[^>]+>.*?a\.png<\/a> again\.$/.test(html), html);
  assert.deepStrictEqual(groups(`Saved ${A} and ${B} now.`), [2]);
  assert.ok(mdLite(`- see [the chart](${A})\n- done`).includes('</span><bd-pics'));
  assert.ok(mdLite(`> Saved ${A} now`).endsWith('</bd-pics></blockquote>'));
});

test('mdLite: a table cell holds a link, and the tile follows the table', () => {
  const html = mdLite(`| What | File |\n|---|---|\n| Cart | ![the cart](${A}) |\n| Code | \`${B}\` |`);
  assert.ok(/<td><a href="#" class="mpath mlink"[^>]+>.*?the cart<\/a><\/td>/.test(html), html);
  assert.ok(!html.includes('!<a') && /<\/table><button[^]*?<\/button><\/div><bd-pics/.test(html), html);
  assert.deepStrictEqual(shots(`| What |\n|---|\n| ![a](${A}) |`), [A]);
});

test('mdLite: pictures with only white space between them are one group', () => {
  const names = n => Array.from({ length: n }, (_, i) => `/home/u/Downloads/${i}.png`);
  for (const n of [1, 2, 3, 12]) {
    assert.deepStrictEqual(groups(names(n).join('\n')), [n]);
    assert.deepStrictEqual(groups(names(n).join('\n\n')), [n]);
  }
  assert.deepStrictEqual(groups(`${A}\n\nThe other one:\n\n${B}`), [1, 1]);
});

test('mdLite: a picture in a code block or outside the known places gets no tile and stays as written', () => {
  for (const t of [`\`\`\`\n${A}\n\`\`\``, '/etc/a.png', '![x](/etc/a.png)', 'https://x.io/home/u/Downloads/a.png', `\`cat ${A}\``]) assert.deepStrictEqual(shots(t), [], t);
  assert.strictEqual(mdLite('![x](/etc/a.png)'), '![x](/etc/a.png)');
});

test('mdLite: a picture on another site is a link without the exclamation mark and is never loaded', () => {
  for (const text of ['![chart](https://react.dev/x.png)', '![](https://react.dev/x.png)']) {
    const html = mdLite(text);
    assert.ok(html.startsWith('<a class="mlink" href="https://react.dev/x.png"') && !html.includes('chat-image') && !html.includes('src="https'), html);
  }
});

test('mdLite: a hostile picture name or caption never becomes markup', () => {
  for (const text of ['!["><img onerror=x>](~/Downloads/a.png)', '![x](<~/Downloads/a" onerror="x.png>)', '`~/Downloads/<b onclick=x>.png`', '![x](<javascript:alert(1).png>)', `\u00010\u0001 ${A}`]) {
    const html = mdLite(text);
    assert.ok(!/<img (?!class="chat-image")|<b onclick|"[^"<>]* onerror="/.test(html) && !html.includes('\u0001'), html);
  }
});

test('mdLite: a chart inside a picture name or path never becomes markup in an attribute', () => {
  const chart = '![ onx=alert(1) y=](show:aaaaaaaaaaaaaaaa)';
  for (const text of [`[${chart}](/home/u/Downloads/a.png)`, `![${chart}](/home/u/Downloads/a.png)`, `/home/u/Downloads/${chart}.png`]) {
    assert.doesNotMatch(mdLite(text), /="[^"]*<bd-show/, text);
  }
});

test('mdLite: a text that must be shown whole keeps every line', () => {
  assert.ok(mdLite(`${A}\n${A}`, false, null).includes('a.png</a>'));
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
  assert.ok(mdLite('[](~/Downloads/a.pdf)').endsWith('</span>a.pdf</a>'));
  assert.ok(mdLite('![x](~/Downloads/a"b.png)').includes('p=%2Fhome%2Fu%2FDownloads%2Fa%22b.png"'));
  assert.ok(!mdLite('![x](~/Downloads/\ud83d.png)').includes('<a'));
  assert.ok(mdLite('![x](~/Downloads/😀.png)').includes('<img'));
});

test('pictures keep the blank lines of the prose around them', () => {
  const html = mdLite('before\n\n![a](~/Downloads/a.png)\n\nafter');
  assert.ok(html.startsWith('before<br><bd-pics') && html.endsWith('</bd-pics><br>after'), html);
});

test('a NUL in a message cannot stand in for a piece of the page', () => {
  const html = mdLite('a \u00000\u0000 [x](https://a.example) b');
  assert.ok(!html.includes('\0') && html.split('<a ').length === 2, html);
});

const linkCtx = () => {
  const asked = [];
  const ctx = vm.createContext({ ...mdCtx, asked, Image: class { set src(url) { asked.push(url); } get outerHTML() { return '<img ok>'; } }, ico: name => ({ outerHTML: `<i ${name}></i>` }), fileIcon: name => ({ outerHTML: `<i ${name}></i>` }), document: { querySelectorAll: () => [] } });
  vm.runInContext(escSrc + mdLiteSrc + ';this.mdLite = mdLite; this.SITE_ICONS = SITE_ICONS;', ctx);
  return ctx;
};
const icon = (name, host) => `<span class="lico"${host ? ` data-host="${host}"` : ''} aria-hidden="true"><i ${name}></i></span>`;
const web = (url, mark, label, title = url) => `<a class="mlink" href="${url}" target="_blank" rel="noopener noreferrer" title="${title}">${mark}${label}</a>`;

test('mdLite: each kind of web link has its icon, short name and full address', () => {
  const { mdLite } = linkCtx();
  for (const [url, mark, label] of [
    ['https://github.com/acme/app/pull/12', 'github', 'app#12'],
    ['https://github.com/acme/app/issues/7', 'github', 'app#7'],
    ['https://github.com/acme/app/commit/1a2b3c4d5e6f', 'github', 'app@1a2b3c4'],
    ['https://github.com/acme/app', 'github', 'acme/app'],
    ['https://gitlab.com/acme/app', 'gitlab', 'gitlab.com/acme/app'],
    ['http://localhost:3000/a', 'globe', 'localhost:3000/a'],
  ]) assert.strictEqual(mdLite(url), web(url, icon(mark), label));
  assert.strictEqual(mdLite('https://docs.react.dev/guide.'), web('https://docs.react.dev/guide', icon('globe', 'docs.react.dev'), 'docs.react.dev/guide') + '.');
  assert.strictEqual(mdLite('[the **fix** in `a.js`](https://github.com/acme/app/pull/12)'), web('https://github.com/acme/app/pull/12', icon('github'), 'the <b>fix</b> in <code>a.js</code>'));
  assert.strictEqual(mdLite('https://react.dev/a?x=1&y=2&'), web('https://react.dev/a?x=1&amp;y=2&amp;', icon('globe', 'react.dev'), 'react.dev/a?x=1&amp;y=2&amp;'));
});

test('mdLite: a file link has the file icon, name and line, and the full path as its tooltip', () => {
  const { mdLite } = linkCtx();
  const link = (label, line = ' data-line="12"') => `<a href="#" class="mpath mlink" data-path="/home/u/dev/acme/app/a.js"${line} title="/home/u/dev/acme/app/a.js">${icon('a.js')}${label}</a>`;
  for (const text of ['~/dev/acme/app/a.js:12', '`~/dev/acme/app/a.js:12`', '[~/dev/acme/app/a.js](~/dev/acme/app/a.js:12)']) assert.strictEqual(mdLite(text), link('a.js:12'), text);
  assert.strictEqual(mdLite('[the `store`](/home/u/dev/acme/app/a.js:12)'), link('the <code>store</code>'));
  assert.strictEqual(mdLite('~/dev/acme/app/a.js'), link('a.js', ''));
});

test('mdLite: a hostile address or label never becomes markup', () => {
  const { mdLite } = linkCtx();
  for (const text of ['["><img onerror=x>](https://react.dev/a)', 'https://react.dev/"><img/onerror=x>', '[x](https://react.dev/"onmouseover="x)', 'https://react.dev/a"onmouseover="x']) {
    const html = mdLite(text);
    assert.ok(!html.includes('<img') && !/"on\w+=/.test(html), html);
  }
  for (const text of ['[x](javascript:alert(1))', 'javascript:alert(1)', '[x](data:text/html,y)', 'https://a.com:x/b']) assert.ok(!mdLite(text).includes('<a'), text);
  assert.ok(mdLite('[https://github.com/login](https://github.com.evil.dev/login)').includes('>github.com.evil.dev/login</a>'));
  assert.ok(mdLite('https://github.com@evil.dev/acme').includes(`${icon('globe')}evil.dev/acme</a>`));
});

test('mdLite: links work in a table, a list, a quote and a heading, and code stays code', () => {
  const { mdLite } = linkCtx(), url = 'https://github.com/acme/app/pull/1', link = web(url, icon('github'), 'app#1');
  assert.ok(mdLite(`| PR |\n|---|\n| ${url} |`).includes(`<td>${link}</td>`));
  assert.ok(mdLite(`- ${url}`).includes(`<span class="mli">• ${link}</span>`));
  assert.ok(mdLite(`> ${url}`).includes(`<blockquote class="mquote">${link}</blockquote>`));
  assert.ok(mdLite(`## ${url}`).includes(`<b class="mh">${link}</b>`));
  assert.strictEqual(mdLite(`\`${url}\``), `<code>${url}</code>`);
  assert.ok(!mdLite('```\n' + url + '\n```').includes('<a'));
});

test('mdLite: a link that ends a streaming answer asks for no icon, a host is asked once and a loaded icon is there at once', () => {
  const ctx = linkCtx(), { mdLite, asked } = ctx;
  for (const text of ['see https://react.dev', 'see [a](https://react.dev', '`https://react.dev', '| a |\n|---|\n| https://react.dev', '> https://react.dev']) assert.ok(mdLite(text, true).includes(icon('globe', 'react.dev')), text);
  assert.strictEqual(asked.length, 0);
  mdLite('see https://react.dev/a and more', true);
  mdLite('[a](https://react.dev/b)', true);
  mdLite('https://react.dev/c');
  assert.deepStrictEqual(asked, ['/api/site-icon?host=react.dev']);
  vm.runInContext("SITE_ICONS.get('react.dev').naturalWidth = 64", ctx);
  assert.ok(mdLite('see https://react.dev', true).includes('data-host="react.dev" aria-hidden="true"><img ok></span>'));
});

test('mdLite: a pull request is asked about once, not while it is written, and has its state from then on', async () => {
  const asked = [], FEAT = {}, replies = { 3: { repo: 'acme/shop', number: 3, title: 'Say "hi" <b>', author: 'ann', state: 'merged' }, 4: { state: 'constructor' } };
  const api = async url => { const n = url.split('=').pop(); asked.push(url); if (!replies[n]) throw Object.assign(new Error('no pull request'), { status: 404 }); return replies[n]; };
  const ctx = vm.createContext({ ...mdCtx, FEAT, api, document: { querySelectorAll: () => [], addEventListener: () => {} } });
  vm.runInContext(escSrc + pub('f-pulls.js') + mdLiteSrc + ';this.mdLite = mdLite;', ctx);
  const url = n => `https://github.com/acme/shop/pull/${n}`, settle = () => new Promise(resolve => setImmediate(resolve));
  assert.ok(ctx.mdLite('see ' + url(3), true).includes('class="mlink" data-pull="acme/shop#3" href='));
  assert.strictEqual(asked.length, 0);
  for (let i = 0; i < 2; i++) ctx.mdLite(`${url(3)} and ${url(3)}/files`);
  await settle();
  assert.deepStrictEqual(asked, ['pull?repo=acme%2Fshop&number=3']);
  assert.ok(ctx.mdLite(url(3)).includes('data-pull="acme/shop#3" aria-description="Merged pull request: Say &quot;hi&quot; &lt;b&gt;" href='));
  ctx.mdLite(`${url(4)} ${url(5)} https://github.com/acme/shop/issues/6`);
  await settle();
  for (const n of [4, 5]) assert.ok(ctx.mdLite(url(n)).includes(`data-pull="acme/shop#${n}" href=`), String(n));
  assert.strictEqual(asked.length, 3);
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
