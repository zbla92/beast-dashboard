const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-plan2.js'), 'utf8');
const boot = (extra = {}) => {
  const FEAT = extra.FEAT || {};
  vm.runInNewContext(src, {
    FEAT, SHARED_CHAT: require('../public/shared-chat'), ICONS: {}, S: { settings: { plans: true }, runtime: { sessions: [] } }, TERM: { open: false },
    localStorage: { getItem: () => null, setItem() {} },
    document: { addEventListener() {}, getElementById: () => null },
    paintRequests() {},
    addEventListener() {}, setInterval() {}, matchMedia: () => ({ matches: false }), $: () => null, renderTermPanel() {},
    location: { search: '', origin: 'http://x' }, navigator: {}, URL, URLSearchParams,
    isCodexChat: cl => cl?.account === 'codex',
    ...extra,
  });
  return FEAT.plan2;
};
const plan2 = boot();

test('planFor maps a tmux session to its active plan and ignores archived ones', () => {
  const sums = [
    { id: 'a/old', archived: '2026-11-01', sessions: ['claude-x'] },
    { id: 'a/new', archived: null, sessions: ['claude-x', 'claude-y'] },
  ];
  assert.strictEqual(plan2.planFor(sums, 'claude-x').id, 'a/new');
  assert.strictEqual(plan2.planFor(sums, 'claude-z'), null);
});

const ev = (type, o = {}) => ({ ts: '2026-11-03T10:00:00.000Z', type, ...o });
const phases = [
  { n: 1, name: 'A', tasks: [{ id: 'T1' }, { id: 'T2' }] },
  { n: 2, name: 'B', tasks: [{ id: 'T3' }] },
];

test('bucketEvents puts task events on their task and phase events on the phase', () => {
  const b = plan2.bucketEvents([
    ev('create', { text: 'x' }), ev('start', { task: 'T1' }), ev('done', { task: 'T1' }),
    ev('phase', { phase: 1, text: 'A' }), ev('note', { task: 'T2', text: 'n' }),
  ], phases);
  assert.strictEqual(b.created.text, 'x');
  assert.deepStrictEqual([...b.task.T1.map(e => e.type)], ['start', 'done']);
  assert.deepStrictEqual([...b.task.T2.map(e => e.type)], ['note']);
  assert.deepStrictEqual([...b.phase[1].map(e => e.type)], ['phase']);
});

test('bucketEvents places a task-less note under the task being worked on, else under the phase', () => {
  const b = plan2.bucketEvents([
    ev('note', { text: 'early' }), ev('start', { task: 'T3' }), ev('note', { text: 'mid' }),
    ev('done', { task: 'T3' }), ev('note', { text: 'late' }),
  ], phases);
  assert.deepStrictEqual([...b.phase[1].map(e => e.text)], ['early']);
  assert.deepStrictEqual([...b.task.T3.map(e => e.text || e.type)], ['start', 'mid', 'done']);
  assert.deepStrictEqual([...b.phase[2].map(e => e.text)], ['late']);
});

test('bucketEvents keeps ask and answer under the task in progress when the question was asked', () => {
  const b = plan2.bucketEvents([
    ev('start', { task: 'T1' }), ev('ask', { q: 'q1', text: 'why' }), ev('start', { task: 'T2' }), ev('answer', { q: 'q1', text: 'because' }),
  ], phases);
  assert.deepStrictEqual([...b.task.T1.map(e => e.type)], ['start', 'ask', 'answer']);
  assert.deepStrictEqual([...b.task.T2.map(e => e.type)], ['start']);
  const c = plan2.bucketEvents([ev('ask', { q: 'q2', text: 'w' }), ev('start', { task: 'T3' }), ev('answer', { q: 'q2' })], phases);
  assert.deepStrictEqual([...c.phase[1].map(e => e.type)], ['ask']);
  assert.deepStrictEqual([...c.task.T3.map(e => e.type)], ['start', 'answer']);
});

test('bucketEvents files events of a task missing from the plan under the last phase', () => {
  const b = plan2.bucketEvents([ev('start', { task: 'T3' }), ev('done', { task: 'T3' }), ev('start', { task: 'T9' }), ev('note', { text: 'x' })], phases);
  assert.deepStrictEqual([...b.phase[2].map(e => e.type)], ['start', 'note']);
  assert.strictEqual(b.task.T9, undefined);
});

test('ringMarkup clamps the arc between empty and full', () => {
  const circ = 2 * Math.PI * 11;
  assert.match(plan2.ringMarkup(0, 26), /stroke-dasharray="0\.0 /);
  assert.ok(plan2.ringMarkup(250, 26).includes(`stroke-dasharray="${circ.toFixed(1)} ${circ.toFixed(1)}"`));
  assert.ok(plan2.ringMarkup(50, 26).includes(`stroke-dasharray="${(circ / 2).toFixed(1)} `));
});

test('readOpen accepts only a plain object from localStorage', () => {
  const read = raw => boot({ localStorage: { getItem: () => raw, setItem() {} } }).readOpen();
  assert.deepStrictEqual({ ...read('{"claude-x":false}') }, { 'claude-x': false });
  for (const bad of ['5', '[1,2]', 'null', '"s"', '{oops']) assert.deepStrictEqual({ ...read(bad) }, {}, bad);
});

test('a load requested while one is in flight runs again afterwards', async () => {
  const gates = [];
  let calls = 0;
  const S = { settings: { plans: true }, runtime: { sessions: [] } };
  const api = () => { calls++; return new Promise(res => gates.push(res)); };
  const p = boot({ S, api });
  p.onState();
  assert.strictEqual(calls, 1);
  S.runtime.sessions = [{ name: 'claude-new', cwd: '/x' }];
  p.onState();
  p.onState();
  assert.strictEqual(calls, 1);
  gates[0]({ plans: [] });
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls, 2);
  gates[1]({ plans: [] });
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls, 2);
});

test('a new session name or cwd triggers a reload, an unchanged list does not', async () => {
  let calls = 0;
  const S = { settings: { plans: true }, runtime: { sessions: [{ name: 'a', cwd: '/r' }] } };
  const p = boot({ S, api: async () => { calls++; return { plans: [] }; } });
  p.onState();
  await new Promise(r => setImmediate(r));
  p.onState();
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls, 1);
  S.runtime.sessions = [{ name: 'a', cwd: '/other' }];
  p.onState();
  await new Promise(r => setImmediate(r));
  assert.strictEqual(calls, 2);
});

test('a finished plan is a request only in the chat that holds the plan', async () => {
  const painted = [];
  const finished = { kind: 'plan-finished', id: 'r/done', topic: 'done', title: 'Done', since: '2026-12-01T10:00:00.000Z', done: 3, total: 3 };
  const S = { settings: { plans: true }, runtime: { sessions: [] } };
  const p = boot({ S, claudeOf: () => null, h: (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids, classList: { add(...c) { this.added = c; } } }), ico: () => null, ago: () => '', paintRequests: () => painted.push(1), api: async () => ({ plans: [{ id: 'r/done', archived: null, sessions: ['claude-a'], offered: [] }, { id: 'r/other', archived: null, sessions: ['claude-b'], offered: [] }], requests: [finished] }) });
  p.onState();
  await new Promise(r => setImmediate(r));
  assert.strictEqual(painted.length, 1);
  assert.deepStrictEqual([...p.requests('claude-a').map(r => r.id)], ['plan:r/done']);
  assert.deepStrictEqual([...p.requests('claude-b')], []);
  assert.deepStrictEqual([...p.requests('claude-c')], []);
  assert.deepStrictEqual(p.requests('claude-a')[0].card().classList.added, ['rq', 'rq-ok']);
});

const projects = [
  { id: 'api', name: 'storefront-api', org: 'acme' },
  { id: 'web', name: 'storefront-web', org: 'acme' },
  { id: 'solo', name: 'solo', org: '' },
  { id: 'other', name: 'other', org: 'zed' },
];
const mk = (id, projectId, extra = {}) => ({ id, topic: id.split('/')[1], projectId, archived: null, sessions: [], offered: [], ...extra });

const W = { id: 'q3', q: 'Pin the SDK to v14 or v15?', blocks: ['T9'] };

test('answerMsg builds the one-line message of the contract', () => {
  assert.strictEqual(plan2.answerMsg('checkout-v2', W, 'Pin v14 for now.'),
    'Plan checkout-v2, answer to q3 ("Pin the SDK to v14 or v15?"): Pin v14 for now. — record it with plan answer q3 "<this answer>" --plan checkout-v2, then carry on with the plan.');
});

test('answerMsg collapses every whitespace run, newlines included, and trims', () => {
  const m = plan2.answerMsg('t', { id: 'q1', q: '  Two\n lines?  ' }, '  first line\n\n  second\tline  ');
  assert.strictEqual(m, 'Plan t, answer to q1 ("Two lines?"): first line second line — record it with plan answer q1 "<this answer>" --plan t, then carry on with the plan.');
  assert.ok(!/[\r\n\t]/.test(m));
});

test('answerMsg clips the question to 160 chars with an ellipsis', () => {
  const m = plan2.answerMsg('t', { id: 'q1', q: 'x'.repeat(200) }, 'ok');
  assert.ok(m.includes(`("${'x'.repeat(159)}…")`));
  assert.ok(plan2.answerMsg('t', { id: 'q1', q: 'y'.repeat(160) }, 'ok').includes(`("${'y'.repeat(160)}")`));
});

test('answerMsg refuses an empty or too long answer after collapsing', () => {
  assert.strictEqual(plan2.answerMsg('t', W, ''), null);
  assert.strictEqual(plan2.answerMsg('t', W, ' \n\t '), null);
  assert.strictEqual(plan2.answerMsg('t', W, null), null);
  assert.ok(plan2.answerMsg('t', W, 'a'.repeat(2000)));
  assert.strictEqual(plan2.answerMsg('t', W, 'a'.repeat(2001)), null);
  assert.ok(plan2.answerMsg('t', W, 'a'.repeat(1000) + '\n\n\n' + 'b'.repeat(999)));
});

const classes = () => {
  const on = new Set();
  return { add: c => on.add(c), remove: c => on.delete(c), contains: c => on.has(c), toggle: (c, v) => (v ?? !on.has(c)) ? on.add(c) : on.delete(c) };
};
const fakeDom = () => {
  const listeners = [];
  const body = [];
  const node = (tag, attrs, kids) => {
    const n = { tag, attrs: attrs || {}, kids: kids.flat(Infinity).filter(k => k != null && k !== false), classList: classes(), get childNodes() { return this.kids; } };
    n.remove = () => { const i = body.indexOf(n); if (i >= 0) body.splice(i, 1); };
    n.append = (...k) => n.kids.push(...k);
    n.listeners = {};
    n.addEventListener = (type, fn) => { n.listeners[type] = fn; };
    n.replaceChildren = (...k) => { if (k.some(x => x == null || x === false || Array.isArray(x))) throw new Error('replaceChildren would print this as text'); n.kids = k; };
    n.querySelector = () => null;
    n.isConnected = true;
    n.focus = () => { document.activeElement = n; };
    return n;
  };
  const text = n => n == null ? '' : typeof n === 'object' ? n.kids.map(text).join('') : String(n);
  const document = {
    addEventListener(type, fn, cap) { listeners.push({ type, fn, cap }); },
    removeEventListener(type, fn, cap) { const i = listeners.findIndex(l => l.type === type && l.fn === fn && l.cap === cap); if (i >= 0) listeners.splice(i, 1); },
    getElementById: () => null,
    body: { append: (...k) => body.push(...k) },
  };
  const key = k => { const ev = { key: k, preventDefault() {}, stopPropagation() {} }; for (const l of listeners.filter(x => x.type === 'keydown')) l.fn(ev); };
  return { document, body, listeners, key, text, h: (tag, attrs, ...kids) => node(tag, attrs, kids), ico: () => null, gl: (label) => [label] };
};

test('sheet keeps one open at a time and closes on Escape, once', () => {
  const dom = fakeDom();
  const p = boot({ document: dom.document, h: dom.h, ico: dom.ico, gl: dom.gl });
  const closed = [];
  const close1 = p.sheet({ title: 'A', body: 'a', onClose: () => closed.push('A') });
  assert.strictEqual(dom.body.length, 2);
  p.sheet({ title: 'B', body: 'b', onClose: () => closed.push('B') });
  assert.deepStrictEqual(closed, ['A']);
  assert.strictEqual(dom.body.length, 2);
  close1();
  assert.deepStrictEqual(closed, ['A']);
  dom.key('Escape');
  assert.deepStrictEqual(closed, ['A', 'B']);
  assert.strictEqual(dom.body.length, 0);
  assert.strictEqual(dom.listeners.filter(l => l.type === 'keydown').length, 0);
});

test('the panel shows one quiet questions row with the count and what the questions block', () => {
  const dom = fakeDom();
  const p = boot({ document: dom.document, h: dom.h, ico: dom.ico, gl: dom.gl });
  const row = p.questionsRow({ id: 'a/b', waiting: [{ id: 'q1', q: 'x', blocks: ['T9'] }, { id: 'q2', q: 'y', blocks: ['T9', 'T10'] }, { id: 'q3', q: 'z', blocks: [] }] });
  assert.strictEqual(row.attrs.class, 'fp2-qrow');
  assert.strictEqual(dom.text(row), '3 open questionsblocks T9 · T10');
  assert.strictEqual(dom.text(p.questionsRow({ id: 'a/b', waiting: [{ id: 'q1', q: 'x', blocks: [] }] })), '1 open question');
});

const sendBoot = (sessions, active, extra = {}) => {
  const calls = { api: [], toast: [] };
  const p = boot({
    S: { settings: { plans: true }, runtime: { sessions } }, TERM: { open: false, active },
    claudeOf: name => (sessions.find(s => s.name === name) || {}).claude || null,
    sessTitle: s => 'L:' + s.name,
    api: async (path, body) => { calls.api.push([path, body]); if (extra.fail) throw new Error(extra.fail); return { ok: true }; },
    toast: (msg, kind) => calls.toast.push([msg, kind]),
  });
  return { p, calls };
};
const sess = (name, claude) => ({ name, claude });

test('sendToSession sends to the active session when it runs the plan, else to the first plan session', async () => {
  const sessions = [sess('claude-a', { state: 'idle' }), sess('claude-b', { state: 'working' })];
  const one = sendBoot(sessions, 'claude-b');
  assert.strictEqual(await one.p.sendToSession({ sessions: ['claude-a', 'claude-b'] }, 'hi'), true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(one.calls.api)), [['send', { session: 'claude-b', text: 'hi' }]]);
  assert.deepStrictEqual(one.calls.toast, []);
  const two = sendBoot(sessions, 'claude-x');
  await two.p.sendToSession({ sessions: ['claude-a', 'claude-b'] }, 'hi');
  assert.strictEqual(two.calls.api[0][1].session, 'claude-a');
  assert.deepStrictEqual(two.calls.toast, [['Sent to L:claude-a', 'ok']]);
});

