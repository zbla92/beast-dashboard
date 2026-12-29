#!/usr/bin/env node
'use strict';
const fs = require('fs');

const LOG = process.env.FAKE_CODEX_LOG;
const MARK = LOG + '.crashed';
const THREAD = '01a289eb-90f4-7811-b584-018d03bf3cdc';
const MODELS = [
  { id: 'm-a', hidden: false, defaultReasoningEffort: 'high', supportedReasoningEfforts: ['low', 'high', 'xhigh'].map(reasoningEffort => ({ reasoningEffort })) },
  { id: 'm-b', hidden: false, defaultReasoningEffort: 'medium', supportedReasoningEfforts: ['low', 'medium'].map(reasoningEffort => ({ reasoningEffort })) },
];
const failStartAfter = process.env.FAKE_CODEX_FAIL_START_AFTER === undefined ? Infinity : +process.env.FAKE_CODEX_FAIL_START_AFTER;
const restarted = fs.existsSync(MARK);
const terminals = [];
let threadId = THREAD, turn = 0, starts = 0, buf = '', late = null;

const send = o => process.stdout.write(JSON.stringify(o) + '\n');
const notify = (method, params) => send({ method, params: { threadId, ...params } });
const runSubagent = (id, rootTurnId) => {
  terminals.push({ threadId: id, itemId: id + '-i', processId: id + '-p', command: 'sleep 60', cwd: '/' });
  notify('turn/started', { threadId: id, turn: { id: id + '-t', rootTurnId, status: 'inProgress' } });
  notify('item/started', { threadId: id, item: { type: 'commandExecution', id: id + '-i', command: 'sleep 60', status: 'inProgress' } });
};
const finish = (status, text) => {
  if (text) notify('item/agentMessage/delta', { turnId: 't' + turn, itemId: 'a' + turn, delta: text });
  notify('turn/completed', { turn: { id: 't' + turn, status, durationMs: 1, error: null } });
};

function onTurn(m) {
  const text = m.params.input[0].text;
  if (text === 'crash' && !restarted) { fs.writeFileSync(MARK, ''); process.exit(1); }
  turn++;
  const started = () => notify('turn/started', { turn: { id: 't' + turn, status: 'inProgress' } });
  if (text === 'slow') return setTimeout(() => { send({ id: m.id, result: { turn: { id: 't' + turn } } }); started(); }, 300);
  send({ id: m.id, result: { turn: { id: 't' + turn } } });
  started();
  if (text === 'ask now' || text === 'ask later' || text === 'ask and fail') {
    notify('item/completed', { item: { type: 'agentMessage', id: 'a' + turn, delivery: 'async', text: 'Which?\n- A\n- B\nWhy?',
      questions: [{ title: 'Which?', options: ['A', 'B'] }, { title: 'Why?', options: null }] } });
    return text === 'ask now' ? undefined : finish(text === 'ask later' ? 'completed' : 'failed');
  }
  if (text === 'hang') return;
  if (text === 'spawn') { runSubagent('sub-done', 't' + turn); notify('turn/completed', { threadId: 'sub-done', turn: { id: 'sub-done-t', status: 'completed' } }); runSubagent('sub-a', 't' + turn); return notify('item/agentMessage/delta', { turnId: 't' + turn, itemId: 'a' + turn, delta: 'spawned' }); }
  if (text === 'run' || text === 'run in background') {
    terminals.push({ threadId, itemId: 'i' + turn, processId: 'p' + turn, command: 'sleep 60', cwd: '/' });
    notify('item/started', { item: { type: 'commandExecution', id: 'i' + turn, command: 'sleep 60', status: 'inProgress' } });
    return text === 'run' ? undefined : finish('completed', 'started');
  }
  if (text === 'bad-usage') notify('thread/tokenUsage/updated', { turnId: 't' + turn, tokenUsage: null });
  if (text === 'subagent edit' || text === 'unknown edit') {
    if (text === 'subagent edit') notify('item/started', { threadId: 'sub-thread', item: { type: 'fileChange', id: 'f' + turn, status: 'inProgress', changes: [{ path: '/w/a.js', kind: { type: 'update' }, diff: '-1\n+2' }] } });
    return send({ id: 100, method: 'item/fileChange/requestApproval', params: { threadId: 'sub-thread', turnId: 'sub-t', itemId: 'f' + turn } });
  }
  if (text === 'network') return send({ id: 100, method: 'item/commandExecution/requestApproval', params: { kind: 'command', threadId, turnId: 't' + turn, itemId: 'i' + turn, command: null, commandActions: null, reason: 'to install', networkApprovalContext: { host: 'example.com:8443', protocol: 'https' } } });
  if (text === 'stdin') return send({ id: 100, method: 'item/commandExecution/requestApproval', params: { kind: 'writeStdin', threadId, turnId: 't' + turn, itemId: 'i' + turn, command: 'cat', commandActions: [] } });
  const [, who, command] =/^(approve|subagent|late):([\s\S]*)$/.exec(text) || [];
  if (who === 'approve' || who === 'late') notify('item/started', { item: { type: 'commandExecution', id: 'i' + turn, command, status: 'inProgress' } });
  const approval = { id: 100, method: 'item/commandExecution/requestApproval', params: { kind: 'command', threadId: who === 'subagent' ? 'sub-thread' : threadId, turnId: 't' + turn, itemId: 'i' + turn, command, commandActions: [] } };
  if (who === 'late') { late = approval; return; }
  if (who) return send(approval);
  finish('completed', 'ok');
}

