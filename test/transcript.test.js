const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tail, prompts, older, around } = require('../lib/transcript');

const T0 = Date.parse('2026-10-29T10:00:00Z');
const at = s => new Date(T0 + s * 1000).toISOString();
const user = (uuid, parentUuid, text, s) => ({ type: 'user', uuid, parentUuid, timestamp: at(s), origin: { kind: 'human' }, message: { role: 'user', content: text } });
const said = (uuid, parentUuid, text, s) => ({ type: 'assistant', uuid, parentUuid, timestamp: at(s), message: { id: 'm-' + uuid, role: 'assistant', content: [{ type: 'text', text }] } });
const toolUse = (uuid, parentUuid, id, s) => ({ type: 'assistant', uuid, parentUuid, timestamp: at(s), message: { id: 'm-' + uuid, role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } }] } });
const toolResult = (uuid, parentUuid, id, s) => ({ type: 'user', uuid, parentUuid, timestamp: at(s), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: { stdout: 'ok', stderr: '' } });
const done = (uuid, parentUuid, ms, s) => ({ type: 'system', subtype: 'turn_duration', uuid, parentUuid, timestamp: at(s), durationMs: ms });
const queued = (uuid, parentUuid, prompt, kind, s) => ({ type: 'attachment', uuid, parentUuid, timestamp: at(s), attachment: { type: 'queued_command', prompt, commandMode: kind === 'human' ? 'prompt' : 'task-notification', origin: { kind } } });

function file(recs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-transcript-'));
  const f = path.join(dir, 's.jsonl'); fs.writeFileSync(f, recs.map(r => JSON.stringify(r)).join('\n') + '\n');
  return f;
}
const users = t => t.turns.filter(x => x.role === 'user').map(x => x.text);

test('a prompt replaced after a rewind is dropped with its answer', () => {
  const t = tail(file([
    user('u1', null, 'first', 0), said('a1', 'u1', 'hi', 1), done('d1', 'a1', 1000, 2),
    user('u2', 'd1', 'check now', 3), said('a2', 'u2', 'old answer', 4),
    user('u3', 'd1', 'try this instead', 10), said('a3', 'u3', 'new answer', 11),
  ]));
  assert.deepStrictEqual(users(t), ['first', 'try this instead']);
  assert.ok(!JSON.stringify(t.turns).includes('old answer'));
});

test('parallel tool results are not mistaken for a dead branch', () => {
  const t = tail(file([
    user('u1', null, 'go', 0), toolUse('a1', 'u1', 't1', 1), toolUse('a2', 'a1', 't2', 1),
    toolResult('r1', 'a1', 't1', 2), toolResult('r2', 'a2', 't2', 2), said('a3', 'r2', 'both done', 3),
  ]));
  const steps = t.turns.find(x => x.role === 'assistant').steps.filter(x => x.k === 'tool');
  assert.deepStrictEqual(steps.map(x => x.done), [true, true]);
});

test('an answered question keeps its whole text, its options and the typed note', () => {
  const question = 'Which one? ' + 'x'.repeat(300), input = { questions: [{ question, options: [{ label: 'A (Recommended)' }, { label: 'B' }] }] };
  const ask = toolUse('a1', 'u1', 't1', 1); Object.assign(ask.message.content[0], { name: 'AskUserQuestion', input });
  const t = tail(file([user('u1', null, 'go', 0), ask, { ...toolResult('r1', 'a1', 't1', 2), toolUseResult: { answers: { [question]: 'A (Recommended), but later' } } }]));
  const step = t.turns.find(x => x.role === 'assistant').steps.find(x => x.k === 'tool');
  assert.deepStrictEqual([step.qs, step.qopts, step.answers], [[question], [['A (Recommended)', 'B']], ['A (Recommended), but later']]);
});