test('sendToSession refuses with a toast when nothing live runs the plan, or at a permission prompt', async () => {
  const cases = [
    [[], { sessions: [] }, 'No live session runs this plan'],
    [[sess('claude-a', { state: 'ended' })], { sessions: ['claude-a'] }, 'No live session runs this plan'],
    [[sess('claude-a', null)], { sessions: ['claude-a'] }, 'No live session runs this plan'],
    [[sess('claude-a', { state: 'permission' })], { sessions: ['claude-a'] }, 'Claude is at a permission prompt — answer it first'],
  ];
  for (const [sessions, plan, msg] of cases) {
    const { p, calls } = sendBoot(sessions, 'claude-a');
    assert.strictEqual(await p.sendToSession(plan, 'hi'), false, msg);
    assert.deepStrictEqual(calls.api, []);
    assert.deepStrictEqual(calls.toast, [[msg, 'err']]);
  }
  const chat = sendBoot([sess('claude-c', { state: 'idle', mode: 'chat', draft: 'x' })], 'claude-c');
  assert.strictEqual(await chat.p.sendToSession({ sessions: ['claude-c'] }, 'hi'), true);
});

test('sendToSession and saveAnswer toast the server error and report failure', async () => {
  const { p, calls } = sendBoot([sess('claude-a', { state: 'idle' })], 'claude-a', { fail: 'busy' });
  assert.strictEqual(await p.sendToSession({ sessions: ['claude-a'] }, 'hi'), false);
  assert.strictEqual(await p.saveAnswer('a/b', 'q1', 'yes'), false);
  assert.deepStrictEqual(calls.toast, [['busy', 'err'], ['busy', 'err']]);
});

test('saveAnswer posts to plan-answer and reloads the plans', async () => {
  const { p, calls } = sendBoot([], null);
  assert.strictEqual(await p.saveAnswer('demo-app/search-v2', 'q1', 'copy them'), true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(calls.api[0])), ['plan-answer', { id: 'demo-app/search-v2', q: 'q1', text: 'copy them' }]);
  assert.deepStrictEqual(calls.api[1], ['plans?v=2', undefined]);
});

const detail = {
  topic: 'checkout',
  phases: [
    { n: 1, name: 'Shell and connect with a very long phase title that gets cut off', done: 1, total: 2, tasks: [
      { id: 'T1', title: 'Build the shell', status: 'done', model: 'Opus', body: 'Card one', by: [], gate: { ok: true, text: 'npm test all green' } },
      { id: 'T2', title: 'Wire the stepper to the router', status: 'blocked', model: 'Sonnet', body: '', by: ['q1'], gate: null },
    ] },
    { n: 2, name: 'Polish', done: 0, total: 0, tasks: [] },
  ],
  timeline: [
    ev('start', { task: 'T1' }), ev('done', { task: 'T1', gate: { ok: true, text: 'npm test all green' } }),
    ev('ask', { q: 'q1', task: 'T2', text: 'Pin the SDK to v14 or v15 for the checkout flow?' }),
    ev('note', { text: 'phase level note' }),
  ],
};
const detailBoot = () => {
  const dom = fakeDom();
  return { dom, p: boot({ document: dom.document, h: dom.h, ico: dom.ico, gl: dom.gl }) };
};
const find = (n, pred, out = []) => {
  if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids) find(k, pred, out); }
  return out;
};
const navStub = () => { const calls = []; return { calls, nav: { task: id => calls.push('task ' + id), phase: n => calls.push('phase ' + n) } }; };

test('phaseSheet shows the full title, every task with status and what it waits on, and the phase log in full', () => {
  const { dom, p } = detailBoot();
  const { calls, nav } = navStub();
  const s = p.phaseSheet({ topic: 'checkout' }, detail, 1, nav);
  const t = dom.text(s.body);
  assert.strictEqual(s.title, 'Phase 1');
  assert.ok(t.includes('Shell and connect with a very long phase title that gets cut off'));
  assert.ok(t.includes('Build the shell') && t.includes('Wire the stepper to the router'));
  assert.ok(t.includes('waits on q1'));
  assert.ok(t.includes('1/2 tasks done'));
  assert.ok(t.includes('phase level note'));
  const rows = find(s.body, n => n.tag === 'button' && n.attrs.class === 'fp2-dtr');
  assert.strictEqual(rows.length, 2);
  rows[1].attrs.onclick();
  assert.deepStrictEqual(calls, ['task T2']);
  assert.strictEqual(p.phaseSheet({ topic: 'checkout' }, detail, 9, nav), null);
});

test('taskSheet shows title, model, phase, gate with time, its log and the card body', () => {
  const { dom, p } = detailBoot();
  const { calls, nav } = navStub();
  const s = p.taskSheet({ topic: 'checkout' }, detail, 'T1', nav);
  const t = dom.text(s.body);
  assert.strictEqual(s.title, 'Task T1');
  for (const part of ['Build the shell', 'Opus', 'done', 'P1 Shell and connect', '✓ npm test all green', 'started', 'Card one']) assert.ok(t.includes(part), part);
  assert.ok(find(s.body, n => n.attrs.class === 'fp2-dgate ok').length === 1);
  find(s.body, n => n.attrs.class === 'fp2-dlink')[0].attrs.onclick();
  assert.deepStrictEqual(calls, ['phase 1']);
  const w = dom.text(p.taskSheet({ topic: 'checkout' }, detail, 'T2', nav).body);
  assert.ok(w.includes('waits on q1') && w.includes('Pin the SDK to v14 or v15 for the checkout flow?') && w.includes('No task card.'));
  assert.strictEqual(p.taskSheet({ topic: 'checkout' }, detail, 'T9', nav), null);
});

test('the plan head lets the phase name shrink', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-plan2.css'), 'utf8');
  assert.ok(!/\.fp2-head \.dim\s*\{/.test(css));
  const rule = /\.fp2-phase \{([^}]*)\}/.exec(css)[1];
  for (const part of ['min-width: 0', 'overflow: hidden', 'text-overflow: ellipsis', 'white-space: nowrap']) assert.ok(rule.includes(part), part);
});

const UPDATE_BASE = t => `Update the plan ${t} with the plan CLI: plan show --plan ${t}, edit plan.md at the path from plan path --plan ${t}, status changes only through plan start|done|fail|ask|answer|next|note. New work becomes new steps; if the plan was finished, run plan reopen --plan ${t} after adding them. Do not change frozen contracts without asking me. Then tell me in a few lines what changed, and start on the new steps only if I said so.`;
const MAKE_BASE = 'Make a plan for this session with the plan CLI (plan new <topic> --title "<title>", then phases and task cards as in plan help, contracts first). Show me the plan and wait for my go before starting work.';

test('updateMsg and makeMsg build the exact one-line messages, with or without a note', () => {
  assert.strictEqual(plan2.updateMsg('checkout-v2', ''), UPDATE_BASE('checkout-v2'));
  assert.strictEqual(plan2.updateMsg('checkout-v2', ' \n\t '), UPDATE_BASE('checkout-v2'));
  assert.strictEqual(plan2.updateMsg('checkout-v2', '  drop\n\nT4,   add  a task\t'), UPDATE_BASE('checkout-v2') + ' Note: drop T4, add a task');
  assert.strictEqual(plan2.makeMsg(''), MAKE_BASE);
  assert.strictEqual(plan2.makeMsg('  rate\nlimits '), MAKE_BASE + ' Note: rate limits');
  assert.ok(!/\n/.test(plan2.makeMsg('a\nb')));
});

test('updateMsg and makeMsg refuse a note over 2000 characters after collapsing', () => {
  assert.strictEqual(plan2.updateMsg('t', 'a'.repeat(2001)), null);
  assert.strictEqual(plan2.makeMsg('a'.repeat(2001)), null);
  assert.ok(plan2.makeMsg('a'.repeat(1000) + '\n\n\n' + 'b'.repeat(999)));
  assert.ok(plan2.updateMsg('t', 'a'.repeat(2000)));
});

const noteBoot = (sessions, active) => {
  const dom = fakeDom();
  const calls = { api: [] };
  const p = boot({
    document: dom.document, h: dom.h, ico: dom.ico, gl: dom.gl, requestAnimationFrame() {},
    S: { settings: { plans: true }, runtime: { sessions } }, TERM: { open: false, active },
    claudeOf: name => (sessions.find(s => s.name === name) || {}).claude || null,
    sessTitle: s => 'L:' + s.name, toast() {},
    api: async (path, body) => { calls.api.push([path, JSON.parse(JSON.stringify(body))]); return { ok: true }; },
  });
  return { dom, p, calls };
};

test('Make a plan sheet previews exactly what is sent and sends it to the active session', async () => {
  const { dom, p, calls } = noteBoot([sess('claude-a', { state: 'idle' })], 'claude-a');
  p.openMake('claude-a');
  const body = dom.body[1];
  const ta = find(body, n => n.tag === 'textarea')[0];
  const pv = () => dom.text(find(body, n => n.attrs.class === 'fp2-sh-pv')[0]);
  const send = find(body, n => n.attrs.class && n.attrs.class.includes('fp2-sh-go'))[0];
  assert.ok(pv().endsWith(p.makeMsg('')));
  assert.strictEqual(send.disabled, false);
  ta.value = 'rate\nlimits';
  ta.listeners.input();
  assert.ok(pv().endsWith(p.makeMsg('rate limits')));
  await send.onclick();
  assert.deepStrictEqual(calls.api, [['send', { session: 'claude-a', text: MAKE_BASE + ' Note: rate limits' }]]);
  assert.strictEqual(dom.body.length, 0);
});

test('Make a plan sheet blocks Send over the limit and keeps the sheet when the send is refused', async () => {
  const { dom, p, calls } = noteBoot([sess('claude-a', { state: 'permission' })], 'claude-a');
  p.openMake('claude-a');
  const body = dom.body[1];
  const ta = find(body, n => n.tag === 'textarea')[0];
  const send = find(body, n => n.attrs.class && n.attrs.class.includes('fp2-sh-go'))[0];
  ta.value = 'x'.repeat(2001);
  ta.listeners.input();
  assert.strictEqual(send.disabled, true);
  assert.ok(dom.text(find(body, n => n.attrs.class === 'fp2-sh-pv')[0]).includes('Too long: 2001 of 2000'));
  ta.value = 'ok';
  ta.listeners.input();
  await send.onclick();
  assert.deepStrictEqual(calls.api, []);
  assert.strictEqual(dom.body.length, 2);
});

test('the Options menu offers only Make a plan for a live Claude session', async () => {
  const alone = await lifeBoot({ sums: [] });
  assert.deepStrictEqual(optItems(alone).map(i => i.label), ['Make a plan…']);
  const org = await lifeBoot({ sums: [plan('web/a', 'web'), plan('web/b', 'web')] });
  assert.deepStrictEqual(optItems(org).map(i => i.label), ['Make a plan…']);
  const ended = await lifeBoot({ sums: [], claude: { state: 'ended' } });
  const make = optItem(ended, 'Make a plan');
  assert.strictEqual(make.disabled, true);
  assert.strictEqual(make.sub, 'No live session runs this plan');
});

const FIN_AT = '2026-10-04T11:52:00.000Z';
const plan = (id, projectId, extra = {}) => ({
  id, topic: id.split('/').pop(), title: id, projectId, archived: null, sessions: [], offered: [], waiting: [], done: 1, total: 2, pct: 50, complete: false,
  phase: null, lastGate: null, now: null, next: null, mtime: 1, finished: false, finishedAt: null, ...extra,
});
const finishedPlan = (id, projectId, extra = {}) => plan(id, projectId, { done: 2, pct: 100, complete: true, finished: true, finishedAt: FIN_AT, ...extra });
const tick = () => Array.from({ length: 6 }).reduce(wait => wait.then(() => new Promise(r => setImmediate(r))), Promise.resolve());

