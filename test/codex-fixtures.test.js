'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, 'fixtures', 'codex');
const FLOWS = ['additional-context', 'developer-instructions', 'handshake', 'hook-stdin', 'hooks-ask-deny', 'hooks-block', 'thread-resume', 'turn-approval', 'turn-exec', 'turn-full-access-approval', 'turn-interrupt', 'turn-text'];
const read = name => fs.readFileSync(path.join(ROOT, name + '.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const recv = name => read(name).filter(f => f.dir === 'recv').map(f => f.msg);

test('every codex fixture is JSONL of send, recv or hook-stdin frames', () => {
  assert.deepStrictEqual(fs.readdirSync(ROOT).sort(), FLOWS.map(f => f + '.jsonl'));
  for (const name of FLOWS) {
    const frames = read(name);
    assert.ok(frames.length > 0, name);
    for (const f of frames) {
      assert.ok(['send', 'recv', 'hook-stdin'].includes(f.dir), name);
      assert.ok(f.msg && typeof f.msg === 'object' && !Array.isArray(f.msg), name);
      assert.strictEqual(f.msg.jsonrpc, undefined, name);
    }
  }
});

test('every request the client sends gets one answer', () => {
  for (const name of FLOWS) {
    const frames = read(name);
    for (const f of frames.filter(f => f.dir === 'send' && f.msg.method && f.msg.id !== undefined)) {
      assert.strictEqual(frames.filter(r => r.dir === 'recv' && r.msg.id === f.msg.id && !r.msg.method && ('result' in r.msg || 'error' in r.msg)).length, 1, `${name} ${f.msg.method}`);
    }
  }
});

test('the flows hold the messages the contract maps', () => {
  const methods = name => recv(name).map(m => m.method).filter(Boolean);
  assert.match(recv('handshake').find(m => m.id === 1).result.userAgent, /^beast-dash\/0\.164\.\d+ /);
  assert.ok(methods('turn-text').includes('item/agentMessage/delta'));
  assert.ok(methods('turn-text').includes('thread/tokenUsage/updated'));
  assert.ok(recv('turn-exec').some(m => m.method === 'item/completed' && m.params.item.type === 'commandExecution'));
  for (const name of ['turn-approval', 'turn-full-access-approval']) assert.ok(recv(name).some(m => m.method === 'item/commandExecution/requestApproval' && m.id !== undefined), name);
  assert.strictEqual(recv('turn-interrupt').find(m => m.method === 'turn/completed').params.turn.status, 'interrupted');
  for (const m of read('hook-stdin').map(f => f.msg)) {
    assert.deepStrictEqual([m.hook_event_name, m.tool_name, typeof m.tool_input.command], ['PreToolUse', 'Bash', 'string']);
  }
});

test('the fixtures carry no home path, address or account id', () => {
  for (const name of FLOWS) {
    const text = fs.readFileSync(path.join(ROOT, name + '.jsonl'), 'utf8');
    assert.doesNotMatch(text, /\/home\/|\/Users\//, name);
    assert.doesNotMatch(text.replace(/user@example\.com/g, ''), /[\w.+-]+@[\w-]+\.[\w.]+/, name);
    assert.doesNotMatch(text, /"(chatgptAccountId|accountId|installationId|userId|orgId)":"(?!<)/, name);
  }
});
