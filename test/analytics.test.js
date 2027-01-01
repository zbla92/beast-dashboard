'use strict';
process.env.TZ = 'UTC';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const A = require('../lib/analytics');
const { costOf } = require('../lib/usage');

const ROOT = path.join(__dirname, 'fixtures', 'analytics');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const readRows = file => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const expected = readJson(path.join(ROOT, 'expected.json'));
const NOW = Date.parse(expected.now);
const HOME = path.join(ROOT, expected.config.home);
const STORE = path.join(ROOT, expected.config.state);
const ACCOUNTS = Object.keys(expected.config.accounts);
const MIN = 60e3;
const HOUR = 3600e3;
const DAY = 86400e3;

const dirs = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort() : []);
const access = (file, mode) => {
  try {
    fs.accessSync(file, mode);
    return true;
  } catch {
    return false;
  }
};

const scanFixture = () => {
  const cache = A.emptyCache();
  for (const account of ACCOUNTS) {
    const projects = path.join(ROOT, expected.config.accounts[account], 'projects');
    for (const project of dirs(projects)) {
      const dir = path.join(projects, project);
      for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.jsonl')).sort()) {
        const sessionId = name.slice(0, -6);
        const file = A.newFile(account, sessionId);
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) if (line) A.readLine(cache, file, line);
        cache.files[path.join(dir, name)] = file;
        const subagents = path.join(dir, sessionId, 'subagents');
        const metas = fs.existsSync(subagents) ? fs.readdirSync(subagents).filter(n => n.endsWith('.meta.json')) : [];
        for (const meta of metas) {
          const first = JSON.parse(fs.readFileSync(path.join(subagents, meta.replace('.meta.json', '.jsonl')), 'utf8').split('\n')[0]);
          A.addAgent(cache, path.join(subagents, meta), account, readJson(path.join(subagents, meta)), Date.parse(first.timestamp));
        }
      }
    }
  }
  A.prune(cache, NOW);
  return { ...cache, backfilled: true, subs: readJson(path.join(STORE, 'analytics.json')).subs };
};

const findPlans = (root, dir = root) => dirs(dir).flatMap(name => {
  const sub = path.join(dir, name);
  const events = path.join(sub, 'events.jsonl');
  const here = fs.existsSync(events) ? [{ id: path.relative(root, sub), topic: name, events: readRows(events) }] : [];
  return [...here, ...findPlans(root, sub)];
});

const findBots = root => Object.fromEntries(dirs(root).flatMap(bot => {
  const runs = path.join(root, bot, '.bd', 'runs');
  return fs.existsSync(runs) ? [[bot, fs.readdirSync(runs).filter(n => n.endsWith('.json')).map(n => readJson(path.join(runs, n)))]] : [];
}));

const fixtureInput = () => ({
  now: NOW,
  accounts: ACCOUNTS,
  cache: scanFixture(),
  history: readJson(path.join(STORE, 'usage-history.json')),
  plans: findPlans(path.join(ROOT, expected.config.plansRoot)),
  sessionLog: readRows(path.join(STORE, 'session-log.jsonl')),
  limitsLog: readRows(path.join(STORE, 'limits-log.jsonl')),
  limits: readJson(path.join(STORE, 'limits.json')),
  chats: readJson(path.join(STORE, 'claude-sessions.json')),
  problems: readJson(path.join(STORE, 'problems.json')),
  bots: findBots(path.join(ROOT, expected.config.specialistsRoot)),
  settings: Object.fromEntries(ACCOUNTS.map(a => [a, readJson(path.join(ROOT, expected.config.accounts[a], 'settings.json'))])),
  home: HOME,
  access,
});

const fixture = fixtureInput();
const result = A.overview(fixture);

const line = o => JSON.stringify({ timestamp: '2026-12-16T09:00:00.000Z', ...o });
const at = (iso, o) => line({ ...o, timestamp: iso });
const usage = (cw, extra = {}) => ({ input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: cw, ...extra });
const request = (id, cw, extra = {}) => ({ type: 'assistant', requestId: id, message: { id: `m-${id}`, model: 'claude-opus-5-5', usage: usage(cw), content: [] }, ...extra });
const toolResult = (content, extra = {}) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content }] }, ...extra });
const userText = (text, extra = {}) => ({ type: 'user', message: { content: text }, ...extra });
const readAll = (lines, account = 'main', sessionId = 's1') => {
  const cache = A.emptyCache();
  const file = A.newFile(account, sessionId);
  const events = lines.map(l => A.readLine(cache, file, l));
  return { cache, file, events, day: cache.days['2026-12-16'] && cache.days['2026-12-16'][account], session: cache.sessions[sessionId] };
};
const kinds = events => events.flat().map(e => e.kind);

