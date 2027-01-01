const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const eventlog = require('../lib/eventlog');
const { build, cleaner } = require('../lib/diagnostics');

const SID = '11111111-2222-4333-8444-555555555555';
function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-diag-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const rowsOf = file => fs.readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));

test('an event row has its time and kind, and long text is cut', t => {
  const file = path.join(tmpDir(t), 'state', 'event-log.jsonl');
  eventlog.log('server-error', { text: 'x'.repeat(5000), n: 3 }, file, 1000);
  const [row] = rowsOf(file);
  assert.deepStrictEqual([row.at, row.kind, row.n, row.text.length], [1000, 'server-error', 3, 600]);
});

test('the event log never grows past its cap and keeps the newest rows', t => {
  const file = path.join(tmpDir(t), 'event-log.jsonl'), now = Date.now();
  fs.writeFileSync(file, Array.from({ length: 2000 }, (_, i) => JSON.stringify({ at: now + i, kind: 'old', text: 'x'.repeat(560) }) + '\n').join(''));
  eventlog.log('newest', {}, file, now + 5000);
  assert.ok(fs.statSync(file).size <= eventlog.MAX_BYTES);
  assert.strictEqual(rowsOf(file).pop().kind, 'newest');
});

test('runnerEvents: one row per start and per exit, plus lost connections and failed turns', () => {
  const live = { 'claude-chat-a': { sessionId: SID, state: 'idle', childAt: 10, version: '2.1.314' } }, got = [];
  const on = eventlog.runnerEvents(n => live[n], (kind, f) => got.push([kind, f]), 10);
  const a = live['claude-chat-a'];
  on('claude-chat-a', { ev: 'snapshot' }); on('claude-chat-a', { ev: 'snapshot' });
  on('claude-chat-a', { ev: 'state', state: 'working' });
  on('claude-chat-a', { ev: 'result', subtype: 'success', text: 'private answer' });
  on('claude-chat-a', { ev: 'result', subtype: 'error', interrupted: true });
  on('claude-chat-a', { ev: 'result', subtype: 'error_during_execution', reason: 'api_error', text: 'private answer' });
  Object.assign(a, { state: 'exited', error: 'no space left' });
  on('claude-chat-a', { ev: 'snapshot' }); on('claude-chat-a', { ev: 'snapshot' });
  on('claude-chat-a', { ev: 'gone' });
  Object.assign(a, { state: 'idle', childAt: 20, error: null });
  on('claude-chat-a', { ev: 'snapshot' });
  assert.deepStrictEqual(got.map(g => g[0]), ['runner-up', 'turn-failed', 'runner-exited', 'runner-gone', 'runner-up']);
  assert.strictEqual(got[2][1].error, 'no space left');
  assert.ok(!JSON.stringify(got).includes('private'));
});

test('runnerEvents: a chat that already ran when the dashboard started is not logged as started, its restart is', () => {
  const live = { 'claude-chat-a': { sessionId: SID, state: 'idle', childAt: Date.now() - 60000 } }, got = [];
  const on = eventlog.runnerEvents(n => live[n], (kind, f) => got.push([kind, f.startedAt]));
  on('claude-chat-a', { ev: 'snapshot' });
  assert.deepStrictEqual(got, []);
  const childAt = live['claude-chat-a'].childAt = Date.now() + 1;
  on('claude-chat-a', { ev: 'snapshot' });
  assert.deepStrictEqual(got, [['runner-up', childAt]]);
});

test('cleaner hides the home folder, keys, passwords and mail addresses', () => {
  const clean = cleaner('/home/jane');
  const out = clean({
    file: '/home/jane/.claude/projects/-home-jane-dev-app/' + SID + '.jsonl',
    list: ['key sk-ant-REDACTED failed', 'Authorization: Bearer abc.def', 'API_TOKEN=hunter22 x', 'https://jane:pw@host.example/x', 'mail jane.doe@example.com', 'app.js:12 failed', 7, null],
  });
  assert.strictEqual(out.file, `~/.claude/projects/~-dev-app/${SID}.jsonl`);
  assert.deepStrictEqual(out.list, ['key [hidden] failed', 'Authorization: Bearer [hidden]', 'API_TOKEN=[hidden] x', 'https://[hidden]@host.example/x', 'mail [email]', 'app.js:12 failed', 7, null]);
});

