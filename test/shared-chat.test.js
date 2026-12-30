'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { toolLook, modelName, applyOps, visibleText, commandOf, eventText, signInUrl, codeProblem, signInCard } = require('../public/shared-chat');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const between = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to));

test('it runs as a plain script with no DOM, no Node and no URL, and loads before app.js', () => {
  const got = vm.runInNewContext(`${read('public', 'shared-chat.js')}\n[typeof URL, SHARED_CHAT.toolLook({ name: 'WebFetch', url: 'https://example.com/a' }).label, SHARED_CHAT.modelName('opus'), SHARED_CHAT.applyOps({ a: 1 }, [[['a'], 2]]).a].join()`);
  assert.strictEqual(got, 'undefined,Fetch example.com,Opus,2');
  const scripts = [...read('public', 'index.html').matchAll(/<script src="\/([\w./-]+)"><\/script>/g)].map(m => m[1]);
  assert.ok(scripts.includes('shared-chat.js') && scripts.indexOf('shared-chat.js') < scripts.indexOf('app.js'));
});

test('a sign-in link is only an https page of Claude, or the exact Codex device page', () => {
  const ok = ['https://claude.ai/oauth/authorize?x=1', 'https://claude.com/cai/oauth/authorize?code=true', 'https://console.anthropic.com/oauth/authorize?a=b'];
  const bad = ['http://claude.ai/oauth/authorize?x=1', 'https://claude.ai.evil.example/oauth/authorize?x=1', 'https://notclaude.ai/oauth/authorize?x=1', 'https://claude.ai@evil.example/oauth/authorize?x=1', 'https://evil.example\\@claude.ai/oauth/authorize?x=1', 'https://evil.example/?https://claude.ai/oauth/authorize?x=1', 'https://claude.ai:8443/oauth/authorize?x=1', 'https://claude.ai/login?next=/oauth/authorize?x', 'https://claude.ai/oauth/authorize', '', null, 5];
  for (const url of ok) assert.strictEqual(signInUrl(url), url);
  for (const url of bad) assert.strictEqual(signInUrl(url), '', String(url));
  assert.strictEqual(signInUrl('https://auth.openai.com/codex/device', true), 'https://auth.openai.com/codex/device');
  assert.strictEqual(signInUrl('https://auth.openai.com/codex/device?x=1', true), '');
  assert.strictEqual(signInUrl(ok[0], true), '');
});

test('a paste that cannot be the code is named before it is sent', () => {
  const url = 'https://claude.ai/oauth/authorize?code=true&state=abc123&x=1';
  assert.strictEqual(codeProblem('thecode#abc123', url), '');
  for (const cut of ['thecode', 'thecode#']) assert.match(codeProblem(cut, url), /^That is not the whole code/);
  assert.strictEqual(codeProblem('thecode#other', 'https://claude.ai/oauth/authorize?x=1'), '');
  assert.match(codeProblem(url, url), /^That is a link/);
  assert.match(codeProblem('some other text', url), /^That is not the code/);
  assert.match(codeProblem('thecode#other', url), /^This code is from an earlier page/);
});

test('the sign-in card of a chat: expired, open, then retry for the chats that wait', () => {
  const chat = { mode: 'chat', account: 'company' };
  const auth = a => ({ company: { needsLogin: true, retry: ['a', 'b'], login: null, ...a } });
  assert.deepStrictEqual(signInCard(auth(), 'a', chat), { kind: 'expired', account: 'company', waiting: ['a', 'b'] });
  assert.strictEqual(signInCard(auth({ login: { state: 'waiting' } }), 'a', chat).kind, 'open');
  assert.strictEqual(signInCard(auth({ login: { state: 'error' } }), 'a', chat).kind, 'expired');
  assert.strictEqual(signInCard(auth({ needsLogin: false }), 'a', chat).kind, 'retry');
  assert.strictEqual(signInCard(auth({ needsLogin: false }), 'c', chat), null);
  assert.strictEqual(signInCard(auth(), 'a', { ...chat, apiProvider: 'x' }), null);
  assert.strictEqual(signInCard(auth(), 'a', { ...chat, mode: 'terminal' }), null);
  assert.strictEqual(signInCard(auth(), 'a', { mode: 'chat' }), null);
  assert.strictEqual(signInCard(undefined, 'a', chat), null);
  assert.strictEqual(signInCard(auth(), 'a', null), null);
});

