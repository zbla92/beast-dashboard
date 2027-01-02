'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SIGNALS, SEEN_DWELL_MS, HOLD_MS, GLANCE_OPEN_MS, GLANCE_WARM_MS, GLANCE_CLOSE_MS, GLANCE_POLL_MS, signalOf, glanceOf, rollupOf, spanText, signalTitle, loadText, cpuLine, holdSignal } = require('../public/shared-chat');
const { KEYS } = require('../lib/chatstatus');
const ROWS = require('./fixtures/signals-state.json');
const { shapes } = require('./fixtures/app-contract.json');

const NOW = 1800000000000, MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const rowOf = label => ROWS.find(r => r.label === label);
const chat = (status, more) => ({ lastPrompt: 'run the suite', lastMessage: 'All good.', doneAt: NOW - 5 * MIN, ...more, status: { since: NOW - MIN, agents: 0, commands: 0, queued: 0, ...status } });
const idOf = (status, more) => signalOf(chat(status, more)).id;
const textOf = ({ rows }) => rows.map(({ label, text, kind }) => [label, text, kind]);
const cardOf = ({ claude, load, glance }) => textOf(glanceOf(claude, load, glance, NOW));
const without = (o, ...keys) => Object.fromEntries(Object.entries(o).filter(([key]) => !keys.includes(key)));

test('the numbers both sides share', () => {
  assert.deepStrictEqual(SIGNALS, ['you', 'failed', 'limit', 'question', 'done', 'working', 'quiet', 'background', 'rest']);
  assert.deepStrictEqual([SEEN_DWELL_MS, HOLD_MS, GLANCE_OPEN_MS, GLANCE_WARM_MS, GLANCE_CLOSE_MS, GLANCE_POLL_MS], [4000, 1500, 350, 500, 100, 3000]);
});

test('the rows of the fixture hold only fields of the contract', () => {
  const names = shape => Object.keys(shapes[shape]).map(field => field.replace(/\?$/, ''));
  const must = shape => Object.keys(shapes[shape]).filter(field => !field.endsWith('?'));
  const fits = (shape, value, at) => {
    assert.deepStrictEqual(Object.keys(value).filter(key => !names(shape).includes(key)), [], at);
    assert.deepStrictEqual(must(shape).filter(key => !Object.hasOwn(value, key)), [], at);
  };
  assert.strictEqual(ROWS.length, 19);
  assert.strictEqual(new Set(ROWS.map(r => r.label)).size, 19);
  for (const { label, claude, load, glance } of ROWS) {
    fits('ClaudeInfo', claude, label);
    fits('ChatStatus', claude.status, label);
    if (claude.ask) fits('Ask', claude.ask, label);
    if (load) fits('ChatLoad', load, label);
    if (glance) fits('Glance', glance, label);
  }
});