test('an answer is split into the picked options and the typed note', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const answerParts = new Function(src.slice(src.indexOf('function answerParts('), src.indexOf('function qaCard(')) + 'return answerParts;')();
  const opts = ['A (Recommended)', 'B', 'B, with C'];
  assert.deepStrictEqual(answerParts('A (Recommended), but later', opts), { picks: ['A'], note: 'but later' });
  assert.deepStrictEqual(answerParts('B, with C, A (Recommended)', opts), { picks: ['B, with C', 'A'], note: '' });
  assert.deepStrictEqual(answerParts('something else', opts), { picks: ['something else'], note: '' });
  assert.deepStrictEqual(answerParts('', opts), { picks: [], note: '' });
});

test('messages sent while Claude works show up, task notifications become events', () => {
  const t = tail(file([
    user('u1', null, 'start', 0), toolUse('a1', 'u1', 't1', 1),
    queued('q1', 'a1', 'also do this', 'human', 2),
    queued('q2', 'q1', '<task-notification>\n<status>completed</status>\n<summary>Agent "x" finished</summary>\n</task-notification>', 'task-notification', 3),
    toolResult('r1', 'q2', 't1', 4), said('a2', 'r1', 'ok', 5),
  ]));
  const mid = t.turns.find(x => x.role === 'user' && x.text === 'also do this');
  assert.ok(mid && mid.queued);
  assert.ok(t.turns.some(x => x.role === 'event' && x.status === 'completed' && x.text.includes('finished')));
});

test('a message from another chat names the chat and keeps its text apart', () => {
  const wrapped = '<cross-session-message from="uds:/run/x.sock" from-name="shop-04" from-mode="bypass">\nThe API is merged.\n\nPull first.\n</cross-session-message>';
  const t = tail(file([user('u1', null, 'start', 0), said('a1', 'u1', 'ok', 1), queued('q1', 'a1', wrapped, 'peer', 2)]));
  const event = t.turns.find(x => x.role === 'event');
  assert.deepStrictEqual([event.text, event.body], ['Message from shop-04', 'The API is merged.\n\nPull first.']);
  assert.deepStrictEqual(users(t), ['start']);
});

test('a message from another chat that starts a turn is shown', () => {
  const text = 'Another Claude session sent a message:\n<cross-session-message from="uds:/run/x.sock" from-name="shop-04" from-mode="bypass">\nThe API is merged.\n</cross-session-message>\n\nThis came from another Claude session — not typed by your user.';
  const peer = { ...user('u1', null, text, 0), isMeta: true, origin: { kind: 'peer', name: 'shop-04' } };
  const t = tail(file([peer, said('a1', 'u1', 'ok', 1), { ...user('u2', 'a1', 'a system note', 2), isMeta: true }]));
  const events = t.turns.filter(x => x.role === 'event');
  assert.deepStrictEqual(events.map(x => [x.text, x.body]), [['Message from shop-04', 'The API is merged.']]);
  assert.deepStrictEqual(users(t), []);
});

test('an interrupted turn says how long it ran', () => {
  const t = tail(file([
    user('u1', null, 'long job', 0), said('a1', 'u1', 'working on it', 5),
    user('u2', 'a1', '[Request interrupted by user]', 42),
  ]));
  const a = t.turns.find(x => x.role === 'assistant');
  assert.strictEqual(a.stopped, 42000);
  assert.strictEqual(a.dur, undefined);
});

test('a question in a copy of a working chat is timed from the question, not from the turn that was copied', () => {
  const f = file([
    user('u1', null, 'long job', 0), toolUse('a1', 'u1', 't1', 5), toolResult('r1', 'a1', 't1', 6),
    user('u2', 'r1', 'side question', 500), said('a2', 'u2', 'looking', 505),
  ]);
  assert.strictEqual(tail(f).since, T0 + 500 * 1000);
  fs.appendFileSync(f, JSON.stringify(user('u3', 'a2', '[Request interrupted by user]', 520)) + '\n');
  assert.deepStrictEqual(tail(f).turns.filter(x => x.role === 'assistant').map(x => x.stopped), [undefined, 20000]);
});

