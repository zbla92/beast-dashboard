const test = require('node:test');
const assert = require('node:assert');
const { read } = require('../lib/glance');

const info = more => ({ mode: 'chat', state: 'working', lastTool: null, lastPrompt: 'go', lastEventAt: 900, askedAt: 500, waitingOn: { agents: [], shells: [], servers: [] }, ...more });
const live = (tools, more) => ({ v: 4, state: 'working', turn: { startedAt: 1000, text: '', tools }, pending: [], ...more });
const tool = (name, what, done, at) => ({ id: what, name, what, done, ...(at ? { at } : {}) });
const glance = (i, l, ports) => read('claude-worker-api', { info: info(i), live: l, now: 9000, ports });
const EMPTY = { now: null, nowAt: null, steps: [], turnAt: null, agents: [], commands: [], servers: [] };

test('a running tool with the steps before it, newest first', () => {
  const tools = [tool('Read', 'Read vitest.config.ts', true), tool('Grep', 'Grep total', true), tool('Edit', 'Edit retry.ts', true), tool('Edit', 'Edit queue.ts', true), tool('Bash', 'vitest run', false, 2000)];
  assert.deepStrictEqual(glance({}, live(tools.slice(2))), { ...EMPTY, now: 'Running vitest run', nowAt: 2000, steps: ['Edit queue.ts', 'Edit retry.ts'], turnAt: 1000 });
  assert.deepStrictEqual(glance({}, live(tools)).steps, ['Edit queue.ts', 'Edit retry.ts', 'Grep total']);
});

test('the oldest of several running tools is the one that is shown', () => {
  const g = glance({}, live([tool('Agent', 'Agent: review tokens', false, 1500), tool('Agent', 'Agent: review buttons', false, 1600)]));
  assert.deepStrictEqual([g.now, g.nowAt], ['Agent: review tokens', 1500]);
});

test('a tool is told in plain words', () => {
  const now = (name, what) => glance({}, live([tool(name, what, false)])).now;
  assert.strictEqual(now('Edit', 'Edit cart.ts'), 'Editing cart.ts');
  assert.strictEqual(now('Write', 'Write cart.ts'), 'Writing cart.ts');
  assert.strictEqual(now('Read', 'Read cart.ts'), 'Reading cart.ts');
  assert.strictEqual(now('Bash', 'bun test'), 'Running bun test');
  assert.strictEqual(now('Bash', 'Run the cart tests'), 'Run the cart tests');
  assert.strictEqual(now('Grep', 'Grep total'), 'Grep total');
  assert.strictEqual(now('Other', undefined), null);
});

test('while it only writes there is no tool, but the turn has a start', () => {
  assert.deepStrictEqual(glance({}, live([])), { ...EMPTY, turnAt: 1000 });
  assert.deepStrictEqual(glance({}, live([tool('Read', 'Read cart.ts', true)])), { ...EMPTY, steps: ['Read cart.ts'], turnAt: 1000 });
});

test('a compaction the user asked for is named', () => {
  assert.strictEqual(glance({ lastPrompt: '/compact' }, live([])).now, 'Compacting the conversation');
  assert.strictEqual(glance({ lastPrompt: '/compact keep the plan' }, live([])).now, 'Compacting the conversation');
  assert.strictEqual(glance({ lastPrompt: '/compact', state: 'needs-you' }, live([], { state: 'idle', turn: null })).now, null);
  assert.strictEqual(glance({ lastPrompt: 'what does /compact do' }, live([])).now, null);
});

test('a terminal chat knows its last tool and no steps', () => {
  const term = { mode: undefined, lastTool: 'Edit cart.ts' };
  assert.deepStrictEqual(glance(term, null), { ...EMPTY, now: 'Editing cart.ts', nowAt: 900, turnAt: 500 });
  assert.strictEqual(glance({ ...term, state: 'needs-you' }, null).now, null);
  assert.strictEqual(glance({ ...term, lastTool: null }, null).now, null);
});

test('before the runner is heard nothing is claimed', () => {
  assert.deepStrictEqual(glance({ lastTool: 'Edit cart.ts' }, null), EMPTY);
  assert.deepStrictEqual(glance({}, live([tool('Bash', 'bun test', false, 2000)], { stale: true })), EMPTY);
  assert.deepStrictEqual(glance({ waitingOn: undefined, state: 'unknown', askedAt: 0 }, null), EMPTY);
});

test('a finished chat still says when its turn began', () => {
  assert.deepStrictEqual(glance({ state: 'needs-you' }, live([], { state: 'idle', turn: null })), { ...EMPTY, turnAt: 500 });
});

test('agents, commands and servers come by name, at most five of each', () => {
  const shells = Array.from({ length: 7 }, (_, i) => ({ id: `b${i}`, description: `watch ${i}`, startedAt: i ? 3000 : null }));
  const waitingOn = { agents: Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, description: `review ${i}` })), shells, servers: [{ id: 's1', description: 'vite' }] };
  const g = glance({ state: 'background', waitingOn }, live([], { state: 'idle', turn: null }), [5173]);
  assert.deepStrictEqual(g.agents, ['review 0', 'review 1', 'review 2', 'review 3', 'review 4']);
  assert.deepStrictEqual(g.commands.slice(0, 2), [{ what: 'watch 0', at: null }, { what: 'watch 1', at: 3000 }]);
  assert.strictEqual(g.commands.length, 5);
  assert.deepStrictEqual(g.servers, [{ what: 'vite', port: 5173 }]);
});

test('a port is told only when it can be no other server', () => {
  const one = [{ id: 's1', description: 'vite' }], two = [...one, { id: 's2', description: 'api' }];
  const ports = (servers, open) => glance({ waitingOn: { agents: [], shells: [], servers } }, live([]), open).servers.map(s => s.port);
  assert.deepStrictEqual(ports(one, [5173, 8080]), [null]);
  assert.deepStrictEqual(ports(two, [5173]), [null, null]);
  assert.deepStrictEqual(ports(one, undefined), [null]);
});

test('texts are cut to 80 and 60 characters', () => {
  const long = 'x'.repeat(200);
  const g = glance({ waitingOn: { agents: [{ description: long }], shells: [{ description: long }], servers: [{ description: long }] } }, live([tool('Read', long, true), tool('Bash', long, false)]));
  assert.deepStrictEqual([g.now, g.steps[0], g.agents[0], g.commands[0].what, g.servers[0].what].map(t => [t.length, t.at(-1)]), [[80, '…'], [60, '…'], [60, '…'], [60, '…'], [60, '…']]);
});