function onMessage(m) {
  if (m.id === 100 && !m.method) {
    notify('item/completed', { item: { type: 'commandExecution', id: 'i' + turn, status: m.result.decision === 'accept' ? 'completed' : 'declined', exitCode: null, aggregatedOutput: null } });
    return finish('completed', 'done');
  }
  switch (m.method) {
    case 'turn/steer':
      if (m.params.input[0].text.includes('Silent')) return;
      if (m.params.input[0].text.includes('Refused')) return send({ id: m.id, error: { code: -32600, message: 'no active turn to steer' } });
      return send({ id: m.id, result: { turnId: m.params.expectedTurnId } });
    case 'initialize': return setTimeout(() => send({ id: m.id, result: { userAgent: 'beast-dash/0.164.0 (fake)' } }), +process.env.FAKE_CODEX_INIT_DELAY_MS || 0);
    case 'thread/start':
      if (starts++ >= failStartAfter || process.env.FAKE_CODEX_FAIL_START) return send({ id: m.id, error: { code: -32000, message: 'thread/start refused' } });
      threadId = THREAD + (starts > 1 ? starts : '');
      return send({ id: m.id, result: { thread: { id: threadId }, model: m.params.model || 'm-a', reasoningEffort: (m.params.config || {}).model_reasoning_effort || 'high' } });
    case 'thread/resume':
      threadId = m.params.threadId;
      return send({ id: m.id, result: { thread: { id: threadId }, model: m.params.model || 'm-a', reasoningEffort: (m.params.config || {}).model_reasoning_effort || 'high' } });
    case 'config/read': return send({ id: m.id, result: { config: { projects: m.params.cwd ? {} : JSON.parse(process.env.FAKE_CODEX_PROJECTS || '{}') } } });
    case 'model/list': return send({ id: m.id, result: { data: MODELS } });
    case 'turn/start': return onTurn(m);
    case 'thread/backgroundTerminals/list': return send({ id: m.id, result: { data: terminals.filter(c => c.threadId === m.params.threadId), nextCursor: null } });
    case 'thread/backgroundTerminals/terminate': return send({ id: m.id, result: { terminated: true } });
    case 'turn/interrupt':
      if (late) send(late);
      send({ id: m.id, result: {} });
      if (m.params.threadId !== threadId) return notify('turn/completed', { threadId: m.params.threadId, turn: { id: m.params.turnId, status: 'interrupted' } });
      finish('interrupted');
      if (terminals.some(c => c.threadId === 'sub-a')) runSubagent('sub-late', m.params.turnId);
  }
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line) continue;
    if (LOG) fs.appendFileSync(LOG, line + '\n');
    onMessage(JSON.parse(line));
  }
});
process.stdin.on('end', () => process.exit(0));