const lifeBoot = async ({ sums, archived = [], files = false, stored = null, phone = false, active = 'claude-a', project = 'web', fail = null, failList = null, post = null, claude = { state: 'idle' }, requests = [], detail = { phases: [], timeline: [], waiting: [], mtime: 1 } }) => {
  const dom = fakeDom();
  const reg = {};
  const h = (tag, attrs, ...kids) => {
    const n = dom.h(tag, attrs, ...kids);
    if (attrs && attrs.id) {
      reg[attrs.id] = n;
      const drop = n.remove;
      n.remove = () => { drop(); delete reg[attrs.id]; };
    }
    return n;
  };
  dom.document.getElementById = id => reg[id] || null;
  const main = { style: { setProperty() {} }, classList: { contains: () => false, toggle() {}, remove() {} }, append() {}, prepend() {} };
  const calls = { api: [], toast: [], feat: [], saved: [], opened: [], undo: [], chat: [] };
  const store = { sums, archived, requests };
  const modalRoot = dom.h('div', { id: 'modal' });
  modalRoot.classList.add('hidden');
  const filesState = { on: files };
  const FEAT = { peek: { filesOn: () => filesState.on }, pane: { glide: change => change() } };
  const S = { settings: { plans: true }, projects, runtime: { sessions: [{ name: active, project, claude }] } };
  const TERM = { open: true, active, view: {} };
  const p = boot({
    document: dom.document, h, ico: dom.ico, gl: dom.gl, requestAnimationFrame() {}, S,
    FEAT,
    feat: (hook, ...a) => { calls.feat.push([hook, ...a]); return []; },
    localStorage: { getItem: () => stored, setItem: (k, v) => calls.saved.push(JSON.parse(v)) },
    TERM, matchMedia: () => ({ matches: phone }), openTerm: name => { calls.opened.push(name); TERM.showList = false; }, renderChatPane: force => calls.chat.push(force),
    window: { dispatchEvent() {} }, Event: class {}, setTimeout: (fn, ms) => ms >= 8000 ? setTimeout(fn, ms).unref() : setTimeout(fn, ms), clearTimeout,
    $: sel => sel === '#modal' ? modalRoot : sel === '.termmain' ? main : sel === '#toasts' ? { append: el => calls.undo.push(el) } : { after() {} },
    claudeOf: name => (S.runtime.sessions.find(x => x.name === name) || {}).claude || null,
    restingState: cl => ['idle', 'needs-you'].includes(cl.state),
    sessTitle: x => x.name, ago: () => '3d', toast: (msg, kind) => calls.toast.push([msg, kind]),
    api: async (path, body) => {
      calls.api.push(body ? [path, JSON.parse(JSON.stringify(body))] : [path]);
      if (path === 'plans?v=2') return { plans: store.sums, requests: store.requests };
      if (path === 'plans?v=2&archived=1') {
        if (failList) throw new Error(failList);
        return { plans: [...store.sums, ...store.archived] };
      }
      if (path.startsWith('plan/')) return detail;
      if (fail) throw new Error(fail);
      return post(store, path, body);
    },
  });
  p.onState();
  await tick();
  const panel = () => { const el = reg['fp2-panel']; return el && !el.classList.contains('leaving') ? el : null; };
  const byClass = cls => find(panel(), n => n.attrs.class && n.attrs.class.split(' ').includes(cls));
  const button = label => find(panel(), n => n.tag === 'button' && dom.text(n).includes(label));
  const topic = () => dom.text(byClass('fp2-ptopic')[0]) || byClass('fp2-ptopic')[0].textContent;
  const paths = () => calls.api.map(c => c[0]);
  const openActions = () => byClass('fp2-act-b')[0].attrs.onclick();
  const menuItems = () => find(panel(), n => n.attrs.role === 'menuitem');
  const dialog = () => dom.body.find(n => n.attrs.role === 'dialog') || null;
  const dialogButton = label => find(dialog(), n => n.tag === 'button' && dom.text(n) === label)[0];
  const scrim = () => dom.body.find(n => n.attrs.class === 'fp2-sh-scrim');
  const modal = () => modalRoot.classList.contains('hidden') ? null : modalRoot;
  const inModal = cls => find(modal(), n => n.attrs.class && n.attrs.class.split(' ').includes(cls));
  const modalButton = label => find(modal(), n => n.tag === 'button' && dom.text(n) === label)[0];
  const openAll = async () => { p.openAll(); await tick(); };
  const press = async n => { n.attrs.onclick(); await tick(); };
  const card = label => inModal('fp2-lr').find(n => dom.text(n).includes(label));
  const progress = label => inModal('fp2-it').find(n => dom.text(n).includes(label));
  const arows = () => inModal('fp2-arow');
  const openArchived = async () => { await openAll(); await press(inModal('segb')[1]); };
  const heading = () => dom.text(inModal('fp2-ptopic')[0]);
  const footButton = () => find(byClass('fp2-foot')[0], n => n.tag === 'button')[0];
  const closeBtn = () => byClass('fp2-x').find(n => n.attrs['aria-label'] === 'close plan');
  const panelText = () => dom.text(panel());
  return { dom, p, S, TERM, FEAT, filesState, calls, store, panel, byClass, button, topic, paths, openActions, menuItems, reg, dialog, dialogButton, scrim, footButton, closeBtn, panelText, modalRoot, modal, inModal, modalButton, openAll, press, card, progress, arows, openArchived, heading };
};

const optItems = t => [].concat(t.p.sessMenu(t.TERM.active, {}, t.S.runtime.sessions[0].claude) || []);
const optItem = (t, label) => optItems(t).find(i => i.label.startsWith(label));
const planBtn = t => t.p.termBar(t.TERM.active);
const planBtnText = t => t.dom.text(planBtn(t));
const clockOf = iso => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const dateOf = ts => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });

test('the actions menu has Edit plan, New plan, Leave this plan and Complete anyway, nothing else', async () => {
  const t = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'], done: 3, total: 7 })] });
  t.openActions();
  assert.deepStrictEqual(t.menuItems().map(n => t.dom.text(n)), ['Edit plan…Tell Claude what to change', 'New plan…Ask Claude to make a plan', 'Leave this planThis chat stops working on it; the plan stays', 'Complete anyway4 steps still open']);
  assert.deepStrictEqual(t.byClass('fp2-actm')[0].kids.map(k => k.attrs.class), ['mi', 'mi', 'mi', 'sep', 'mi']);
});

test('Complete anyway says one step in the singular and is gone with nothing open', async () => {
  const one = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'], done: 1, total: 2 })] });
  one.openActions();
  assert.strictEqual(one.dom.text(one.menuItems()[3]), 'Complete anyway1 step still open');
  const done = await lifeBoot({ sums: [finishedPlan('web/one', 'web', { sessions: ['claude-a'] })] });
  done.openActions();
  assert.deepStrictEqual(done.menuItems().map(n => done.dom.text(n)), ['Edit plan…Tell Claude what to change', 'New plan…Ask Claude to make a plan', 'Leave this planThis chat stops working on it; the plan stays']);
  assert.deepStrictEqual(done.byClass('fp2-actm')[0].kids.map(k => k.attrs.class), ['mi', 'mi', 'mi']);
});

test('a finished plan shows a green bar and All done, without a badge or a finished footer', async () => {
  const t = await lifeBoot({ sums: [finishedPlan('web/one', 'web', { sessions: ['claude-a'] })] });
  assert.strictEqual(t.dom.text(t.byClass('fp2-pstate')[0]), 'All done');
  assert.strictEqual(t.byClass('fp2-badge-h').length, 0);
  assert.strictEqual(t.byClass('fp2-fin').length, 0);
  assert.ok(!t.panelText().includes('Finished'));
  assert.ok(!t.byClass('fp2-chip').length);
  const complete = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'], done: 2, total: 2, pct: 100, complete: true })] });
  assert.strictEqual(complete.dom.text(complete.byClass('fp2-pstate')[0]), 'All done');
});

test('an open plan shows its steps and phase, and no All done', async () => {
  const t = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'], done: 3, total: 7, pct: 43, phase: { n: 2, of: 4, name: 'Build' } })] });
  assert.strictEqual(t.dom.text(t.byClass('fp2-pmeta')[0]), '43% · 3 of 7 stepsPhase 2 of 4');
  assert.strictEqual(t.byClass('fp2-pstate').length, 0);
});

test('the head has one bar as wide as the share of done steps', async () => {
  const t = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'], done: 3, total: 7, pct: 43 })] });
  assert.strictEqual(t.byClass('head').length, 1);
  assert.deepStrictEqual(t.byClass('head')[0].kids.map(n => n.attrs.style), ['width:43%']);
});

test('an open plan has no Complete button at the bottom, a done one has it in green', async () => {
  const many = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'], done: 3, total: 7 })] });
  assert.strictEqual(many.footButton(), undefined);
  const done = await lifeBoot({ sums: [finishedPlan('web/one', 'web', { sessions: ['claude-a'] })] });
  assert.ok(!done.footButton().attrs.disabled);
  assert.ok(done.footButton().attrs.class.includes('grn'));
  assert.strictEqual(done.dom.text(done.footButton()), '✓ Complete plan');
  const early = await lifeBoot({ sums: [finishedPlan('web/one', 'web', { sessions: ['claude-a'], done: 1, total: 2, pct: 50, complete: false })] });
  assert.ok(early.footButton().attrs.class.includes('grn'));
  const empty = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'], done: 0, total: 0, pct: 0 })] });
  assert.ok(empty.footButton().attrs.class.includes('grn'));
});

const archivePost = (store, path, body) => {
  store.sums = store.sums.filter(x => x.id !== body.id);
  store.requests = store.requests.filter(x => x.id !== body.id);
  return { ok: true, id: body.id.replace('/', '/_archive/2026-11-04-') };
};

const footTexts = t => find(t.byClass('fp2-foot')[0], n => n.tag === 'button').map(n => t.dom.text(n));
const completeAnyway = async t => {
  t.openActions();
  t.menuItems()[3].attrs.onclick();
  t.dialogButton('Complete').attrs.onclick();
  await tick();
};

test('Complete on a finished plan asks nothing, keeps the panel open and shows Undo, which restores it', async () => {
  const own = finishedPlan('web/own', 'web', { sessions: ['claude-a'] });
  const t = await lifeBoot({ sums: [own], post: (store, path, body) => {
    if (path === 'plan-restore') { store.sums = [plan('web/own', 'web', { done: 2, total: 2, complete: true })]; return { ok: true, id: 'web/own' }; }
    return archivePost(store, path, body);
  } });
  await t.press(t.footButton());
  assert.strictEqual(t.dialog(), null);
  assert.deepStrictEqual(t.calls.api.find(c => c[0] === 'plan-complete'), ['plan-complete', { id: 'web/own' }]);
  assert.strictEqual(t.topic(), 'own');
  assert.strictEqual(t.dom.text(t.byClass('fp2-did')[0]), 'Completed · archivedUndo');
  assert.strictEqual(t.byClass('fp2-act-b').length, 0);
  assert.strictEqual(t.calls.undo.length, 0);
  await t.press(t.button('Undo')[0]);
  assert.deepStrictEqual(t.calls.api.find(c => c[0] === 'plan-restore'), ['plan-restore', { id: 'web/_archive/2026-11-04-own' }]);
  assert.ok(t.panelText().includes('Open again. No chat holds it now.'));
  assert.deepStrictEqual(t.calls.toast, []);
});

test('the Completed panel stays until it is closed', async () => {
  const t = await lifeBoot({ sums: [finishedPlan('web/own', 'web', { sessions: ['claude-a'] })], post: archivePost });
  await t.press(t.footButton());
  t.p.onState();
  await tick();
  assert.ok(t.panelText().includes('Completed · archived'));
  await t.press(planBtn(t));
  assert.strictEqual(t.panel(), null);
  await t.press(planBtn(t));
  assert.ok(t.panelText().includes('No plan in this chat'));
});

test('the Completed panel gives way when the chat gets another plan', async () => {
  const t = await lifeBoot({ sums: [finishedPlan('web/own', 'web', { sessions: ['claude-a'] })], post: archivePost });
  await t.press(t.footButton());
  t.store.sums = [plan('web/next', 'web', { sessions: ['claude-a'] })];
  t.p.live();
  await tick();
  assert.strictEqual(t.topic(), 'next');
  assert.ok(!t.panelText().includes('Completed'));
});

test('completing from the modal removes the row, keeps the modal open and offers Undo', async () => {
  const own = plan('web/own', 'web', { sessions: ['claude-a'] });
  const other = finishedPlan('api/other', 'api', { loose: { reason: 'finished', since: FIN_AT } });
  const t = await lifeBoot({ sums: [own, other], requests: [request('api/other')], post: archivePost });
  await t.openAll();
  await t.press(find(t.card('other'), n => n.tag === 'button' && t.dom.text(n) === 'Complete')[0]);
  assert.strictEqual(t.dialog(), null);
  assert.ok(t.modal());
  assert.strictEqual(t.card('other'), undefined);
  assert.strictEqual(t.topic(), 'own');
  assert.ok(!t.panelText().includes('Completed'));
  assert.strictEqual(t.dom.text(t.calls.undo[0]), 'other completedUndo');
});

test('the finished card in the chat turns into a completed one and its Undo restores', async () => {
  const sums = [finishedPlan('web/one', 'web', { sessions: ['claude-a'] })];
  const t = await lifeBoot({ sums, requests: [request('web/one')], post: (store, path, body) => path === 'plan-restore' ? { ok: true, id: 'web/one' } : archivePost(store, path, body) });
  const before = t.p.requests('claude-a')[0];
  await t.press(find(before.card(), n => n.tag === 'button' && t.dom.text(n) === 'Complete')[0]);
  const after = t.p.requests('claude-a');
  assert.deepStrictEqual([...after.map(r => [r.id, r.at])], [[before.id, before.at]].map(x => [...x]));
  const done = after[0].card();
  assert.strictEqual(t.dom.text(find(done, n => n.attrs.class === 'fp2-fc-h')[0]).startsWith('Completed · archived'), true);
  await t.press(find(done, n => n.tag === 'button')[0]);
  assert.deepStrictEqual(t.calls.api.find(c => c[0] === 'plan-restore'), ['plan-restore', { id: 'web/_archive/2026-11-04-one' }]);
  assert.strictEqual(t.p.requests('claude-a').length, 0);
});

test('a refused Complete brings the row back with the error', async () => {
  const other = finishedPlan('api/other', 'api', { loose: { reason: 'finished', since: FIN_AT } });
  const t = await lifeBoot({ sums: [other], fail: 'no such plan' });
  await t.openAll();
  await t.press(t.modalButton('Complete'));
  assert.ok(t.card('other'));
  assert.deepStrictEqual(t.calls.toast, [['no such plan', 'err']]);
});
test('closing the panel slides it out before removing it, and reopening in time keeps the same panel', async () => {
  const t = await lifeBoot({ sums: [plan('web/own', 'web', { sessions: ['claude-a'] })] });
  const el = t.reg['fp2-panel'];
  assert.ok(el);
  planBtn(t).attrs.onclick();
  await tick();
  assert.strictEqual(t.reg['fp2-panel'], el);
  assert.ok(el.classList.contains('leaving'));
  planBtn(t).attrs.onclick();
  await tick();
  assert.strictEqual(t.reg['fp2-panel'], el);
  assert.ok(!el.classList.contains('leaving'));
  await new Promise(r => setTimeout(r, 300));
  assert.strictEqual(t.reg['fp2-panel'], el);
  planBtn(t).attrs.onclick();
  await tick();
  await new Promise(r => setTimeout(r, 300));
  assert.strictEqual(t.reg['fp2-panel'], undefined);
});

test('Complete anyway keeps its confirm and then keeps the panel open', async () => {
  const t = await lifeBoot({ sums: [plan('web/own', 'web', { sessions: ['claude-a'] })], post: archivePost });
  await completeAnyway(t);
  assert.ok(t.panelText().includes('Completed · archived'));
  assert.ok(optItem(t, 'Make a plan'));
});

test('phone: Complete on the session plan keeps the sheet with Undo', async () => {
  const t = await lifeBoot({ phone: true, sums: [finishedPlan('web/own', 'web', { sessions: ['claude-a'] })], post: archivePost });
  t.p.sessMenu('claude-a', {}, { state: 'idle' }).onclick();
  await tick();
  await t.press(t.footButton());
  assert.deepStrictEqual(t.calls.toast, []);
  assert.ok(t.panel().attrs.class.includes('sheet'));
  assert.ok(t.panelText().includes('Completed · archived'));
});
test('Complete refused by the server keeps the plan and shows the error as it is', async () => {
  const t = await lifeBoot({ sums: [plan('web/own', 'web', { sessions: ['claude-a'] })], fail: 'no such plan' });
  t.openActions();
  t.menuItems()[3].attrs.onclick();
  t.dialogButton('Complete').attrs.onclick();
  await tick();
  assert.deepStrictEqual(t.calls.toast, [['no such plan', 'err']]);
  assert.strictEqual(t.topic(), 'own');
});

