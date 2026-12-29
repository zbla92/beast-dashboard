const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-cxstate-')));
process.env.BD_TEST = '1';
process.env.BD_MIRROR = tmp;
process.env.XDG_RUNTIME_DIR = tmp;
fs.writeFileSync(path.join(tmp, 'claude-sessions.json'), '{}');
const settings = require('../lib/settings');
const get = settings.get;
settings.get = () => ({ ...get(), accounts: [{ id: 'cx', dir: '~/.codex-cx', provider: 'codex' }] });
const claude = require('../lib/claude');
test.after(() => { settings.get = get; fs.rmSync(tmp, { recursive: true, force: true }); });

const SID = '11111111-2222-4333-8444-555555555555';
const file = path.join(tmp, SID + '.jsonl');
const entry = content => JSON.stringify({ type: 'user', message: { role: 'user', content }, uuid: SID }) + '\n';
const seen = [];
claude.onChange((ev, r, prev) => seen.push([ev, r.state, prev.state]));

function chat(name, account) {
  claude.all()[name] = { tmux: name, mode: 'chat', account, cwd: tmp, sessionId: SID, transcriptPath: file, state: 'idle', since: 1 };
  return claude.get(name);
}
const result = (o = {}) => ({ ev: 'result', end: 'turn', subtype: 'success', reason: 'completed', text: 'all done', isError: false, interrupted: false, ...o });

test('a Codex chat turn goes working, then needs-you with the last message, and fires the state listeners', () => {
  seen.length = 0;
  const r = chat('cx-a', 'cx');
  fs.writeFileSync(file, entry('first question') + entry([{ type: 'tool_result' }]) + entry('fix the bug in the parser'));
  claude.onRunner('cx-a', { ev: 'state', state: 'working' });
  assert.strictEqual(r.state, 'working');
  assert.strictEqual(r.lastPrompt, 'fix the bug in the parser');
  assert.strictEqual(r.firstPrompt, 'fix the bug in the parser');
  assert.ok(r.askedAt);
  claude.onRunner('cx-a', result());
  assert.strictEqual(r.state, 'needs-you');
  assert.strictEqual(r.lastMessage, 'all done');
  assert.ok(r.stopAt);
  assert.deepStrictEqual(seen, [['UserPromptSubmit', 'working', 'idle'], ['Stop', 'needs-you', 'working']]);
});

test('a message that carries ! output is the prompt of its turn, without the output, however long that is', () => {
  const withShells = (text, out, n = 1) => entry([...Array(n).fill([{ type: 'text', text: '<bash-input>git status</bash-input>' }, { type: 'text', text: `<bash-stdout>${out}</bash-stdout><bash-stderr>${out}</bash-stderr>` }]).flat(), { type: 'text', text }]);
  const r = chat('cx-shell', 'cx');
  fs.writeFileSync(file, withShells('first question', 'clean'));
  claude.onRunner('cx-shell', { ev: 'state', state: 'working' });
  assert.deepStrictEqual([r.firstPrompt, r.lastPrompt], ['first question', 'first question']);
  claude.onRunner('cx-shell', result());
  r.askedAt = 1;
  fs.appendFileSync(file, withShells('second question', 'č"'.repeat(15000), 5));
  claude.onRunner('cx-shell', { ev: 'state', state: 'working' });
  assert.deepStrictEqual([r.firstPrompt, r.lastPrompt], ['first question', 'second question']);
  assert.ok(r.askedAt > 1);
});

test('a failed Codex turn is error, a usage-limit one is limit, and a stop returns to idle', () => {
  const r = chat('cx-b', 'cx');
  fs.writeFileSync(file, entry('go'));
  claude.onRunner('cx-b', { ev: 'state', state: 'working' });
  claude.onRunner('cx-b', result({ isError: true, subtype: 'error_during_execution', reason: 'stream disconnected' }));
  assert.strictEqual(r.state, 'error');
  assert.strictEqual(r.lastMessage, 'stream disconnected');
  claude.onRunner('cx-b', { ev: 'state', state: 'working' });
  claude.onRunner('cx-b', result({ isError: true, subtype: 'error_during_execution', reason: "You've hit your usage limit. Try again later." }));
  assert.strictEqual(r.state, 'limit');
  claude.onRunner('cx-b', { ev: 'state', state: 'working' });
  claude.onRunner('cx-b', result({ isError: true, subtype: 'error_during_execution', reason: 'interrupted', interrupted: true }));
  assert.strictEqual(r.state, 'idle');
});

