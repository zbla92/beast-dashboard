'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { fakeDash } = require('./helpers');
const { main } = require('../bin/bd-show');
const { createShows, measure, wrap, CSP, PAGE_CSP, MAX_HTML, KEEP_COUNT, KEEP_DAYS } = require('../lib/shows');
const { showOf, showHeight, showLine, SHOW_WIDTHS } = require('../public/shared-chat');

const CHROME = { skip: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].some(n => { try { execFileSync('which', [n], { stdio: 'ignore' }); return true; } catch { return false; } }) ? false : 'Chrome is not installed' };
const HEIGHTS = [500, 460, 400, 380, 360];
const looked = async () => ({ heights: HEIGHTS, png: Buffer.from('png'), notes: [] });

function store(t, opts = {}) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-shows-test-')), 'shows');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  return { dir, shows: createShows({ dir, measureWith: looked, ...opts }) };
}

test('a page is kept and comes back wrapped, with a line the chat understands', async t => {
  const { dir, shows } = store(t);
  const r = await shows.add({ html: '<p>hello</p>', title: ' Sales [2026]\nby `month` ' });
  assert.match(r.line, /^!\[Sales 2026 by month\]\(show:[a-z0-9]{16}\?h=500,460,400,380,360\)$/);
  assert.deepEqual(showOf(/\((.*)\)/.exec(r.line)[1]), { id: r.id, heights: HEIGHTS });
  assert.equal(shows.page(r.id), wrap('<p>hello</p>'));
  assert.equal(r.screenshot, path.join(dir, `${r.id}.png`));
  assert.equal(fs.statSync(path.join(dir, `${r.id}.html`)).mode & 0o777, 0o600);
});

test('only an id opens a page, never a path', async t => {
  const { dir, shows } = store(t);
  const { id } = await shows.add({ html: '<p>x</p>', title: 'x' });
  fs.writeFileSync(path.join(path.dirname(dir), 'secret.html'), 'secret');
  for (const bad of ['../secret', '..%2fsecret', `${id}.png`, `${id}.html`, id.toUpperCase() + '/', '', 'a'.repeat(16), `../shows/${id}`]) assert.equal(shows.page(bad), null, bad);
});

test('a bad page is refused with the reason', async t => {
  const { dir, shows } = store(t);
  const refused = (b, status, why) => assert.rejects(shows.add(b), e => e.status === status && why.test(e.message));
  await refused(null, 400, /empty/);
  await refused({ html: '  ', title: 'x' }, 400, /empty/);
  await refused({ html: '<p>x</p>' }, 400, /title/);
  await refused({ html: '<p>x</p>', title: 'x'.repeat(121) }, 400, /longer/);
  await refused({ html: 'x'.repeat(MAX_HTML + 1), title: 'x' }, 413, /larger/);
  await refused({ html: '<style>.a{height:100vh}</style>', title: 'x' }, 400, /vh/);
  await refused({ html: '<div style="min-height: 50dvh"></div>', title: 'x' }, 400, /vh/);
  assert.equal(fs.existsSync(dir), false);
  await shows.add({ html: '<p>the car did 100vh in a test</p>', title: 'x' });
  const started = performance.now();
  await shows.add({ html: '<style'.repeat(80000), title: 'x' });
  assert.ok(performance.now() - started < 1000);
});

test('old copies go, and so do the ones over the limit', async t => {
  let at = Date.now();
  const { dir, shows } = store(t, { now: () => at });
  const first = await shows.add({ html: '<p>1</p>', title: '1' });
  for (let i = 0; i < KEEP_COUNT; i++) { const f = path.join(dir, `${String(i).padStart(16, '0')}.html`); fs.writeFileSync(f, 'x'); fs.utimesSync(f, at / 1000 - 3600, at / 1000 - 3600); }
  await shows.add({ html: '<p>2</p>', title: '2' });
  assert.equal(fs.readdirSync(dir).filter(f => f.endsWith('.html')).length, KEEP_COUNT);
  assert.ok(shows.page(first.id));
  at += (KEEP_DAYS + 1) * 86400e3;
  await shows.add({ html: '<p>3</p>', title: '3' });
  assert.equal(shows.page(first.id), null);
  assert.equal(fs.existsSync(first.screenshot), false);
});

test('two at once are looked at one after the other, and a failure does not block the next', async t => {
  let running = 0, most = 0, n = 0;
  const { shows } = store(t, { measureWith: async () => { most = Math.max(most, ++running); await new Promise(r => setTimeout(r, 20)); running--; if (!n++) throw new Error('chrome'); return looked(); } });
  const [a, b, c] = await Promise.allSettled([1, 2, 3].map(i => shows.add({ html: `<p>${i}</p>`, title: `${i}` })));
  assert.deepEqual([a.status, b.status, c.status, most], ['rejected', 'fulfilled', 'fulfilled', 1]);
});