test('a second press while Complete is running sends nothing', async () => {
  const t = await lifeBoot({ sums: [finishedPlan('web/own', 'web', { sessions: ['claude-a'] })], post: archivePost });
  const btn = t.footButton();
  btn.attrs.onclick();
  btn.attrs.onclick();
  await tick();
  assert.strictEqual(t.paths().filter(x => x === 'plan-complete').length, 1);
});

const POSTS = ['plan-finish', 'plan-archive', 'plan-complete', 'plan-step', 'plan-restore', 'plan-answer'];
const posted = t => t.paths().filter(x => POSTS.includes(x));
const ENTRIES = {
  'bottom button of a plan with no steps': { sums: () => [plan('web/one', 'web', { sessions: ['claude-a'], done: 0, total: 0 })], open: t => t.footButton().attrs.onclick() },
  'Complete anyway': { sums: () => [plan('web/one', 'web', { sessions: ['claude-a'] })], open: t => { t.openActions(); t.menuItems()[3].attrs.onclick(); } },
};
const okPost = (store, path, body) => ({ ok: true, id: body.id });

for (const [name, entry] of Object.entries(ENTRIES)) {
  test(`${name}: nothing is sent until Complete; Cancel, Esc and the scrim send nothing`, async () => {
    const t = await lifeBoot({ sums: entry.sums(), post: okPost });
    for (const dismiss of [() => t.dialogButton('Cancel').attrs.onclick(), () => t.dom.key('Escape'), () => t.scrim().attrs.onclick()]) {
      entry.open(t);
      await tick();
      assert.ok(t.dialog());
      assert.deepStrictEqual(posted(t), []);
      dismiss();
      await tick();
      assert.strictEqual(t.dialog(), null);
      assert.deepStrictEqual(posted(t), []);
      assert.deepStrictEqual(t.calls.toast, []);
    }
    entry.open(t);
    assert.deepStrictEqual(posted(t), []);
    t.dialogButton('Complete').attrs.onclick();
    await tick();
    assert.strictEqual(t.dialog(), null);
    assert.deepStrictEqual(t.calls.api.filter(c => POSTS.includes(c[0])), [['plan-complete', { id: 'web/one' }]]);
  });
}

const dialogTexts = t => [t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-top')[0]), t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-confirm')[0])];

test('every Complete asks with the same exact sheet', async () => {
  const want = ['Complete one?', 'It moves to Archived. You can open it there and restore it any time.CancelComplete'];
  for (const entry of Object.values(ENTRIES)) {
    const t = await lifeBoot({ sums: entry.sums() });
    entry.open(t);
    assert.deepStrictEqual(dialogTexts(t), want);
  }
});

test('New plan… is in the menu of every plan and opens the Make a plan sheet for the active session', async () => {
  const own = plan('web/own', 'web', { sessions: ['claude-a'] });
  const other = plan('api/other', 'api', { sessions: ['claude-other'] });
  for (const [sums, view] of [[[own], null], [[finishedPlan('web/one', 'web', { sessions: ['claude-a'] })], null], [[own, other], 'other']]) {
    const t = await lifeBoot({ sums });
    if (view) {
      await t.openAll();
      await t.press(t.progress(view));
      assert.strictEqual(t.heading(), view);
      await t.press(t.inModal('fp2-act-b')[0]);
    } else t.openActions();
    const item = (view ? t.inModal('mi') : t.menuItems()).find(n => t.dom.text(n).startsWith('New plan…'));
    assert.strictEqual(item.attrs.class, 'mi');
    item.attrs.onclick();
    assert.strictEqual(t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-top')[0]), 'Make a plan');
    assert.strictEqual(t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-hint')[0]), 'Goes to claude-a as a message.');
    assert.strictEqual(find(t.dialog(), n => n.attrs.class === 'fp2-sh-tp').length, 0);
  }
});

test('New plan… is disabled with the hint when the active session is not live', async () => {
  const t = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'] })], claude: { state: 'ended' } });
  t.openActions();
  const item = t.menuItems().find(n => t.dom.text(n).startsWith('New plan…'));
  assert.strictEqual(item.attrs.class, 'mi dis');
  assert.strictEqual(t.dom.text(item), 'New plan…No live session runs this plan');
});

test('a shell session gets nothing without its own plan, even when its org has plans', async () => {
  const t = await lifeBoot({ active: 'sh-1', claude: null, sums: [plan('web/one', 'web', { sessions: ['claude-a'] }), plan('api/two', 'api')] });
  assert.strictEqual(planBtn(t), null);
  assert.strictEqual(t.panel(), null);
  const empty = await lifeBoot({ active: 'sh-1', claude: null, sums: [] });
  assert.strictEqual(planBtn(empty), null);
});

test('a shell session that a plan is mapped to keeps its Plan button; a Claude session without one gets a plain button', async () => {
  const mapped = await lifeBoot({ active: 'sh-1', claude: null, sums: [plan('web/one', 'web', { sessions: ['sh-1'] })] });
  assert.ok(planBtn(mapped));
  assert.strictEqual(mapped.p.sessMenu('sh-1', {}, null), null);
  const claude = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-other'] })] });
  assert.strictEqual(planBtnText(claude), 'Plan');
  assert.strictEqual(find(planBtn(claude), n => n.attrs.class && n.attrs.class.includes('fp2-ring')).length, 0);
});

test('the Plan button shows the ring and done/total, a state mark for open questions, and the pressed state of the panel', async () => {
  const q = id => ({ id, text: id, blocks: [] });
  const t = await lifeBoot({ sums: [plan('web/own', 'web', { sessions: ['claude-a'], done: 3, total: 7, waiting: [q('q1'), q('q2')] })], stored: JSON.stringify({ 'claude-a': false }) });
  const btn = planBtn(t);
  assert.strictEqual(t.dom.text(btn), 'Plan3/7');
  assert.strictEqual(find(btn, n => n.attrs.class && n.attrs.class.includes('fp2-ring')).length, 1);
  assert.strictEqual(find(btn, n => n.attrs.class === 'fp2-dot').length, 1);
  assert.ok(btn.attrs.title.includes('2 waiting on you'));
  assert.strictEqual(btn.attrs['aria-pressed'], 'false');
  assert.ok(!btn.attrs.class.split(' ').includes('on'));
  btn.attrs.onclick();
  await tick();
  const pressed = planBtn(t);
  assert.strictEqual(pressed.attrs['aria-pressed'], 'true');
  assert.ok(pressed.attrs.class.split(' ').includes('on'));
  pressed.attrs.onclick();
  await tick();
  assert.strictEqual(planBtn(t).attrs['aria-pressed'], 'false');
  assert.strictEqual(t.panel(), null);
});

test('the Plan button is not drawn on a phone, and the bar key follows the panel', async () => {
  const phone = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  assert.strictEqual(planBtn(phone), null);
  const t = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'] })], stored: JSON.stringify({ 'claude-a': false }) });
  const closed = t.p.termBarKey();
  planBtn(t).attrs.onclick();
  await tick();
  assert.notStrictEqual(t.p.termBarKey(), closed);
});

test('the timeline names finish, reopen, restore and undo', () => {
  const { dom, p } = detailBoot();
  const { nav } = navStub();
  const d = { ...detail, timeline: [ev('finish', { text: 'marked finished' }), ev('reopen'), ev('restore'), ev('undo')] };
  const t = dom.text(p.phaseSheet({ topic: 'checkout' }, d, 1, nav).body);
  for (const part of ['finishedmarked finished', 'reopened', 'restored', 'unticked']) assert.ok(t.includes(part), part);
});

test('continueMsg and leaveMsg build the exact one-line messages', () => {
  const { p } = noteBoot([sess('claude-a', { state: 'idle' })], 'claude-a');
  assert.strictEqual(p.continueMsg('search-v2'), 'Continue the plan search-v2: run plan use search-v2, then plan show, and carry on with it.');
  assert.strictEqual(p.leaveMsg('search-v2'), 'This chat no longer works on the plan search-v2: run plan use --clear. The plan itself stays as it is. Do not work on it unless I ask.');
});

test('finishedWhen shows the clock on the same day and the date with the clock on any other day', () => {
  const { p } = noteBoot([sess('claude-a', { state: 'idle' })], 'claude-a');
  const at = new Date(2026, 10, 4, 13, 5);
  assert.strictEqual(p.finishedWhen(at.toISOString(), new Date(2026, 10, 4, 23, 59)), clockOf(at));
  assert.strictEqual(p.finishedWhen(at.toISOString(), new Date(2026, 10, 5, 0, 1)), `${dateOf(at)}, ${clockOf(at)}`);
  assert.strictEqual(p.finishedWhen(at.toISOString(), new Date(2025, 10, 4, 13, 5)), `${dateOf(at)}, ${clockOf(at)}`);
});

const sent = t => t.calls.api.filter(c => c[0] === 'send');

test('Leave this plan sends without asking, and is only there for the plan of the active session', async () => {
  const t = await lifeBoot({ post: () => ({ ok: true }), sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  t.openActions();
  find(t.byClass('fp2-actm')[0], n => t.dom.text(n).startsWith('Leave this plan') && n.attrs.role === 'menuitem')[0].attrs.onclick();
  await tick();
  assert.strictEqual(t.dialog(), null);
  assert.deepStrictEqual(sent(t), [['send', { session: 'claude-a', text: 'This chat no longer works on the plan one: run plan use --clear. The plan itself stays as it is. Do not work on it unless I ask.' }]]);
  const other = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-z'] })] });
  await planBtn(other).attrs.onclick();
  await tick();
  await other.openAll();
  await other.press(other.progress('one'));
  await other.press(other.inModal('fp2-act-b')[0]);
  assert.ok(!other.inModal('mi').some(n => other.dom.text(n).startsWith('Leave this plan')));
});

test('phone: no Plan button at the top of a session, ever', async () => {
  for (const sums of [[], [plan('web/one', 'web', { sessions: ['claude-a'] })], [plan('web/one', 'web', { offered: ['claude-a'] })]]) {
    const t = await lifeBoot({ phone: true, sums });
    assert.strictEqual(planBtn(t), null);
    assert.strictEqual(t.panel(), null);
  }
});

test('session Options: nothing for the own plan on a desktop or for a shell session', async () => {
  const desk = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  assert.strictEqual(desk.p.sessMenu('claude-a', {}, { state: 'idle' }), null);
  const shell = await lifeBoot({ phone: true, sums: [], active: 'sh-1', claude: null });
  assert.strictEqual(shell.p.sessMenu('sh-1', {}, null), null);
});

test('session Options with a plan: the topic and count, the open questions as a sub line, and it opens the panel', async () => {
  const q = id => ({ id, text: id, blocks: [] });
  const none = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { sessions: ['claude-a'], done: 3, total: 7 })] });
  const item = none.p.sessMenu('claude-a', {}, { state: 'idle' });
  assert.strictEqual(item.label, 'Plan · one 3/7');
  assert.strictEqual(item.sub, '');
  item.onclick();
  await tick();
  assert.strictEqual(none.topic(), 'one');
  item.onclick();
  assert.ok(none.panel());
  const single = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { sessions: ['claude-a'], waiting: [q('q1')] })] });
  assert.strictEqual(single.p.sessMenu('claude-a', {}, { state: 'idle' }).sub, '1 open question');
  const two = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { sessions: ['claude-a'], waiting: [q('q1'), q('q2')] })] });
  assert.strictEqual(two.p.sessMenu('claude-a', {}, { state: 'idle' }).sub, '2 open questions');
});

test('session Options without a plan: Make a plan, and on a phone the item that opens Plans', async () => {
  const labels = t => optItems(t).map(i => [i.label, i.sub, !!i.disabled]);
  const sums = [plan('web/one', 'web', { offered: ['claude-a'] })];
  assert.deepStrictEqual(labels(await lifeBoot({ sums })), [['Make a plan…', '', false]]);
  assert.deepStrictEqual(labels(await lifeBoot({ phone: true, sums })), [['Make a plan…', '', false], ['Plans', '1 open', false]]);
  assert.deepStrictEqual(labels(await lifeBoot({ phone: true, sums: [], claude: { state: 'ended' } })), [['Make a plan…', 'No live session runs this plan', true], ['Plans', '', false]]);
});

test('phone: the Plans item opens Plans with every open plan', async () => {
  const t = await lifeBoot({ phone: true, sums: [plan('web/one', 'web')] });
  t.p.sessMenu('claude-a', {}, { state: 'idle' })[1].onclick();
  await tick();
  assert.strictEqual(t.panel(), null);
  assert.ok(t.modal().kids[0].attrs.class.includes('phone'));
  assert.ok(t.progress('one'));
});

test('phone: a panel whose plan is gone says there is no plan', async () => {
  const t = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  t.p.sessMenu('claude-a', {}, { state: 'idle' }).onclick();
  await tick();
  t.store.sums = [];
  t.p.plan({ id: 'web/one', mtime: 2, removed: true });
  await new Promise(r => setTimeout(r, 200));
  assert.ok(t.panelText().includes('No plan in this chat'));
});
const TWO = { phases: [{ n: 1, name: 'A', done: 0, total: 2, tasks: [
  { id: 'T1', title: 'One', status: 'done', model: null, body: '', by: [], gate: null },
  { id: 'T2', title: 'Two', status: 'todo', model: null, body: '', by: [], gate: null },
] }], timeline: [{ ts: '2026-10-04T11:00:00.000Z', type: 'create', text: 'x' }], waiting: [], mtime: 1 };
const NEXT2 = { id: 'T2', title: 'Two', model: null };

test('a finished plan with open tasks shows no next chip; an unfinished one shows it', async () => {
  const open = await lifeBoot({ detail: TWO, sums: [plan('web/one', 'web', { sessions: ['claude-a'], next: NEXT2 })] });
  assert.strictEqual(open.byClass('fp2-nx').length, 1);
  const fin = await lifeBoot({ detail: TWO, sums: [finishedPlan('web/one', 'web', { sessions: ['claude-a'], next: NEXT2 })] });
  assert.strictEqual(fin.byClass('fp2-nx').length, 0);
});