test('sig stays put on a re-read, moves when a turn changes, and appends are picked up', () => {
  const f = file([user('u1', null, 'hello', 0), said('a1', 'u1', 'hi', 1)]);
  const a = tail(f), b = tail(f);
  assert.strictEqual(a.sig, b.sig);
  assert.ok(a.turns.every(x => x.id && x.h));
  fs.appendFileSync(f, JSON.stringify({ type: 'attachment', uuid: 'x1', parentUuid: 'a1', attachment: { type: 'api-request-shape' } }) + '\n');
  assert.strictEqual(tail(f).sig, a.sig);
  fs.appendFileSync(f, JSON.stringify(said('a2', 'x1', 'more', 2)) + '\n');
  const c = tail(f);
  assert.notStrictEqual(c.sig, a.sig);
  assert.strictEqual(c.turns[0].h, a.turns[0].h);
  assert.ok(c.turns[1].steps[0].text.includes('more'));
});

test('a line written in two halves is read once it is complete', () => {
  const f = file([user('u1', null, 'hello', 0)]);
  const line = JSON.stringify(said('a1', 'u1', 'čćž done', 1)) + '\n'; const buf = Buffer.from(line); const cut = buf.indexOf('č') + 1;
  assert.strictEqual(tail(f).turns.length, 1);
  fs.appendFileSync(f, buf.subarray(0, cut));
  assert.strictEqual(tail(f).turns.length, 1);
  fs.appendFileSync(f, buf.subarray(cut));
  assert.strictEqual(tail(f).turns[1].steps[0].text, 'čćž done');
});

test('a prompt sent during a long tool call stays visible when both branches continue', () => {
  const t = tail(file([
    user('u1', null, 'run the build', 0), toolUse('a1', 'u1', 't1', 1),
    user('u2', 'a1', 'meanwhile, what is in README?', 5), toolResult('r1', 'a1', 't1', 300),
    said('a2', 'u2', 'README says hi', 301), said('a3', 'r1', 'build done', 302),
  ]));
  assert.deepStrictEqual(users(t), ['run the build', 'meanwhile, what is in README?']);
  assert.ok(JSON.stringify(t.turns).includes('README says hi'));
  assert.ok(JSON.stringify(t.turns).includes('build done'));
});

test('a queued prompt with an image shows its text, not [object Object]', () => {
  const t = tail(file([
    user('u1', null, 'start', 0), toolUse('a1', 'u1', 't1', 1),
    queued('q1', 'a1', [{ type: 'text', text: 'look at this' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }], 'human', 2),
  ]));
  assert.ok(users(t).includes('look at this'));
  assert.ok(!JSON.stringify(t).includes('object Object'));
  assert.ok(!JSON.stringify(t).includes('AAAA'));
});

test('a queued prompt with bash blocks gives shell turns and keeps the prompt', () => {
  const t = tail(file([
    user('u1', null, 'start', 0), toolUse('a1', 'u1', 't1', 1),
    queued('q1', 'a1', [{ type: 'text', text: '<bash-input>ls</bash-input>' }, { type: 'text', text: '<bash-stdout>a.txt</bash-stdout><bash-stderr></bash-stderr>' }, { type: 'text', text: 'what now' }], 'human', 2),
  ]));
  assert.deepStrictEqual(t.turns.filter(x => x.role !== 'assistant').map(x => x.role + ':' + x.text), ['user:start', 'shell:ls', 'user:what now']);
  assert.strictEqual(t.turns.find(x => x.role === 'shell').out, 'a.txt');
});

test('a turn started by a task notification is timed from the notification', () => {
  const note = '<task-notification>\n<status>completed</status>\n<summary>Agent "x" finished</summary>\n</task-notification>';
  const f = file([
    user('u1', null, 'start', 0), said('a1', 'u1', 'ok', 1), done('d1', 'a1', 1000, 2),
    queued('q1', 'd1', note, 'task-notification', 3600), said('a2', 'q1', 'reading the result', 3601),
  ]);
  fs.utimesSync(f, new Date(), new Date());
  assert.strictEqual(tail(f).since, T0 + 3600 * 1000);
  fs.appendFileSync(f, JSON.stringify(user('u2', 'a2', '[Request interrupted by user]', 3610)) + '\n');
  assert.strictEqual(tail(f).turns.find(x => x.role === 'assistant' && x.stopped !== undefined).stopped, 10000);
});