const emptyInput = (extra = {}) => ({
  now: NOW,
  accounts: ['main', 'work'],
  cache: { ...A.emptyCache(), backfilled: true },
  history: { days: {} },
  plans: [],
  sessionLog: [],
  limitsLog: [],
  limits: { accounts: { main: { fetchedAt: NOW, error: null }, work: { fetchedAt: NOW, error: null } } },
  chats: {},
  problems: [],
  bots: {},
  settings: { main: {}, work: {} },
  home: HOME,
  access: () => true,
  ...extra,
});
const alarmsOf = (extra, id) => A.overview(emptyInput(extra)).alarms.filter(a => a.id === id);
const withSessions = sessions => {
  const cache = { ...A.emptyCache(), backfilled: true };
  for (const [id, s] of Object.entries(sessions)) cache.sessions[id] = { account: 'main', cwd: null, first: null, last: null, startTokens: null, autoCompacts: 0, recentBlocks: [], recentErrors: [], ...s };
  return cache;
};

test('fixture: every KPI matches expected.json', () => {
  assert.strictEqual(result.ready, true);
  assert.deepStrictEqual(result.window, { days: 7, from: expected.window.from, to: expected.window.to });
  assert.deepStrictEqual(result.kpis, expected.kpis);
});

test('fixture: alarms match expected.json', () => {
  assert.deepStrictEqual(result.alarms, expected.alarms);
});

test('fixture: subagent transcripts are not counted and the cache keeps the contract shape', () => {
  const s = fixture.cache.sessions['a1000001-0000-4000-8000-000000000001'];
  assert.strictEqual(s.blocks, 3);
  assert.strictEqual(s.autoCompacts, 3);
  assert.strictEqual(s.cwd, '/home/user/work/demo');
  assert.deepStrictEqual(s.recentBlocks.map(b => b[1]), ['write-guard', 'write-guard', 'write-guard']);
  assert.ok(!Object.keys(fixture.cache.sessions).some(id => id.startsWith('agent-')));
  const metas = Object.entries(fixture.cache.files).filter(([fp]) => fp.endsWith('.meta.json'));
  assert.strictEqual(metas.length, 6);
  assert.ok(metas.every(([, v]) => v.counted === true && Object.keys(v).length === 1));
  assert.deepStrictEqual(Object.keys(fixture.cache.days['2026-12-16'].main).sort(), [
    'agents', 'autoCompacts', 'blocks', 'coldCw', 'coldUsd', 'colds', 'cw', 'guards', 'interrupts', 'prompts', 'rejections', 'sessions', 'toolUses',
  ]);
  assert.strictEqual(result.since, Object.keys(fixture.cache.days).sort()[0]);
});

test('prefilter: lines without a wanted type are not parsed, broken and sidechain lines are skipped', () => {
  const { cache, events } = readAll([
    '{"type":"mode","mode":"bypass"',
    line({ type: 'api-request-blob', body: '"type": "user"' }),
    '{"type":"user","message":',
    line({ ...userText('hello'), turnOrigin: 'human', isSidechain: true }),
    JSON.stringify({ type: 'user', message: { content: 'no time' }, turnOrigin: 'human' }),
  ]);
  assert.deepStrictEqual(events, [[], [], [], [], []]);
  assert.deepStrictEqual(cache.days, {});
});

test('requests: a repeated requestId counts once, every tool_use block counts', () => {
  const tool = { type: 'tool_use', id: 'x', name: 'Bash', input: {} };
  const { day, session } = readAll([
    line({ ...request('r1', 5000), message: { ...request('r1', 5000).message, content: [tool, tool] } }),
    line({ ...request('r1', 5000), message: { ...request('r1', 5000).message, content: [tool] } }),
    line({ type: 'assistant', message: { id: 'm2', model: 'claude-opus-5-5', usage: usage(3000), content: [] } }),
    line({ type: 'assistant', message: { id: 'm2', model: 'claude-opus-5-5', usage: usage(3000), content: [] } }),
  ]);
  assert.strictEqual(day.toolUses, 3);
  assert.strictEqual(day.cw, 8000);
  assert.strictEqual(session.toolUses, 3);
  assert.strictEqual(session.startTokens, 10 + 1000 + 5000);
});

test('requests: synthetic and all-zero usage did not reach the API but still move the dedupe key', () => {
  const { file, events, session } = readAll([
    line({ type: 'assistant', requestId: 'r1', message: { model: '<synthetic>', usage: usage(25000), content: [] } }),
    line({ type: 'assistant', requestId: 'r2', message: { model: 'claude-opus-5-5', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, content: [] } }),
  ]);
  assert.deepStrictEqual(kinds(events), []);
  assert.strictEqual(file.lastReq, 'r2');
  assert.strictEqual(file.lastReqTs, null);
  assert.strictEqual(session.first, null);
});