test('the page gets no origin and no network', () => {
  assert.match(CSP, /^sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox;/);
  assert.doesNotMatch(CSP, /allow-same-origin|allow-top-navigation|allow-forms|https?:|\*|'self'(?!$)/);
  assert.match(CSP, /default-src 'none'/);
  assert.ok(wrap('<p>x</p>').indexOf(PAGE_CSP) < wrap('<p>x</p>').indexOf('<script>'));
});

test('without Chrome a page still shows, at the default height', async t => {
  const { shows } = store(t, { measureWith: html => measure(html, { chromeBin: null }) });
  const r = await shows.add({ html: '<p>x</p>', title: 'x' });
  assert.equal(r.screenshot, null);
  assert.equal(r.line, `![x](show:${r.id})`);
  assert.match(r.notes[0], /not installed/);
  const broken = await measure('<p>x</p>', { chromeBin: '/bin/false' });
  assert.deepEqual([broken.heights, broken.notes], [[], ['Chrome did not start, so it starts at a default height']]);
});

test('Chrome measures every width, blocks the network and names the errors', CHROME, async () => {
  const r = await measure('<style>.a{height:200px}@media(max-width:400px){.a{height:300px}}</style><div class="a"></div><script>fetch("http://127.0.0.1:1/x");throw new Error("boom")</script>');
  assert.deepEqual(r.heights, SHOW_WIDTHS.map(w => (w <= 400 ? 300 : 200)));
  assert.equal(r.png.subarray(1, 4).toString(), 'PNG');
  assert.ok(r.notes.some(n => /boom/.test(n)) && r.notes.some(n => /Content Security Policy/.test(n)), r.notes.join('\n'));
});

test('a page as tall as its frame gets the height of its content', CHROME, async () => {
  const r = await measure('<style>html,body{height:100%}body{min-height:100%}</style><p style="height:40px">one line</p>');
  assert.ok(r.heights.every(h => h > 0 && h < 100), String(r.heights));
});

test('a page cannot open a peer connection', CHROME, async () => {
  const r = await measure('<p>x</p><script>console.error(typeof RTCPeerConnection, typeof webkitRTCPeerConnection)</script>');
  assert.ok(r.notes.includes('error: undefined undefined'), r.notes.join('\n'));
});

test('a page that never ends is stopped and leaves nothing behind', CHROME, async () => {
  const before = fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('bd-show-')).length;
  const r = await measure('<script>for(;;){}</script>', { limitMs: 2000 });
  assert.deepEqual([r.heights, r.png], [[], null]);
  assert.match(r.notes.at(-1), /did not finish loading/);
  for (let i = 0; i < 40 && fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('bd-show-')).length > before; i++) await new Promise(res => setTimeout(res, 50));
  assert.ok(fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('bd-show-')).length <= before);
});

test('showOf reads only a whole reference', () => {
  const id = 'abcdefgh01234567';
  assert.deepEqual(showOf(`show:${id}`), { id, heights: [] });
  for (const bad of ['', id, `show:${id}x`, `show:${id}?h=1,2`, `show:${id}?h=1,2,3,4,5,6`, `show:${id}?h=1,2,3,4,x`, `show:../${id}`, `https://x/show:${id}`]) assert.equal(showOf(bad), null, bad);
});

test('showHeight takes the taller neighbour and stays in bounds', () => {
  assert.deepEqual([200, 320, 350, 728, 800, 1000, 1400].map(w => showHeight(HEIGHTS, w)), [500, 500, 500, 380, 380, 360, 360]);
  assert.equal(showHeight([], 700), 320);
  assert.deepEqual([showHeight([1, 1, 1, 1, 1], 320), showHeight([99999, 1, 1, 1, 1], 320)], [40, 4000]);
  assert.equal(showLine('a', 'abcdefgh01234567', []), '![a](show:abcdefgh01234567)');
});

function io(cwd) {
  const o = { outs: [], errs: [], cwd };
  o.out = s => o.outs.push(s); o.err = s => o.errs.push(s);
  return o;
}

test('bd-show sends the file and prints the screenshot, the notes and the line', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-shows-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a.html'), '<p>x</p>');
  const d = await fakeDash(t, () => [200, { id: 'i', line: '![T](show:i)', heights: [], screenshot: '/s/i.png', notes: ['error: boom'] }]);
  const env = { BEAST_DASH_PORT: String(d.port) };
  const o = io(dir);
  assert.equal(await main(['a.html', '--title', 'T'], env, o), 0, o.errs.join('\n'));
  assert.equal(d.seen[0].url, '/api/show');
  assert.deepEqual(d.seen[0].body, { html: '<p>x</p>', title: 'T' });
  assert.deepEqual(o.outs[0].split('\n'), ['Screenshot (728 px wide): /s/i.png', 'Note: error: boom', 'To show it, put this line on its own in your answer, exactly as it is:', '![T](show:i)']);
  assert.equal(await main(['a.html'], env, io(dir)), 2);
  assert.equal(await main(['nope.html', '--title', 'T'], env, io(dir)), 1);
  assert.equal(await main(['a.html', '--title', 'T'], { BEAST_DASH_PORT: '1' }, io(dir)), 3);
});
