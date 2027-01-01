const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const cardSrc = appSrc.slice(appSrc.indexOf('const requestHead = '),appSrc.indexOf('// Poll while a conversation is on screen'));
const textOf = n => n == null || n === false ? '' : typeof n !== 'object' ? String(n) : Array.isArray(n) ? n.map(textOf).join('') : n.kids.map(textOf).join('');
const findAll = (n, pred, out = []) => {
  if (Array.isArray(n)) for (const x of n) findAll(x, pred, out);
  else if (n && typeof n === 'object') { if (pred(n)) out.push(n); findAll(n.kids, pred, out); }
  return out;
};
const boot = (o = {}) => {
  const calls = [], boxes = [], toasts = [], clock = { now: 1e6 }, store = o.store || {};
  const ctx = {
    WeakMap, Map,
    ...require('../public/shared-chat'),
    plural: (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`,
    ResizeObserver: class { observe() {} },
    sessionStorage: Object.defineProperties(store, Object.fromEntries(Object.entries({ getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } }).map(([k, value]) => [k, { value, configurable: true }]))),
    h: (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids, isConnected: true, classList: { add() {}, remove() {}, toggle() {} }, innerHTML: '' }),
    gl: x => x,
    ico: () => null,
    ago: () => '2m',
    mdLite: t => 'MD:' + t,
    toast: m => toasts.push(m),
    api: async (ep, body) => { calls.push({ ep, body }); if (o.fail) throw new Error(o.fail); return { ok: true }; },
    claudeOf: () => o.cl || { mode: 'chat' },
    isCodexChat: cl => cl?.account === 'codex',
    liveOf: () => o.lv || null,
    feat: (hook, ...a) => hook === 'requests' && o.extra ? o.extra(...a) : [],
    liveRender() {},
    following: sc => !!sc._follow,
    syncChildren: (parent, items) => { parent.kids = [...items]; },
    document: { querySelectorAll: () => boxes, addEventListener() {}, activeElement: null },
    setTimeout,
    Date: { now: () => clock.now },
    TERM: { open: true, active: 'claude-x' }, UI: {}, PAL: {}, IS_PHONE: false,
    $: sel => sel === '#modal' ? { classList: { contains: () => true } } : o.pane,
  };
  vm.runInNewContext(cardSrc + '; this.askCard = askCard; this.requestTail = requestTail; this.paintRequests = paintRequests; this.askKeys = askKeys; this.dropAsks = dropAsks;', ctx);
  return { ctx, clock, toasts, askCard: (...a) => Object.assign(ctx.askCard(...a), { _at: 0 }), requestTail: ctx.requestTail, paintRequests: ctx.paintRequests, askKeys: ctx.askKeys, calls, boxes };
};
const buttons = card => findAll(card, n => n.tag === 'button');
const press = (card, label) => buttons(card).find(b => textOf(b) === label).attrs.onclick();
const box = (chat = 'claude-x') => ({ dataset: { chat } });

test('a plan approval shows the plan and two working buttons, and no empty question form', async () => {
  const { askCard, calls } = boot();
  const card = askCard('claude-x', { rid: 'r1', kind: 'question', tool: 'ExitPlanMode', input: { plan: '# Do it' } }, () => {});
  assert.deepStrictEqual(buttons(card).map(textOf), ['Approve and start', 'Keep planning']);
  assert.strictEqual(findAll(card, n => n.attrs.class === 'ttext askplan')[0].innerHTML, 'MD:# Do it');
  assert.ok(!textOf(card).includes('Send answers'));
  await press(card, 'Approve and start');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(calls)), [{ ep: 'hl-answer', body: { session: 'claude-x', rid: 'r1', decision: 'allow', answers: {} } }]);
});

test('cards in a Codex chat name Codex, the others name Claude', () => {
  const asks = [
    [{ kind: 'question', tool: 'ExitPlanMode', input: { plan: 'p' } }, /has a plan ready/],
    [{ kind: 'question', tool: 'Mystery' }, /wants to use Mystery/],
    [{ tool: 'Bash', input: { command: 'ls', description: 'list files' } }, /wants to use Bash.*says: list files/],
    [{ kind: 'question', questions: [{ question: 'Which?', options: [{ label: 'a' }] }] }, /is asking/],
  ];
  for (const [account, agent, other] of [['codex', 'Codex', 'Claude'], ['personal', 'Claude', 'Codex']]) {
    const { askCard } = boot({ cl: { mode: 'chat', account } });
    for (const [req, said] of asks) {
      const text = textOf(askCard('claude-x', { rid: 'r', ...req }, () => {}));
      assert.match(text, said);
      assert.ok(text.includes(agent) && !text.includes(other), text);
    }
  }
});

test('Keep planning declines with a message Claude can read', async () => {
  const { askCard, calls } = boot();
  const card = askCard('claude-x', { rid: 'r2', kind: 'question', tool: 'ExitPlanMode', input: { plan: 'p' } }, () => {});
  await press(card, 'Keep planning');
  assert.strictEqual(calls[0].body.decision, 'deny');
  assert.strictEqual(calls[0].body.message, 'The user wants to keep planning.');
});

test('a plan approval without plan text still has its buttons, and gains the text when the live stream brings it', () => {
  const o = { lv: { pending: [{ rid: 'r3', kind: 'question', tool: 'ExitPlanMode' }] } };
  const { requestTail } = boot(o);
  const b = box();
  const [bare] = requestTail(b, 'claude-x').kids;
  assert.deepStrictEqual(buttons(bare).map(textOf), ['Approve and start', 'Keep planning']);
  assert.strictEqual(requestTail(b, 'claude-x').kids[0], bare);
  o.lv = { pending: [{ rid: 'r3', kind: 'question', tool: 'ExitPlanMode', input: { plan: 'p' } }] };
  const [full] = requestTail(b, 'claude-x').kids;
  assert.notStrictEqual(full, bare);
  assert.strictEqual(findAll(full, n => n.attrs.class === 'ttext askplan')[0].innerHTML, 'MD:p');
});

test('any other tool in that shape gets Allow and Deny with its name', () => {
  const { askCard } = boot();
  const card = askCard('claude-x', { rid: 'r4', kind: 'question', tool: 'Mystery', what: 'Mystery' }, () => {});
  assert.deepStrictEqual(buttons(card).map(textOf), ['Allow', 'Deny']);
  assert.ok(textOf(card).includes('Claude wants to use Mystery'));
});

test('a real question keeps its options and Skip', () => {
  const { askCard } = boot();
  const q = { question: 'Which?', options: [{ label: 'A' }, { label: 'B' }], multiSelect: true };
  const labels = buttons(askCard('claude-x', { rid: 'r5', kind: 'question', tool: 'AskUserQuestion', questions: [q] }, () => {})).map(textOf);
  assert.deepStrictEqual(labels, ['A', 'B', 'Send answers', 'Skip']);
});

const perm = (rid, at) => ({ rid, kind: 'permission', tool: 'Bash', what: 'run ' + rid, input: { command: 'run ' + rid }, at });
const bare = (rid, at) => ({ ...perm(rid, at), input: undefined });

test('a permission card shows why a guard asks', () => {
  const { askCard } = boot();
  assert.match(textOf(askCard('claude-x', { ...perm('a', 10), reason: 'writes to production' }, () => {})), /run a.*writes to production/);
});

test('Allow for this chat says exactly what it allows and sends the session scope', () => {
  const { askCard, calls } = boot();
  const grant = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }, { toolName: 'WebSearch' }], behavior: 'allow', destination: 'session' },
    { type: 'addDirectories', directories: ['/tmp/out'], destination: 'session' }, { type: 'setMode', mode: 'acceptEdits', destination: 'session' }];
  const card = askCard('claude-x', { ...perm('a', 10), grant }, () => {});
  assert.deepStrictEqual(buttons(card).map(textOf), ['Allow', 'Allow for this chat', 'Deny']);
  assert.deepStrictEqual(buttons(card).map(b => b.attrs['data-k']), [1, 2, 3]);
  const text = textOf(card);
  for (const part of ['until the chat restarts', 'Bash(npm test:*)', 'every WebSearch call', 'files in /tmp/out', 'file edits and simple file commands']) assert.ok(text.includes(part), part);
  press(card, 'Allow for this chat');
  assert.strictEqual(calls[0].body.decision, 'allow'); assert.strictEqual(calls[0].body.scope, 'session');
});

test('without a grant there are only Allow and Deny, and Allow sends no scope', () => {
  const { askCard, calls } = boot();
  const card = askCard('claude-x', perm('a', 10), () => {});
  assert.deepStrictEqual(buttons(card).map(textOf), ['Allow', 'Deny']);
  press(card, 'Allow');
  assert.strictEqual(calls[0].body.scope, undefined);
});

test('a request answered on another device says so and refreshes instead of showing an error', async () => {
  const { askCard, toasts } = boot({ fail: 'no such request' });
  let refreshed = 0;
  press(askCard('claude-x', perm('a', 10), () => { refreshed++; }), 'Allow');
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(toasts, ['Already answered']); assert.strictEqual(refreshed, 1);
});

test('the second tap of a double tap does not answer the next request that moved up', () => {
  const { askCard, calls, clock } = boot();
  const a = askCard('claude-x', perm('a', 10), () => {}), b = askCard('claude-x', perm('b', 20), () => {});
  press(a, 'Allow'); press(a, 'Allow'); clock.now += 150; press(b, 'Allow');
  assert.deepStrictEqual(calls.map(c => c.body.rid), ['a']);
  clock.now += 400; press(b, 'Allow');
  assert.deepStrictEqual(calls.map(c => c.body.rid), ['a', 'b']);
});

test('keys 1 to 9 pick an answer: plain outside the message box, with Alt while typing', () => {
  const o = {}, { ctx, clock, askCard, askKeys, calls } = boot(o);
  const rect = { top: 100, bottom: 130 }, field = { tagName: 'TEXTAREA' };
  let card;
  const show = req => {
    card = askCard('claude-x', req, () => {});
    card.querySelector = sel => { const b = buttons(card).find(x => sel === `[data-k="${x.attrs['data-k']}"]` || (!x.attrs['data-scope'] && sel === `[data-k="${x.attrs['data-k']}"]:not([data-scope])`)); return b ? { getBoundingClientRect: () => rect, click: () => b.attrs.onclick() } : null; };
    clock.now += 500;
  };
  o.pane = { classList: { contains: () => false }, dataset: { chat: 'claude-x' }, contains: n => n === field,
    querySelector: sel => sel === '.reqs' ? { firstElementChild: card } : { getBoundingClientRect: () => ({ top: 0, bottom: 600 }) } };
  const hit = e => { let used = false; askKeys({ key: '', code: '', preventDefault() { used = true; }, stopPropagation() {}, ...e }); return used; };
  show({ rid: 'q', kind: 'question', questions: [{ question: 'Color?', options: [{ label: 'Red' }, { label: 'Blue' }] }] });
  ctx.document.activeElement = field;
  assert.strictEqual(hit({ key: '2', code: 'Digit2' }), false, 'a digit typed into the box stays text');
  assert.strictEqual(hit({ key: '2', code: 'Digit2', altKey: true, ctrlKey: true }), false, 'AltGr is not Alt');
  assert.strictEqual(hit({ key: '™', code: 'Digit2', altKey: true }), true);
  assert.strictEqual(calls[0].body.answers['Color?'], 'Blue');
  ctx.document.activeElement = null;
  show(perm('p', 1));
  assert.strictEqual(hit({ key: '7', code: 'Digit7' }), false);
  assert.strictEqual(hit({ key: '1', code: 'Digit1', repeat: true }), false);
  rect.top = -40; assert.strictEqual(hit({ key: '1', code: 'Digit1' }), false, 'a card scrolled out of view is not answered'); rect.top = 100;
  card._at = clock.now - 100; assert.strictEqual(hit({ key: '1', code: 'Digit1' }), false, 'a card that just appeared is not answered'); card._at = 0;
  assert.strictEqual(hit({ key: '1', code: 'Digit1' }), true);
  assert.deepStrictEqual(calls.map(c => c.body.rid), ['q', 'p']);
  show({ ...perm('g', 2), grant: [{ type: 'addDirectories', directories: ['/tmp/out'], destination: 'session' }] });
  ctx.document.activeElement = field;
  assert.strictEqual(hit({ key: '@', code: 'Digit2', altKey: true }), false, 'a character typed with Alt never allows for the whole chat');
  ctx.document.activeElement = null;
  assert.strictEqual(hit({ key: '2', code: 'Digit2' }), true);
  assert.deepStrictEqual([calls[2].body.rid, calls[2].body.scope], ['g', 'session']);
});

test('a slow second tap does not answer a request that just came or just moved up', () => {
  const grant = [{ type: 'addDirectories', directories: ['/tmp/out'], destination: 'session' }];
  const o = { lv: { pending: [perm('a', 10), perm('b', 20)] } };
  const { requestTail, calls, clock } = boot(o), view = box();
  const cards = () => requestTail(view, 'claude-x').kids;
  const rids = () => calls.map(c => c.body.rid);
  const [a, b] = cards();
  clock.now += 1000; press(a, 'Deny');
  clock.now += 700; o.lv = { pending: [perm('b', 20)] };
  assert.strictEqual(cards()[0], b);
  clock.now += 20; press(b, 'Deny');
  assert.deepStrictEqual(rids(), ['a'], 'b has just moved up');
  clock.now += 400; press(b, 'Deny');
  assert.deepStrictEqual(rids(), ['a', 'b']);
  clock.now += 700; o.lv = { pending: [{ ...perm('c', 30), grant }] };
  const [c] = cards();
  clock.now += 20; press(c, 'Allow for this chat');
  assert.deepStrictEqual(rids(), ['a', 'b'], 'c has just come');
  clock.now += 400; o.lv = { pending: [{ ...perm('c', 30), grant }, perm('d', 40)] };
  assert.strictEqual(cards()[0], c);
  press(c, 'Allow for this chat');
  assert.deepStrictEqual(rids(), ['a', 'b', 'c'], 'one that stayed in place is answered at once');
});

test('bug D: every pending request gets its own card, oldest first', () => {
  const { requestTail } = boot({ lv: { pending: [perm('b', 20), perm('a', 10)] } });
  const cards = requestTail(box(), 'claude-x').kids;
  assert.strictEqual(cards.length, 2);
  assert.deepStrictEqual(cards.map(c => textOf(c).includes('run a') ? 'a' : 'b'), ['a', 'b']);
});

test('bug D: a repaint keeps one node per request and drops only the answered one', () => {
  const o = { lv: { pending: [perm('a', 10), perm('b', 20)] } };
  const { requestTail } = boot(o);
  const b = box();
  const [a1, b1] = requestTail(b, 'claude-x').kids;
  assert.deepStrictEqual(requestTail(b, 'claude-x').kids, [a1, b1]);
  o.lv = { pending: [perm('b', 20)] };
  assert.deepStrictEqual(requestTail(b, 'claude-x').kids, [b1]);
});

test('two chat boxes each get their own card for the same request', () => {
  const { requestTail } = boot({ lv: { pending: [perm('a', 10)] } });
  const [one] = requestTail(box(), 'claude-x').kids, [other] = requestTail(box(), 'claude-x').kids;
  assert.notStrictEqual(one, other);
});

test('while the live stream is down the global ask is shown', () => {
  const { requestTail } = boot({ lv: null, cl: { mode: 'chat', ask: perm('g', 5) } });
  const cards = requestTail(box(), 'claude-x').kids;
  assert.strictEqual(cards.length, 1);
  assert.ok(textOf(cards[0]).includes('run g'));
  assert.strictEqual(boot({ cl: { mode: 'terminal', ask: perm('g', 5) } }).requestTail(box(), 'claude-x').kids.length, 0);
});

test('a request kind registered by a feature joins the list in time order and is built once', () => {
  let built = 0;
  const node = { tag: 'div', attrs: {}, kids: ['Plan finished'] };
  const { requestTail } = boot({ lv: { pending: [perm('a', 10), perm('b', 30)] }, extra: name => name === 'claude-x' ? [{ id: 'plan:x', at: 20, card: () => { built++; return node; } }] : [] });
  const b = box();
  const cards = requestTail(b, 'claude-x').kids;
  assert.strictEqual(cards[1], node);
  assert.strictEqual(requestTail(b, 'claude-x').kids[1], node);
  assert.strictEqual(built, 1);
});

test('a new working row above a card leaves the card in place, so a field in it keeps the focus', () => {
  const syncSrc = appSrc.slice(appSrc.indexOf('function syncChildren('), appSrc.indexOf('const elapsedTxt = '));
  const ctx = {};
  vm.runInNewContext(syncSrc + '; this.syncChildren = syncChildren;', ctx);
  const moved = [];
  const parent = { children: [], insertBefore(el, ref) { moved.push(el.id); this.children = this.children.filter(x => x !== el); this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, el); } };
  const node = id => ({ id, remove() { parent.children = parent.children.filter(x => x !== this); } });
  const turn = node('turn'), card = node('card');
  ctx.syncChildren(parent, [turn, node('working'), card]);
  moved.length = 0;
  ctx.syncChildren(parent, [turn, node('working again'), card]);
  assert.deepStrictEqual(parent.children.map(x => x.id), ['turn', 'working again', 'card']);
  assert.deepStrictEqual(moved, ['working again']);
  ctx.syncChildren(parent, [turn, node('answer'), card]);
  ctx.syncChildren(parent, [turn, card]);
  assert.deepStrictEqual(parent.children.map(x => x.id), ['turn', 'card']);
  assert.deepStrictEqual(moved, ['working again', 'answer']);
});

test('bug A: a request that arrives through global state is painted into the chat without a transcript render', () => {
  const o = { lv: { pending: [] } };
  const { requestTail, paintRequests, boxes } = boot(o);
  const sc = { _follow: true, scrollTop: 0, scrollHeight: 900 };
  const b = { dataset: { chat: 'claude-x' }, querySelector: () => sc };
  boxes.push(b, { dataset: { chat: 'claude-y' }, querySelector: () => null });
  const tail = requestTail(b, 'claude-x');
  assert.strictEqual(tail.kids.length, 0);
  o.extra = () => [{ id: 's:1', at: 1, card: () => ({ tag: 'div', attrs: {}, kids: ['Claude needs FOO'] }) }];
  paintRequests();
  assert.deepStrictEqual(tail.kids.map(textOf), ['Claude needs FOO']);
  assert.strictEqual(sc.scrollTop, 900);
});

test('a half-filled question comes back after a look at another chat or a reload, until it is answered', async () => {
  const store = {}, req = { rid: 'r9', kind: 'question', tool: 'AskUserQuestion', questions: [{ question: 'Which?', options: [{ label: 'A' }, { label: 'B' }], multiSelect: true }, { question: 'Why?', options: [{ label: 'C' }] }] };
  const other = card => findAll(card, n => n.attrs.class === 'txt askother');
  const picked = card => findAll(card, n => /askopt cur$/.test(n.attrs.class || '')).map(textOf);
  const send = card => buttons(card).find(b => textOf(b) === 'Send answers');
  const first = boot({ store }).askCard('claude-x', req, () => {});
  await press(first, 'B');
  other(first)[1].attrs.oninput({ target: { value: 'because' } });
  const { askCard, calls } = boot({ store });
  const again = askCard('claude-x', req, () => {});
  assert.deepStrictEqual([picked(again), other(again).map(n => n.attrs.value), send(again).attrs.disabled], [['B'], ['', 'because'], false]);
  await press(again, 'Send answers');
  await new Promise(res => setImmediate(res));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(calls[0].body.answers)), { 'Which?': 'B', 'Why?': 'because' });
  assert.deepStrictEqual(store, {});
});

const note = card => findAll(card, n => n.tag === "textarea")[0];
const type = (card, text) => { note(card).value = text; note(card).attrs.oninput({ target: { value: text } }); };
const enter = (card, more) => { let used = false; note(card).attrs.onkeydown({ key: "Enter", stopPropagation() {}, preventDefault() { used = true; }, ...more }); return used; };
const plan = { rid: "p1", kind: "question", tool: "ExitPlanMode", input: { plan: "p" } };

test("a permission card shows the whole command from its input, with hidden characters escaped", () => {
  const { askCard } = boot();
  const command = "echo " + "a".repeat(9000) + " \u202e\u200b\u{e0041} end";
  const text = textOf(askCard("claude-x", { ...perm("a", 10), input: { command }, what: "cut" }, () => {}));
  assert.ok(text.includes("a".repeat(9000) + " \\u202e\\u200b\\ue0041 end"));
  assert.ok(!text.includes("cut"));
  const grant = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "rm \u202ex" }] }];
  assert.ok(textOf(askCard("claude-x", { ...perm("b", 10), grant }, () => {})).includes("Bash(rm \\u202ex)"));
});

test("a note goes with Deny and Keep planning, and an empty one keeps the fixed text", () => {
  for (const [req, label, fixed] of [[perm("a", 10), "Deny", "The user denied this."], [plan, "Keep planning", "The user wants to keep planning."]]) {
    for (const [typed, sent] of [["  use pnpm  ", "use pnpm"], ["   ", fixed]]) {
      const { askCard, calls } = boot();
      const card = askCard("claude-x", req, () => {});
      type(card, typed);
      press(card, label);
      assert.deepStrictEqual([calls[0].body.decision, calls[0].body.message], ["deny", sent]);
    }
  }
});

test("Enter in the note sends the refusal once, Shift+Enter is a new line", () => {
  const { askCard, calls, clock } = boot();
  const card = askCard("claude-x", plan, () => {});
  type(card, "smaller steps");
  assert.strictEqual(enter(card, { shiftKey: true }), false);
  assert.strictEqual(enter(card, { isComposing: true }), false);
  assert.strictEqual(calls.length, 0);
  assert.strictEqual(enter(card), true);
  clock.now += 1000; enter(card); press(card, "Keep planning");
  assert.deepStrictEqual(calls.map(c => c.body.message), ["smaller steps"]);
});

test("a note survives a new card, stays after a failed answer and goes once it is sent", async () => {
  const store = {};
  type(boot({ store }).askCard("claude-x", perm("a", 10), () => {}), "not there");
  const failed = boot({ store, fail: "offline" }).askCard("claude-x", perm("a", 10), () => {});
  assert.strictEqual(note(failed).value, "not there");
  press(failed, "Deny");
  await new Promise(r => setImmediate(r));
  const again = boot({ store }).askCard("claude-x", perm("a", 10), () => {});
  assert.strictEqual(note(again).value, "not there");
  press(again, "Deny");
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(store, {});
});

test("a note that is too long is not sent", () => {
  const { askCard, calls, toasts } = boot();
  const card = askCard("claude-x", perm("a", 10), () => {});
  type(card, "x".repeat(2001));
  press(card, "Deny");
  assert.deepStrictEqual([calls.length, toasts], [0, ["The message is too long (2000 characters max)"]]);
});

test("the card is rebuilt once the live stream brings the input of a request", () => {
  const o = { lv: { pending: [bare("a", 10)] } };
  const { requestTail } = boot(o), view = box();
  const [waiting] = requestTail(view, "claude-x").kids;
  o.lv = { pending: [{ ...perm("a", 10), input: { command: "ls" } }] };
  const [full] = requestTail(view, "claude-x").kids;
  assert.notStrictEqual(full, waiting);
  assert.strictEqual(requestTail(view, "claude-x").kids[0], full);
});

const off = card => buttons(card).filter(b => b.attrs.disabled).map(textOf);

test("a card without the input says it is still loading and cannot be allowed, only refused", () => {
  const grant = [{ type: "addDirectories", directories: ["/tmp/out"] }];
  const { askCard, calls } = boot();
  const card = askCard("claude-x", { ...bare("a", 10), what: "tidy \u202eup", grant }, () => {});
  assert.deepStrictEqual(off(card), ["Allow", "Allow for this chat"]);
  assert.match(textOf(card), /full command is still loading.*reload the page, or press Deny.*tidy \\u202eup/);
  press(card, "Deny");
  assert.strictEqual(calls[0].body.decision, "deny");
  const waiting = askCard("claude-x", { ...plan, input: undefined }, () => {});
  assert.deepStrictEqual(off(waiting), ["Approve and start"]);
  assert.match(textOf(waiting), /full plan is still loading/);
  assert.deepStrictEqual(off(askCard("claude-x", { ...perm("b", 10), grant }, () => {})), []);
});

test("a card whose input does not show the whole request says so and can only be refused", () => {
  const grant = [{ type: "addDirectories", directories: ["/tmp/out"] }];
  const unshown = [
    ["Edit", { file_path: "" }], ["Edit", { file_path: "/a" }], ["Edit", { file_path: "/a", changes: [] }],
    ["Edit", { file_path: "/a", changes: [{ path: "/a", diff: "+1" }, { path: "/b" }] }], ["Edit", { file_path: "/a", changes: [{ path: "/a", diff: "" }] }],
    ["Write", { file_path: "/a" }], ["Bash", {}], ["Bash", { command: "input for a running command" }],
  ];
  for (const [tool, input] of unshown) {
    const { askCard, calls } = boot();
    const card = askCard("claude-x", { ...perm("a", 10), tool, input, grant }, () => {});
    assert.deepStrictEqual(off(card), ["Allow", "Allow for this chat"], JSON.stringify([tool, input]));
    assert.match(textOf(card), /cannot be shown here, so it cannot be allowed\. Press Deny/);
    press(card, "Deny");
    assert.strictEqual(calls[0].body.decision, "deny");
  }
  const shown = [["Edit", { file_path: "/a", changes: [{ path: "/a", diff: "+1" }] }], ["Edit", { file_path: "/a", old_string: "x", new_string: "" }], ["Write", { file_path: "/a", content: "" }], ["Mystery", {}]];
  for (const [tool, input] of shown) assert.deepStrictEqual(off(boot().askCard("claude-x", { ...perm("a", 10), tool, input }, () => {})), [], JSON.stringify([tool, input]));
  assert.deepStrictEqual(off(boot().askCard("claude-x", { ...perm("a", 10), tool: "Network", input: {} }, () => {})), ["Allow"]);
});

test("a plan request without plan text says so, or names the file, and can be approved", () => {
  for (const [input, said] of [[{}, /Claude did not write a plan\. It starts without one/], [{ planFilePath: "/p/plan.md" }, /The plan is in \/p\/plan\.md/]]) {
    const card = boot().askCard("claude-x", { ...plan, input }, () => {});
    assert.match(textOf(card), said);
    assert.deepStrictEqual(off(card), []);
  }
});

test("a card says in words what happens to a file and where a network request goes, and lets it be allowed", () => {
  const change = (kind, diff, path = "/a") => ({ path, kind, diff });
  const edit = (...changes) => ["Edit", { file_path: "/a", changes }];
  for (const [[tool, input], head, body] of [
    [edit(change({ type: "add" }, "")), "Codex wants to create a file", "Create the empty file /a"],
    [edit(change({ type: "add" }, "x")), "Codex wants to create a file", "Create /a\nx"],
    [edit(change({ type: "delete" }, "")), "Codex wants to delete a file", "Delete /a"],
    [edit(change({ type: "delete" }, "x"), change({ type: "delete" }, "y", "/b")), "Codex wants to delete 2 files", "Delete /a\nx\n\nDelete /b\ny"],
    [edit(change({ type: "update", move_path: "/b" }, "")), "Codex wants to use Edit", "Move /a to /b"],
    [edit(change({ type: "update" }, "+1"), change({ type: "delete" }, "y", "/b")), "Codex wants to use Edit", "Edit /a\n+1\n\nDelete /b\ny"],
    [["Network", { host: "example.com:8443", protocol: "https" }], "Codex wants to use the network", "Connect to example.com:8443 over https"],
  ]) {
    const card = boot({ cl: { mode: "chat", account: "codex" } }).askCard("claude-x", { ...perm("a", 10), tool, input }, () => {});
    assert.ok(textOf(card).includes(head), textOf(card));
    assert.strictEqual(textOf(findAll(card, n => n.attrs.class === "cmenu-q mono askcmd")), body);
    assert.deepStrictEqual(off(card), []);
  }
  assert.deepStrictEqual(off(boot().askCard("claude-x", { ...perm("a", 10), tool: "Edit", input: edit(change({ type: "update" }, ""))[1] }, () => {})), ["Allow"]);
});

test("a card that is still loading changes when the input turns out not to show the request", () => {
  const o = { lv: { pending: [{ ...bare("a", 10), tool: "Edit" }] } };
  const { requestTail } = boot(o), view = box();
  const [loading] = requestTail(view, "claude-x").kids;
  o.lv = { pending: [{ ...perm("a", 10), tool: "Edit", input: { file_path: "" } }] };
  const [card] = requestTail(view, "claude-x").kids;
  assert.notStrictEqual(card, loading);
  assert.match(textOf(card), /cannot be shown here/);
});

test("the card of a side chat is new when its input comes and when its id is used again", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "public", "f-side.js"), "utf8");
  const { ctx } = boot();
  const children = [], show = el => { children.splice(0, 1, el); return el; };
  ctx.ST = { name: "claude-x", ui: { body: { children } } }; ctx.refresh = () => {};
  vm.runInContext(src.slice(src.indexOf("  const keyed = "), src.indexOf("  function liveEl(")) + "; this.askEl = askEl;", ctx);
  const loading = show(ctx.askEl(bare("a", 10))), full = show(ctx.askEl(perm("a", 10)));
  assert.notStrictEqual(full, loading);
  assert.strictEqual(ctx.askEl(perm("a", 10)), full);
  assert.notStrictEqual(ctx.askEl(perm("a", 20)), full);
});

test("the card stays the same node when the stream drops and comes back, also when the state has no input", () => {
  const question = { rid: "q", kind: "question", tool: "AskUserQuestion", questions: [{ question: "Which?", options: [] }], at: 5 };
  for (const [live, state] of [[perm("a", 10), perm("a", 10)], [perm("a", 10), bare("a", 10)], [{ ...question, input: { questions: question.questions } }, question]]) {
    const o = { cl: { mode: "chat", ask: state }, lv: { pending: [live] } };
    const { requestTail } = boot(o), view = box();
    const [card] = requestTail(view, "claude-x").kids;
    o.lv = null;
    assert.strictEqual(requestTail(view, "claude-x").kids[0], card);
    o.lv = { pending: [structuredClone(live)] };
    assert.strictEqual(requestTail(view, "claude-x").kids[0], card);
  }
});

test("a new request under a used id gets its own card", () => {
  const o = { lv: { pending: [{ ...perm("codex-1", 10), input: { command: "ls" } }] } };
  const { requestTail } = boot(o), view = box();
  const [first] = requestTail(view, "claude-x").kids;
  o.lv = { pending: [{ ...perm("codex-1", 20), input: { command: "rm x" } }] };
  const [second] = requestTail(view, "claude-x").kids;
  assert.notStrictEqual(second, first);
  assert.ok(textOf(second).includes("rm x"));
});

test("a draft stays with its chat and its request, and a draft of another shape is not used", () => {
  const store = {}, { askCard, ctx } = boot({ store });
  type(askCard("claude-x", perm("codex-1", 10), () => {}), "mine");
  assert.strictEqual(note(askCard("claude-y", perm("codex-1", 10), () => {})).value, "");
  assert.strictEqual(note(askCard("claude-x", perm("codex-1", 20), () => {})).value, "");
  assert.strictEqual(note(askCard("claude-x", perm("codex-1", 10), () => {})).value, "mine");
  const questions = [{ question: "Which?", options: [{ label: "A" }], multiSelect: true }];
  for (const odd of ["mine", {}, [null], [{ picked: "A", other: 3 }]]) {
    ctx.sessionStorage.setItem("bd.ask.claude-x:q:5", JSON.stringify(odd));
    assert.deepStrictEqual(off(askCard("claude-x", { rid: "q", kind: "question", questions, at: 5 }, () => {})), ["Send answers"]);
  }
});

test("a draft goes when its request is no longer open, the drafts of open requests and of other chats stay", () => {
  const store = {}, { askCard, ctx } = boot({ store });
  for (const [chat, rid] of [["claude-x", "a"], ["claude-x", "b"], ["claude-x-2", "a"]]) type(askCard(chat, perm(rid, 10), () => {}), "text");
  store.other = "1";
  ctx.dropAsks("claude-x", [perm("b", 10)]);
  assert.deepStrictEqual(Object.keys(store), ["bd.ask.claude-x:b:10", "bd.ask.claude-x-2:a:10", "other"]);
});

test("hidden characters are escaped in every text of a card", () => {
  const { askCard } = boot(), x = "a\u202eb";
  const cards = [
    { ...perm("a", 10), tool: "Bash", input: { command: x, description: x }, reason: x },
    { ...perm("b", 10), tool: x },
    { rid: "q", kind: "question", questions: [{ header: x, question: x, options: [{ label: x, description: x }] }] },
  ];
  for (const req of cards) {
    const text = textOf(askCard("claude-x", req, () => {}));
    assert.ok(text.includes("a\\u202eb") && !text.includes("\u202e"), text);
  }
  const body = findAll(askCard("claude-x", { ...plan, input: { plan: x } }, () => {}), n => n.attrs.class === "ttext askplan")[0].innerHTML;
  assert.strictEqual(body, "MD:a\\u202eb");
});

test("digits typed into the note never answer the card, not even with Alt", () => {
  const field = { tagName: "TEXTAREA", classList: { contains: c => c === "asknote" } };
  const o = { pane: { classList: { contains: () => false }, dataset: { chat: "claude-x" }, contains: () => true, querySelector: () => { throw new Error("looked for a button"); } } };
  const { ctx, askKeys } = boot(o);
  ctx.document.activeElement = field;
  askKeys({ key: "1", code: "Digit1" });
  askKeys({ key: "1", code: "Digit1", altKey: true });
});