test('every tool has its icon, label, group and details', () => {
  const file = '/src/a/b.ts';
  const cases = [
    [{ name: 'Bash', desc: 'Run the tests', cmd: 'npm test', bg: true }, { icon: '$', label: 'Run the tests', sub: 'npm test', meta: 'background', cat: 'cmd' }],
    [{ name: 'PowerShell', cmd: 'dir' }, { icon: '$', label: 'dir', cat: 'cmd' }],
    [{ name: 'Read', file, lines: 12 }, { icon: '◱', label: 'Read b.ts', meta: '12 lines', cat: 'read', title: file }],
    [{ name: 'Read', file, image: true, lines: 1 }, { icon: '◱', label: 'Read b.ts', meta: 'image', cat: 'read', title: file }],
    [{ name: 'NotebookEdit', file }, { icon: 'fileText', label: 'file edited: b.ts', cat: 'edit' }],
    [{ name: 'Grep', pattern: 'x', count: 3 }, { icon: '⌕', label: 'Search x', meta: '3 hits', cat: 'search' }],
    [{ name: 'Glob', pattern: '*.ts', count: 0 }, { icon: '⌕', label: 'Find *.ts', meta: '0 files', cat: 'search' }],
    [{ name: 'Agent', desc: 'look around', sub: 'Explore', bg: true }, { icon: '✦', label: 'Agent · look around', meta: 'Explore · background', cat: 'agent' }],
    [{ name: 'WebSearch', query: 'node test' }, { icon: '⌕', label: 'Web search · node test', cat: 'web' }],
    [{ name: 'WebFetch', url: 'https://example.com/a?b' }, { icon: '↗', label: 'Fetch example.com', cat: 'web', title: 'https://example.com/a?b' }],
    [{ name: 'TodoWrite' }, { icon: '☑', label: 'Updated the to-do list', cat: 'other', tag: 'to-do list' }],
    [{ name: 'Skill', what: 'Skill: ship' }, { icon: '◆', label: 'Skill: ship', cat: 'other', tag: 'a skill' }],
    [{ name: 'mcp__claude_ai_Some_Docs__read_page' }, { icon: '⚙', label: 'Some Docs · read page', cat: 'other', tag: 'Some Docs' }],
    [{ name: 'NewTool' }, { icon: '⚙', label: 'NewTool', cat: 'other', tag: 'NewTool' }],
  ];
  for (const [t, want] of cases) assert.deepStrictEqual(toolLook(t), { sub: '', meta: '', tag: null, title: '', diff: null, ...want }, t.name);
  for (const [name, created, label] of [['Edit', false, 'file edited: b.ts'], ['MultiEdit', false, 'file edited: b.ts'], ['Write', true, 'file created: b.ts'], ['Write', false, 'file written: b.ts']]) {
    const t = { name, file, created, add: 1, del: 2 }, look = toolLook(t);
    assert.deepStrictEqual([look.icon, look.label, look.cat, look.title], ['fileText', label, 'edit', file]);
    assert.strictEqual(look.diff, t);
  }
});

test('a call without its detail reads as the line the live stream sends, then as the tool name', () => {
  const what = { Bash: 'Run the tests', Read: 'Read a.ts', Edit: 'Edit a.ts', MultiEdit: 'MultiEdit a.ts', Write: 'Write a.ts', NotebookEdit: 'NotebookEdit a.ipynb', Grep: 'Grep total', Glob: 'Glob *.ts', Agent: 'Agent: look around', Task: 'Task: look around', WebSearch: 'Search node test', WebFetch: 'Fetch example.com' };
  for (const [name, line] of Object.entries(what)) {
    assert.strictEqual(toolLook({ name, what: line }).label, line);
    assert.strictEqual(toolLook({ name, desc: null, cmd: null, file: null, pattern: null, query: null, url: null }).label, name === 'Bash' ? 'command' : name);
  }
  assert.strictEqual(toolLook({}).label, '');
});

test('the host of a fetch comes without a URL parser and never shows a login', () => {
  const host = url => toolLook({ name: 'WebFetch', url }).label;
  assert.strictEqual(host('https://Example.com:8080?q=1'), 'Fetch example.com:8080');
  assert.strictEqual(host('https://jane:secret@example.com/a@b'), 'Fetch example.com');
  assert.strictEqual(host('example.com/page'), 'Fetch example.com/page');
});