test('a message queued mid-turn does not restart the working timer', () => {
  const f = file([
    user('u1', null, 'start', 0), toolUse('a1', 'u1', 't1', 1),
    queued('q1', 'a1', 'also this', 'human', 20), queued('q2', 'q1', 'and this', 'human', 25),
    toolResult('r1', 'q2', 't1', 30), said('a2', 'r1', 'working', 31),
  ]);
  const t = tail(f);
  assert.strictEqual(t.since, T0);
  fs.appendFileSync(f, JSON.stringify(user('u3', 'a2', '[Request interrupted by user]', 40)) + '\n');
  assert.strictEqual(tail(f).turns.find(x => x.stopped !== undefined).stopped, 40000);
});

const blocks = (uuid, parentUuid, parts, s) => ({ type: 'user', uuid, parentUuid, timestamp: at(s), origin: { kind: 'human' }, message: { role: 'user', content: parts.map(text => ({ type: 'text', text })) } });

test('bash blocks in front of a prompt become shell turns and the prompt stays a prompt', () => {
  const t = tail(file([
    blocks('u1', null, ['<bash-input>ls -la</bash-input>', '<bash-stdout>a\nb</bash-stdout><bash-stderr></bash-stderr>', '<bash-input>false</bash-input>', '<bash-stdout></bash-stdout><bash-stderr>\nExit code 1</bash-stderr>', 'what did that show?'], 0),
    said('a1', 'u1', 'two files', 1),
    done('d1', 'a1', 1000, 2),
  ]));
  assert.deepStrictEqual(t.turns.map(x => x.role), ['shell', 'shell', 'user', 'assistant']);
  assert.deepStrictEqual([t.turns[0].text, t.turns[0].out], ['ls -la', 'a\nb']);
  assert.deepStrictEqual([t.turns[1].text, t.turns[1].out], ['false', 'Exit code 1']);
  assert.strictEqual(t.turns[2].text, 'what did that show?');
  assert.strictEqual(new Set(t.turns.map(x => x.id)).size, 4);
});

test('a message with only bash blocks gives shell turns and no empty prompt', () => {
  const t = tail(file([blocks('u1', null, ['<bash-input>pwd</bash-input>', '<bash-stdout>/tmp</bash-stdout><bash-stderr></bash-stderr>'], 0)]));
  assert.deepStrictEqual(t.turns.map(x => x.role), ['shell']);
});

test('a rewound prompt that carried bash blocks is still recognised as a prompt', () => {
  const t = tail(file([
    said('a0', null, 'hi', 0),
    blocks('u1', 'a0', ['<bash-input>ls</bash-input>', '<bash-stdout>x</bash-stdout><bash-stderr></bash-stderr>', 'old question'], 1),
    blocks('u2', 'a0', ['new question'], 2),
    said('a2', 'u2', 'ok', 3),
  ]));
  assert.deepStrictEqual(users(t), ['new question']);
  assert.ok(!t.turns.some(x => x.role === 'shell'));
});

test('prompts lists only what you typed, newest first, across transcripts', () => {
  const older = file([user('u1', null, 'before the clear', 0), said('a1', 'u1', 'hi', 1)]);
  const current = file([
    user('u2', null, 'first', 0), toolUse('a2', 'u2', 't1', 1), toolResult('r1', 'a2', 't1', 2),
    queued('q1', 'r1', 'steer this', 'human', 3), queued('q2', 'q1', 'done', 'task-notification', 4),
    user('u3', 'q2', 'second', 5), user('u4', 'u3', 'second', 6),
  ]);
  assert.deepStrictEqual(prompts([current, older]), ['second', 'steer this', 'first', 'before the clear']);
  assert.deepStrictEqual(prompts([current, older], 2), ['second', 'steer this']);
});