test('each row of the legend gets its signal', () => {
  const got = ROWS.map(({ label, claude }) => { const s = signalOf(claude); return [label, s.id, s.word, s.long, s.detail, s.tone, s.shape, [s.fill && 'fill', s.tag && 'tag', s.bold && 'bold', s.counts && 'counts', s.going && 'going', s.dim && 'dim'].filter(Boolean).join(' '), s.since && NOW - s.since]; });
  const API = 'API error: overloaded. The turn stopped after 3 tries.', INDEX = 'Should I also delete the old index?';
  assert.deepStrictEqual(got, [
    ['needs you: allow', 'you', 'Allow', 'Allow', 'rm -rf dist', 'perm', 'bang', 'fill tag bold counts going', 2 * MIN],
    ['needs you: answer', 'you', 'Answer', 'Answer', 'Which database should I migrate? Staging, or staging and production?', 'perm', 'bang', 'fill tag bold counts going', 14 * MIN],
    ['needs you: sudo password', 'you', 'Needs you', 'Needs you', 'sudo password', 'perm', 'bang', 'fill tag bold counts going', MIN],
    ['failed', 'failed', 'Failed', 'Failed', API, 'err', 'tri', 'fill tag bold counts', 6 * MIN],
    ['failed, read', 'failed', 'Failed', 'Failed', API, 'err', 'tri', '', 3 * HOUR],
    ['limit', 'limit', 'Limit', 'Limit', 'Usage limit reached. Resets at 15:00.', 'limit', 'bars', 'fill', 22 * MIN],
    ['question', 'question', 'Question', 'Question', INDEX, 'need', 'ask', 'fill tag bold counts', 4 * MIN],
    ['question, read', 'question', 'Question', 'Question', INDEX, 'need', 'ask', '', 2 * HOUR],
    ['done', 'done', 'Done', 'Done', 'All 212 tests pass; pushed to the branch. The flaky one was a timer and is fixed.', 'done', 'check', 'fill bold', 9 * MIN],
    ['working, hot CPU', 'working', '', 'Working', 'run the whole suite and fix what fails', 'work', 'dots', 'fill going', 4 * MIN],
    ['working, under a minute', 'working', '', 'Working', 'make the cart total update live', 'work', 'dots', 'fill going', 38000],
    ['working, compacting', 'working', '', 'Working', 'export the yearly report as PDF', 'work', 'dots', 'fill going', 64 * MIN],
    ['quiet', 'quiet', 'Quiet', 'Quiet', 'rebuild the tiles for zoom 12', 'wait', 'dash', 'fill going', 12 * MIN],
    ['no signal', 'quiet', 'No signal', 'No signal', 'retry the failed sends', 'wait', 'dash', 'fill going', 3 * MIN],
    ['background, several kinds', 'background', '3 tasks', '2 agents · 1 command', 'Waiting for the two reviews.', 'bg', 'ring', 'fill going', 40 * MIN],
    ['rest', 'rest', '', '', 'Merged the fix; nothing else is open.', 'idle', 'none', 'fill', 3 * HOUR],
    ['rest, a server burns CPU', 'rest', '', '', 'Preview is on :5173.', 'idle', 'none', 'fill', DAY],
    ['rest, never used', 'rest', '', '', 'New chat', 'idle', 'none', 'fill', null],
    ['question, read and snoozed', 'question', 'Question', 'Question', 'Want me to open a follow-up?', 'need', 'ask', 'dim', 2 * DAY],
  ]);
});

test('no chat is the rest signal', () => {
  const rest = { id: 'rest', word: '', long: '', detail: '', tone: 'idle', shape: 'none', fill: true, tag: false, bold: false, counts: false, going: false, since: null, dim: false };
  assert.deepStrictEqual(signalOf(null), rest);
  assert.deepStrictEqual(signalOf(undefined), rest);
  assert.strictEqual(signalOf({ lastMessage: 'Hi' }).id, 'rest');
  assert.deepStrictEqual(glanceOf(null, null, null, NOW), { sig: rest, rows: [] });
});

test('what the user has to give is named, and nothing is named on an old server', () => {
  const needs = needsKind => signalOf(chat({ key: 'working', needs: true, needsKind })).detail;
  assert.deepStrictEqual(['sudo', 'secret', 'delete', 'login', null, undefined].map(needs), ['sudo password', 'a secret', 'Mac delete', 'sign in', '', '']);
  const card = needsKind => textOf(glanceOf(chat({ key: 'working', needs: true, needsKind }), null, null, NOW))[0];
  assert.deepStrictEqual(['secret', 'delete', 'login', undefined].map(card), [['Needs', 'A secret', 'big'], ['Needs', 'Mac delete', 'big'], ['Needs', 'Sign in', 'big'], ['Waiting', 'for you, 1 min', 'plain']]);
});

test('a terminal chat that waits has no card, so the time is the one of the state', () => {
  const sig = signalOf(chat({ key: 'permission' }));
  assert.deepStrictEqual([sig.id, sig.detail, sig.since], ['you', '', NOW - MIN]);
  assert.strictEqual(signalOf(chat({ key: 'question' }, { ask: { what: 'Which one?', at: NOW } })).detail, 'Which one?');
});

test('the first rule that holds wins', () => {
  const asks = 'Shall I?', all = { asks, open: 'question', stale: true, quietSince: NOW - 11 * MIN, heardAt: NOW - 2 * MIN };
  assert.strictEqual(idOf({ key: 'permission', needs: true, ...all }), 'you');
  assert.strictEqual(signalOf(chat({ key: 'permission', needs: true })).word, 'Allow');
  assert.strictEqual(signalOf(chat({ key: 'working', needs: true, ...all })).word, 'Needs you');
  assert.strictEqual(idOf({ key: 'error', needs: true }), 'you');
  assert.strictEqual(idOf({ key: 'limit', open: 'failed' }), 'failed');
  assert.strictEqual(idOf({ key: 'limit', asks, open: 'question' }), 'limit');
  for (const key of ['done', 'agents', 'command', 'waiting']) assert.strictEqual(idOf({ key, asks, agents: 1 }), 'question', key);
  for (const key of ['stopped', 'idle', 'ended', 'unknown']) assert.strictEqual(idOf({ key, asks }), 'rest', key);
  assert.strictEqual(signalOf(chat({ key: 'working', stale: true, quietSince: NOW, heardAt: NOW - 2 * MIN })).word, 'No signal');
  assert.strictEqual(idOf({ key: 'working', asks }), 'working');
});

