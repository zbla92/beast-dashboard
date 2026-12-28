'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-firstrun.js'), 'utf8');

const node = (tag, attrs, kids) => {
  const n = { tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k != null && k !== false), nodeType: 1, addEventListener() {} };
  n.replaceChildren = (...k) => { n.kids = k; n.painted = (n.painted || 0) + 1; };
  if (n.attrs.value !== undefined) n.value = n.attrs.value;
  return n;
};
const text = n => typeof n === 'string' ? n : (n.kids || []).map(text).join(' ');
const walk = (n, fn) => { if (n && typeof n === 'object') { fn(n); (n.kids || []).forEach(k => walk(k, fn)); } };
const find = (n, pred) => { const out = []; walk(n, x => { if (pred(x)) out.push(x); }); return out; };
const settle = () => new Promise(r => setImmediate(r));

function build({ run = { chat: false, phone: false, suggest: '/h/dev' }, auth = {}, issue = 'missing', phone = false, https = false, tsIp = '100.1.1.1', projects = [], fail = null, answer } = {}) {
  const box = node('section', {}, []), calls = [], opened = [], toasts = [], body = new Set();
  const sandbox = {
    FEAT: { auth: { open: a => opened.push('auth:' + a) }, pair: { getApp: () => opened.push('app') } }, IS_PHONE: phone, matchMedia: () => ({ matches: phone }),
    S: { host: { firstRun: run, home: '/h', devRoot: '/h/dev', devRootIssue: issue, tsIp }, settings: { port: 1234 }, projects, claude: { auth } },
    location: https ? { protocol: 'https:', origin: 'https://box.example' } : { protocol: 'http:', origin: 'http://localhost:1234' },
    document: { body: { classList: { toggle: (c, on) => on ? body.add(c) : body.delete(c) } } },
    h: (tag, attrs, ...kids) => node(tag, attrs, kids), ico: n => node('svg', { n }, []),
    $: (sel, el) => el ? find(el, n => String(n.attrs.class || '').includes('fr-path'))[0] : box,
    api: async (op, b) => { calls.push([op, JSON.parse(JSON.stringify(b))]); if (fail) throw new Error(fail); return answer; },
    newSessionModal: tab => opened.push('chat:' + tab), toast: m => toasts.push(m), navigator: {},
  };
  vm.runInNewContext(src, sandbox);
  const f = sandbox.FEAT.firstrun;
  f.onState();
  const steps = () => find(box, n => n.tag === 'li');
  const button = label => find(box, n => n.tag === 'button' && text(n).trim() === label)[0];
  return { f, S: sandbox.S, box, calls, opened, toasts, body, steps, button, open: () => steps().filter(s => s.attrs['aria-current']).map(s => text(s)) };
}
const IN = { personal: { loggedIn: true, checkedAt: 1 } };

test('an install that is set up shows nothing and asks nothing', () => {
  const u = build({ run: null, phone: true });
  assert.deepStrictEqual([u.box.kids.length, u.calls.length, u.body.size], [0, 0, 0]);
});

test('it starts at sign in, for the login of this server, and asks Claude once', () => {
  const u = build();
  u.f.onState();
  assert.deepStrictEqual(u.calls, [['auth/check', { account: 'personal' }]]);
  assert.strictEqual(u.steps().length, 4);
  assert.match(u.open()[0], /Sign in to Claude/);
  u.button('Sign in').attrs.onclick();
  assert.deepStrictEqual(u.opened, ['auth:personal']);
  assert.ok(u.body.has('first-run'));
});

test('a restarted server that forgot the login is asked again', () => {
  const u = build({ auth: IN });
  assert.deepStrictEqual(u.calls, []);
  u.S.claude.auth = { personal: { loggedIn: null, checkedAt: null } };
  u.f.onState();
  u.f.onState();
  assert.deepStrictEqual(u.calls, [['auth/check', { account: 'personal' }]]);
});