test('model ids read as names, old and new, and unknown ids stay as they are', () => {
  const names = {
    'claude-3-5-sonnet-20241022': 'Sonnet 3.5', 'claude-3-7-sonnet-latest': 'Sonnet 3.7', 'claude-3-opus-20240229': 'Opus 3', 'claude-sonnet-4-20250514': 'Sonnet 4',
    'claude-haiku-4-5-20251001': 'Haiku 4.5', 'claude-haiku-4-5-20251001[1m]': 'Haiku 4.5 · 1M', 'claude-opus-5[1m]': 'Opus 5 · 1M', 'claude-fable-5-1': 'Fable 5.1', opus: 'Opus', 'sonnet[1m]': 'Sonnet · 1M',
  };
  for (const [id, name] of Object.entries(names)) assert.strictEqual(modelName(id), name, id);
  for (const id of ['gpt-5.5-codex', 'codex-mini', 'o3', 'some/other:model', 'vendor-chat-v2', 'a\nb']) assert.strictEqual(modelName(id), id);
  for (const id of [null, undefined, '', 0, 5, {}, ['opus']]) assert.strictEqual(modelName(id), null);
});

test('a patch sets, deletes and reaches through lists, and leaves the old state and the ops alone', () => {
  const state = { list: [{ name: 'one', at: 1 }, { name: 'two' }], same: { a: 1 } }, before = structuredClone(state);
  const ops = [[['list', '0', 'at'], 2], [['list', 1, 'name']], [['added'], { a: 1 }], [['added', 'b'], 2], [['nothing']]], sent = structuredClone(ops);
  const next = applyOps(state, ops);
  assert.deepStrictEqual(next, { list: [{ name: 'one', at: 2 }, {}], same: { a: 1 }, added: { a: 1, b: 2 } });
  assert.deepStrictEqual(state, before);
  assert.deepStrictEqual(ops, sent);
  assert.strictEqual(next.same, state.same);
});

test('a patch that leads nowhere, breaks a list or names a prototype throws and changes nothing', () => {
  const state = { list: [1, 2], a: { text: 'x' } }, before = structuredClone(state);
  const bad = [
    [['missing', 'x'], 1], [['toString', 'x'], 1], [['a', 'text', 'x'], 1], [['list', '2'], 1], [['list', '-1'], 1], [['list', 'length'], 0], [['list', '0']],
    [[], 1], [], ['a', 1], [[{}], 1], null, [['__proto__'], 1], [['a', '__proto__']], ...['__proto__', 'constructor', 'prototype'].flatMap(k => [[['a', k, 'x'], 1], [[[k], 'x'], 1]]),
  ];
  for (const op of bad) assert.throws(() => applyOps(state, [[['a', 'text'], 'y'], op]), Error, JSON.stringify(op));
  for (const ops of [null, undefined, {}, 'x']) assert.throws(() => applyOps(state, ops), Error);
  assert.deepStrictEqual(state, before);
  assert.strictEqual({}.x, undefined);
});

test('a project folder called prototype or constructor is a name like any other', () => {
  for (const k of ['prototype', 'constructor']) {
    const added = applyOps({ projects: {} }, [[['projects', k], { hidden: true }]]);
    assert.deepStrictEqual(Object.entries(added.projects), [[k, { hidden: true }]]);
    const changed = applyOps(added, [[['projects', k, 'hidden'], false]]);
    assert.strictEqual(changed.projects[k].hidden, false);
    assert.deepStrictEqual(Object.keys(applyOps(changed, [[['projects', k]]]).projects), []);
  }
  assert.strictEqual(Object.hidden, undefined);
});

test('everything the server sends for a change gives the new state', () => {
  const { diffOps } = vm.runInThisContext(`(() => { ${between(read('server.js'), 'const isObjOrArr =', 'function pushState(')}; return { diffOps }; })()`);
  let seed = 7;
  const int = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const KEYS = ['a', 'b', 'c', '0', '1', 'length', 'toString', 'hasOwnProperty', 'x.y', ''];
  const value = depth => {
    const kind = int(depth > 3 ? 4 : 6);
    if (kind < 4) return [null, int(5), String(int(5)), !int(2)][kind];
    if (kind === 4) return Array.from({ length: int(5) }, () => value(depth + 1));
    return Object.fromEntries(Array.from({ length: int(6) }, () => [KEYS[int(KEYS.length)], value(depth + 1)]));
  };
  const change = (v, depth = 0) => {
    if (depth && !int(6)) return int(8) ? value(depth) : undefined;
    if (Array.isArray(v)) { const list = v.map(x => change(x, depth + 1)); if (!int(4)) list.splice(int(list.length + 1), int(2), value(depth + 1)); return list; }
    if (!v || typeof v !== 'object') return v;
    const next = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, change(x, depth + 1)]));
    if (!int(4)) next[KEYS[int(KEYS.length)]] = value(depth + 1);
    return next;
  };
  const wire = v => JSON.parse(JSON.stringify(v));
  let state = { a: value(0), b: value(0) }, sent = 0;
  for (let i = 0; i < 5000; i++) {
    const next = i % 20 ? wire(change(state)) : { a: value(0), b: value(0) };
    const ops = wire(diffOps(state, next));
    sent += ops.length;
    const got = applyOps(state, ops);
    assert.deepStrictEqual(got, next);
    state = got;
  }
  assert.ok(sent > 5000);
});