test('a question that was seen while agents still run is the read one', () => {
  const sig = signalOf(chat({ key: 'agents', agents: 2, asks: 'Shall I?', open: 'question' }));
  assert.deepStrictEqual([sig.id, sig.fill, sig.tag, sig.bold, sig.counts], ['question', false, false, false, false]);
});

test('a snoozed chat shows done and question as read, and still says what blocks it', () => {
  const snoozed = status => { const s = signalOf(chat(status, { settled: { at: NOW - HOUR } })); return [s.id, s.fill, s.tag, s.bold, s.counts, s.dim]; };
  assert.deepStrictEqual(snoozed({ key: 'done' }), ['rest', true, false, false, false, true]);
  assert.deepStrictEqual(snoozed({ key: 'done', asks: 'Shall I?' }), ['question', false, false, false, false, true]);
  assert.deepStrictEqual(snoozed({ key: 'permission' }), ['you', true, true, true, true, true]);
  assert.deepStrictEqual(snoozed({ key: 'error' }), ['failed', true, true, true, true, true]);
  assert.deepStrictEqual(snoozed({ key: 'limit' }), ['limit', true, false, false, false, true]);
});

test('an old server keeps the meaning of every status key', () => {
  const want = { permission: 'you', question: 'you', limit: 'limit', error: 'failed', working: 'working', agents: 'background', command: 'background', waiting: 'background', stopped: 'rest', done: 'done', idle: 'rest', ended: 'rest', unknown: 'rest' };
  assert.deepStrictEqual(Object.fromEntries(KEYS.map(key => [key, idOf({ key })])), want);
  assert.strictEqual(signalOf({ lastMessage: 'All good.', status: { key: 'done', since: NOW, agents: 0, commands: 0 } }).since, NOW);
  assert.strictEqual(idOf({ key: 'working', quietSince: NOW - 12 * MIN }), 'quiet');
});

test('only what waits for the user counts', () => {
  const count = SIGNALS.filter(id => ROWS.some(r => { const s = signalOf(r.claude); return s.id === id && s.counts; }));
  assert.deepStrictEqual(count, ['you', 'failed', 'question']);
  for (const { claude } of ROWS) { const s = signalOf(claude); assert.strictEqual(s.counts, s.tag); }
});

test('background work is counted in short and named in long', () => {
  const words = status => { const { word, long } = signalOf(chat(status)); return [word, long]; };
  assert.deepStrictEqual(words({ key: 'agents', agents: 1 }), ['1 agent', '1 agent']);
  assert.deepStrictEqual(words({ key: 'agents', agents: 2 }), ['2 agents', '2 agents']);
  assert.deepStrictEqual(words({ key: 'command', commands: 1 }), ['1 command', '1 command']);
  assert.deepStrictEqual(words({ key: 'waiting', queued: 1 }), ['queued', 'queued']);
  assert.deepStrictEqual(words({ key: 'waiting' }), ['queued', 'queued']);
  assert.deepStrictEqual(words({ key: 'agents', agents: 2, commands: 1, queued: 1 }), ['4 tasks', '2 agents · 1 command · queued']);
});

test('a chat at rest says what it said last', () => {
  const rest = more => signalOf(chat({ key: 'idle' }, more)).detail;
  assert.strictEqual(rest(), 'All good.');
  assert.strictEqual(rest({ interrupted: true }), 'Stopped · All good.');
  assert.strictEqual(rest({ interrupted: true, lastMessage: null }), 'Stopped');
  assert.strictEqual(rest({ lastMessage: null }), '');
  assert.strictEqual(rest({ lastMessage: null, lastPrompt: null }), 'New chat');
});

test('a group counts every chat once', () => {
  assert.deepStrictEqual(rollupOf(ROWS.map(r => r.claude)), { you: 5, fresh: 1, machine: 6, open: 2 });
  assert.deepStrictEqual(rollupOf([]), { you: 0, fresh: 0, machine: 0, open: 0 });
  assert.deepStrictEqual(rollupOf([null, rowOf('question, read and snoozed').claude]), { you: 0, fresh: 0, machine: 0, open: 0 });
});