test('a Codex login does not tick the Claude step', () => {
  const u = build({ auth: { codex: { provider: 'codex', loggedIn: true, checkedAt: 1 } } });
  assert.match(u.open()[0], /Sign in to Claude/);
  assert.deepStrictEqual(u.calls, [['auth/check', { account: 'personal' }]]);
});

test('without Claude Code it shows how to install it, and says when it is still not there', async () => {
  const u = build({ auth: { personal: { loggedIn: null, checkedAt: 1 } }, answer: { ok: true, auth: { loggedIn: null } } });
  assert.match(u.open()[0], /claude\.ai\/install\.sh/);
  await u.button('Check again').attrs.onclick();
  assert.deepStrictEqual(u.toasts, ['Claude Code still does not answer']);
});

test('a skip that fails says why and leaves the card as it was', async () => {
  const u = build({ auth: IN, fail: 'no answer' });
  await u.button('Skip setup').attrs.onclick();
  assert.deepStrictEqual(u.toasts, ['no answer']);
  assert.doesNotMatch(u.open()[0], /no answer/);
});

test('the folder step offers the found folder and sends what is written', async () => {
  const u = build({ auth: IN });
  assert.match(u.open()[0], /Projects folder/);
  const input = find(u.box, n => n.attrs.class === 'txt fr-path')[0];
  assert.strictEqual(input.value, '~/dev');
  input.value = '~/code';
  await u.button('Use this folder').attrs.onclick();
  assert.deepStrictEqual(u.calls, [['first-run/folder', { path: '~/code' }]]);
});

test('a refused folder keeps what was written and says why', async () => {
  const u = build({ auth: IN, fail: 'is a file' });
  find(u.box, n => n.attrs.class === 'txt fr-path')[0].value = '~/notes';
  await u.button('Use this folder').attrs.onclick();
  assert.match(u.open()[0], /is a file/);
  assert.strictEqual(find(u.box, n => n.attrs.class === 'txt fr-path')[0].value, '~/notes');
});

test('state that changes nothing here does not repaint', () => {
  const u = build({ auth: IN });
  const before = u.box.painted;
  u.S.stats = { cpu: 5 };
  u.f.onState();
  assert.strictEqual(u.box.painted, before);
});

test('a folder that exists is ticked, then the chat, then the phone with its address', () => {
  const u = build({ auth: IN, issue: null, projects: [{ id: 'a' }, { id: 'b', hidden: true }] });
  assert.match(text(u.steps()[1]), /~\/dev · 1 project /);
  u.button('New chat').attrs.onclick();
  assert.deepStrictEqual(u.opened, ['chat:new']);
  u.S.host.firstRun = { ...u.S.host.firstRun, chat: true };
  u.f.onState();
  assert.match(u.open()[0], /http:\/\/100\.1\.1\.1:1234.*enable-https/);
  u.button('Get the iPhone app').attrs.onclick({});
  assert.strictEqual(u.opened.at(-1), 'app');
});

test('the phone step uses the https address, and says so when Tailscale is off', () => {
  const run = { chat: true, phone: false, suggest: '/h/dev' };
  const https = build({ auth: IN, issue: null, run, https: true }).open()[0];
  assert.match(https, /https:\/\/box\.example/);
  assert.doesNotMatch(https, /enable-https/);
  assert.match(build({ auth: IN, issue: null, run, tsIp: null }).open()[0], /not running/);
});

test('a phone that opens the page ticks its step once', async () => {
  const u = build({ auth: IN, phone: true });
  u.f.onState();
  await settle();
  assert.deepStrictEqual(u.calls, [['first-run/phone', {}]]);
});

test('with every step done one button closes it', async () => {
  const u = build({ auth: IN, issue: null, run: { chat: true, phone: true, suggest: '/h/dev' } });
  assert.strictEqual(u.open().length, 0);
  assert.strictEqual(u.button('Skip setup'), undefined);
  await u.button('Open Mission Control').attrs.onclick();
  assert.deepStrictEqual(u.calls, [['first-run/finish', {}]]);
  u.S.host.firstRun = null;
  u.f.onState();
  assert.deepStrictEqual([u.box.kids.length, u.body.size], [0, 0]);
});