test('cold resume: 60 min gap and 20000 cache-write tokens, never on the first request', () => {
  const split = { ephemeral_5m_input_tokens: 5000, ephemeral_1h_input_tokens: 20000 };
  const { day, session, events } = readAll([
    at('2026-12-16T01:00:00.000Z', request('r1', 30000)),
    at('2026-12-16T02:00:00.000Z', { ...request('r2', 25000), message: { ...request('r2', 25000).message, usage: usage(25000, { cache_creation: split }) } }),
    at('2026-12-16T02:59:00.000Z', request('r3', 30000)),
    at('2026-12-16T04:59:00.000Z', request('r4', 19999)),
    at('2026-12-16T06:00:00.000Z', request('r5', 20000)),
  ]);
  assert.deepStrictEqual(events.flat().map(e => e.cold), [false, true, false, false, true]);
  assert.strictEqual(day.colds, 2);
  assert.strictEqual(day.coldCw, 45000);
  assert.strictEqual(session.coldCw, 45000);
  const want = costOf({ cache_creation_input_tokens: 25000, cache_creation: split }, 'claude-opus-5-5') + costOf({ cache_creation_input_tokens: 20000 }, 'claude-opus-5-5');
  assert.ok(Math.abs(day.coldUsd - want) < 1e-9);
  assert.strictEqual(session.first, Date.parse('2026-12-16T01:00:00.000Z'));
  assert.strictEqual(session.last, Date.parse('2026-12-16T06:00:00.000Z'));
});

test('guard blocks: string or text-block content, guard name from the last command token', () => {
  const { day, session, events } = readAll([
    line(toolResult('PreToolUse:Bash hook error: ["/home/user/hooks/write-guard.sh"]: no')),
    line(toolResult([{ type: 'text', text: 'PreToolUse:Bash hook error: [bash "/home/user/hooks/push-guard.sh"]: no' }])),
    line(toolResult('PreToolUse:Bash hook error: []: no')),
    line(toolResult("PreToolUse:Monitor hook error: ['~/hooks/x.guard.py']: no")),
    line(toolResult('<tool_use_error>Blocked: PreToolUse:Bash hook error: [a]</tool_use_error>')),
    line({ type: 'user', message: { content: [{ type: 'tool_result', is_error: false, content: 'PreToolUse:Bash hook error: [a]' }] } }),
  ]);
  assert.deepStrictEqual(events.flat().map(e => e.guard), ['write-guard', 'push-guard', 'unknown', 'x.guard']);
  assert.strictEqual(day.blocks, 4);
  assert.deepStrictEqual(day.guards, { 'write-guard': 1, 'push-guard': 1, unknown: 1, 'x.guard': 1 });
  assert.strictEqual(session.recentBlocks.length, 4);
  assert.strictEqual(day.prompts, 0);
});

test('interrupts: the one right after a user rejection is not counted again', () => {
  const rejected = { type: 'user', toolDenialKind: 'user-rejected', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'rejected' }] } };
  const { day, file } = readAll([
    line(rejected),
    line(userText([{ type: 'text', text: '[Request interrupted by user for tool use]' }])),
    line(userText('[Request interrupted by user]')),
    line(rejected),
    line({ ...userText('go on'), turnOrigin: 'human' }),
    line(userText('[Request interrupted by user]')),
    line(rejected),
  ]);
  assert.strictEqual(day.rejections, 3);
  assert.strictEqual(day.interrupts, 2);
  assert.strictEqual(day.prompts, 1);
  assert.strictEqual(file.rejected, true);
});

test('prompts: human and sdk turns only', () => {
  const { day } = readAll([
    line({ ...userText('a'), turnOrigin: 'human' }),
    line({ ...userText('b'), turnOrigin: 'sdk' }),
    line({ ...userText('c'), turnOrigin: 'human', isMeta: true }),
    line({ ...userText('d'), turnOrigin: 'human', isCompactSummary: true }),
    line({ ...userText('e'), turnOrigin: 'task_notification' }),
    line(userText('<command-name>/clear</command-name>')),
  ]);
  assert.strictEqual(day.prompts, 2);
});