test('a span in a row', () => {
  const spans = [[0, '0s'], [12999, '12s'], [59999, '59s'], [MIN, '1m'], [HOUR - 1, '59m'], [HOUR, '1h 00m'], [64 * MIN, '1h 04m'], [DAY - 1, '23h 59m'], [DAY, '1d'], [3 * DAY - 1, '2d'], [-1, ''], [NaN, ''], [undefined, '']];
  for (const [ms, text] of spans) assert.strictEqual(spanText(ms), text, String(ms));
});

test('the sentence for a screen reader', () => {
  const said = label => { const { claude, load } = rowOf(label); return signalTitle(signalOf(claude), NOW, load); };
  assert.deepStrictEqual(ROWS.map(r => said(r.label)), [
    'allow, waiting for 2 minutes',
    'answer, waiting for 14 minutes',
    'needs you, waiting for 1 minute',
    'failed 6 minutes ago',
    'failed 3 hours ago, read',
    'limit 22 minutes ago',
    'question 4 minutes ago',
    'question 2 hours ago, read',
    'done 9 minutes ago',
    'working for 4 minutes, using 58 percent of the CPU',
    'working for 38 seconds',
    'working for 1 hour 4 minutes',
    'quiet for 12 minutes',
    'no signal for 3 minutes',
    '2 agents, 1 command for 40 minutes, using 12 percent of the CPU',
    '3 hours ago',
    '1 day ago, using 30 percent of the CPU',
    'new chat',
    'question 2 days ago, snoozed',
  ]);
  assert.strictEqual(signalTitle(signalOf(null), NOW), '');
});

test('the chip of a row', () => {
  const load = { pct: 58, top: 'vitest', n: 14, chip: true, hot: true };
  assert.deepStrictEqual([loadText(load), loadText(load, true), loadText({ ...load, chip: false }), loadText(null), loadText(undefined)], ['CPU 58%', '58%', '', '', '']);
});

test('one sentence says who uses the CPU', () => {
  const by = (title, pct, top, n) => ({ name: `claude-${title}`, title, pct, top, n });
  assert.strictEqual(cpuLine({ used: 84, chats: [by('worker-api', 58, 'vitest', 14), by('design-sys', 12, 'tsc', 2)], other: { pct: 14, top: null } }), '84% used: worker-api 58% (vitest ×14), design-sys 12%');
  assert.strictEqual(cpuLine({ used: 77, chats: [], other: { pct: 77, top: 'emulator 41%, docker 22%' } }), '77% used, no chat is busy: emulator 41%, docker 22%');
  assert.strictEqual(cpuLine({ used: 77, chats: [], other: { pct: 77, top: null } }), '77% used, no chat is busy: many small processes');
  assert.strictEqual(cpuLine({ used: 80, chats: [by('worker-api', 22, 'tsc', 1)], other: { pct: 51, top: 'emulator 49%' } }), '80% used: worker-api 22% (tsc), not a chat 51% (emulator)');
  assert.strictEqual(cpuLine({ used: 80, chats: [by('worker-api', 22, null, 0)], other: { pct: 58, top: null } }), '80% used: worker-api 22%, not a chat 58%');
  assert.deepStrictEqual([cpuLine(undefined), cpuLine(null)], ['', '']);
});

test('the dots stay for a moment when the work goes on in the background', () => {
  const working = signalOf(chat({ key: 'working' })), at = NOW, held = next => holdSignal({ sig: working, at }, next, NOW + HOLD_MS - 1);
  const background = signalOf(chat({ key: 'agents', agents: 1 })), rest = signalOf(chat({ key: 'idle' }));
  for (const next of [background, rest]) {
    assert.strictEqual(held(next), working);
    assert.strictEqual(holdSignal({ sig: working, at }, next, NOW + HOLD_MS), next);
    assert.strictEqual(holdSignal(null, next, NOW), next);
  }
  for (const status of [{ key: 'permission' }, { key: 'error' }, { key: 'limit' }, { key: 'done', asks: 'Shall I?' }, { key: 'done' }, { key: 'working', quietSince: NOW }]) { const next = signalOf(chat(status)); assert.strictEqual(held(next), next); }
  assert.strictEqual(holdSignal({ sig: background, at }, rest, NOW), rest);
});

