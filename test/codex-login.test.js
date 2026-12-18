'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const codexcall = require('../lib/codexcall');
const { normalizeCodex } = require('../lib/limits');
const { createAuthLogin } = require('../lib/authlogin');
const settings = require('../lib/settings');

const FAKE_APP_SERVER = path.join(__dirname, 'fixtures', 'fake-codex.js');
const FAKE_LOGIN = path.join(__dirname, 'fixtures', 'fake-codex-login.js');
const HANDSHAKE = path.join(__dirname, 'fixtures', 'codex', 'handshake.jsonl');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-codex-login-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function env(t, vars) {
  const was = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
  Object.assign(process.env, vars);
  t.after(() => { for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}
test('call runs the requests in order on one app-server and returns their results', async t => {
  env(t, { FAKE_CODEX_FLOW: HANDSHAKE });
  const [account, limits, models] = await codexcall.call(tmp(t), [['account/read', { refreshToken: false }], ['account/rateLimits/read', null], ['model/list', {}]], { codex: FAKE_APP_SERVER });
  assert.strictEqual(account.account.type, 'chatgpt');
  assert.strictEqual(limits.rateLimits.primary.windowDurationMins, 10080);
  assert.ok(Array.isArray(models.data));
});

test('call rejects when codex is not installed', async t => {
  await assert.rejects(codexcall.call(tmp(t), [['account/read', {}]], { codex: path.join(tmp(t), 'missing') }), /codex is not installed/);
});

test('models lists the visible models with their efforts and caches them per login', async t => {
  const frames = fs.readFileSync(HANDSHAKE, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const modelList = frames.findIndex(f => f.dir === 'send' && f.msg.method === 'model/list');
  const flow = path.join(tmp(t), 'models.jsonl');
  fs.writeFileSync(flow, [...frames.slice(0, 4), ...frames.slice(modelList, modelList + 2)].map(f => JSON.stringify(f)).join('\n') + '\n');
  env(t, { FAKE_CODEX_FLOW: flow });
  const list = await codexcall.models('cx-models', tmp(t), { codex: FAKE_APP_SERVER });
  assert.ok(list.length > 0);
  for (const m of list) assert.ok(m.id && m.name && Array.isArray(m.efforts) && m.efforts.length);
  assert.strictEqual(await codexcall.models('cx-models', '/nonexistent', { codex: '/nonexistent' }), list);
});

test('a weekly-only plan reads as a weekly window and no 5h session', () => {
  const rec = normalizeCodex({ rateLimits: { primary: { usedPercent: 12.4, windowDurationMins: 10080, resetsAt: 1798214947 }, secondary: null, planType: 'self_serve_business_prolite' } });
  assert.strictEqual(rec.session, null);
  assert.deepStrictEqual([rec.weekly.pct, rec.weekly.resetsAt, rec.plan], [12, 1798214947000, 'self_serve_business_prolite']);
});

test('windows are mapped by length, not by primary and secondary', () => {
  const rec = normalizeCodex({ rateLimits: { primary: { usedPercent: 60, windowDurationMins: 10080, resetsAt: 2000 }, secondary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 1000 }, planType: 'plus' } });
  assert.deepStrictEqual([rec.session.pct, rec.session.resetsAt, rec.weekly.pct, rec.weekly.resetsAt], [5, 1000000, 60, 2000000]);
});

function signIn(t, home) {
  const get = settings.get;
  settings.get = () => ({ ...get(), accounts: [{ id: 'cx', dir: path.join(home, '.codex-cx'), provider: 'codex' }] });
  t.after(() => { settings.get = get; });
  const auth = createAuthLogin({ home, accounts: () => ['personal', 'cx'], codexBin: () => FAKE_LOGIN, claudeBin: () => '/nonexistent', checkGapMs: 0, sessionAccount: () => null });
  t.after(() => auth.stop());
  const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 30)); } throw new Error('timed out; state ' + JSON.stringify(auth.state().cx)); };
  return { auth, until, login: () => auth.state().cx.login };
}

test('a Codex login shows the device code and url, then ends in ok once Codex reports the account', async t => {
  const home = tmp(t);
  const { auth, until, login } = signIn(t, home);
  assert.strictEqual(auth.state().cx.provider, 'codex');
  assert.strictEqual(auth.state().personal.provider, 'claude');
  await auth.api('start', { account: 'cx' });
  const L = await until(() => login()?.state === 'waiting' && login());
  assert.deepStrictEqual([L.url, L.deviceCode], ['https://auth.openai.com/codex/device', 'ABCD-12345']);
  await until(() => login()?.state === 'ok');
  assert.strictEqual(auth.state().cx.loggedIn, true);
  assert.strictEqual(auth.state().cx.needsLogin, false);
});

test('a Codex login that fails ends in error with the last line Codex printed', async t => {
  env(t, { FAKE_CODEX_LOGIN_FAIL: '1' });
  const { auth, until, login } = signIn(t, tmp(t));
  await auth.api('start', { account: 'cx' });
  await until(() => login()?.state === 'error');
  assert.strictEqual(login().message, 'Error logging in with device code: access_denied');
});

test('a Codex login takes no pasted code', async t => {
  const { auth, until, login } = signIn(t, tmp(t));
  await auth.api('start', { account: 'cx' });
  const L = await until(() => login()?.state === 'waiting' && login());
  assert.strictEqual((await auth.api('code', { account: 'cx', id: L.id, code: 'ABCD-12345' })).status, 400);
});