test('system lines: auto compacts join the day sessions, manual compacts are ignored, api errors are kept', () => {
  const { day, session } = readAll([
    line({ type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto' } }),
    line({ type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'manual' } }),
    line({ type: 'system', subtype: 'api_error' }),
  ]);
  assert.strictEqual(day.autoCompacts, 1);
  assert.deepStrictEqual(day.sessions, { s1: 1 });
  assert.strictEqual(session.autoCompacts, 1);
  assert.deepStrictEqual(session.recentErrors, [Date.parse('2026-12-16T09:00:00.000Z')]);
});

test('a request puts its session in the day bucket with zero compacts', () => {
  const { day } = readAll([line(request('r1', 100))]);
  assert.deepStrictEqual(day.sessions, { s1: 0 });
});

test('addAgent counts by type and family, a meta without model is only marked', () => {
  const cache = A.emptyCache();
  A.addAgent(cache, '/p/s1/subagents/agent-1.meta.json', 'main', { agentType: 'web-fetch', model: 'claude-sonnet-5-5' }, NOW);
  A.addAgent(cache, '/p/s1/subagents/agent-2.meta.json', 'main', { agentType: 'web-fetch', model: 'sonnet' }, NOW);
  A.addAgent(cache, '/p/s1/subagents/agent-3.meta.json', 'main', { agentType: 'Explore' }, NOW);
  assert.deepStrictEqual(cache.days['2026-12-16'].main.agents, { 'web-fetch|sonnet': 2 });
  assert.deepStrictEqual(cache.files['/p/s1/subagents/agent-3.meta.json'], { counted: true });
});

test('setSubs keeps the higher total and subtracts the shorter range for backfill', () => {
  const cache = A.emptyCache();
  const models = (day, main, sub, agents) => ({ days: [{ day, main, sub }], agents });
  A.setSubs(cache, models('2026-12-16', 10, 5, [{ type: 'Explore', family: 'opus', cost: 3 }, { type: 'reviewer', family: 'opus', cost: 9 }, { type: 'x', family: 'sonnet', cost: 2 }]));
  assert.deepStrictEqual(cache.subs['2026-12-16'], { opusSubUsd: 3, subUsd: 5, totalUsd: 15 });
  A.setSubs(cache, models('2026-12-16', 8, 5, []));
  assert.strictEqual(cache.subs['2026-12-16'].totalUsd, 15);
  A.setSubs(cache, models('2026-12-15', 4, 4, [{ type: 'Explore', family: 'opus', cost: 7 }]), models('2026-12-16', 10, 5, [{ type: 'Explore', family: 'opus', cost: 3 }]));
  assert.deepStrictEqual(cache.subs['2026-12-15'], { opusSubUsd: 4, subUsd: 4, totalUsd: 8 });
});

test('prune drops old days, old sessions with their files, and trims recent lists', () => {
  const cache = A.emptyCache();
  cache.days['2026-09-23'] = {};
  cache.days['2026-09-24'] = {};
  cache.subs['2026-09-23'] = {};
  cache.sessions.old = { last: NOW - 29 * DAY, recentBlocks: [], recentErrors: [] };
  cache.sessions.live = { last: NOW, recentBlocks: [[NOW - 49 * HOUR, 'g'], [NOW - HOUR, 'g']], recentErrors: [NOW - 49 * HOUR, NOW] };
  cache.files['/p/old.jsonl'] = A.newFile('main', 'old');
  cache.files['/p/old/subagents/agent-1.meta.json'] = { counted: true };
  cache.files['/p/live.jsonl'] = A.newFile('main', 'live');
  A.prune(cache, NOW);
  assert.deepStrictEqual(Object.keys(cache.days), ['2026-09-24']);
  assert.deepStrictEqual(cache.subs, {});
  assert.deepStrictEqual(Object.keys(cache.sessions), ['live']);
  assert.deepStrictEqual(Object.keys(cache.files), ['/p/live.jsonl']);
  assert.deepStrictEqual(cache.sessions.live.recentBlocks, [[NOW - HOUR, 'g']]);
  assert.deepStrictEqual(cache.sessions.live.recentErrors, [NOW]);
});

test('replay: finish, repeat, undo, fail and gate-less done follow the event table', () => {
  const ev = (type, task, extra = {}) => ({ ts: '2026-12-16T08:00:00.000Z', type, task, gate: { ok: true, text: 'ok' }, ...extra });
  const tasks = A.replay([{ id: 'r/p', topic: 'p', events: [
    ev('start', 'T1'), ev('undo', 'T1'), ev('done', 'T1'), ev('done', 'T1', { gate: undefined }), ev('undo', 'T1'),
    ev('fail', 'T2', { gate: { ok: false, text: 'red' } }), ev('done', 'T2'), ev('fail', 'T2'),
    { ts: '2026-12-16T08:00:00.000Z', type: 'reopen' },
  ] }]);
  assert.deepStrictEqual(tasks.map(t => t.kind), ['finished', 'ungated', 'undone', 'reverted', 'failed', 'finished', 'failed', 'reverted']);
  assert.ok(tasks.every(t => t.plan === 'r/p' && t.topic === 'p' && t.day === '2026-12-16'));
});

test('not ready: overview and drill-down answer with empty lists', () => {
  const input = emptyInput({ cache: A.emptyCache(), progress: { done: 3, total: 9 } });
  assert.deepStrictEqual(A.overview(input), {
    ready: false, generatedAt: NOW, since: null, window: { days: 7, from: '2026-12-10', to: '2026-12-16' }, kpis: [], alarms: [], progress: { done: 3, total: 9 },
  });
  assert.deepStrictEqual(A.drill(input, 'K4', '7'), { id: 'K4', ready: false, days: 7, daily: [], top: [] });
});

test('drill-down: unknown id, days default and clamp', () => {
  assert.strictEqual(A.drill(fixture, 'K9', 28), null);
  assert.strictEqual(A.drill(fixture, 'K1').days, 28);
  assert.strictEqual(A.drill(fixture, 'K1', 'abc').days, 28);
  assert.strictEqual(A.drill(fixture, 'K1', '0').days, 1);
  assert.strictEqual(A.drill(fixture, 'K1', 500).daily.length, 84);
  assert.strictEqual(A.drill(fixture, 'K1', '3.7').days, 3);
});

test('drill-down K4: daily per account and guard rows before session rows', () => {
  const out = A.drill(fixture, 'K4', 7);
  assert.deepStrictEqual(out.daily.at(-1), { day: '2026-12-16', value: 33.3, byAccount: { main: 33.3, work: null } });
  assert.deepStrictEqual(out.top, [
    { kind: 'guard', id: 'write-guard', label: 'write-guard', value: 3, account: null },
    { kind: 'guard', id: 'push-guard', label: 'push-guard', value: 1, account: null },
    { kind: 'session', id: 'a1000001-0000-4000-8000-000000000001', label: 'claude-demo', value: 3, account: 'main' },
    { kind: 'session', id: 'b2000001-0000-4000-8000-000000000001', label: 'claude-api', value: 1, account: 'work' },
  ]);
  assert.deepStrictEqual(A.drill(fixture, 'K4', 14).top[0], { kind: 'guard', id: 'write-guard', label: 'write-guard', value: 4, account: null });
});

test('drill-down K1, K2, K7, K8 rows', () => {
  const k1 = A.drill(fixture, 'K1', 7);
  assert.ok(k1.top.every(r => r.kind === 'plan' && r.account === null));
  assert.strictEqual(k1.top.reduce((t, r) => t + r.value, 0), 7);
  assert.deepStrictEqual(A.drill(fixture, 'K2', 7).top.map(r => r.value), [2]);
  const k7 = A.drill({ ...fixture, agents: [
    { type: 'Explore', family: 'opus', cost: 1.234 }, { type: 'reviewer', family: 'opus', cost: 9 }, { type: 'web-fetch', family: 'sonnet', cost: 5 },
  ] }, 'K7', 7);
  assert.deepStrictEqual(k7.top, [{ kind: 'agent', id: 'Explore', label: 'Explore', value: 1.23, account: null }]);
  assert.deepStrictEqual(k7.daily.find(d => d.day === '2026-12-15'), { day: '2026-12-15', value: 12.5, byAccount: {} });
  const k8 = A.drill(fixture, 'K8', 7);
  assert.deepStrictEqual(k8.top.map(r => [r.id, r.value, r.account]), [['claude-demo@1797152400000', 1.5, 'main'], ['claude-api@1797260400000', 0.5, 'work']]);
  assert.strictEqual(k8.daily.find(d => d.day === '2026-12-11').value, null);
  assert.strictEqual(k8.daily.find(d => d.day === '2026-12-13').value, 1);
});

test('drill-down session label falls back to the session log, then the cwd folder', () => {
  const cache = withSessions({ s1: { last: NOW, interrupts: 2, rejections: 0, cwd: '/home/user/work/site' }, s2: { last: NOW, interrupts: 1, rejections: 0 } });
  const out = A.drill(emptyInput({ cache, sessionLog: [{ at: NOW, tmux: 'claude-x', sessionId: 's2', from: null, to: 'idle' }] }), 'K3', 7);
  assert.deepStrictEqual(out.top.map(r => r.label), ['site', 'claude-x']);
});

test('statuses: thresholds are inclusive, K1 needs a baseline, K8 turns bad over the hour limit', () => {
  const k = (input, id) => A.overview(input).kpis.find(x => x.id === id);
  const cache = { ...A.emptyCache(), backfilled: true, days: { '2026-12-16': { main: { prompts: 100, interrupts: 3, rejections: 0, toolUses: 0, blocks: 0, guards: {}, autoCompacts: 0, cw: 0, coldCw: 0, coldUsd: 0, colds: 0, sessions: {}, agents: {} } } } };
  assert.strictEqual(k(emptyInput({ cache }), 'K3').status, 'good');
  cache.days['2026-12-16'].main.interrupts = 4;
  assert.strictEqual(k(emptyInput({ cache }), 'K3').status, 'watch');
  assert.strictEqual(k(emptyInput(), 'K3').status, 'nodata');
  const plan = { id: 'r/p', topic: 'p', events: [{ ts: '2026-12-16T08:00:00.000Z', type: 'done', task: 'T1', gate: { ok: true, text: 'ok' } }] };
  const k1 = k(emptyInput({ plans: [plan], history: { days: { '2026-12-16': { main: 5 } } } }), 'K1');
  assert.deepStrictEqual([k1.value, k1.baseline, k1.status], [5, null, 'nodata']);
  const log = [{ at: NOW - 20 * DAY, tmux: 'claude-a', account: 'main', from: null, to: 'idle' }, { at: NOW - 3 * HOUR, tmux: 'claude-a', account: 'main', from: 'working', to: 'limit' }];
  const k8 = k(emptyInput({ sessionLog: log }), 'K8');
  assert.deepStrictEqual([k8.value, k8.parts.hours, k8.status, k8.series.at(-1)], [1, 3, 'bad', 1]);
  const short = k(emptyInput({ sessionLog: [log[0], { ...log[1], at: NOW - HOUR }] }), 'K8');
  assert.deepStrictEqual([short.status, short.prev], ['watch', 0]);
});

test('K8: a stall ends at the reset of the account window, or runs on when none is known', () => {
  const stall = [{ at: NOW - 20 * DAY, tmux: 'claude-a', account: 'main', from: null, to: 'idle' }, { at: NOW - 10 * HOUR, tmux: 'claude-a', account: 'main', from: 'working', to: 'limit' }];
  const hours = limitsLog => A.overview(emptyInput({ sessionLog: stall, limitsLog })).kpis.find(x => x.id === 'K8').parts.hours;
  const row = extra => ({ at: NOW - 11 * HOUR, account: 'main', s: 100, w: 40, sr: NOW - 8 * HOUR, wr: NOW + 3 * DAY, ...extra });
  assert.strictEqual(hours([]), 10);
  assert.strictEqual(hours([row()]), 2);
  assert.strictEqual(hours([row({ s: 50, w: 100, wr: NOW - 6 * HOUR })]), 4);
  assert.strictEqual(hours([row({ s: 50, w: 50, sr: NOW - 5 * HOUR })]), 5);
  assert.strictEqual(hours([row({ s: 50, sr: null, wr: null })]), 10);
  assert.strictEqual(hours([row({ account: 'work' }), row({ at: NOW - HOUR, sr: NOW - 2 * HOUR })]), 10);
});

test('A1 and A2: missing or not runnable hooks, keys every other account has', () => {
  const hooks = (event, command) => ({ hooks: { [event]: [{ hooks: [{ type: 'command', command }] }] } });
  const one = alarmsOf({ accounts: ['main'], settings: { main: hooks('Stop', '$HOME/hooks/push-guard.sh') }, access }, 'A1');
  assert.deepStrictEqual(one.map(a => a.text), ['Hook script missing on main: Stop → $HOME/hooks/push-guard.sh']);
  assert.deepStrictEqual(alarmsOf({ accounts: ['main'], settings: { main: hooks('Stop', 'bash "${HOME}/hooks/push-guard.sh"') }, access }, 'A1'), []);
  assert.deepStrictEqual(alarmsOf({ accounts: ['main'], settings: { main: hooks('Stop', 'node -e "1"') }, access: () => false }, 'A1'), []);
  assert.deepStrictEqual(alarmsOf({ accounts: ['main'], settings: { main: { env: { X: '1' } } } }, 'A2'), []);
  const three = alarmsOf({ accounts: ['a', 'b', 'c'], settings: { a: { env: { X: '1', Y: '1' } }, b: { env: { X: '1', Y: '1' } }, c: { env: { X: '1' } } } }, 'A2');
  assert.deepStrictEqual(three.map(a => a.text), ['c is missing env Y that the other accounts have']);
  const lone = alarmsOf({ accounts: ['a', 'b', 'c'], settings: { a: { env: { Z: '1' } }, b: {}, c: {} } }, 'A2');
  assert.deepStrictEqual(lone, []);
});

test('A3: three blocks in one session or ten in 24 h, older blocks do not count', () => {
  const blocks = n => Array.from({ length: n }, (_, i) => [NOW - HOUR - i * MIN, 'g']);
  assert.strictEqual(alarmsOf({ cache: withSessions({ s1: { recentBlocks: blocks(2) } }) }, 'A3').length, 0);
  assert.strictEqual(alarmsOf({ cache: withSessions({ s1: { recentBlocks: blocks(3) } }) }, 'A3').length, 1);
  const spread = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`s${i}`, { recentBlocks: blocks(2) }]));
  assert.strictEqual(alarmsOf({ cache: withSessions(spread) }, 'A3').length, 1);
  const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`s${i}`, { recentBlocks: blocks(1) }]));
  assert.strictEqual(alarmsOf({ cache: withSessions(nine) }, 'A3').length, 0);
  assert.strictEqual(alarmsOf({ cache: withSessions({ s1: { recentBlocks: [[NOW - 25 * HOUR, 'g'], ...blocks(2)] } }) }, 'A3').length, 0);
});