test('each assistant turn carries the model of its first real answer', () => {
  const as = (rec, model) => ({ ...rec, message: { ...rec.message, model } });
  const t = tail(file([
    user('u1', null, 'one', 0), as(said('a1', 'u1', 'hi', 1), 'claude-sonnet-5-5'), done('d1', 'a1', 1000, 2),
    user('u2', 'd1', 'two', 3), as(said('a2', 'u2', 'hello', 4), 'claude-opus-5-5'), done('d2', 'a2', 1000, 5),
  ]));
  assert.deepStrictEqual(t.turns.filter(x => x.role === 'assistant').map(x => x.model), ['claude-sonnet-5-5', 'claude-opus-5-5']);
});

test('a turn that ended in an API error keeps its tool calls and a separate failure step', () => {
  const failure = { ...said('a3', 'r1', "You've hit your 5-hour limit", 3), isApiErrorMessage: true, error: 'rate_limit' };
  failure.message.model = '<synthetic>';
  const t = tail(file([
    user('u1', null, 'go', 0), toolUse('a1', 'u1', 't1', 1), toolResult('r1', 'a1', 't1', 2), failure,
  ]));
  const turn = t.turns.find(x => x.role === 'assistant');
  assert.equal(turn.model, undefined);
  assert.deepStrictEqual(turn.steps.map(x => x.k + (x.failed ? ':failed' : '')), ['tool', 'text:failed']);
});

test('prompts reads a transcript that did not change only once, and a changed one again', t => {
  const past = file([user('u1', null, 'before the clear', 0)]), current = file([user('u2', null, 'first', 0)]);
  const open = t.mock.method(fs, 'openSync');
  const reads = () => { const files = open.mock.calls.map(c => c.arguments[0]); open.mock.resetCalls(); return files; };
  assert.deepStrictEqual(prompts([current, past]), ['first', 'before the clear']);
  reads();
  assert.deepStrictEqual(prompts([current, past]), ['first', 'before the clear']);
  assert.deepStrictEqual(reads(), []);
  fs.appendFileSync(current, JSON.stringify(user('u3', 'u2', 'second', 1)) + '\n');
  assert.deepStrictEqual(prompts([current, past]), ['second', 'first', 'before the clear']);
  assert.deepStrictEqual(reads(), [current]);
});

test('prompts of a missing transcript is empty', () => {
  assert.deepStrictEqual(prompts(['/nonexistent/s.jsonl']), []);
});

function chatFiles(convs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-older-'));
  return convs.map(([sid, recs]) => { const f = path.join(dir, sid + '.jsonl'); if (recs) fs.writeFileSync(f, recs.map(r => JSON.stringify(r)).join('\n') + '\n'); return f; });
}
const talk = (tag, n, from) => Array.from({ length: n }, (_, i) => [
  user(tag + 'u' + i, i ? tag + 'a' + (i - 1) : null, tag + ' ' + i, from + i * 2), said(tag + 'a' + i, tag + 'u' + i, 're ' + i, from + i * 2 + 1),
]).flat();
const ids = p => p.turns.map(x => x.id);

test('older pages back through one conversation, then on into the one before the /clear', async () => {
  const files = chatFiles([['new', talk('n', 3, 100)], ['old', talk('o', 2, 0)]]);
  const a = await older(files, { sid: 'new', before: 'nu2', n: 3 });
  assert.deepStrictEqual([ids(a), a.more, a.file], [['na0', 'nu1', 'na1'], true, files[0]]);
  const b = await older(files, { sid: 'new', before: 'na0', n: 3 });
  assert.deepStrictEqual([ids(b), b.more], [['nu0'], true]);
  const c = await older(files, { sid: 'new', before: 'nu0', n: 3 });
  assert.deepStrictEqual([ids(c), c.more, c.file], [['oa0', 'ou1', 'oa1'], true, files[1]]);
  const d = await older(files, { sid: 'old', before: 'oa0', n: 3 });
  assert.deepStrictEqual([ids(d), d.more], [['ou0'], false]);
  assert.deepStrictEqual(await older(files, { sid: 'old', before: 'ou0', n: 3 }), { turns: [], more: false });
});