const INDEX_SAID = 'The new index is built and the search reads from it. The old one still takes 2 GB.';
const QUIET_TEXT = 'No output for 12 min and almost no CPU. It may be stuck, or waiting on something slow.';
const CARDS = {
  'needs you: allow': [['Wants', 'rm -rf dist', 'big'], ['Waiting', 'for you, 2 min', 'plain'], ['Before', 'Read package.json · Edit build.ts · Bash: bun run build', 'steps']],
  'needs you: answer': [['Asks', 'Which database should I migrate? Staging, or staging and production?', 'big'], ['Waiting', 'for you, 14 min', 'plain']],
  'needs you: sudo password': [['Needs', 'Your sudo password', 'big'], ['Now', 'Still working: Bash: apt-get install', 'plain'], ['Waiting', 'for you, 1 min', 'plain']],
  'failed': [['Error', 'API error: overloaded. The turn stopped after 3 tries.', 'big'], ['Ended', '6 min ago, after 9 min', 'plain']],
  'failed, read': [['Error', 'API error: overloaded. The turn stopped after 3 tries.', 'big'], ['Ended', '3 h ago', 'plain']],
  'limit': [['Limit', 'Usage limit reached. Resets at 15:00.', 'big'], ['Stopped', '22 min ago, in the middle of: Edit nav.ts', 'plain']],
  'question': [['Asks', 'Should I also delete the old index?', 'big'], ['Said', INDEX_SAID, 'plain'], ['Ended', '4 min ago', 'plain']],
  'question, read': [['Asks', 'Should I also delete the old index?', 'big'], ['Said', INDEX_SAID, 'plain'], ['Ended', '2 h ago · you read it, no reply yet', 'plain']],
  'done': [['Said', 'All 212 tests pass; pushed to the branch. The flaky one was a timer and is fixed.', 'big'], ['Ended', '9 min ago, after 31 min', 'plain']],
  'working, hot CPU': [['Now', 'Running vitest run · 2 min', 'big'], ['Before', 'Edit queue.ts · Edit retry.ts · Read vitest.config.ts', 'steps'], ['CPU', '58% of the machine · vitest ×14', 'plain'], ['Turn', '4 min', 'plain']],
  'working, under a minute': [['Now', 'Editing cart.ts', 'big'], ['Before', 'Read cart.ts · Grep "total"', 'steps'], ['Turn', '38 s', 'plain']],
  'working, compacting': [['Now', 'Compacting the conversation', 'big'], ['Turn', '1 h 04 min', 'plain']],
  'quiet': [['Now', 'Running scripts/build.sh · 31 min', 'big'], ['Quiet', QUIET_TEXT, 'warn'], ['CPU', 'under 1%', 'plain'], ['Turn', '31 min', 'plain']],
  'no signal': [['Signal', 'The chat process has not answered for 3 min. Last seen working on: Bash: node send.js', 'warn']],
  'background, several kinds': [['Agents', 'review tokens · review buttons', 'big'], ['Commands', 'tsc --watch · 40 min', 'plain'], ['CPU', '12% of the machine · tsc ×2', 'plain'], ['Said', 'Waiting for the two reviews.', 'plain']],
  'rest': [['Said', 'Merged the fix; nothing else is open.', 'plain'], ['Ended', '3 h ago', 'plain']],
  'rest, a server burns CPU': [['Servers', '1 running · vite on :5173', 'big'], ['CPU', '30% of the machine · esbuild ×8', 'plain'], ['Said', 'Preview is on :5173.', 'plain'], ['Ended', '1 day ago', 'plain']],
  'rest, never used': [['', 'New chat. Nothing sent yet.', 'plain']],
  'question, read and snoozed': [['Asks', 'Want me to open a follow-up?', 'big'], ['Said', 'The last table is moved.', 'plain'], ['Ended', '2 days ago · you read it, no reply yet', 'plain']],
};

test('the card of every signal, word for word', () => {
  assert.deepStrictEqual(Object.keys(CARDS), ROWS.map(r => r.label));
  for (const row of ROWS) assert.deepStrictEqual(cardOf(row), CARDS[row.label], row.label);
  for (const { claude, load, glance } of ROWS) assert.deepStrictEqual(glanceOf(claude, load, glance, NOW).sig, signalOf(claude));
});