test('A4: two failures among recent runs, runs open past 30 min', () => {
  const run = (state, ago, extra = {}) => ({ state, startedAt: NOW - ago, endedAt: NOW - ago + MIN, ...extra });
  assert.deepStrictEqual(alarmsOf({ bots: { b: [run('error', HOUR), run('done', 2 * HOUR)] } }, 'A4'), []);
  assert.deepStrictEqual(alarmsOf({ bots: { b: [run('error', HOUR), run('error', 8 * DAY)] } }, 'A4'), []);
  const two = alarmsOf({ bots: { b: [run('error', HOUR), run('error', 2 * HOUR)] } }, 'A4');
  assert.deepStrictEqual(two.map(a => [a.text, a.count, a.since]), [['b: 2 of the last 2 runs failed', 2, NOW - 2 * HOUR]]);
  const eleven = [run('error', 11 * HOUR), ...Array.from({ length: 9 }, (_, i) => run('done', (i + 1) * HOUR)), run('error', 30 * MIN)];
  assert.deepStrictEqual(alarmsOf({ bots: { b: eleven } }, 'A4'), []);
  assert.deepStrictEqual(alarmsOf({ bots: { b: [run('working', 29 * MIN, { endedAt: null })] } }, 'A4'), []);
  assert.deepStrictEqual(alarmsOf({ bots: { b: [run('working', 2 * DAY, { endedAt: NOW - DAY })] } }, 'A4'), []);
  const open = alarmsOf({ bots: { b: [run('waiting', 31 * MIN, { endedAt: null })] } }, 'A4');
  assert.deepStrictEqual(open.map(a => a.text), ['b: a run has been open for 31 min']);
});

