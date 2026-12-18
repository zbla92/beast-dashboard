const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require('../lib/util').writeJson = () => {};
require('../lib/statelog').logLimits = () => {};
const codexcall = require('../lib/codexcall');
const settings = require('../lib/settings');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-limclock-'));
fs.writeFileSync(path.join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'x' } }));
fs.mkdirSync(path.join(dir, 'codex'));
const get = settings.get;
settings.get = () => ({ ...get(), accounts: [{ id: 'work', dir }, { id: 'cx', dir: path.join(dir, 'codex'), provider: 'codex' }] });
const realFetch = global.fetch;
const realNow = Date.now;
const realCall = codexcall.call;
let clock = realNow() + 10 * 365 * 86400e3;
let codexCalls = 0, claudeCalls = 0;
Date.now = () => clock;
codexcall.call = async () => { codexCalls++; return [{ rateLimits: { planType: 'plus', primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: Math.floor(clock / 1000) + 86400 } } }]; };
global.fetch = async () => { claudeCalls++; return { status: 429, ok: false, headers: { get: () => '0' } }; };
test.after(() => { Date.now = realNow; global.fetch = realFetch; codexcall.call = realCall; settings.get = get; fs.rmSync(dir, { recursive: true, force: true }); });
const limits = require('../lib/limits');

test('Codex logins are read on their own 15 minute clock, whatever a Claude 429 or an on-demand refresh does', async () => {
  await limits.refresh(true);
  assert.deepStrictEqual([claudeCalls, codexCalls], [1, 1]);
  clock += 11 * 60e3;
  await limits.refresh();
  assert.deepStrictEqual([claudeCalls, codexCalls], [1, 1]);
  clock += 5 * 60e3;
  await limits.refresh();
  assert.deepStrictEqual([claudeCalls, codexCalls], [1, 2]);
  assert.strictEqual(limits.all(clock).cx.session.pct, 10);
});