test('cleaner hides secrets in the ways they are usually written', () => {
  const clean = cleaner('/home/jane');
  for (const s of ['AWS_SECRET_ACCESS_KEY=hunter22', 'PRIVATE_KEY=hunter22', 'STRIPE_KEY: hunter22', 'sk_live_hunter22hunter22', 'redis://:hunter22@localhost:6379', 'postgres://u:p@hunter22@localhost/db', 'Authorization: Basic aHVudGVyMjI=',
    'run --password hunter22', 'run --api-key "hunter22 x"', 'password: "two hunter22 words"', '{"clientSecret":"hunter22"}', "passwd='hunter22'"]) {
    const out = clean(s);
    assert.ok(out.includes('[hidden]') && !/hunter22|aHVudGVy|words/.test(out), `${s} -> ${out}`);
  }
  for (const s of ['connect ECONNREFUSED http://127.0.0.1:3000/x', 'Cannot read properties of undefined (reading \'key\')', 'at run (server.js:12:5)']) assert.strictEqual(clean(s), s);
});

test('a long runner error is cut before it is cleaned', () => {
  const out = build({ home: '/home/jane', records: { a: { tmux: 'claude-chat-a', mode: 'chat' } }, liveOf: () => ({ v: 4, error: 'x'.repeat(200000) }), inTmux: () => true, eventFile: '/nonexistent', sessionFile: '/nonexistent' });
  assert.strictEqual(out.chats[0].runner.error.length, 600);
});

test('the report says which conversation a chat shows and whether its file is there, without any words from it', t => {
  const dir = tmpDir(t), file = path.join(dir, SID + '.jsonl'), eventFile = path.join(dir, 'e.jsonl'), sessionFile = path.join(dir, 's.jsonl');
  fs.writeFileSync(file, 'private words\n');
  eventlog.log('foreign-hook', { tmux: 'claude-chat-a' }, eventFile, 5);
  const secret = 'private words';
  const out = build({
    home: dir, version: '1.2.3', startedAt: 1, claude: { current: '2.1.314' }, logins: [{ id: 'personal', provider: 'claude' }], eventFile, sessionFile,
    records: {
      b: { tmux: 'claude-b', state: 'idle', transcriptPath: path.join(dir, 'missing.jsonl') },
      a: { tmux: 'claude-chat-a', mode: 'chat', account: 'personal', cwd: dir, sessionId: SID, state: 'working', transcriptPath: file, pastTranscripts: [], title: secret, label: secret, firstPrompt: secret, lastPrompt: secret, lastMessage: secret, lastTool: secret, touched: [{ path: secret }] },
    },
    liveOf: n => n === 'claude-chat-a' ? { v: 4, state: 'working', sessionId: SID, childAt: 3, turn: { text: secret, tools: [{ what: secret }] }, pending: [{ what: secret }], inbox: [{ text: secret }], tasks: [{ description: secret }] } : null,
    inTmux: n => n === 'claude-chat-a',
  });
  assert.ok(!JSON.stringify(out).includes('private'));
  assert.ok(!JSON.stringify(out).includes(dir));
  assert.deepStrictEqual(out.chats.map(c => [c.tmux, c.mode, c.inTmux, c.transcript.exists]), [['claude-b', 'terminal', false, false], ['claude-chat-a', 'chat', true, true]]);
  const { runner, transcript } = out.chats[1];
  assert.deepStrictEqual([transcript.path, transcript.size, runner.connected, runner.inTurn, runner.asks, runner.queued, runner.tasks], [`~/${SID}.jsonl`, 14, true, true, 1, 1, 1]);
  assert.deepStrictEqual([out.events, out.states, out.dashboard.version], [[{ at: 5, kind: 'foreign-hook', tmux: 'claude-chat-a' }], [], '1.2.3']);
});