test('A5: same kind twice in 7 days for a bot, a site or a chat', () => {
  const p = (kind, ago, extra = {}) => ({ kind, at: NOW - ago, session: 'claude-a', ...extra });
  assert.deepStrictEqual(alarmsOf({ problems: [p('tool', HOUR), p('tool', 8 * DAY)] }, 'A5'), []);
  assert.deepStrictEqual(alarmsOf({ problems: [p('tool', HOUR), p('other', HOUR)] }, 'A5'), []);
  const site = alarmsOf({ problems: [p('missing-file', HOUR, { login: { site: 'example.com' } }), p('missing-file', 2 * HOUR, { login: { site: 'example.com' } })] }, 'A5');
  assert.deepStrictEqual(site.map(a => [a.text, a.ref]), [['Missing-file problem reported 2 times for example.com', { kind: 'site', id: 'example.com' }]]);
  assert.deepStrictEqual(alarmsOf({ problems: [p('tool', HOUR, { count: 3, earlier: [NOW - 2 * HOUR, NOW - 3 * HOUR] })] }, 'A5').map(a => a.text), ['Tool problem reported 3 times for claude-a']);
  assert.deepStrictEqual(alarmsOf({ problems: [p('tool', HOUR, { count: 2, earlier: [NOW - 8 * DAY] })] }, 'A5'), []);
});