test('a patch the page cannot apply reconnects once at once, then waits longer each time until one applies', () => {
  const app = read('public', 'app.js');
  const glue = between(app, 'const LIVE = {', 'function renderLiveDot(') + between(app, 'function liveUp()', 'function applyState(') + between(app, 'function reconnect()', "  es.addEventListener('history'") + '  UI.es = es;\n}';
  const streams = [], timers = [];
  class EventSource {
    constructor() { this.on = {}; this.closed = false; streams.push(this); }
    addEventListener(name, f) { this.on[name] = f; }
    close() { this.closed = true; }
  }
  const nothing = () => {};
  const ctx = vm.createContext({
    EventSource, applyOps, structuredClone, UI: { es: null }, feat: nothing, renderLiveDot: nothing, renderHeader: nothing, clearStale: nothing, applyState: nothing, firstState: nothing, saveState: nothing, pruneChats: nothing,
    setTimeout: (f, ms) => timers.push({ f, ms }), clearTimeout: nothing,
  });
  vm.runInContext(glue + '\nconnect();', ctx);
  const send = (name, data) => streams.at(-1).on[name]({ data: JSON.stringify(data) });
  const fresh = () => { streams.at(-1).onopen(); send('state', { seq: 1, a: 1 }); };
  const refused = () => { fresh(); send('patch', { from: 1, to: 2, ops: [[['gone', 'x'], 1]] }); };
  refused();
  assert.deepStrictEqual([streams.length, timers.length, streams[0].closed], [2, 0, true]);
  for (const ms of [1000, 2000, 5000, 10000, 10000]) {
    const open = streams.length;
    refused();
    assert.deepStrictEqual([streams.length, timers.at(-1).ms, streams.at(-1).closed], [open, ms, true]);
    timers.at(-1).f();
    assert.strictEqual(streams.length, open + 1);
  }
  fresh();
  send('patch', { from: 1, to: 2, ops: [[['a'], 2]] });
  assert.strictEqual(vm.runInContext('LIVE.base.a + LIVE.refused', ctx), 2);
});

test("commandOf shows what a tool call would do, with nothing hidden in it", () => {
  assert.strictEqual(commandOf("Bash", { command: "a\r\nb\u200b", dangerouslyDisableSandbox: true }), "a\nb\\u200b\n[outside the sandbox]");
  assert.strictEqual(commandOf("Edit", { file_path: "/a", old_string: "x", new_string: "y", replace_all: true }), "Edit /a (every match)\nreplace:\nx\nwith:\ny");
  assert.strictEqual(commandOf("Write", { file_path: "/a" }), "Write /a\n[the change is not shown]");
  assert.strictEqual(commandOf("mcp__x__y", { n: 1 }), "mcp__x__y {\n \"n\": 1\n}");
  assert.strictEqual(commandOf("Bash", { command: "a\n\n\n\n\nb" }), "a\n[4 empty lines]\nb");
  assert.strictEqual(visibleText("\ttab\nline \u{e0001}"), "\ttab\nline \\ue0001");
});

test("eventText shortens a finished background command and leaves every other event alone", () => {
  assert.strictEqual(eventText("Background command \"Wait for the \"big\" upload\" completed (exit code 0)"), "Wait for the \"big\" upload · done");
  assert.strictEqual(eventText("Background command \"Build\" completed"), "Build · done");
  for (const text of ["Background command \"Build\" failed with exit code 1", "Background command \"Build\" completed (exit code 2)", "interrupted", ""]) assert.strictEqual(eventText(text), text);
});