test('older: a cleared chat with no file yet, a missing file and a copy under another login are skipped', async () => {
  const files = chatFiles([['new', null], ['gone', null], ['old', talk('o', 1, 0)]]);
  const [copy] = chatFiles([['old', talk('o', 1, 0)]]);
  const p = await older([...files, copy], { sid: 'new', n: 5 });
  assert.deepStrictEqual([ids(p), p.more, p.file], [['ou0', 'oa0'], false, files[2]]);
  assert.deepStrictEqual(await older(files, { sid: '../old', n: 5 }), { turns: [], more: false });
});

test('older: a call left open in an earlier conversation does not look like it is running', async () => {
  const files = chatFiles([['new', null], ['old', [user('u1', null, 'go', 0), toolUse('a1', 'u1', 't1', 1)]]]);
  assert.strictEqual((await older(files, { sid: 'new' })).turns[1].steps[0].stale, true);
});

test('older: reads past the last 3 MB, and gives back whole a turn that the chat shows only the end of', async () => {
  const big = 'x'.repeat(1.5 * 1024 * 1024), recs = [user('u0', null, 'first', 0), said('a0', 'u0', 'ok', 1), user('u1', 'a0', 'long', 2)];
  for (let i = 0; i < 4; i++) recs.push(toolUse('t' + i, i ? 'r' + (i - 1) : 'u1', 'call' + i, 3 + i * 2), { ...toolResult('r' + i, 't' + i, 'call' + i, 4 + i * 2), pad: big });
  recs.push(user('u2', 'r3', 'next', 20));
  const files = chatFiles([['s', recs]]), t = tail(files[0]);
  assert.strictEqual(t.more, true); assert.notStrictEqual(t.turns[0].id, 't0');
  const p = await older(files, { sid: 's', before: t.turns[0].id, ts: t.turns[0].ts });
  assert.deepStrictEqual([ids(p), p.cover, p.cut, p.more], [['u0', 'a0', 'u1', 't0'], true, false, false]);
  assert.strictEqual(p.turns[3].steps.length, 4);
});

test('around opens a page about a message, and pages on in both directions', async () => {
  const [f] = chatFiles([['s', talk('m', 10, 0)]]);
  const p = await around(f, { uuid: 'mu5', n: 4 });
  assert.deepStrictEqual([ids(p), p.more, p.newer, p.total, p.at], [['mu4', 'ma4', 'mu5', 'ma5'], true, true, 20, { id: 'mu5', step: null }]);
  const a = await around(f, { before: 'mu4', n: 4 });
  assert.deepStrictEqual([ids(a), a.more, a.newer], [['mu2', 'ma2', 'mu3', 'ma3'], true, true]);
  const b = await around(f, { after: 'ma5', n: 100 });
  assert.deepStrictEqual([ids(b)[0], ids(b).at(-1), b.more, b.newer], ['mu6', 'ma9', true, false]);
  assert.strictEqual((await around(f, { before: 'mu0', n: 4 })).more, false);
});

test('around finds the turn and the text step of a record inside a longer answer', async () => {
  const [f] = chatFiles([['s', [user('u1', null, 'go', 0), said('a1', 'u1', 'first', 1), toolUse('a2', 'a1', 't1', 2), toolResult('r1', 'a2', 't1', 3), said('a3', 'r1', 'found it', 4), done('d1', 'a3', 1000, 5), user('u2', 'd1', 'thanks', 6)]]]);
  assert.deepStrictEqual((await around(f, { uuid: 'a3' })).at, { id: 'a1', step: 2 });
  assert.deepStrictEqual((await around(f, { uuid: 'a1' })).at, { id: 'a1', step: 0 });
});