test('A6 and A7: pace before reset, limits errors and staleness', () => {
  const weekly = (pct, resetIn) => ({ pct, resetsAt: NOW + resetIn });
  const limits = rec => ({ accounts: { main: { fetchedAt: NOW, error: null, ...rec }, work: { fetchedAt: NOW, error: null } } });
  assert.strictEqual(alarmsOf({ limits: limits({ weekly: weekly(90, 4 * DAY) }) }, 'A6').length, 1);
  assert.strictEqual(alarmsOf({ limits: limits({ weekly: weekly(99, 20 * HOUR) }) }, 'A6').length, 0);
  assert.strictEqual(alarmsOf({ limits: limits({ weekly: weekly(10, 4 * DAY) }) }, 'A6').length, 0);
  assert.deepStrictEqual(alarmsOf({ limits: limits({ error: 'HTTP 401' }) }, 'A7').map(a => [a.text, a.since]), [['main: limits not updating (HTTP 401)', NOW]]);
  assert.deepStrictEqual(alarmsOf({ limits: { accounts: { work: { fetchedAt: NOW } } } }, 'A7').map(a => [a.text, a.since]), [['main: limits not updating (no data)', null]]);
  assert.strictEqual(alarmsOf({ limits: limits({ fetchedAt: NOW - HOUR }) }, 'A7').length, 0);
  assert.deepStrictEqual(alarmsOf({ limits: limits({ fetchedAt: NOW - 3 * DAY }) }, 'A7').map(a => a.text), ['main: limits not updating (last update 3 days ago)']);
});

test('A8 and A9: live chats only, compacts from the session, stuck by state', () => {
  const chat = extra => ({ tmux: 'claude-a', sessionId: 's1', state: 'idle', since: NOW - DAY, lastEventAt: NOW - DAY, toolAt: null, gone: null, ...extra });
  const cache = withSessions({ s1: { autoCompacts: 3 } });
  assert.strictEqual(alarmsOf({ cache, chats: { 'claude-a': chat() } }, 'A8').length, 1);
  assert.strictEqual(alarmsOf({ cache, chats: { 'claude-a': chat({ gone: NOW - HOUR }) } }, 'A8').length, 0);
  assert.strictEqual(alarmsOf({ cache: withSessions({ s1: { autoCompacts: 2 } }), chats: { 'claude-a': chat() } }, 'A8').length, 0);
  assert.strictEqual(alarmsOf({ chats: { 'claude-a': chat({ state: 'error', since: NOW - 15 * MIN }) } }, 'A9').length, 0);
  assert.strictEqual(alarmsOf({ chats: { 'claude-a': chat({ state: 'error', since: NOW - 16 * MIN }) } }, 'A9').length, 1);
  assert.strictEqual(alarmsOf({ chats: { 'claude-a': chat({ state: 'working', lastEventAt: NOW - 29 * MIN }) } }, 'A9').length, 0);
  assert.strictEqual(alarmsOf({ chats: { 'claude-a': chat({ state: 'working', lastEventAt: NOW - HOUR, toolAt: NOW - 10 * MIN }) } }, 'A9').length, 0);
  assert.deepStrictEqual(alarmsOf({ chats: { 'claude-a': chat({ state: 'working', lastEventAt: NOW - 30 * MIN }) } }, 'A9').map(a => a.text), ['claude-a has been stuck for 30 min']);
  assert.strictEqual(alarmsOf({ chats: { 'claude-a': chat({ state: 'ended', since: NOW - DAY }) } }, 'A9').length, 0);
});

