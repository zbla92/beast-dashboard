'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-subcalls-'));
for (const part of ['lib', 'public/shared-chat.js']) fs.cpSync(path.join(__dirname, '..', part), path.join(tmp, part), { recursive: true });
fs.mkdirSync(path.join(tmp, 'state'));
process.env.HOME = path.join(tmp, 'home');
const proj = path.join(tmp, 'home', '.claude', 'projects', 'proj');
const usage = require(path.join(tmp, 'lib', 'usage.js'));
const subagents = require(path.join(tmp, 'lib', 'subagents.js'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const HOUR = 3600e3;
const now = Date.now();
const agent = (session, id, at, meta, { prompt = 'Count the rows', answer = '42 rows' } = {}) => {
  const dir = path.join(proj, session, 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, `agent-${id}.jsonl`);
  const lines = [
    { type: 'user', timestamp: new Date(at).toISOString(), message: { content: prompt } },
    { type: 'assistant', requestId: 'r-' + id, timestamp: new Date(at + 1000).toISOString(), message: { model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: answer }], usage: { input_tokens: 10, output_tokens: 5 } } },
  ];
  fs.writeFileSync(fp, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  fs.writeFileSync(fp.replace(/\.jsonl$/, '.meta.json'), JSON.stringify(meta));
};

test('callsOf lists the runs of one agent type over all chats, newest first, with their state', async () => {
  agent('sess-1', 'aaa', now - 3 * HOUR, { agentType: 'db-guide', description: 'Rows in orders', finished: true });
  agent('sess-2', 'bbb', now - 2 * HOUR, { agentType: 'db-guide', description: 'Cut off half way' });
  agent('sess-2', 'ccc', now - 60e3, { agentType: 'db-guide', description: 'Still on it' });
  agent('sess-2', 'ddd', now - HOUR, { agentType: 'Explore', description: 'Someone else' });
  await usage.scan();
  for (let i = 0; i < 50 && !usage.history().ready; i++) await new Promise(r => setTimeout(r, 20));
  const calls = subagents.callsOf('db-guide');
  assert.deepStrictEqual(calls.map(c => [c.agentId, c.sessionId, c.description, c.state]), [
    ['ccc', 'sess-2', 'Still on it', 'working'],
    ['bbb', 'sess-2', 'Cut off half way', 'stopped'],
    ['aaa', 'sess-1', 'Rows in orders', 'done'],
  ]);
  assert.strictEqual(calls[0].endedAt, null);
  assert.ok(calls[2].endedAt > calls[2].startedAt - 1);
  assert.deepStrictEqual(subagents.callsOf('nobody'), []);
});

test('callDetail gives the question and the answer, only for a run of that agent type', async () => {
  const d = subagents.callDetail('db-guide', 'aaa');
  assert.strictEqual(d.prompt, 'Count the rows');
  assert.strictEqual(d.result, '42 rows');
  assert.deepStrictEqual(subagents.callDetail('db-guide', 'ddd'), { error: 'no such agent' });
  assert.deepStrictEqual(subagents.callDetail('db-guide', '../aaa'), { error: 'no such agent' });
});
