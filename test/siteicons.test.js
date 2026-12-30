'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const siteicons = require('../lib/siteicons');
const { iconHost } = require('../public/shared-chat');
const { chatPrompt } = require('../lib/chatprompt');

const DAY = 86400000;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function setup(t, reply, nameOf = host => host) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'site-icons-')), 'icons');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const calls = [], clock = { ms: Date.now() };
  siteicons.init({ dir, now: () => clock.ms, nameOf, ask: async (url, opts) => { calls.push({ url, opts }); return reply(url, calls.length); } });
  return { dir, calls, clock };
}

test('only the fixed address is asked, with nothing but a name from the list', async t => {
  const { calls } = setup(t, () => new Response(PNG), iconHost);
  const got = await siteicons.get('A-Secret.Atlassian.net.');
  assert.deepStrictEqual([got.status, got.type, got.body.equals(PNG)], [200, 'image/png', true]);
  assert.deepStrictEqual(calls.map(c => c.url), ['https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&nfrp=2&size=64&url=http%3A%2F%2Fatlassian.net']);
  assert.deepStrictEqual([calls[0].opts.redirect, calls[0].opts.headers, calls[0].opts.signal instanceof AbortSignal], ['error', undefined, true]);
});

test('a host that is not on the list or anything that is not a host never leaves the machine', async t => {
  const { calls } = setup(t, () => new Response(PNG), iconHost);
  for (const host of ['a-secret.example.com', 'google.com.evil.tld', 'evilgoogle.com', 'localhost', 'nas', 'nas.local', 'box.tail12.ts.net', '10.0.0.1', '[::1]', 'google.com/path', 'google.com?x', 'user@google.com', '../google.com', 'x/y.google.com', '', null]) assert.strictEqual((await siteicons.get(host)).status, 400, String(host));
  assert.strictEqual(calls.length, 0);
});

test('an icon is kept for 30 days and a miss for one', async t => {
  const { calls, clock } = setup(t, url => url.endsWith('none.com') ? new Response(null, { status: 404 }) : new Response(PNG));
  const statuses = async () => [(await siteicons.get('a.com')).status, (await siteicons.get('none.com')).status, calls.length];
  assert.deepStrictEqual(await statuses(), [200, 404, 2]);
  assert.deepStrictEqual(await statuses(), [200, 404, 2]);
  clock.ms += 2 * DAY;
  assert.deepStrictEqual(await statuses(), [200, 404, 3]);
  clock.ms += 29 * DAY;
  assert.deepStrictEqual(await statuses(), [200, 404, 5]);
});

test('an answer that is not a small raster picture is a miss', async t => {
  const bodies = { 'svg.com': '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', 'html.com': '<html>'.padEnd(200), 'big.com': Buffer.concat([PNG, Buffer.alloc(70000)]), 'empty.com': '' };
  const { calls } = setup(t, url => new Response(Object.entries(bodies).find(([host]) => url.endsWith(host))[1], { headers: { 'content-type': 'image/png' } }));
  for (const host of Object.keys(bodies)) assert.strictEqual((await siteicons.get(host)).status, 404, host);
  assert.strictEqual(calls.length, 4);
});

test('no answer is not remembered, and an old icon is better than none', async t => {
  let up = false;
  const { calls, clock } = setup(t, () => { if (!up) throw new TypeError('fetch failed'); return new Response(PNG); });
  assert.strictEqual((await siteicons.get('a.com')).status, 503);
  up = true;
  assert.strictEqual((await siteicons.get('a.com')).status, 200);
  up = false;
  clock.ms += 31 * DAY;
  assert.strictEqual((await siteicons.get('a.com')).status, 200);
  assert.strictEqual(calls.length, 3);
  siteicons.init({ dir: path.join(os.tmpdir(), 'site-icons-none'), nameOf: host => host, ask: async () => new Response(null, { status: 429 }) });
  assert.strictEqual((await siteicons.get('a.com')).status, 503);
});

test('the same host is asked once, four hosts at a time, and a flood is refused', async t => {
  let open = 0, most = 0;
  const waiting = [];
  const { calls } = setup(t, async () => { most = Math.max(most, ++open); await new Promise(go => waiting.push(go)); open--; return new Response(PNG); });
  const same = [siteicons.get('a0.com'), siteicons.get('a0.com')];
  const many = Array.from({ length: 80 }, (_, i) => siteicons.get(`a${i + 1}.com`));
  let done = false;
  const all = Promise.all([...same, ...many]).finally(() => { done = true; });
  while (!done) { waiting.shift()?.(); await new Promise(setImmediate); }
  const statuses = (await all).map(r => r.status);
  assert.deepStrictEqual([statuses[0], statuses[1], most, calls.length], [200, 200, 4, 64]);
  assert.strictEqual(statuses.filter(s => s === 503).length, 17);
});

test('the chat is told how to write a picture, a file and a link', () => {
  const prompt = chatPrompt('', false);
  for (const part of ['![short caption](/absolute/path.png)', '[name:line](/absolute/path:line)', 'never inside backticks']) assert.ok(prompt.includes(part), part);
});