test('the topic button tells the date of an old plan start, and only the clock for today', async () => {
  const started = t => t.byClass('fp2-ptopic')[0].attrs.title;
  const old = await lifeBoot({ detail: TWO, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  assert.ok(started(old).includes(`started ${dateOf('2026-10-04T11:00:00.000Z')}, ${clockOf('2026-10-04T11:00:00.000Z')}`));
  const now = new Date().toISOString();
  const today = await lifeBoot({ detail: { ...TWO, timeline: [{ ts: now, type: 'create', text: 'x' }] }, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  assert.ok(started(today).includes(`started ${clockOf(now)}`));
  assert.ok(!started(today).includes(`started ${dateOf(now)}`));
});

test('oneLine drops control characters from a message', () => {
  const m = plan2.answerMsg('t', { id: 'q1', q: 'a\u0007b\u001b[31m?' }, 'x\u0000y\u007fz');
  assert.ok(!/[\u0000-\u001f\u007f]/.test(m));
  assert.ok(m.includes('xyz') && m.includes('("ab[31m?")'));
  assert.ok(!/[\u0000-\u001f\u007f]/.test(plan2.makeMsg('n\u0008ote')));
});

test('phone: closing the terminal clears the open panel, so it does not reopen with the session', async () => {
  const t = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  t.p.sessMenu('claude-a', {}, { state: 'idle' }).onclick();
  await tick();
  assert.ok(t.panel());
  t.TERM.open = false;
  t.p.onState();
  assert.strictEqual(t.panel(), null);
  t.TERM.open = true;
  t.p.onState();
  assert.strictEqual(t.panel(), null);
});

test('phone: Claude going away clears the open panel, so it does not reopen when Claude is back', async () => {
  const t = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  t.p.sessMenu('claude-a', {}, { state: 'idle' }).onclick();
  await tick();
  assert.ok(t.panel());
  t.store.sums = [];
  t.p.live();
  await tick();
  assert.ok(t.panel());
  const claude = t.S.runtime.sessions[0].claude;
  t.S.runtime.sessions[0].claude = null;
  t.p.onState();
  assert.strictEqual(t.panel(), null);
  t.S.runtime.sessions[0].claude = claude;
  t.p.onState();
  assert.strictEqual(t.panel(), null);
});

test('phone: a sheet opened from session Options goes away with the terminal', async () => {
  const t = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { offered: ['claude-a'] })] });
  t.p.sessMenu('claude-a', {}, { state: 'idle' })[0].onclick();
  await tick();
  assert.ok(t.dialog());
  t.TERM.open = false;
  t.p.onState();
  assert.strictEqual(t.dialog(), null);
});

