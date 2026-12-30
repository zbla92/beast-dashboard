const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const mdLiteSrc = appSrc.slice(appSrc.indexOf('function chatFilePath('), appSrc.indexOf('// A past conversation from search'));
const escSrc = appSrc.slice(appSrc.indexOf('const esc = s =>'), appSrc.indexOf('const fmtB ='));
const ctx = vm.createContext({ FEAT: { pulls: { link: () => '' } }, SHARED_CHAT: require('../public/shared-chat'), Image: class {}, LANG: {},S: { host: { home: '/home/u', devRoot: '/home/u/dev' }, projects: [{ path: '/home/u/dev/app', worktreePaths: [] }] }, fileIcon: () => ({ outerHTML: '<i></i>' }), ico: () => ({ outerHTML: '<i></i>' }), hlLines: code => code.split('\n').map(l => l.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))) });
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
  'a chart between paragraphs': 'before\n\n![Visits](show:abcdefgh12345678?h=300,280,260,240,220)\n\nafter',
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

const pendingSrc = appSrc.match(/^const pendingKey = .*$/m)[0];
const liveSrc = appSrc.slice(appSrc.indexOf('function chatLiveKey('), appSrc.indexOf('function paintLive()'));
const liveBoot = () => {
  const streams = [], timers = [], dropped = [], docOn = {}, winOn = {}, clock = { now: 1e6, hidden: false };
  class ES {
    constructor(url) { this.url = url; this.readyState = 0; this.on = {}; streams.push(this); }
    addEventListener(ev, fn) { (this.on[ev] = this.on[ev] || []).push(fn); }
    close() { this.readyState = 2; }
    emit(ev, data) { if (ev !== 'error') this.readyState = 1; for (const fn of this.on[ev] || []) fn({ data: JSON.stringify(data) }); }
    fail(closed) { this.readyState = closed ? 2 : 0; this.emit('error'); }
  }
  ES.CLOSED = 2;
  const add = (fn, ms, every) => { timers.push({ fn, at: clock.now + (ms || 0), every }); return timers.length; };
  const S = { secrets: [], problems: [] };
  const ctx = vm.createContext({
    EventSource: ES, Date: { now: () => clock.now }, S, PENDING: {}, TERM: { open: true, active: 'claude-x' }, UI: {},
    setTimeout: (fn, ms) => add(fn, ms), clearTimeout: id => { if (id && timers[id - 1]) timers[id - 1].fn = null; }, setInterval: (fn, ms) => add(fn, ms, ms),
    document: { get hidden() { return clock.hidden; }, addEventListener: (ev, fn) => (docOn[ev] = docOn[ev] || []).push(fn) },
    window: { addEventListener: (ev, fn) => (winOn[ev] = winOn[ev] || []).push(fn) },
    claudeOf: () => ({ mode: 'chat', state: 'idle' }), stateKey: () => '', queuedKey: () => '', chatMode: () => true, isChatSess: () => true,
    renderChatPane() {}, paintRequests() {}, paintLive() {}, renderRail() {}, renderTermPanel() {}, feat: () => [],
    LIVE_BACKOFF: [1000, 2000, 5000, 10000], dropAsks: (name, open) => dropped.push([name, open.map(x => x.rid).join()]),
  });
  vm.runInContext(pendingSrc + liveSrc + ';this.HL = HL; this.liveStream = liveStream; this.liveOf = liveOf; this.chatLiveKey = chatLiveKey;', ctx);
  const advance = ms => {
    const end = clock.now + ms;
    for (;;) {
      const due = timers.filter(t => t.fn && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      clock.now = Math.max(clock.now, due.at);
      const fn = due.fn; if (due.every) due.at += due.every; else due.fn = null;
      fn();
    }
    clock.now = end;
  };
  const fire = (on, ev) => { for (const fn of on[ev] || []) fn(); };
  return { ctx, S, streams, dropped, clock, advance, visible: () => { clock.hidden = false; fire(docOn, 'visibilitychange'); }, online: () => fire(winOn, 'online') };
};
const ask = { rid: 'r1', kind: 'question', tool: 'AskUserQuestion', questions: [{ question: 'Which?', options: [] }], at: 1 };
const rids = ctx => [...ctx.liveOf('claude-x').pending].map(x => x.rid);
const snapshot = (pending = []) => ({ ev: 'snapshot', state: 'working', since: 1, pending, inbox: [] });

test('bug A: a secret or a problem that arrives after the last render changes the chat render key', () => {
  const { ctx, S } = liveBoot();
  const before = ctx.chatLiveKey('claude-x');
  S.secrets.push({ id: 'k1', session: 'claude-other' });
  assert.strictEqual(ctx.chatLiveKey('claude-x'), before);
  S.secrets.push({ id: 'k2', session: 'claude-x' });
  const withSecret = ctx.chatLiveKey('claude-x');
  assert.notStrictEqual(withSecret, before);
  S.problems.push({ id: 'p1', session: 'claude-x' });
  assert.notStrictEqual(ctx.chatLiveKey('claude-x'), withSecret);
});

test('bug B: a stream that died while the page was hidden reopens when the page is shown', () => {
  const { ctx, streams, clock, advance, visible } = liveBoot();
  ctx.liveStream('claude-x');
  streams[0].emit('snapshot', snapshot());
  clock.hidden = true;
  streams[0].fail(true);
  advance(60000);
  assert.strictEqual(streams.length, 1);
  visible();
  assert.strictEqual(streams.length, 2);
  streams[1].emit('snapshot', snapshot([ask]));
  assert.deepStrictEqual(rids(ctx), ['r1']);
});

test('bug B: the watchdog replaces a silent stream and keeps one that gets the server ping', () => {
  const { ctx, streams, advance } = liveBoot();
  ctx.liveStream('claude-x');
  streams[0].emit('snapshot', snapshot());
  for (let i = 0; i < 6; i++) { advance(15000); streams[0].emit('ping', 1); }
  assert.strictEqual(streams.length, 1);
  advance(50000);
  assert.strictEqual(streams.length, 2);
  assert.strictEqual(streams[0].readyState, 2);
});

test('bug B: a closed stream is retried after 1, 2, 5 and then every 10 s, and a snapshot resets the backoff', () => {
  const { ctx, streams, advance } = liveBoot();
  ctx.liveStream('claude-x');
  const waits = [];
  for (let i = 0; i < 5; i++) {
    streams[streams.length - 1].fail(true);
    const n = streams.length; let ms = 0;
    while (streams.length === n && ms < 20000) { advance(250); ms += 250; }
    waits.push(ms);
  }
  assert.deepStrictEqual(waits, [1000, 2000, 5000, 10000, 10000]);
  streams[streams.length - 1].emit('snapshot', snapshot());
  streams[streams.length - 1].fail(true);
  const n = streams.length; advance(1000);
  assert.strictEqual(streams.length, n + 1);
});

test('bug B: coming back online reopens a dead stream at once', () => {
  const { ctx, streams, online } = liveBoot();
  ctx.liveStream('claude-x');
  streams[0].fail(true);
  online();
  assert.strictEqual(streams.length, 2);
});

test('while the stream is down the chat uses the global state, and the next snapshot brings the live view back', () => {
  const { ctx, streams } = liveBoot();
  ctx.liveStream('claude-x');
  assert.strictEqual(ctx.liveOf('claude-x'), null);
  streams[0].emit('snapshot', snapshot([ask]));
  assert.ok(ctx.liveOf('claude-x'));
  streams[0].fail(false);
  assert.strictEqual(ctx.liveOf('claude-x'), null);
  streams[0].emit('snapshot', snapshot([ask]));
  assert.deepStrictEqual(rids(ctx), ['r1']);
});

test('bug C: a state change keeps pending requests; only resolved or a fresh snapshot removes them', () => {
  const { ctx, streams } = liveBoot();
  ctx.liveStream('claude-x');
  const es = streams[0];
  es.emit('snapshot', snapshot());
  es.emit('pending', { ev: 'pending', req: ask });
  es.emit('pending', { ev: 'pending', req: { ...ask, rid: 'r2' } });
  es.emit('state', { ev: 'state', state: 'idle', since: 2 });
  assert.deepStrictEqual(rids(ctx), ['r1', 'r2']);
  es.emit('resolved', { ev: 'resolved', rid: 'r1' });
  assert.deepStrictEqual(rids(ctx), ['r2']);
  es.emit('snapshot', snapshot());
  assert.deepStrictEqual(rids(ctx), []);
});

test('drafts of requests that are gone are dropped on a snapshot and on resolved, not when the stream only drops', () => {
  const { ctx, streams, dropped } = liveBoot();
  ctx.liveStream('claude-x');
  streams[0].emit('snapshot', snapshot([ask, { ...ask, rid: 'r2' }]));
  streams[0].fail(false);
  assert.deepStrictEqual(dropped, [['claude-x', 'r1,r2']]);
  streams[0].emit('snapshot', snapshot([ask, { ...ask, rid: 'r2' }]));
  streams[0].emit('resolved', { ev: 'resolved', rid: 'r1' });
  assert.deepStrictEqual(dropped.slice(2), [['claude-x', 'r2']]);
});

test('a bd-show line becomes a chart element, except in code or with a bad id', () => {
  const src = 'show:abcdefgh12345678?h=300,280,260,240,220';
  assert.match(mdLite(`![Visits "a" <b>](${src})`), /<bd-show show="abcdefgh12345678" heights="300,280,260,240,220" name="Visits &quot;a&quot; &lt;b&gt;"><\/bd-show>/);
  assert.doesNotMatch(mdLite('`![Visits](' + src + ')`'), /<bd-show/);
  assert.doesNotMatch(mdLite('```\n![Visits](' + src + ')\n```'), /<bd-show/);
  assert.doesNotMatch(mdLite('![Visits](show:../../etc)'), /<bd-show/);
});

test('a chart runs in a sandbox without the origin, and only its own frame can set its height', () => {
  const show = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-show.js'), 'utf8');
  assert.match(show, /const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';/);
  assert.match(show, /frame\.contentWindow === ev\.source/);
  assert.match(show, /Number\.isFinite\(height\)/);
});