test('A10: needs 3 sessions, high form without a previous week, jump form with one', () => {
  const s = (ago, tokens) => ({ first: NOW - ago, last: NOW - ago, startTokens: tokens });
  const cur = tokens => ({ c1: s(HOUR, tokens), c2: s(2 * HOUR, tokens), c3: s(3 * HOUR, tokens) });
  const prev = tokens => ({ p1: s(8 * DAY, tokens), p2: s(9 * DAY, tokens), p3: s(10 * DAY, tokens) });
  assert.deepStrictEqual(alarmsOf({ cache: withSessions({ c1: s(HOUR, 90000), c2: s(HOUR, 90000) }) }, 'A10'), []);
  assert.deepStrictEqual(alarmsOf({ cache: withSessions(cur(41000)) }, 'A10').map(a => a.text), ['New chats now start at 41k tokens']);
  assert.deepStrictEqual(alarmsOf({ cache: withSessions(cur(39000)) }, 'A10'), []);
  assert.deepStrictEqual(alarmsOf({ cache: withSessions({ ...cur(25000), ...prev(20000) }) }, 'A10').map(a => a.text), ['New chats now start at 25k tokens (was 20k)']);
  assert.deepStrictEqual(alarmsOf({ cache: withSessions({ ...cur(24000), ...prev(20000) }) }, 'A10'), []);
});

test('A11: routine agents on a family other than Haiku, once or many times', () => {
  const cache = { ...A.emptyCache(), backfilled: true };
  A.addAgent(cache, '/m1', 'main', { agentType: 'gate-runner', model: 'opus' }, NOW - HOUR);
  A.addAgent(cache, '/m2', 'main', { agentType: 'gate-runner', model: 'haiku' }, NOW - HOUR);
  A.addAgent(cache, '/m3', 'main', { agentType: 'Explore', model: 'opus' }, NOW - HOUR);
  A.addAgent(cache, '/m4', 'main', { agentType: 'web-fetch', model: 'opus' }, NOW - 8 * DAY);
  assert.deepStrictEqual(alarmsOf({ cache }, 'A11').map(a => [a.text, a.ref]), [['gate-runner ran on Opus once this week', { kind: 'agent', id: 'gate-runner' }]]);
});

test('A12: five api errors in one clock hour of the last 24', () => {
  const errs = (hour, n) => Array.from({ length: n }, (_, i) => Date.parse(`2026-12-16T${hour}:0${i}:00.000Z`));
  assert.deepStrictEqual(alarmsOf({ cache: withSessions({ s1: { recentErrors: errs('03', 4) } }) }, 'A12'), []);
  const five = alarmsOf({ cache: withSessions({ s1: { recentErrors: errs('03', 3) }, s2: { recentErrors: errs('03', 2) } }) }, 'A12');
  assert.deepStrictEqual(five.map(a => [a.text, a.ref.id]), [['5 API errors between 03:00 and 04:00', '2026-12-16T03']]);
  const old = Array.from({ length: 6 }, (_, i) => NOW - 24 * HOUR - i * MIN);
  assert.deepStrictEqual(alarmsOf({ cache: withSessions({ s1: { recentErrors: old } }) }, 'A12'), []);
});

test('A13: gate-less done events in the current window', () => {
  const plan = events => ({ id: 'r/p', topic: 'p', events });
  const done = (ts, gate) => ({ ts, type: 'done', task: 'T1', ...(gate ? { gate } : {}) });
  assert.deepStrictEqual(alarmsOf({ plans: [plan([done('2026-12-16T08:00:00.000Z')])] }, 'A13').map(a => a.text), ['1 task was closed without a gate result']);
  assert.deepStrictEqual(alarmsOf({ plans: [plan([done('2026-12-09T08:00:00.000Z')])] }, 'A13'), []);
  assert.deepStrictEqual(alarmsOf({ plans: [plan([done('2026-12-16T08:00:00.000Z', { ok: true, text: 'ok' })])] }, 'A13'), []);
});

test('alarms: one per distinct text, bad before watch, then number, ref id and text', () => {
  const problems = [
    { kind: 'login', at: NOW - HOUR, session: 'claude-a', login: { bot: 'helper' } },
    { kind: 'login', at: NOW - HOUR, session: 'claude-a', login: { bot: 'helper' } },
    { kind: 'login', at: NOW - HOUR, session: 'helper' },
    { kind: 'login', at: NOW - HOUR, session: 'helper' },
  ];
  const out = A.overview(emptyInput({
    problems,
    accounts: ['main'],
    limits: { accounts: {} },
    chats: { 'claude-z': { tmux: 'claude-z', state: 'error', since: NOW - HOUR, gone: null } },
  })).alarms;
  assert.deepStrictEqual(out.map(a => [a.id, a.text]), [
    ['A9', 'claude-z has been stuck for 1 h'],
    ['A5', 'Login problem reported 2 times for helper'],
    ['A7', 'main: limits not updating (no data)'],
  ]);
});