test('phone: turning plans off closes an open panel', async () => {
  const t = await lifeBoot({ phone: true, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  t.p.sessMenu('claude-a', {}, { state: 'idle' }).onclick();
  await tick();
  assert.ok(t.panel());
  t.S.settings.plans = false;
  t.p.onState();
  assert.strictEqual(t.panel(), null);
  assert.strictEqual(t.p.sessMenu('claude-a', {}, { state: 'idle' }), null);
});

const editOf = t => { t.openActions(); return t.menuItems()[0]; };

test('Edit plan opens the Edit sheet with Cancel and Send to Claude and sends the update message', async () => {
  const t = await lifeBoot({ post: () => ({ ok: true }), sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  const edit = editOf(t);
  assert.strictEqual(edit.attrs.class, 'mi');
  assert.strictEqual(t.dom.text(edit), 'Edit plan…Tell Claude what to change');
  edit.attrs.onclick();
  assert.strictEqual(t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-top')[0]), 'Edit one');
  assert.ok(t.dialogButton('Cancel'));
  await t.dialogButton('Send to Claude').onclick();
  assert.deepStrictEqual(t.calls.api.filter(c => c[0] === 'send'), [['send', { session: 'claude-a', text: UPDATE_BASE('one') }]]);
});

test('Edit plan with no live session stays in the menu, disabled with the hint', async () => {
  const t = await lifeBoot({ claude: { state: 'ended' }, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  const edit = editOf(t);
  assert.strictEqual(edit.attrs.class, 'mi dis');
  assert.strictEqual(t.dom.text(edit), 'Edit plan…No live session runs this plan');
});

test('the header shows only this chat plan name, and Plans carries the count of plans that need the owner', async () => {
  const one = await lifeBoot({ sums: [plan('web/own', 'web', { sessions: ['claude-a'] })] });
  assert.strictEqual(one.topic(), 'own');
  assert.strictEqual(one.dom.text(one.byClass('fp2-allb')[0]), 'Plans');
  const three = await lifeBoot({ sums: [plan('web/own', 'web', { sessions: ['claude-a'] }), plan('web/two', 'web'), finishedPlan('api/three', 'api', { loose: { reason: 'finished', since: FIN_AT } })] });
  assert.strictEqual(three.topic(), 'own');
  assert.strictEqual(three.dom.text(three.byClass('fp2-allb')[0]), 'Plans1');
});
const stepDetail = () => JSON.parse(JSON.stringify(TWO));
const ticks = t => t.byClass('fp2-tick');
const markOf = (t, i) => find(ticks(t)[i], n => n.attrs.class && n.attrs.class.startsWith('fp2-si'))[0];

test('a tick posts plan-step with done true, an untick with done false, with no confirm', async () => {
  const t = await lifeBoot({ detail: stepDetail(), post: okPost, sums: [plan('web/one', 'web', { sessions: ['claude-a'], next: NEXT2 })] });
  assert.deepStrictEqual(ticks(t).map(n => n.attrs['aria-checked']), ['true', 'false']);
  await ticks(t)[1].attrs.onclick();
  assert.strictEqual(t.dialog(), null);
  await ticks(t)[0].attrs.onclick();
  assert.strictEqual(t.dialog(), null);
  assert.deepStrictEqual(t.calls.api.filter(c => c[0] === 'plan-step'), [
    ['plan-step', { id: 'web/one', task: 'T2', done: true }],
    ['plan-step', { id: 'web/one', task: 'T1', done: false }],
  ]);
});

test('a pressed box shows its new state and takes no second press until the reply, then the row updates', async () => {
  const d = stepDetail();
  const gate = {};
  const t = await lifeBoot({ detail: d, sums: [plan('web/one', 'web', { sessions: ['claude-a'], next: NEXT2 })], post: (store, path, body) => new Promise(resolve => {
    gate.release = () => {
      d.phases[0].tasks[1].status = 'done';
      store.sums = [plan('web/one', 'web', { sessions: ['claude-a'], done: 2, pct: 100, complete: true, mtime: 2 })];
      resolve({ ok: true, id: body.id });
    };
  }) });
  const box = ticks(t)[1];
  const press = box.attrs.onclick();
  assert.strictEqual(ticks(t)[1].attrs.disabled, true);
  assert.strictEqual(ticks(t)[1].attrs['aria-checked'], 'true');
  assert.ok(ticks(t)[1].attrs.class.includes('busy'));
  assert.ok(markOf(t, 1).attrs.class.split(' ').includes('done'));
  await box.attrs.onclick();
  assert.strictEqual(t.paths().filter(x => x === 'plan-step').length, 1);
  gate.release();
  await press;
  await tick();
  assert.ok(!ticks(t)[1].attrs.disabled);
  assert.ok(!ticks(t)[1].attrs.class.includes('busy'));
  assert.strictEqual(ticks(t)[1].attrs['aria-checked'], 'true');
  assert.ok(t.footButton().attrs.class.includes('grn'));
});

test('a refused tick shows the error as it is and the box goes back', async () => {
  const t = await lifeBoot({ detail: stepDetail(), fail: 'plan has no repo marker', sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  await ticks(t)[1].attrs.onclick();
  assert.deepStrictEqual(t.calls.toast, [['plan has no repo marker', 'err']]);
  assert.strictEqual(ticks(t)[1].attrs['aria-checked'], 'false');
  assert.ok(!ticks(t)[1].attrs.disabled);
  assert.ok(!ticks(t)[1].attrs.class.includes('busy'));
  assert.ok(!markOf(t, 1).attrs.class.split(' ').includes('done'));
});

test('the current task is highlighted and its text opens the task sheet', async () => {
  const t = await lifeBoot({ detail: stepDetail(), sums: [plan('web/one', 'web', { sessions: ['claude-a'], next: NEXT2 })] });
  assert.strictEqual(t.byClass('cur').length, 1);
  assert.ok(t.dom.text(t.byClass('cur')[0]).startsWith('T2'));
  await t.byClass('fp2-task-t')[1].attrs.onclick();
  await tick();
  assert.strictEqual(t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-top')[0]).startsWith('Task T2'), true);
});

test('a finished plan has no current task to highlight', async () => {
  const t = await lifeBoot({ detail: stepDetail(), sums: [finishedPlan('web/one', 'web', { sessions: ['claude-a'], next: NEXT2 })] });
  assert.strictEqual(t.byClass('cur').length, 0);
});

const FOLD = { phases: [
  { n: 1, name: 'Old', done: 1, total: 1, tasks: [{ id: 'T1', title: 'One', status: 'done', model: null, body: '', by: [], gate: null }] },
  { n: 2, name: 'New', done: 0, total: 1, tasks: [{ id: 'T2', title: 'Two', status: 'todo', model: null, body: '', by: [], gate: null }] },
], timeline: [], waiting: [], mtime: 1 };

test('a finished phase folds unless it holds the current task, and its chevron opens it', async () => {
  const t = await lifeBoot({ detail: FOLD, sums: [plan('web/one', 'web', { sessions: ['claude-a'], next: NEXT2 })] });
  assert.deepStrictEqual(t.byClass('fp2-task-t').map(n => t.dom.text(n)), ['Two']);
  t.byClass('fp2-ph-tg')[0].attrs.onclick();
  assert.deepStrictEqual(t.byClass('fp2-task-t').map(n => t.dom.text(n)), ['One', 'Two']);
});

test('the step title opens its card in the task sheet and the round mark only flags the step', async () => {
  const d = stepDetail();
  d.phases[0].tasks[1].body = 'Card two';
  const t = await lifeBoot({ detail: d, post: okPost, sums: [plan('web/one', 'web', { sessions: ['claude-a'] })] });
  assert.ok(!t.panelText().includes('Card two'));
  await t.byClass('fp2-task-t')[1].attrs.onclick();
  await tick();
  assert.ok(t.dom.text(t.dialog()).includes('Card two'));
  assert.strictEqual(t.paths().filter(x => x === 'plan-step').length, 0);
  await ticks(t)[1].attrs.onclick();
  assert.strictEqual(t.paths().filter(x => x === 'plan-step').length, 1);
});

test('the next note is in the task sheet and not in the list', async () => {
  const t = await lifeBoot({ detail: stepDetail(), sums: [plan('web/one', 'web', { sessions: ['claude-a'], next: NEXT2, nextNote: 'Run the gate first' })] });
  assert.ok(!t.panelText().includes('Run the gate first'));
  assert.strictEqual(t.byClass('fp2-nx').length, 1);
  await t.byClass('fp2-task-t')[1].attrs.onclick();
  await tick();
  assert.ok(t.dom.text(t.dialog()).includes('NoteRun the gate first'));
});

const arch = (id, projectId, at, extra = {}) => plan(id, projectId, { topic: id.split('/').pop().slice(11), archived: at, done: 5, total: 5, pct: 100, ...extra });
const ARCHIVED_ONE = arch('web/_archive/2026-10-12-old-web', 'web', '2026-10-12T09:00:00.000Z');
const ARCHIVED_ORG = [
  ARCHIVED_ONE,
  arch('api/_archive/2026-10-28-new-api', 'api', '2026-10-28T09:00:00.000Z', { done: 6, total: 8 }),
  arch('other/_archive/2026-11-01-zed-one', 'other', '2026-11-01T09:00:00.000Z', { title: 'Search index' }),
];
const names = (t, nodes) => nodes.map(n => t.dom.text(find(n, x => x.attrs.class === 'fp2-cn')[0]));
const mixed = () => [
  plan('web/own', 'web', { sessions: ['claude-a'], done: 6, total: 12, pct: 50 }),
  plan('web/ask', 'web', { waiting: [{ id: 'q1', q: 'Copy or re-index?', blocks: [] }], loose: { reason: 'finished', since: FIN_AT } }),
  finishedPlan('web/fin', 'web', { loose: { reason: 'finished', since: FIN_AT } }),
  plan('web/old', 'web', { loose: { reason: 'quiet', since: '2026-12-01T10:00:00Z' } }),
  plan('api/run', 'api', { sessions: ['claude-z'], done: 1, total: 2, pct: 50 }),
];

test('Plans lists each plan once: questions, then finished, then abandoned, then in progress', async () => {
  const t = await lifeBoot({ sums: mixed(), requests: [request('web/fin'), request('web/ask')] });
  assert.strictEqual(t.dom.text(t.byClass('fp2-allb')[0]), 'Plans3');
  await t.openAll();
  assert.deepStrictEqual(t.inModal('fp2-gh').map(n => t.dom.text(n)), ['Needs you3', 'In progress2']);
  assert.deepStrictEqual(names(t, t.inModal('fp2-lr')), ['ask', 'fin', 'old']);
  assert.deepStrictEqual(names(t, t.inModal('fp2-it')), ['own', 'run']);
  assert.ok(t.dom.text(t.progress('own')).includes('this chat'));
  assert.ok(!t.dom.text(t.progress('run')).includes('this chat'));
  assert.ok(t.dom.text(t.progress('own')).includes('6/12'));
  const buttons = label => find(t.card(label), n => n.tag === 'button' && !/fp2-lr-[hl]/.test(n.attrs.class)).map(n => t.dom.text(n));
  const line = label => t.dom.text(find(t.card(label), n => n.attrs.class === 'fp2-lr-l')[0]);
  assert.strictEqual(line('ask'), 'Copy or re-index?');
  assert.strictEqual(line('fin'), 'All steps done');
  assert.strictEqual(line('old'), 'quiet 3d');
  assert.strictEqual(t.dom.text(find(t.card('old'), n => n.attrs.class === 'fp2-pj')[0]), 'storefront-web');
  assert.strictEqual(t.inModal('fp2-lr-ta').length, 0);
  assert.deepStrictEqual(buttons('ask'), ['Answer']);
  assert.deepStrictEqual(buttons('fin'), ['Complete', 'Keep open']);
  assert.deepStrictEqual(buttons('old'), ['Continue', 'Drop', 'Keep']);
});

test('Plans stays in the organization of the chat, its project first, and All shows the rest', async () => {
  const quiet = { loose: { reason: 'quiet', since: '2026-12-01T10:00:00Z' } };
  const sums = [plan('other/far', 'other', quiet), plan('api/near', 'api', quiet), plan('web/here', 'web', quiet)];
  const t = await lifeBoot({ sums, archived: ARCHIVED_ORG });
  await t.press(planBtn(t));
  assert.strictEqual(t.dom.text(t.byClass('fp2-allb')[0]), 'Plans2');
  assert.strictEqual(t.byClass('fp2-allb')[0].attrs.title, '2 plans need you in acme');
  await t.openAll();
  const scope = () => find(t.inModal('fp2-scope')[0], n => n.tag === 'button');
  assert.deepStrictEqual(scope().map(n => t.dom.text(n)), ['acme', 'All']);
  assert.deepStrictEqual(names(t, t.inModal('fp2-lr')), ['here', 'near']);
  await t.press(scope()[1]);
  assert.deepStrictEqual(names(t, t.inModal('fp2-lr')), ['here', 'near', 'far']);
  await t.press(t.inModal('segb')[1]);
  assert.strictEqual(t.arows().length, 3);
  await t.press(scope()[0]);
  assert.strictEqual(t.arows().length, 2);
});

test('Home, a link to another organization and a chat with no project show the plans of all', async () => {
  const sums = [plan('other/far', 'other'), plan('web/here', 'web')];
  const t = await lifeBoot({ sums });
  t.p.openAll(null, true);
  await tick();
  assert.strictEqual(t.inModal('fp2-it').length, 2);
  t.p.openAll('other/far');
  await tick();
  assert.strictEqual(t.inModal('fp2-it').length, 2);
  t.p.openAll('web/here');
  await tick();
  assert.deepStrictEqual(names(t, t.inModal('fp2-it')), ['here']);
  const none = await lifeBoot({ sums, project: null });
  await none.openAll();
  assert.strictEqual(none.inModal('fp2-it').length, 2);
  assert.strictEqual(none.inModal('fp2-scope').length, 0);
});

test('the panel never shows another chat plan or an archived one', async () => {
  const t = await lifeBoot({ sums: [plan('web/other', 'web', { sessions: ['claude-z'] })], archived: ARCHIVED_ORG });
  await t.press(planBtn(t));
  assert.strictEqual(t.topic(), 'Plan');
  assert.ok(t.panelText().includes('No plan in this chat'));
  assert.ok(!t.panelText().includes('other'));
  assert.ok(!t.paths().includes('plans?v=2&archived=1'));
  await t.press(t.byClass('fp2-allb')[0]);
  assert.ok(t.modal());
  t.dom.key('Escape');
  await t.press(t.button('New plan')[0]);
  assert.strictEqual(t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-top')[0]), 'Make a plan');
});

test('New plan in an empty panel is disabled on an ended session, Plans still opens', async () => {
  const t = await lifeBoot({ sums: [], archived: ARCHIVED_ORG, claude: { state: 'ended' } });
  await t.press(planBtn(t));
  assert.strictEqual(t.button('New plan')[0].attrs.disabled, true);
  await t.openAll();
  assert.ok(t.modal());
  assert.strictEqual(t.dom.text(t.inModal('fp2-anone')[0]), 'No open plans in acme.');
});

test('clicking this chat plan closes the modal and shows the panel', async () => {
  const t = await lifeBoot({ sums: mixed(), stored: JSON.stringify({ 'claude-a': false }) });
  assert.strictEqual(t.panel(), null);
  t.p.openAll();
  await tick();
  await t.press(t.progress('own'));
  assert.strictEqual(t.modal(), null);
  assert.strictEqual(t.topic(), 'own');
});

test('back from a plan returns to the same tab', async () => {
  const t = await lifeBoot({ project: null, sums: mixed(), archived: ARCHIVED_ORG });
  await t.openArchived();
  await t.press(t.arows()[1]);
  assert.strictEqual(t.heading(), 'new-api');
  assert.strictEqual(t.dom.text(t.inModal('fp2-back')[0]), '‹ Archived');
  await t.press(t.inModal('fp2-back')[0]);
  assert.strictEqual(t.arows().length, 3);
  assert.strictEqual(t.dom.text(t.inModal('segb').find(n => n.attrs.class.includes('on'))), 'Archived 3');
  await t.press(t.inModal('segb')[0]);
  await t.press(t.progress('run'));
  assert.strictEqual(t.dom.text(t.inModal('fp2-back')[0]), '‹ Plans');
  await t.press(t.inModal('fp2-back')[0]);
  assert.ok(t.progress('run'));
});

test('Esc goes one level: the menu, the plan, the list, and the panel below stays', async () => {
  const t = await lifeBoot({ sums: mixed() });
  await t.openAll();
  await t.press(t.progress('run'));
  await t.press(t.inModal('fp2-act-b')[0]);
  assert.strictEqual(t.inModal('fp2-actm').length, 1);
  t.dom.key('Escape');
  assert.strictEqual(t.inModal('fp2-actm').length, 0);
  assert.strictEqual(t.heading(), 'run');
  t.dom.key('Escape');
  assert.ok(t.modal());
  assert.ok(t.progress('run'));
  t.dom.key('Escape');
  assert.strictEqual(t.modal(), null);
  assert.strictEqual(t.topic(), 'own');
  assert.strictEqual(t.dom.listeners.filter(l => l.type === 'keydown').length, 0);
});

test('Esc on a sheet over the modal closes only the sheet', async () => {
  const t = await lifeBoot({ sums: mixed() });
  await t.openAll();
  await t.press(find(t.card('old'), n => n.tag === 'button' && t.dom.text(n) === 'Drop')[0]);
  assert.ok(t.dialog());
  t.dom.key('Escape');
  assert.strictEqual(t.dialog(), null);
  assert.ok(t.modal());
  assert.deepStrictEqual(t.paths().filter(x => x === 'plan-archive'), []);
});

test('Drop asks by name, archives as dropped and offers Undo', async () => {
  const t = await lifeBoot({ sums: mixed(), post: restorePost });
  await t.openAll();
  await t.press(find(t.card('old'), n => n.tag === 'button' && t.dom.text(n) === 'Drop')[0]);
  assert.strictEqual(t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-top')[0]).startsWith('Drop old?'), true);
  await t.press(t.dialogButton('Drop'));
  assert.deepStrictEqual(t.calls.api.find(c => c[0] === 'plan-archive'), ['plan-archive', { id: 'web/old', outcome: 'dropped' }]);
  assert.strictEqual(t.card('old'), undefined);
  assert.strictEqual(t.dom.text(t.calls.undo[0]), 'old droppedUndo');
});

test('an answer in Plans reaches the plan, shows as Answered and the plan moves to In progress', async () => {
  const sums = [plan('web/ask', 'web', { waiting: [{ id: 'q1', q: 'Copy or re-index?', blocks: [] }] })];
  const t = await lifeBoot({ sums, post: store => { store.sums = [plan('web/ask', 'web')]; return { ok: true }; } });
  await t.openAll();
  await t.press(t.modalButton('Answer'));
  const ta = find(t.card('ask'), n => n.tag === 'textarea')[0];
  ta.value = 'copy them';
  ta.listeners.input();
  await t.press(t.modalButton('Answer'));
  assert.deepStrictEqual(t.calls.api.find(c => c[0] === 'plan-answer'), ['plan-answer', { id: 'web/ask', q: 'q1', text: 'copy them' }]);
  assert.ok(t.dom.text(t.card('ask')).includes('Answered: copy them'));
  await new Promise(r => setTimeout(r, 1600));
  assert.strictEqual(t.card('ask'), undefined);
  assert.ok(t.progress('ask'));
});

const asking = (id, projectId) => plan(id, projectId, { waiting: [{ id: 'q1', q: `Which way for ${id}?`, blocks: [] }] });

test('one question is open at a time, Esc folds it first and typed text survives', async () => {
  const t = await lifeBoot({ sums: [asking('web/one', 'web'), asking('web/two', 'web')] });
  await t.openAll();
  const answer = label => find(t.card(label), n => n.tag === 'button' && t.dom.text(n) === 'Answer')[0];
  const field = () => t.inModal('fp2-lr-ta');
  await t.press(answer('one'));
  assert.strictEqual(field().length, 1);
  field()[0].value = 'the short way';
  field()[0].listeners.input();
  await t.press(answer('two'));
  assert.strictEqual(field().length, 1);
  assert.strictEqual(field()[0].attrs['data-key'], 'web/two|q1');
  await t.press(answer('one'));
  assert.strictEqual(field()[0].value, 'the short way');
  t.dom.key('Escape');
  assert.strictEqual(field().length, 0);
  assert.ok(t.modal());
  t.dom.key('Escape');
  assert.strictEqual(t.modal(), null);
});

test('archived rows show the project and the filter matches it', async () => {
  const t = await lifeBoot({ project: null, sums: [], archived: ARCHIVED_ORG });
  await t.openArchived();
  assert.deepStrictEqual(t.inModal('fp2-pj').map(n => t.dom.text(n)), ['other', 'storefront-api', 'storefront-web']);
  const filter = t.inModal('fp2-filter')[0];
  filter.value = 'storefront-w';
  filter.listeners.input();
  assert.deepStrictEqual(names(t, t.arows()), ['old-web']);
});

test('the Archived tab counts every archived plan, lists the newest first and filters by name or title', async () => {

  const t = await lifeBoot({ project: null, sums: [], archived: ARCHIVED_ORG });
  await t.openArchived();
  assert.strictEqual(t.dom.text(t.inModal('segb')[1]), 'Archived 3');
  assert.deepStrictEqual(names(t, t.arows()), ['zed-one', 'new-api', 'old-web']);
  const filter = t.inModal('fp2-filter')[0];
  const type = v => { filter.value = v; filter.listeners.input(); };
  type('API');
  assert.deepStrictEqual(names(t, t.arows()), ['new-api']);
  type('search ind');
  assert.deepStrictEqual(names(t, t.arows()), ['zed-one']);
  type('nothing like it');
  assert.strictEqual(t.dom.text(t.inModal('fp2-anone')[0]), 'No archived plan matches.');
  assert.strictEqual(t.inModal('fp2-filter')[0], filter);
});

test('the Archived tab says so when empty, and shows a failed list as its error', async () => {
  const empty = await lifeBoot({ sums: [] });
  await empty.openArchived();
  assert.strictEqual(empty.dom.text(empty.inModal('fp2-anone')[0]), 'No archived plans.');
  const failed = await lifeBoot({ sums: [], failList: 'list failed' });
  await failed.openArchived();
  assert.strictEqual(failed.dom.text(failed.inModal('fp2-anone')[0]), 'list failed');
});

test('a plan event while Plans is open refreshes the archived list', async () => {
  const t = await lifeBoot({ project: null, sums: [], archived: [ARCHIVED_ONE] });
  await t.openArchived();
  assert.strictEqual(t.arows().length, 1);
  t.store.archived = ARCHIVED_ORG;
  t.p.plan({ id: ARCHIVED_ORG[1].id, mtime: 2 });
  await new Promise(r => setTimeout(r, 200));
  assert.strictEqual(t.arows().length, 3);
});

test('an archived plan opens read only, and Restore keeps it open as a live plan', async () => {
  const t = await lifeBoot({ detail: stepDetail(), sums: [], archived: [ARCHIVED_ONE], post: store => {
    store.archived = [];
    store.sums = [plan('web/old-web', 'web')];
    return { ok: true, id: 'web/old-web' };
  } });
  await t.openArchived();
  await t.press(t.arows()[0]);
  assert.strictEqual(t.heading(), 'old-web');
  assert.strictEqual(t.dom.text(t.inModal('fp2-tag')[0]), 'read only');
  assert.strictEqual(t.dom.text(t.inModal('fp2-pstate')[0]), `Archived ${dateOf('2026-10-12T09:00:00.000Z')}`);
  assert.strictEqual(t.inModal('fp2-tick').length, 0);
  assert.strictEqual(t.inModal('fp2-act-b').length, 0);
  assert.ok(t.paths().includes('plan/web/_archive/2026-10-12-old-web'));
  await t.press(t.modalButton('↶ Restore this plan'));
  assert.strictEqual(t.dialog(), null);
  assert.deepStrictEqual(t.calls.api.find(c => c[0] === 'plan-restore'), ['plan-restore', { id: 'web/_archive/2026-10-12-old-web' }]);
  assert.strictEqual(t.heading(), 'old-web');
  assert.strictEqual(t.dom.text(t.inModal('fp2-back')[0]), '‹ Plans');
  assert.strictEqual(t.inModal('fp2-act-b').length, 1);
  assert.strictEqual(t.inModal('fp2-tag').length, 0);
});

test('a refused Restore keeps the read only plan and shows the error as it is', async () => {
  const err = 'plan old-web already exists for /r/web';
  const t = await lifeBoot({ fail: err, sums: [], archived: [ARCHIVED_ONE] });
  await t.openArchived();
  await t.press(t.arows()[0]);
  await t.press(t.modalButton('↶ Restore this plan'));
  assert.deepStrictEqual(t.calls.toast, [[err, 'err']]);
  assert.strictEqual(t.dom.text(t.inModal('fp2-tag')[0]), 'read only');
  assert.ok(!t.modalButton('↶ Restore this plan').attrs.disabled);
});

test('a ?plan= link opens Plans with that plan marked', async () => {
  const t = await lifeBoot({ sums: mixed() });
  t.p.openAll('web/old');
  await tick();
  assert.ok(t.card('old').attrs.class.split(' ').includes('on'));
});

test('a shell session with no plan has no Plan button and asks for no archive', async () => {
  const t = await lifeBoot({ sums: [], archived: ARCHIVED_ORG, active: 'sh-1', claude: null });
  assert.strictEqual(planBtn(t), null);
  assert.ok(!t.paths().includes('plans?v=2&archived=1'));
});

test('a click outside the actions menu closes it', async () => {
  const t = await lifeBoot({ sums: [plan('web/own', 'web', { sessions: ['claude-a'] })] });
  t.openActions();
  const click = t.dom.listeners.find(l => l.type === 'click').fn;
  click({ target: { closest: sel => sel === '.fp2-act' ? {} : null } });
  assert.strictEqual(t.byClass('fp2-actm').length, 1);
  click({ target: { closest: () => null } });
  assert.strictEqual(t.byClass('fp2-actm').length, 0);
});

test('long plan names shrink with an ellipsis and never push the header buttons out', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-plan2.css'), 'utf8');
  const rule = sel => { const m = css.match(new RegExp(`^${sel} \\{([^}]*)\\}`, 'm')); return m ? m[1] : ''; };
  assert.ok(rule('\\.fp2-ptopic').includes('min-width: 0'));

  assert.ok(rule('\\.fp2-ptopic').includes('text-overflow: ellipsis'));
  assert.ok(rule('\\.fp2-top \\.fp2-x').includes('flex: none'));
});

test('the detail sheet greys its row arrow, never the check inside a step mark', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'f-plan2.css'), 'utf8');
  assert.doesNotMatch(css, /\.fp2-dtr svg/);
  assert.match(css, /^\.fp2-dtr > svg \{ color: var\(--dim\); \}/m);
});

const ownPlan = () => [plan('web/own', 'web', { sessions: ['claude-a'] })];

test('the event, phase, task and gate lines of the panel are buttons', async () => {
  const d = JSON.parse(JSON.stringify(detail));
  d.phases[0].tasks.push({ id: 'T3', title: 'Ship it', status: 'failed', model: null, body: '', by: [], gate: null });
  d.timeline.push({ ts: '2026-10-04T12:00:00.000Z', type: 'fail', task: 'T3', text: 'two tests are red' });
  const t = await lifeBoot({ sums: [plan('web/own', 'web', { sessions: ['claude-a'], lastGate: { ok: true, task: 'T1', text: 'npm test all green' } })], detail: d });
  for (const cls of ['fp2-why', 'fp2-pn', 'fp2-task-t', 'fp2-gate']) {
    const lines = t.byClass(cls);
    assert.ok(lines.length, cls);
    for (const n of lines) assert.ok(n.tag === 'button' && n.attrs.onclick, cls);
  }
  assert.deepStrictEqual(t.byClass('fp2-why').map(n => [n.attrs.class, t.dom.text(n)]), [['fp2-why ask', 'Pin the SDK to v14 or v15 for the checkout flow?'], ['fp2-why fail', 'two tests are red']]);
  await t.byClass('fp2-why')[1].attrs.onclick();
  await tick();
  assert.ok(t.dom.text(t.dialog()).includes('two tests are red'));
});

test('a blocked step shows the open question that blocks it, not the last one asked on it', async () => {
  const d = stepDetail();
  d.phases[0].tasks[1].status = 'blocked';
  d.timeline.push({ ts: '2026-10-04T12:00:00.000Z', type: 'ask', q: 'q1', task: 'T2', text: 'Old and answered?' });
  const own = waiting => plan('web/own', 'web', { sessions: ['claude-a'], waiting });
  const why = async waiting => { const t = await lifeBoot({ sums: [own(waiting)], detail: d }); return t.byClass('fp2-why').map(n => t.dom.text(n)); };
  assert.deepStrictEqual(await why([{ id: 'q2', q: 'Which color?', blocks: ['T2'] }]), ['Which color?']);
  assert.deepStrictEqual(await why([{ id: 'q3', q: 'Another step?', blocks: ['T1'] }]), ['Old and answered?']);
});

test('a phase folded by hand opens again when the current step changes', async () => {
  const d = stepDetail();
  d.phases[0].tasks.push({ id: 'T3', title: 'Three', status: 'todo', model: null, body: '', by: [], gate: null });
  const own = next => plan('web/own', 'web', { sessions: ['claude-a'], next, mtime: Number(next.id.slice(1)) });
  const t = await lifeBoot({ sums: [own(NEXT2)], detail: d });
  t.byClass('fp2-ph-tg')[0].attrs.onclick();
  assert.strictEqual(t.byClass('fp2-task-t').length, 0);
  assert.strictEqual(t.dom.document.activeElement, t.byClass('fp2-ph-tg')[0]);
  t.store.sums = [own({ id: 'T3', title: 'Three', model: null })];
  t.p.plan({ id: 'web/own', mtime: 3 });
  await new Promise(r => setTimeout(r, 200));
  assert.strictEqual(t.byClass('fp2-task-t').length, 3);
});

test('the note sits in full on the running step when no step is next, and a plan without steps says so', async () => {
  const running = await lifeBoot({ detail: { ...stepDetail(), nextNote: 'The whole note' }, sums: [plan('web/one', 'web', { sessions: ['claude-a'], now: NEXT2, nextNote: 'The whole' })] });
  await running.byClass('fp2-task-t')[1].attrs.onclick();
  await tick();
  assert.ok(running.dom.text(running.dialog()).includes('NoteThe whole note'));
  const empty = await lifeBoot({ sums: ownPlan() });
  assert.ok(empty.panelText().includes('No steps yet'));
});

test('opening the plan tells the other panels, closing it does not', async () => {
  const t = await lifeBoot({ sums: ownPlan(), stored: JSON.stringify({ 'claude-a': false }), detail: stepDetail() });
  assert.strictEqual(t.panel(), null);
  planBtn(t).attrs.onclick();
  await tick();
  assert.deepStrictEqual(t.calls.feat, [['rightOpen', 'plan']]);
  assert.ok(t.panel());
  t.closeBtn().attrs.onclick();
  await tick();
  assert.strictEqual(t.calls.feat.length, 1);
  assert.strictEqual(t.panel(), null);
});

test('when Files opens, the open plan closes for good and does not fire the hook again', async () => {
  const t = await lifeBoot({ sums: ownPlan(), detail: stepDetail() });
  assert.ok(t.panel());
  t.p.rightOpen('files');
  await tick();
  assert.strictEqual(t.panel(), null);
  assert.deepStrictEqual(t.calls.saved.at(-1), { 'claude-a': false });
  assert.deepStrictEqual(t.calls.feat, []);
});

test('Files winning: a plan open by flag or by auto-open stays closed while Files is on', async () => {
  const flagged = await lifeBoot({ sums: ownPlan(), files: true, stored: JSON.stringify({ 'claude-a': true }), detail: stepDetail() });
  assert.strictEqual(flagged.panel(), null);
  assert.deepStrictEqual(flagged.calls.saved.at(-1), { 'claude-a': false });
  const auto = await lifeBoot({ sums: ownPlan(), files: true, detail: stepDetail() });
  assert.strictEqual(auto.panel(), null);
  assert.deepStrictEqual(auto.calls.saved.at(-1), { 'claude-a': false });
  auto.filesState.on = false;
  auto.p.onState();
  await tick();
  assert.strictEqual(auto.panel(), null);
  assert.deepStrictEqual(auto.calls.feat, []);
});

test('the first Plan press with Files on opens the plan and closes Files', async () => {
  const t = await lifeBoot({ sums: ownPlan(), files: true, detail: stepDetail() });
  planBtn(t).attrs.onclick();
  await tick();
  assert.deepStrictEqual(t.calls.feat, [['rightOpen', 'plan']]);
  assert.ok(t.calls.saved.some(x => x['claude-a'] === true));
});

test('a phone ignores the right-panel hook', async () => {
  const t = await lifeBoot({ sums: ownPlan(), phone: true, detail: stepDetail() });
  t.p.rightOpen('files');
  assert.deepStrictEqual(t.calls.saved, []);
});

const fakeQuotes = () => {
  const chips = [], revealed = [], updates = [], focused = [];
  return {
    chips, revealed, updates, focused,
    addUpdate: (name, update) => { updates.push({ name, ...update }); },
    focusBox: name => { focused.push(name); },
    answerOf: (name, id, q) => chips.find(c => c.name === name && c.plan.id === id && c.plan.q === q) || null,
    addAnswer: (name, chip) => { chips.push({ ...chip, name, id: 'c' + chips.length }); },
    setAsk: (name, id, ask) => { chips.find(c => c.id === id).ask = ask; },
    remove: (name, id) => { chips.splice(chips.findIndex(c => c.id === id), 1); },
    reveal: name => { revealed.push(name); },
    answerMark: plan => `> Plan ${plan.topic}, ${plan.q}: `,
    keepAnswers: (name, keep) => { for (const c of [...chips]) if (c.name === name && !keep(c)) chips.splice(chips.indexOf(c), 1); },
  };
};
const questionPlan = () => [plan('web/one', 'web', { sessions: ['claude-a'], waiting: [
  { id: 'q1', q: 'First?', blocks: [] }, { id: 'q2', q: 'Second?', blocks: ['T2'] },
] })];
const openSheet = async (claude = { state: 'idle', mode: 'chat' }) => {
  const t = await lifeBoot({ sums: questionPlan(), claude, detail: { phases: [], timeline: [], waiting: [] }, post: () => ({ ok: true }) });
  t.FEAT.quotes = fakeQuotes();
  t.byClass('fp2-qrow')[0].attrs.onclick();
  await tick();
  const cards = () => find(t.dialog(), n => (n.attrs.class || '').split(' ').includes('fp2-sh-q'));
  const pickCard = i => find(cards()[i], n => n.attrs.class === 'fp2-sh-qh')[0].attrs.onclick();
  const box = () => find(t.dialog(), n => n.tag === 'textarea')[0];
  const type = v => { const ta = box(); ta.value = v; ta.listeners.input(); };
  const go = () => find(t.dialog(), n => (n.attrs.class || '').includes('fp2-sh-go'))[0];
  return { ...t, cards, pickCard, box, type, go, Q: t.FEAT.quotes };
};
const sends = t => t.calls.api.filter(c => c[0] === 'send');
const plainChips = t => t.Q.chips.map(c => ({ quote: c.quote, ask: c.ask, plan: { ...c.plan } }));

test('answerChip quotes the question, cleans the answer and refuses an empty or too long one', () => {
  const p = { id: 'web/one', topic: 'one' };
  assert.strictEqual(JSON.stringify(plan2.answerChip(p, { id: 'q3', q: ' Two\n lines?\u0007 ' }, '  first\n\n  second ')),
    JSON.stringify({ quote: 'q3: Two lines?', ask: 'first second', plan: { id: 'web/one', topic: 'one', q: 'q3' } }));
  assert.strictEqual(plan2.answerChip(p, { id: 'q3', q: 'x' }, ' \n '), null);
  assert.strictEqual(plan2.answerChip(p, { id: 'q3', q: 'x' }, 'a'.repeat(2001)), null);
});

test('a chat session stacks each answer without sending, moves to the next question and ends in the chat', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('Yes');
  assert.strictEqual(t.dom.text(t.go()), 'Add to message');
  t.go().onclick();
  assert.deepStrictEqual(plainChips(t), [{ quote: 'q1: First?', ask: 'Yes', plan: { id: 'web/one', topic: 'one', q: 'q1' } }]);
  assert.ok(t.dom.text(t.cards()[0]).includes('in your message'));
  assert.ok(t.dom.text(t.cards()[0]).includes('Yes'));
  assert.strictEqual(t.dom.text(find(t.dialog(), n => n.attrs.class === 'fp2-sh-ready')[0]), '1 of 2 in your message');
  assert.ok(t.box());
  t.type('No');
  t.go().onclick();
  assert.deepStrictEqual(t.Q.chips.map(c => c.ask), ['Yes', 'No']);
  assert.strictEqual(t.dialog(), null);
  assert.deepStrictEqual([...t.Q.revealed], ['claude-a']);
  assert.deepStrictEqual(sends(t), []);
});

test('moving to another question or closing keeps what was typed in the stack', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('Typed then moved');
  t.pickCard(1);
  assert.deepStrictEqual(t.Q.chips.map(c => c.ask), ['Typed then moved']);
  t.type('Typed then closed');
  t.dom.key('Escape');
  assert.strictEqual(t.dialog(), null);
  assert.deepStrictEqual(t.Q.chips.map(c => c.ask), ['Typed then moved', 'Typed then closed']);
});

test('a stacked answer reopens for editing: Update changes it, Remove takes it out', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('Old');
  t.go().onclick();
  t.pickCard(0);
  assert.strictEqual(t.box().value, 'Old');
  assert.strictEqual(t.dom.text(t.go()), 'Update');
  t.type('New');
  t.go().onclick();
  assert.deepStrictEqual(t.Q.chips.map(c => c.ask), ['New']);
  t.pickCard(0);
  t.dialogButton('Remove').attrs.onclick();
  assert.strictEqual(t.Q.chips.length, 0);
  assert.ok(!t.dom.text(t.cards()[0]).includes('in your message'));
});

test('an answer over the limit is not stacked', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('a'.repeat(2001));
  assert.strictEqual(t.go().disabled, true);
  t.pickCard(1);
  assert.strictEqual(t.Q.chips.length, 0);
});

test('sent answers show as waiting for Claude, and a failed send takes that back', async () => {
  const t = await openSheet();
  const chips = [{ ask: 'Yes', plan: { id: 'web/one', topic: 'one', q: 'q1' } }, { ask: ' ', plan: { id: 'web/one', topic: 'one', q: 'q2' } }, { ask: 'why?' }];
  t.p.answersSent(chips);
  assert.ok(t.dom.text(t.cards()[0]).includes('sent · waiting for Claude'));
  assert.ok(!t.dom.text(t.cards()[1]).includes('sent · waiting for Claude'));
  t.p.answersBack(chips);
  assert.ok(!t.dom.text(t.cards()[0]).includes('sent · waiting for Claude'));
});

test('a terminal session still sends each answer as its own message', async () => {
  const t = await openSheet({ state: 'idle' });
  t.pickCard(0);
  t.type('Yes');
  assert.strictEqual(t.dom.text(t.go()), 'Send');
  await t.go().onclick();
  await tick();
  assert.strictEqual(sends(t).length, 1);
  assert.strictEqual(t.Q.chips.length, 0);
});

test('a box shown once in another mode does not wipe a stacked answer when it comes back', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('Yes');
  t.go().onclick();
  const session = t.S.runtime.sessions[0];
  session.claude = { state: 'idle' };
  t.p.onState();
  t.pickCard(0);
  assert.strictEqual(t.dom.text(t.go()), 'Send');
  t.dom.key('Escape');
  session.claude = { state: 'idle', mode: 'chat' };
  t.byClass('fp2-qrow')[0].attrs.onclick();
  t.pickCard(0);
  assert.strictEqual(t.box().value, 'Yes');
  t.dom.key('Escape');
  assert.deepStrictEqual(t.Q.chips.map(c => c.ask), ['Yes']);
});

test('a reload of the plans drops stacked answers whose question is gone', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('Stale');
  t.go().onclick();
  t.type('Still open');
  t.go().onclick();
  assert.strictEqual(t.Q.chips.length, 2);
  t.store.sums = [plan('web/one', 'web', { sessions: ['claude-a'], waiting: [{ id: 'q2', q: 'Second?', blocks: [] }] })];
  t.p.plan({ id: 'web/one' });
  await new Promise(r => setTimeout(r, 170));
  await tick();
  assert.deepStrictEqual(t.Q.chips.map(c => c.plan.q), ['q2']);
});

test('a failed plans reload keeps stacked answers', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('Kept');
  t.go().onclick();
  Object.defineProperty(t.store, 'sums', { get() { throw new Error('store down'); } });
  t.p.plan({ id: 'web/one' });
  await new Promise(r => setTimeout(r, 170));
  await tick();
  assert.strictEqual(t.Q.chips.length, 1);
});

test('a permission prompt and a queued answer in a Codex chat name Codex', async () => {
  const { p, calls } = sendBoot([sess('claude-a', { state: 'permission', account: 'codex' })], 'claude-a');
  await p.sendToSession({ sessions: ['claude-a'] }, 'hi');
  assert.deepStrictEqual(calls.toast, [['Codex is at a permission prompt — answer it first', 'err']]);
  const t = await openSheet();
  t.S.runtime.sessions.find(s => s.name === 'claude-a').claude.account = 'codex';
  const job = { id: 'j1', session: 'claude-a', state: 'waiting', prompts: ['> Plan one, q1: First?\n\nYes'] };
  t.S.claude = { schedule: [job] };
  t.p.onState();
  assert.ok(t.dom.text(t.cards()[0]).includes('queued · goes out when Codex is free'));
  job.state = 'done';
  t.p.onState();
  assert.ok(t.dom.text(t.cards()[0]).includes('sent · waiting for Codex'));
});

test('a queued answer shows as queued while its job waits, and clears when the job is cancelled', async () => {
  const t = await openSheet();
  const job = { id: 'j1', session: 'claude-a', state: 'waiting', prompts: ['> Plan one, q1: First?\n\nYes'] };
  t.S.claude = { schedule: [job] };
  t.p.onState();
  assert.ok(t.dom.text(t.cards()[0]).includes('queued · goes out when Claude is free'));
  assert.ok(!t.dom.text(t.cards()[1]).includes('queued'));
  job.state = 'done';
  t.p.onState();
  assert.ok(t.dom.text(t.cards()[0]).includes('sent · waiting for Claude'));
  t.S.claude = { schedule: [] };
  t.p.onState();
  assert.ok(!t.dom.text(t.cards()[0]).includes('sent'));
});

test('an answer emptied in the tray no longer counts as stacked', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('Yes');
  t.go().onclick();
  t.Q.chips[0].ask = '';
  t.p.onState();
  assert.ok(!t.dom.text(t.cards()[0]).includes('in your message'));
  assert.ok(t.dialog());
});