test('without a reply the card keeps what the state knows', () => {
  const changed = {
    'needs you: allow': CARDS['needs you: allow'].slice(0, 2),
    'needs you: sudo password': [CARDS['needs you: sudo password'][0], CARDS['needs you: sudo password'][2]],
    'failed': [CARDS.failed[0], ['Ended', '6 min ago', 'plain']],
    'done': [CARDS.done[0], ['Ended', '9 min ago', 'plain']],
    'working, hot CPU': CARDS['working, hot CPU'].slice(2),
    'working, under a minute': CARDS['working, under a minute'].slice(2),
    'working, compacting': CARDS['working, compacting'].slice(1),
    'quiet': CARDS.quiet.slice(1),
    'background, several kinds': [['Agents', '2 running', 'big'], ['Commands', '1 running', 'plain'], ...CARDS['background, several kinds'].slice(2)],
    'rest, a server burns CPU': [['Servers', '1 running', 'big'], ...CARDS['rest, a server burns CPU'].slice(1)],
  };
  for (const row of ROWS) assert.deepStrictEqual(cardOf({ ...row, glance: null }), changed[row.label] || CARDS[row.label], row.label);
});

test('a chat that only writes says so, and one that was not heard yet does not', () => {
  const claude = chat({ key: 'working', since: NOW - 4 * MIN }), silent = { now: null, nowAt: null, steps: [], turnAt: null, agents: [], commands: [], servers: [] };
  assert.deepStrictEqual(textOf(glanceOf(claude, null, { ...silent, turnAt: NOW - 4 * MIN }, NOW)), [['Now', 'Writing', 'big'], ['Turn', '4 min', 'plain']]);
  assert.deepStrictEqual(textOf(glanceOf(claude, null, silent, NOW)), [['Turn', '4 min', 'plain']]);
});

test('a chat that waits for permission does not claim that it still works', () => {
  const { claude, load, glance } = rowOf('needs you: allow');
  assert.ok(!glanceOf(claude, load, glance, NOW).rows.some(r => r.label === 'Now'));
  const going = glanceOf({ ...claude, ask: { ...claude.ask, async: true } }, load, glance, NOW);
  assert.strictEqual(going.rows[1].text, 'Still working: Running rm -rf dist');
});

test('the CPU row comes from 5 percent on, in every card', () => {
  const load = pct => ({ pct, top: 'tsc', n: 1, chip: false, hot: false });
  for (const { label, claude, glance } of ROWS.filter(r => r.label !== 'rest, never used')) {
    const cpu = pct => cardOf({ claude, load: load(pct), glance }).filter(([name]) => name === 'CPU');
    assert.deepStrictEqual(cpu(5), [['CPU', '5% of the machine · tsc', 'plain']], label);
    assert.deepStrictEqual(cpu(4), [], label);
  }
  assert.deepStrictEqual(cardOf({ claude: chat({ key: 'working' }), load: { ...load(20), top: null }, glance: null })[0], ['CPU', '20% of the machine', 'plain']);
});

test('a quiet chat claims no CPU figure that nobody measured', () => {
  const { claude, glance } = rowOf('quiet');
  const old = cardOf({ claude, load: undefined, glance }), busy = cardOf({ claude, load: { pct: 30, top: 'vite', n: 1, chip: true, hot: false }, glance });
  assert.deepStrictEqual(old.map(([label]) => label), ['Now', 'Quiet', 'Turn']);
  for (const card of [old, busy]) assert.strictEqual(card[1][1], 'No output for 12 min. It may be stuck, or waiting on something slow.');
});

test('several commands and servers stay apart', () => {
  const { claude, load, glance } = rowOf('background, several kinds');
  const commands = [{ what: 'tsc --watch', at: NOW - 40 * MIN }, { what: 'vite', at: null }];
  assert.deepStrictEqual(cardOf({ claude: { ...claude, status: { ...claude.status, agents: 0, commands: 2 } }, load, glance: { ...glance, agents: [], commands } })[0], ['Commands', 'tsc --watch · 40 min, vite', 'big']);
  const rest = rowOf('rest, a server burns CPU'), servers = [{ what: 'vite', port: 5173 }, { what: 'worker', port: null }];
  assert.strictEqual(cardOf({ ...rest, claude: { ...rest.claude, status: { ...rest.claude.status, servers: 2 } }, glance: { ...rest.glance, servers } })[0][1], '2 running · vite on :5173, worker');
});

test('an old server gives a card without the new fields', () => {
  for (const row of ROWS) {
    const claude = { ...row.claude, status: without(row.claude.status, 'asks', 'open', 'needsKind', 'stale', 'heardAt', 'quietSince', 'queued') };
    assert.ok(!cardOf({ claude, load: undefined, glance: null }).some(([, text]) => /undefined|null|NaN/.test(text)), row.label);
  }
});