test('a restart in the middle of a Codex turn returns to idle, it is not a finished turn', () => {
  const r = chat('cx-c', 'cx');
  fs.writeFileSync(file, entry('go'));
  claude.onRunner('cx-c', { ev: 'state', state: 'working' });
  claude.onRunner('cx-c', result({ subtype: 'restarted', reason: 'restart', text: 'half an ans' }));
  assert.strictEqual(r.state, 'idle');
  assert.ok(!r.stopAt);
  assert.ok(!r.lastMessage);
});

test('a Claude chat is left to its hooks', () => {
  seen.length = 0;
  const r = chat('cl-a', 'personal');
  claude.onRunner('cl-a', { ev: 'state', state: 'working' });
  claude.onRunner('cl-a', result());
  assert.strictEqual(r.state, 'idle');
  assert.deepStrictEqual(seen, []);
});

test('an open request in the state brings its input and reason, the same each time, and leaves out an input that is too large', () => {
  const r = chat('cx-input', 'cx'), ask = req => {
    claude.setLive(() => ({ state: 'working', pending: [{ rid: 'a', tool: 'Bash', what: 'w', at: 5, ...req }] }));
    return JSON.parse(JSON.stringify(claude.info('cx-input').ask));
  };
  const small = { kind: 'permission', input: { command: 'touch x' }, reason: 'writes' };
  assert.deepStrictEqual(ask(small), { rid: 'a', kind: 'permission', tool: 'Bash', what: 'w', input: { command: 'touch x' }, reason: 'writes', at: 5 });
  assert.strictEqual(JSON.stringify(ask(small)), JSON.stringify(ask(structuredClone(small))));
  for (const input of [{ command: 'š'.repeat(9000) }, null, 'text']) assert.ok(!('input' in ask({ kind: 'permission', input })));
  const questions = [{ question: 'Which?', options: [] }];
  assert.ok(!('input' in ask({ kind: 'question', questions, input: { questions } })), 'the questions are already there');
  r.mode = 'terminal';
  assert.ok(!claude.info('cx-input').ask);
  claude.setLive(() => null);
});

test('an async question holds queued messages only while its turn runs, any other question until it is answered', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  let busy;
  const run = vm.runInNewContext(`${src.match(/^async function runSchedule\(\) \{[\s\S]*?\n\}/m)[0]}\nrunSchedule`,
    { claude, autoClear: () => {}, schedule: { run: async isBusy => { busy = isBusy; return []; } } });
  await run();
  const r = chat('cx-ask', 'cx');
  const card = (rid, async) => ({ rid, kind: 'question', tool: 'AskUserQuestion', at: 5, ...(async ? { async: true } : {}) });
  const see = (state, pending, recorded = 'needs-you') => {
    r.state = recorded;
    claude.setLive(() => ({ state, pending }));
    const i = claude.info('cx-ask');
    return [i.state, i.ask?.rid || null, busy('cx-ask')];
  };
  assert.deepStrictEqual(see('working', [card('a', true)], 'working'), ['permission', 'a', true]);
  assert.deepStrictEqual(see('idle', [card('a', true)]), ['permission', 'a', false]);
  assert.deepStrictEqual(see('idle', [card('a', true)], 'idle'), ['permission', 'a', false]);
  assert.deepStrictEqual(see('idle', [card('a', true)], 'error'), ['error', null, false]);
  assert.deepStrictEqual(see('idle', [card('a', true), card('b')]), ['permission', 'b', true]);
  assert.deepStrictEqual(see('idle', [card('b')]), ['permission', 'b', true]);
  claude.setLive(() => null);
});