test('Review in chat stays put when the answer is too long, and leaves the session list otherwise', async () => {
  const t = await openSheet();
  t.pickCard(0);
  t.type('Yes');
  t.go().onclick();
  t.type('a'.repeat(2001));
  const review = () => t.dialogButton('Review in chat').attrs.onclick();
  review();
  assert.ok(t.dialog());
  assert.ok(t.calls.toast.some(([, kind]) => kind === 'err'));
  t.type('Fine');
  t.TERM.showList = true;
  review();
  assert.strictEqual(t.dialog(), null);
  assert.deepStrictEqual([...t.calls.opened], ['claude-a']);
  assert.deepStrictEqual([...t.Q.revealed], ['claude-a']);
});

test('closing counts finished plans waiting for a decision and loose ends, and is null at zero or with plans off', async () => {
  const reply = { plans: [], requests: [] };
  const FEAT = {};
  const plan2 = boot({ FEAT, api: async () => reply });
  plan2.live();
  await new Promise(done => setImmediate(done));
  assert.strictEqual(plan2.closing(), null);
  const base = { archived: null, sessions: [], offered: [], waiting: [] };
  reply.plans = [
    { ...base, id: 'a/one', loose: { reason: 'finished', since: '2026-12-01T10:00:00Z' } },
    { ...base, id: 'a/two', loose: { reason: 'quiet', since: '2026-12-02T10:00:00Z' } },
    { ...base, id: 'a/three', loose: { reason: 'waiting', since: '2026-12-03T10:00:00Z' } },
    { ...base, id: 'a/four', loose: null },
    { ...base, id: 'a/five', archived: '2026-12-04', loose: null },
  ];
  reply.requests = [{ kind: 'plan-finished', id: 'a/one' }];
  plan2.live();
  await new Promise(done => setImmediate(done));
  assert.deepStrictEqual({ ...plan2.closing() }, { n: 3, finished: 1 });
  const off = boot({ FEAT: {}, S: { settings: { plans: false }, runtime: { sessions: [] } } });
  assert.strictEqual(off.closing(), null);
});