test('around gives nothing for a message that is not there, or a missing file', async () => {
  const [f, gone] = chatFiles([['s', talk('m', 2, 0)], ['gone', null]]);
  assert.strictEqual(await around(f, { uuid: 'nope' }), null);
  assert.strictEqual(await around(gone, { uuid: 'mu0' }), null);
  assert.strictEqual('hit' in tail(f), false);
});

test('around reads past the last 3 MB to reach an old message', async () => {
  const big = 'x'.repeat(1.5 * 1024 * 1024), recs = talk('o', 3, 0);
  for (let i = 0; i < 4; i++) recs.push(toolUse('t' + i, i ? 'r' + (i - 1) : 'oa2', 'call' + i, 10 + i * 2), { ...toolResult('r' + i, 't' + i, 'call' + i, 11 + i * 2), pad: big });
  const [f] = chatFiles([['s', recs]]);
  assert.strictEqual(tail(f).more, true);
  const p = await around(f, { uuid: 'ou1', n: 2 });
  assert.deepStrictEqual([ids(p), p.more, p.newer], [['oa0', 'ou1'], true, true]);
});

test('an answer taken back and replaced by a longer one replaces it in the chat', () => {
  const u = user('u1', null, 'hello', 0), f = file([u, said('a1', 'u1', 'taken back', 1)]);
  tail(f);
  fs.writeFileSync(f, [u, said('a2', 'u1', 'the answer that stayed, and it is longer', 2), user('u2', 'a2', 'next', 3)].map(r => JSON.stringify(r)).join('\n') + '\n');
  assert.deepStrictEqual(tail(f).turns.map(x => x.id), ['u1', 'a2', 'u2']);
});

const ended = (...a) => { const r = said(...a); r.message.stop_reason = 'end_turn'; return r; };
const steps = t => t.turns.filter(x => x.role === 'assistant').map(x => [!!x.answered, x.steps.filter(s => s.k === 'text').map(s => !!s.end)]);

test('work that goes on after the final answer in the same turn is not taken for answered', () => {
  const hook = { ...user('h1', 'a1', 'hook feedback', 2), isMeta: true };
  const start = [user('u1', null, 'go', 0), ended('a1', 'u1', 'first answer', 1), hook];
  assert.deepStrictEqual(steps(tail(file([...start, toolUse('a2', 'h1', 't1', 3), toolResult('r1', 'a2', 't1', 4), said('a3', 'r1', 'checking again', 5)]))), [[false, [true, false]]]);
  assert.deepStrictEqual(steps(tail(file([...start, said('a3', 'h1', 'checking again', 5)]))), [[false, [false]]]);
});

test('an answer cut off by an interrupt is not answered by what comes later', () => {
  const t = tail(file([
    user('u1', null, 'go', 0), said('a1', 'u1', 'half an answer', 1), user('i1', 'a1', '[Request interrupted by user]', 2),
    ended('a2', 'i1', 'agent finished', 4),
  ]));
  assert.deepStrictEqual(steps(t), [[false, [false]], [true, [true]]]);
});

test('text said while working is told apart from the final answer', () => {
  const t = tail(file([
    user('u1', null, 'go', 0), said('a1', 'u1', 'looking', 1), toolUse('a2', 'a1', 't1', 2),
    queued('q1', 'a2', 'also this', 'human', 3), toolResult('r1', 'q1', 't1', 4),
    said('a3', 'r1', 'found it', 5), toolUse('a4', 'a3', 't2', 6), toolResult('r2', 'a4', 't2', 7), ended('a5', 'r2', 'all done', 8),
    user('u2', 'a5', 'more', 10), said('a6', 'u2', 'on it', 11), toolUse('a7', 'a6', 't3', 12),
  ]));
  const work = t.turns.filter(x => x.role === 'assistant');
  assert.deepStrictEqual(work.map(x => !!x.answered), [true, true, false]);
  assert.deepStrictEqual(work.map(x => x.took), [2000, 5000, undefined]);
  assert.deepStrictEqual(work.flatMap(x => x.steps).filter(x => x.end).map(x => x.text), ['all done']);
  assert.deepStrictEqual(work.flatMap(x => x.steps).filter(x => x.fold).map(x => x.text), ['looking', 'found it']);
});

