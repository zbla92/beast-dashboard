const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { logLimits, logSession } = require('../lib/statelog');
const { LOGS } = require('../lib/analytics');

const DAY = 86400e3;
const tmpFile = (t, name) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-statelog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, name);
};
const rowsOf = file => fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const T0 = Date.now();
const rec = (at, pct, scoped = []) => ({ fetchedAt: at, session: { pct, resetsAt: T0 + 3600e3 }, weekly: { pct: 70, resetsAt: T0 + DAY }, scoped });

test('a limits row is written only when it differs from the account\'s last row', t => {
  const file = tmpFile(t, 'limits-log.jsonl');
  const now = T0;
  logLimits('main', rec(now, 12, [{ name: 'Opus', pct: 40, resetsAt: now + DAY }]), file);
  logLimits('main', rec(now + 900e3, 12, [{ name: 'Opus', pct: 40, resetsAt: now + DAY }]), file);
  logLimits('main', rec(now + 1800e3, 15), file);
  logLimits('work', rec(now + 1800e3, 15), file);
  const rows = rowsOf(file);
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows[0], { at: now, account: 'main', s: 12, w: 70, sr: T0 + 3600e3, wr: T0 + DAY, x: [{ n: 'Opus', p: 40, r: now + DAY }] });
  assert.deepStrictEqual([rows[1].s, rows[1].x, rows[2].account], [15, [], 'work']);
});

test('a chat\'s first row has from null and a repeated state adds nothing', t => {
  const file = tmpFile(t, 'session-log.jsonl');
  const chat = { tmux: 'claude-demo', account: 'main', sessionId: 'a1', state: 'working' };
  logSession('PreToolUse', chat, file, 1000);
  logSession('PreToolUse', chat, file, 2000);
  logSession('StopFailure', { ...chat, state: 'limit' }, file, 3000);
  assert.deepStrictEqual(rowsOf(file), [
    { at: 1000, tmux: 'claude-demo', account: 'main', sessionId: 'a1', from: null, to: 'working' },
    { at: 3000, tmux: 'claude-demo', account: 'main', sessionId: 'a1', from: 'working', to: 'limit' },
  ]);
});

test('the last state survives a restart through the file', t => {
  const file = tmpFile(t, 'session-log.jsonl');
  fs.writeFileSync(file, JSON.stringify({ at: 1, tmux: 'claude-demo', account: null, sessionId: null, from: null, to: 'idle' }) + '\n');
  logSession('Stop', { tmux: 'claude-demo', state: 'idle' }, file, 2);
  assert.strictEqual(rowsOf(file).length, 1);
});

test('rows older than 90 days are dropped when the log is first used', t => {
  const file = tmpFile(t, 'limits-log.jsonl');
  const now = Date.now();
  const old = { at: now - 91 * DAY, account: 'main', s: 1, w: 1, sr: null, wr: null, x: [] };
  const fresh = { ...old, at: now - DAY, s: 2 };
  fs.writeFileSync(file, [old, fresh].map(r => JSON.stringify(r) + '\n').join(''));
  logLimits('main', rec(now, 3), file);
  assert.deepStrictEqual(rowsOf(file).map(r => r.s), [2, 3]);
});

test('a log above its cap is rewritten to the newest rows that fit in half of it', t => {
  const file = tmpFile(t, 'limits-log.jsonl');
  const now = Date.now();
  const row = i => JSON.stringify({ at: now - 1000 + i, account: 'main', s: i, w: 0, sr: null, wr: null, x: [] }) + '\n';
  const size = Buffer.byteLength(row(1));
  const count = Math.ceil(LOGS.limitsMaxBytes / size) - 1;
  fs.writeFileSync(file, Array.from({ length: count }, (_, i) => row(i % 900)).join(''));
  logLimits('main', rec(now, 99), file);
  const bytes = fs.statSync(file).size;
  assert.ok(bytes <= LOGS.limitsMaxBytes / 2, String(bytes));
  assert.strictEqual(rowsOf(file).at(-1).s, 99);
  assert.ok(!fs.readdirSync(path.dirname(file)).some(n => n.includes('.tmp-')));
});