const restorePost = (store, path) => ({ ok: true, id: path === 'plan-restore' ? 'web/one' : 'web/_archive/2026-12-10-one' });
const request = (id, extra = {}) => ({ kind: 'plan-finished', id, topic: id.split('/').pop(), title: 'One', repoDir: 'web', projectId: 'web', done: 2, total: 2, since: FIN_AT, ...extra });

test('a finished plan offers Complete and Keep open in the footer, and in Plans', async () => {
  const sums = [finishedPlan('web/one', 'web', { sessions: ['claude-a'], loose: { reason: 'finished', since: FIN_AT } })];
  const t = await lifeBoot({ sums, requests: [request('web/one')], post: restorePost });
  assert.strictEqual(t.byClass('fp2-fc').length, 0);
  assert.deepStrictEqual(find(t.byClass('fp2-foot')[0], n => n.tag === 'button').map(n => t.dom.text(n)), ['Keep open', '✓ Complete plan']);
  assert.ok(t.dom.text(t.byClass('fp2-pstate')[0]).startsWith('Finished '));
  await t.openAll();
  assert.ok(t.card('one'));
  assert.deepStrictEqual(t.paths().filter(x => !x.startsWith('plans?') && !x.startsWith('plan/')), []);
});
test('Keep open posts plan-keep', async () => {
  const sums = [finishedPlan('web/one', 'web', { sessions: ['claude-a'], loose: { reason: 'finished', since: FIN_AT } })];
  const t = await lifeBoot({ sums, requests: [request('web/one')], post: restorePost });
  find(t.byClass('fp2-foot')[0], n => n.tag === 'button' && t.dom.text(n) === 'Keep open')[0].attrs.onclick();
  await tick();
  assert.deepStrictEqual(t.calls.api.find(c => c[0] === 'plan-keep'), ['plan-keep', { id: 'web/one' }]);
});

test('open questions show in their own row, not again in the header, and the last gate is a chip beside the step count', async () => {
  const t = await lifeBoot({ sums: [plan('web/one', 'web', { sessions: ['claude-a'], waiting: [{ id: 'q1', q: 'x', blocks: [] }], lastGate: { ok: true, text: 'review: 0 high, 3 medium' } })] });
  assert.ok(!t.panelText().includes('waiting on you'));
  assert.strictEqual(t.byClass('fp2-qrow').length, 1);
  assert.ok(!t.dom.text(t.byClass('fp2-pmeta')[0]).includes('question'));
  assert.strictEqual(find(t.byClass('fp2-pmeta')[0], n => n.attrs.class === 'fp2-gate ok').length, 1);
  assert.strictEqual(t.dom.text(t.byClass('fp2-gate')[0]), '✓ review: 0 high, 3 medium');
});

const buttonsOf = (t, node) => find(node, n => n.tag === 'button').map(n => t.dom.text(n));
const press = (t, node, label) => find(node, n => n.tag === 'button' && t.dom.text(n) === label)[0].attrs.onclick();
const chatPlan = (over = {}) => [plan('web/one', 'web', { sessions: ['claude-a'], done: 2, total: 5, now: { id: 'T3', title: 'Build' }, ...over })];
const chatBoot = (extra = {}) => lifeBoot({ sums: chatPlan(), claude: { state: 'idle', mode: 'chat' }, post: async () => ({ ok: true }), ...extra });
const autoOn = (over = {}) => ({ planAuto: { 'claude-a': { session: 'claude-a', id: 'web/one', topic: 'one', tries: 0, ...over } } });
const runBox = t => t.byClass('fp2-run')[0];
const runInput = t => find(runBox(t), n => n.tag === 'input')[0];
const runNote = t => t.dom.text(find(runBox(t), n => n.attrs.class === 'fp2-run-t')[0]).replace('Run to the end', '');
const flip = async (t, checked) => { runInput(t).attrs.onchange({ target: { checked } }); await tick(); };
const autoCalls = t => t.calls.api.filter(c => c[0] === 'plan-auto').map(c => c[1]);

test('the chat stays quiet about an open plan: no card, whatever the turn did', async () => {
  const t = await chatBoot();
  assert.strictEqual(t.p.convTail('claude-a', null).length, 0);
  assert.strictEqual(t.p.requests('claude-a').length, 0);
});

test('the switch at the bottom of the panel turns the run on and off, and says what is going on', async () => {
  const t = await chatBoot();
  assert.strictEqual(runInput(t).attrs.checked, false);
  assert.strictEqual(runNote(t), 'Clears and continues by itself, no questions');
  await flip(t, true);
  assert.deepStrictEqual(autoCalls(t), [{ session: 'claude-a', topic: 'one', on: true }]);
  assert.ok(!t.calls.api.some(c => c[0] === 'schedule'));
  t.S.claude = autoOn();
  t.p.onState();
  assert.strictEqual(runInput(t).attrs.checked, true);
  assert.strictEqual(runNote(t), 'Working on T3 · 3 steps left');
  await flip(t, false);
  assert.deepStrictEqual(autoCalls(t).pop(), { session: 'claude-a', on: false });
  t.S.claude = autoOn({ stopping: true });
  t.p.onState();
  assert.strictEqual(runInput(t).attrs.checked, false);
  assert.strictEqual(runNote(t), 'Stops after T3');
});

test('the switch waits for Claude to be free, and a run stuck after five tries offers Try again', async () => {
  const t = await chatBoot({ claude: { state: 'working', mode: 'chat' } });
  t.S.claude = { ...autoOn(), schedule: [{ id: 'j1', session: 'claude-a', state: 'waiting', prompts: ['/clear', 'Continue'] }] };
  t.p.onState();
  assert.strictEqual(runNote(t), 'Starts when Claude is free · 3 steps left');
  t.S.claude.schedule[0].state = 'sent';
  t.p.onState();
  assert.strictEqual(runNote(t), 'Working on T3 · 3 steps left');
  t.S.runtime.sessions[0].claude.state = 'idle';
  t.S.claude = autoOn({ tries: 5 });
  t.p.onState();
  assert.strictEqual(runNote(t), 'Stuck after 5 tries');
  press(t, runBox(t), 'Try again');
  await tick();
  assert.deepStrictEqual(autoCalls(t), [{ session: 'claude-a', topic: 'one', on: true }]);
});

test('a refused switch goes back and shows why', async () => {
  const t = await chatBoot({ post: async () => { throw new Error('no live chat'); } });
  await flip(t, true);
  assert.deepStrictEqual(t.calls.toast.pop(), ['no live chat', 'err']);
  assert.strictEqual(runInput(t).attrs.checked, false);
  assert.ok(!runInput(t).attrs.disabled);
});

test('the switch is only on an open plan of a live chat that works on it', async () => {
  const cases = [
    { sums: chatPlan({ sessions: ['claude-b'] }) },
    { sums: chatPlan({ finished: true }) },
    { sums: chatPlan({ done: 0, total: 0 }) },
    { claude: { state: 'idle' } },
    { claude: { state: 'ended', mode: 'chat' } },
  ];
  for (const extra of cases) assert.strictEqual((await chatBoot(extra)).byClass('fp2-run').length, 0, JSON.stringify(extra));
});

test('the line under the chat follows the run: running, stopping, stuck', async () => {
  const t = await chatBoot();
  const line = (lv = null) => t.p.convTail('claude-a', lv)[0];
  t.S.claude = autoOn();
  t.p.onState();
  assert.deepStrictEqual(t.calls.chat, [true]);
  assert.ok(t.dom.text(line()).startsWith('Running to the end · one'));
  press(t, line(), 'Turn off');
  await tick();
  assert.deepStrictEqual(autoCalls(t), [{ session: 'claude-a', on: false }]);
  t.S.claude = autoOn({ stopping: true });
  assert.strictEqual(t.dom.text(line()), 'Stops after T3 · one');
  t.S.claude = autoOn({ tries: 5 });
  assert.deepStrictEqual(buttonsOf(t, line()), ['Try again', 'Turn off']);
  assert.ok(t.dom.text(line()).startsWith('Stuck after 5 tries · one'));
  assert.ok(t.dom.text(line({ turn: true })).startsWith('Running to the end · one'));
});

test('turning off says so when Claude could not be told', async () => {
  const t = await chatBoot({ post: async () => ({ ok: true, auto: { stopping: true }, told: false }) });
  t.S.claude = autoOn();
  t.p.onState();
  await flip(t, false);
  assert.deepStrictEqual(t.calls.toast.pop(), ['Claude could not be told; the plan stops when this turn ends', 'err']);
});

test('Clear and continue sits in the menu, clears and continues a single time, and is gone during a run', async () => {
  const t = await chatBoot();
  t.openActions();
  const item = t.menuItems()[0];
  assert.strictEqual(t.dom.text(item), 'Clear and continueA clean chat goes on with this plan');
  item.attrs.onclick();
  await tick();
  const sent = t.calls.api.filter(c => c[0] === 'plan-auto' || c[0] === 'schedule');
  assert.deepStrictEqual(sent.map(c => c[0]), ['schedule']);
  assert.deepStrictEqual(sent[0][1].prompts, ['/clear', 'Continue the plan one: run plan use one, then plan show, and carry on with it.']);
  t.S.claude = autoOn();
  t.p.onState();
  t.openActions();
  assert.ok(!t.menuItems().some(n => t.dom.text(n).startsWith('Clear and continue')));
});

test('Update plan on a finished plan and Edit plan put the plan in the message box and send nothing', async () => {
  const t = await chatBoot({ sums: chatPlan({ done: 5, complete: true, finished: true, finishedAt: FIN_AT }), requests: [request('web/one')] });
  t.FEAT.quotes = fakeQuotes();
  const card = t.p.requests('claude-a')[0].card();
  assert.deepStrictEqual(buttonsOf(t, card), ['Complete', 'Update plan', 'Keep open']);
  press(t, card, 'Update plan');
  const want = { name: 'claude-a', id: 'web/one', topic: 'one', line: UPDATE_BASE('one') };
  assert.deepStrictEqual(t.FEAT.quotes.updates.map(u => ({ ...u })), [want]);
  assert.deepStrictEqual(t.FEAT.quotes.focused, ['claude-a']);
  editOf(t).attrs.onclick();
  assert.strictEqual(t.FEAT.quotes.updates.length, 2);
  assert.strictEqual(t.dialog(), null);
  assert.ok(!t.calls.api.some(c => c[0] === 'send'));
});

test('a finished plan with no live chat offers no Update plan', async () => {
  const t = await chatBoot({ sums: chatPlan({ finished: true, finishedAt: FIN_AT }), claude: { state: 'ended', mode: 'chat' }, requests: [request('web/one')] });
  assert.deepStrictEqual(buttonsOf(t, t.p.requests('claude-a')[0].card()), ['Complete', 'Keep open']);
});