const noted = (uuid, parentUuid, s, status = 'completed') => ({ ...user(uuid, parentUuid, `<task-notification>\n<status>${status}</status>\n<summary>Agent "${uuid}" finished</summary>\n</task-notification>`, s), origin: { kind: 'task-notification' } });
const replaced = recs => tail(file(recs)).turns.filter(x => x.replaced).map(x => x.id);

test('a short update from a background task is replaced by a newer one, with its event', () => {
  const start = [user('u1', null, 'go', 0), ended('a1', 'u1', 'Three agents are running.', 1)];
  const first = [noted('n1', 'a1', 10), ended('a2', 'n1', 'One is done.', 11)];
  assert.deepStrictEqual(replaced([...start, ...first]), []);
  assert.deepStrictEqual(replaced([...start, ...first, noted('n2', 'a2', 20), noted('n3', 'n2', 21), ended('a3', 'n3', 'Two are done.', 22)]), ['n1', 'a2']);
  assert.deepStrictEqual(replaced([...start, ...first, noted('n2', 'a2', 20), noted('n3', 'n2', 21), ended('a3', 'n3', 'Two are done.', 22), noted('n4', 'a3', 30), ended('a4', 'n4', 'All done.', 31)]), ['n1', 'a2', 'n2', 'n3', 'a3']);
});

test('an update stays when it is long, structured, about a failure, or when you wrote after it', () => {
  const after = (text, { status, between = [], from = 'a2' } = {}) => replaced([
    user('u1', null, 'go', 0), ended('a1', 'u1', 'Running.', 1), noted('n1', 'a1', 10, status), ended('a2', 'n1', text, 11), ...between,
    noted('n2', from, 20), ended('a3', 'n2', 'All done.', 21),
  ]);
  assert.deepStrictEqual(after('One is done.'), ['n1', 'a2']);
  assert.deepStrictEqual(after('x'.repeat(400)), []);
  assert.deepStrictEqual(after('![chart](show:abc)'), []);
  assert.deepStrictEqual(after('The branch is ready. Should I merge it? I can wait.'), []);
  assert.deepStrictEqual(after('See https://example.com/a?b=1 for it.'), ['n1', 'a2']);
  assert.deepStrictEqual(after('It failed.', { status: 'failed' }), []);
  assert.deepStrictEqual(after('One is done.', { from: 'a9', between: [user('u9', 'a2', 'and the rest?', 12), ended('a9', 'u9', 'Soon.', 13)] }), []);
});

test('the answer to your own message is never replaced, also when a task finished in the middle of it', () => {
  assert.deepStrictEqual(replaced([
    user('u1', null, 'go', 0), toolUse('a1', 'u1', 't1', 1), toolResult('r1', 'a1', 't1', 2), noted('n1', 'r1', 3), ended('a2', 'n1', 'The answer.', 4),
    noted('n2', 'a2', 20), ended('a3', 'n2', 'The task is done too.', 21),
  ]), []);
});

test('a long or structured text said while working stays, and so does the answer before a short sign-off', () => {
  const folded = (mid, end) => tail(file([
    user('u1', null, 'go', 0), said('a1', 'u1', mid, 1), toolUse('a2', 'a1', 't1', 2), toolResult('r1', 'a2', 't1', 3), ended('a3', 'r1', end, 4),
  ])).turns.find(x => x.role === 'assistant').steps[0].fold === true;
  const answer = 'The final answer. '.repeat(20);
  assert.strictEqual(folded('x'.repeat(200), answer), true);
  assert.strictEqual(folded('x'.repeat(400), answer), false);
  assert.strictEqual(folded('| a | b |\n|---|---|', answer), false);
  assert.strictEqual(folded('x'.repeat(200), 'Done.'), false);
  assert.strictEqual(folded('looking', 'Done.'), true);
});
