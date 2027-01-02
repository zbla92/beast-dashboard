'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { toolLook, modelName, applyOps, visibleText, commandOf, taskText, eventText, lastAnswer, opensAt, undelivered, trimLink, iconHost, linkOf, misnamed, pullCard, fileOf, fileAddress, pictureText, pictureTile, pictureGrid, signInUrl, codeProblem, signInCard, planContinue, planUpdate, planClearing, planRunsIn, planRun, workOf } = require('../public/shared-chat');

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
    LOADING: new Map(), TREQ: new Map(), TERM: { chatEv: {} },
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

test('a GitHub address gets its short name, and only on github.com itself', () => {
  const cases = [
    ['https://github.com/acme/app/pull/123', 'pull', 'app#123', 'acme/app', 123],
    ['https://github.com/acme/app/pull/123/files?w=1#diff-1', 'pull', 'app#123', 'acme/app', 123],
    ['https://www.github.com/acme/app/issues/7#issuecomment-9', 'issue', 'app#7', 'acme/app', 7],
    ['https://github.com/acme/app/commit/1a2b3c4d5e6f', 'commit', 'app@1a2b3c4', 'acme/app', null],
    ['HTTPS://GitHub.com:443/acme/my.app.git', 'repo', 'acme/my.app', 'acme/my.app', null],
    ['https://github.com/acme/app/', 'repo', 'acme/app', 'acme/app', null],
    ['https://user:pw@github.com/acme/app/pull/1', 'pull', 'app#1', 'acme/app', 1],
    ['https://github.com/acme/app/pull/0', 'web', 'github.com/acme/app/pull/0', null, null],
    ['https://github.com/acme/app/pulls', 'web', 'github.com/acme/app/pulls', null, null],
    ['https://github.com/settings/tokens', 'web', 'github.com/settings/tokens', null, null],
    ['https://github.com/acme/..', 'web', 'github.com/acme/..', null, null],
    ['https://github.com', 'web', 'github.com', null, null],
  ];
  for (const [url, kind, label, repo, number] of cases) {
    const { host, icon, full, ...rest } = linkOf(url);
    assert.deepStrictEqual([rest, icon, full], [{ kind, label, repo, number }, 'github', url], url);
  }
  for (const url of ['https://github.com.evil.tld/acme/app/pull/1', 'https://github.com@evil.tld/acme/app/pull/1', 'https://github.com:pw@evil.tld/a/b/pull/1', 'https://evil.tld/github.com/a/b/pull/1', 'https://github.acme.com/team/app/pull/12', 'https://github.com:8443/acme/app/pull/1', 'https://gіthub.com/acme/app/pull/1']) {
    const link = linkOf(url);
    assert.deepStrictEqual([link.kind, link.repo, link.number], ['web', null, null], url);
    if (!link.label.startsWith('github.com:8443')) assert.notStrictEqual(link.icon, 'github', url);
  }
  assert.strictEqual(linkOf('https://github.com@evil.tld/acme').label, 'evil.tld/acme');
  for (const url of ['https://github.com\\@evil.tld/acme', 'https://github.com\\acme', 'https://github.com:443\\@evil.tld', 'https://user:pass@github.com\\@evil.tld/x', 'https://github.com:pw@evil.tld\\@github.com/a/b']) assert.strictEqual(linkOf(url), null, url);
  for (const url of ['https://user:pass@evil.tld/x', 'https://github.com%5C@evil.tld/x', 'https://github.com%2F@evil.tld/x', 'https://github.com%5c%40@evil.tld/x']) assert.deepStrictEqual([linkOf(url).label, linkOf(url).icon], ['evil.tld/x', 'globe'], url);
  for (const url of ['https://github.com%40evil.tld/x', 'https://github.com%5C.evil.tld/x', 'https://github.com%2eevil.tld/x']) assert.strictEqual(linkOf(url).icon, 'globe', url);
  assert.strictEqual(linkOf('https://github.acme.com/team/app/pull/12').label, 'github.acme.com/team/app/pull/12');
});

test('the card of a pull request says where, what, who and the state, and nothing for an answer it cannot read', () => {
  const pull = { repo: 'acme/shop', number: 12, title: 'Add a card', author: 'ann', state: 'merged' };
  assert.deepStrictEqual(pullCard(pull), { label: 'Merged', where: 'acme/shop #12', title: 'Add a card', by: 'by ann' });
  assert.strictEqual(pullCard({ ...pull, author: null }).by, null);
  for (const bad of [null, undefined, {}, { ...pull, state: 'constructor' }, { ...pull, state: 'locked' }]) assert.strictEqual(pullCard(bad), null);
});

test('a bare address is shortened, and a link with its own text keeps it', () => {
  assert.strictEqual(linkOf('https://www.example.com/docs/').label, 'example.com/docs');
  assert.strictEqual(linkOf('http://localhost:3000/a?b=1').label, 'localhost:3000/a?b=1');
  assert.strictEqual(linkOf('https://sr.wikipedia.org/wiki/%D0%94%D1%80%D0%B2%D0%BE%20a').label, 'sr.wikipedia.org/wiki/Дрво%20a');
  assert.strictEqual(linkOf('https://example.com/%E0%A4%A').label, 'example.com/%E0%A4%A');
  assert.strictEqual(linkOf('https://example.com/a\u202eb').label, 'example.com/a\\u202eb');
  const long = linkOf(`https://example.com/start/${'x'.repeat(3000)}/end.html`);
  assert.strictEqual([...long.label].length, 60);
  assert.match(long.label, /^example\.com\/start\/x+…x+\/end\.html$/);
  const hidden = linkOf(`https://github.com.${'a.'.repeat(40)}evil.tld/${'x'.repeat(90)}`).label;
  assert.ok([...hidden].length === 60 && hidden.startsWith('…') && hidden.includes('evil.tld/'));
  assert.strictEqual(linkOf('https://github.com/acme/app/pull/1', 'the fix').label, 'the fix');
  for (const text of ['https://github.com/login', 'https://github.com/login ', '**https://github.com/login**', '`https://github.com/login`', 'github.com/login', 'github.com/acme/shop/pull/1', 'GitHub.com', '\u200bhttps://github.com/login', 'git\u200bhub.com/login', 'www.npmjs.com']) assert.strictEqual(linkOf('https://evil.tld/x', text).label, 'evil.tld/x');
  for (const text of ['README.md', 'lib/server.js', 'v1.2/notes', 'example.com/other', 'the 👩‍💻 guide']) assert.strictEqual(linkOf('https://www.example.com/x', text).label, text);
  assert.strictEqual(linkOf('https://evil.tld/x', 'a\u202eb').label, 'a\\u202eb');
  assert.strictEqual(linkOf('https://github.com/acme/app/pull/1', '#1').label, '#1');
  assert.strictEqual(linkOf('https://github.com/acme/app/pull/1', 'https://github.com/acme/app/pull/1').label, 'app#1');
  assert.strictEqual(linkOf('http://www.example.com', 'www.example.com').label, 'example.com');
  assert.strictEqual(linkOf('https://evil.tld/login', 'https://github.com/login').label, 'evil.tld/login');
  assert.deepStrictEqual([['https://evil.tld/x', 'github.com/login'], ['https://www.github.com/a', 'github.com/a'], ['https://evil.tld/x', 'the fix'], ['/x/a.md', 'github.com/a']].map(([url, text]) => misnamed(url, text)), [true, false, false, false]);
});

test('only a whole web address is a link', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'JAVASCRIPT:https://a.com', 'file:///etc/passwd', '//example.com', 'example.com', 'https://', 'https:///a', 'https://@/a', 'https://a.com:x/b', 'https://a b.com', 'https://a.com/\nb', '', null, undefined]) assert.strictEqual(linkOf(url), null, String(url));
});

test('what follows an address in a sentence is not a part of it', () => {
  const cases = { 'https://a.com/b.': 'https://a.com/b', 'https://a.com/b).': 'https://a.com/b', 'https://a.com/b_(c)': 'https://a.com/b_(c)', 'https://a.com/b_(c)),': 'https://a.com/b_(c)', 'https://a.com/b]**': 'https://a.com/b', '/x/a.ts:7,': '/x/a.ts:7', '...': '' };
  for (const [raw, link] of Object.entries(cases)) assert.strictEqual(trimLink(raw), link);
  assert.strictEqual(trimLink('a' + ')'.repeat(200000)), 'a');
});

test('a site icon is asked for only with a name from the list', () => {
  assert.deepStrictEqual(['NPMjs.com', 'www.npmjs.com.', 'a-secret.atlassian.net', 'docs.google.com', 'x.docs.google.com'].map(iconHost), ['npmjs.com', 'npmjs.com', 'atlassian.net', 'docs.google.com', 'docs.google.com']);
  for (const host of ['example.com', 'google.com.evil.tld', 'evilgoogle.com', 'com', 'localhost', 'nas', 'box.tail1234.ts.net', 'nas.local', 'x.internal', 'x.lan', 'x.home.arpa', '10.0.0.1', '8.8.8.8', '127.1', '0x7f.0x1', '[::1]', 'a..com', '-a.com', 'a.com/b', 'a.com:80', 'user@a.com', 'gіthub.com', '', `${'a.'.repeat(130)}com`, null, undefined]) assert.strictEqual(iconHost(host), null, String(host));
  assert.deepStrictEqual(['https://example.com', 'https://www.npmjs.com/package/a', 'https://gitlab.com/a/b', 'http://10.0.0.1/a', 'http://box.tail1.ts.net', 'http://[::1]:3000/a'].map(url => linkOf(url).icon), ['globe', 'site', 'gitlab', 'globe', 'globe', 'globe']);
});

test('a file is named by its name and line, and its address opens on the dashboard', () => {
  assert.deepStrictEqual(fileOf('/x/y/a.ts:7:3', '/x/y/a.ts:7:3'), { path: '/x/y/a.ts', line: 7, label: 'a.ts:7' });
  assert.deepStrictEqual(fileOf('~/b/c.md'), { path: '~/b/c.md', line: null, label: 'c.md' });
  assert.deepStrictEqual(fileOf('/x/a.ts:12', '/x/a.ts'), { path: '/x/a.ts', line: 12, label: 'a.ts:12' });
  assert.deepStrictEqual(fileOf('/x/a.ts:12', 'the store'), { path: '/x/a.ts', line: 12, label: 'the store' });
  assert.strictEqual([...fileOf(`/x/${'n'.repeat(200)}.ts:4`).label].length, 62);
  assert.strictEqual(fileAddress('/x/a b&c#d.png'), '/?file=%2Fx%2Fa%20b%26c%23d.png');
  assert.strictEqual(fileAddress('/x/a.ts', 4), '/?file=%2Fx%2Fa.ts%3A4');
});

test('every way to write a picture alone on its line becomes the same picture, once per message', () => {
  const pictures = (text, resolve = p => p) => pictureText(text, resolve).text;
  for (const line of ['/x/a.png', '`/x/a.png`', '- /x/a.png', '1. `/x/a.png`', '  * [ ] /x/a.png', '/x/a.png.', '![](/x/a.png)', '[ ](/x/a.png)', '![a.png](</x/a.png>)']) assert.strictEqual(pictures(line), '![a.png](/x/a.png)', line);
  assert.strictEqual(pictures('[Phone **390** `px`](/x/a.PNG)'), '![Phone 390 px](/x/a.PNG)');
  assert.strictEqual(pictures('/x/a.png, /x/b.jpg · `~/c.webp`'), '![a.png](/x/a.png) ![b.jpg](/x/b.jpg) ![c.webp](~/c.webp)');
  assert.strictEqual(pictures('`~/Downloads/My shot (1).png`'), '![My shot (1).png](<~/Downloads/My shot (1).png>)');
  assert.strictEqual(pictures('> /x/a.png'), '> ![a.png](/x/a.png)');
  assert.strictEqual(pictures('Look:\n\n![Home](/x/a.png)\n\n/x/a.png\n\nDone.'), 'Look:\n\n![Home](/x/a.png)\n\nDone.');
  assert.strictEqual(pictures('![Home](/x/a.png)\nand ![again](/x/a.png) here'), '![Home](/x/a.png)\nand [again](/x/a.png) here');
  for (const same of ['Saved to /x/a.png now', 'Home: /x/a.png', '| /x/a.png |', '| ![a](/x/a.png) |', '```\n/x/a.png\n```', '- ```sh\n  /x/a.png', '~~~\n```\n/x/a.png\n~~~', '`cat /x/a.png /x/b.png`', '`/x/run --out a.png`', '/x/a.png.bak', '/x/a.png/b', 'https://e.com/a.png', '![a](https://e.com/a.png)', 'x/a.png', '`![a](/x/a.png)` is code', 'a\n\n\nb', '']) assert.strictEqual(pictures(same), same, same);
});

test('a video alone on its line is written like a picture', () => {
  assert.strictEqual(pictureText('/x/clip.mp4\n![Demo](/x/b.MOV) `/x/c.webm`', p => p).text, '![clip.mp4](/x/clip.mp4)\n![Demo](/x/b.MOV) ![c.webm](/x/c.webm)');
  assert.strictEqual(pictureText('Saved to /x/clip.mp4 now', p => p).text, 'Saved to /x/clip.mp4 now');
});

test('a picture the reader may not open is left as it was written', () => {
  const resolve = path => path.startsWith('/ok/') ? path : path.startsWith('~/') ? '/ok' + path.slice(1) : null;
  assert.strictEqual(pictureText('/etc/a.png\n/ok/a.png /etc/b.png', resolve).text, '/etc/a.png\n/ok/a.png /etc/b.png');
  const first = pictureText('/ok/a.png\n~/a.png', resolve);
  assert.deepStrictEqual([first.text, [...first.shown]], ['![a.png](/ok/a.png)', ['/ok/a.png']]);
  assert.strictEqual(pictureText('~/a.png', resolve, first.shown).text, '');
});

test('a very long line is read quickly', () => {
  for (const text of ['/x/a.png '.repeat(20000), '/x/'.repeat(60000), '![a]('.repeat(40000), '`/x '.repeat(40000), '> '.repeat(60000), `a${' '.repeat(200000)}b`]) {
    const from = Date.now();
    pictureText(text, p => p);
    assert.ok(Date.now() - from < 1000, `${text.slice(0, 12)} took ${Date.now() - from} ms`);
  }
});

test('one picture keeps its shape and is never enlarged', () => {
  const tile = (width, height, room = 700) => { const t = pictureTile({ width, height }, room); return [t.width, t.height, t.picture.width, t.picture.height]; };
  assert.deepStrictEqual(tile(1440, 900), [480, 300, 480, 300]);
  assert.deepStrictEqual(tile(1440, 900, 320), [320, 200, 320, 200]);
  assert.deepStrictEqual(tile(900, 1600), [270, 480, 270, 480]);
  assert.deepStrictEqual(tile(200, 100), [200, 100, 200, 100]);
  assert.deepStrictEqual(tile(16, 16), [64, 64, 16, 16]);
  assert.deepStrictEqual(tile(1080, 10800), [216, 480, 216, 2160]);
  assert.deepStrictEqual(tile(10000, 10), [480, 64, 480, 1]);
  assert.deepStrictEqual(pictureTile(null, 320), { width: 320, height: 180, picture: null });
});

test('more pictures make a grid that fits the message', () => {
  const grid = (count, room) => { const g = pictureGrid(count, room); return [g.columns, g.width, g.height, g.wideFirst, g.shown, g.more]; };
  assert.deepStrictEqual(grid(2, 700), [2, 237, 178, false, 2, 0]);
  assert.deepStrictEqual(grid(3, 700), [3, 156, 117, false, 3, 0]);
  assert.deepStrictEqual(grid(3, 320), [2, 157, 118, true, 3, 0]);
  assert.deepStrictEqual(grid(4, 700), [2, 237, 178, false, 4, 0]);
  assert.deepStrictEqual(grid(12, 700), [3, 156, 117, false, 9, 3]);
});

const PLAN = { sessions: ['c'], complete: false, finished: false, total: 5, done: 2, now: { id: 'T3' } };
const run = (over = {}) => planRun({ plan: PLAN, name: 'c', claude: { mode: 'chat', state: 'idle' }, auto: { topic: 'shop', tries: 0 }, jobs: [], ...over });

test('a run of a plan says what it is doing', () => {
  const clear = { session: 'c', prompts: ['/clear', 'x'], state: 'waiting' }, working = { mode: 'chat', state: 'working' };
  const said = over => { const r = run(over); return [r.on, r.stuck, r.stopping, r.line, r.text]; };
  assert.deepStrictEqual(said({ auto: null }), [false, false, false, '', 'Clears and continues by itself, no questions']);
  assert.deepStrictEqual(said(), [true, false, false, 'Running to the end', 'Working on T3 · 3 steps left']);
  assert.deepStrictEqual(said({ plan: { ...PLAN, now: null, done: 4 } }), [true, false, false, 'Running to the end', '1 step left']);
  assert.deepStrictEqual(said({ jobs: [clear], claude: working }), [true, false, false, 'Running to the end', 'Starts when Claude is free · 3 steps left']);
  assert.deepStrictEqual(said({ auto: { tries: 5 } }), [true, true, false, 'Stuck after 5 tries', 'Stuck after 5 tries']);
  for (const busy of [{ busy: true }, { claude: working }, { jobs: [clear] }]) assert.strictEqual(run({ auto: { tries: 5 }, ...busy }).stuck, false);
  assert.deepStrictEqual(said({ auto: { tries: 5, stopping: true } }), [false, false, true, 'Stops after T3', 'Stops after T3']);
  assert.strictEqual(run({ auto: { tries: 0, stopping: true }, plan: null }).line, 'Stops after this step');
  assert.strictEqual(run({ plan: null }).line, 'Running to the end');
});

test('a plan runs only in a live chat that works on it and has steps left', () => {
  const chat = { mode: 'chat', state: 'idle' };
  assert.strictEqual(planRunsIn(PLAN, 'c', chat), true);
  for (const [plan, name, claude] of [[PLAN, 'other', chat], [{ ...PLAN, finished: true }, 'c', chat], [{ ...PLAN, done: 5 }, 'c', chat], [PLAN, 'c', null], [PLAN, 'c', { mode: 'chat', state: 'ended' }], [PLAN, 'c', { mode: 'term', state: 'idle' }]]) assert.strictEqual(planRunsIn(plan, name, claude), false);
  assert.strictEqual(planClearing([{ session: 'c', prompts: ['/clear'], state: 'done' }, { session: 'd', prompts: ['/clear'], state: 'waiting' }, { session: 'c', prompts: ['hi'], state: 'waiting' }], 'c'), null);
});

test('the plan messages name the plan', () => {
  assert.strictEqual(planContinue('shop'), 'Continue the plan shop: run plan use shop, then plan show, and carry on with it.');
  assert.ok(planUpdate('shop').startsWith('Update the plan shop with the plan CLI: plan show --plan shop,'));
});

test('background work is named by its description, or by the step of the command that matters', () => {
  assert.strictEqual(taskText('Run the whole harness on both phones'), 'Run the whole harness on both phones');
  assert.strictEqual(taskText('cd ~/dev/app; scripts/ios.sh harness > /tmp/full.log 2>&1; echo "exit $?"; grep -E "FAIL|x" /tmp/full.log'), 'scripts/ios.sh harness');
  assert.strictEqual(taskText('export A=1 && B=2 npm test | tail -5'), 'npm test');
  assert.strictEqual(taskText('npm run dev'), 'npm run dev');
  assert.strictEqual(taskText('cd ~/dev/app'), 'cd ~/dev/app');
  assert.strictEqual(taskText(''), '');
});

test('a lost message shows until this device is sending it again, and a runner that does not tell shows none', () => {
  const lost = (msgId, at) => ({ id: 'm-' + at, msgId, text: 'hello', at, why: 'claude exited' });
  const live = { dropped: [lost('b', 2), lost('a', 1)] };
  assert.deepStrictEqual(undelivered(live, []).map(d => d.msgId), ['a', 'b']);
  assert.deepStrictEqual(undelivered(live, ['a']).map(d => d.msgId), ['b']);
  assert.deepStrictEqual(undelivered({ inbox: [] }, []), []);
  assert.deepStrictEqual(undelivered(null, []), []);
});

test('a chat works since its turn began, by its live stream first and by its record when the stream is down', () => {
  const live = (state, since, more) => ({ up: true, state, since, turn: null, ...more });
  const chat = (state, since) => ({ mode: 'chat', hooked: true, state, since });
  const rests = { working: false, since: null };
  assert.deepStrictEqual(workOf(live('working', 1000, { turn: { startedAt: 1200 } }), chat('working', 9000)), { working: true, since: 1000 });
  assert.deepStrictEqual(workOf(live('idle', 500, { turn: { startedAt: 1200 } }), chat('working', 9000)), { working: true, since: 1200 });
  assert.deepStrictEqual(workOf(null, chat('working', 1000)), { working: true, since: 1000 });
  assert.deepStrictEqual(workOf({ up: false, state: 'idle' }, chat('working', 1000)), { working: true, since: 1000 });
  assert.deepStrictEqual(workOf(live('idle', 9000), chat('working', 1000)), rests);
  assert.deepStrictEqual(workOf(live('idle', 9000), chat('limit', 9000)), rests);
  assert.deepStrictEqual(workOf(null, chat('limit', 9000)), rests);
  assert.deepStrictEqual(workOf(live('working', 1000, { stale: true, turn: { startedAt: 1000 } }), chat('needs-you', 9000)), rests);
  assert.deepStrictEqual(workOf(live('idle', 500, { stale: true }), chat('working', 1000)), { working: true, since: 1000 });
  assert.deepStrictEqual(workOf(live('working', 1000), chat('background', 9000)), { working: true, since: 1000 });
  assert.deepStrictEqual(workOf(null, chat('background', 9000)), rests);
});

test('an unfinished tool call means work only in a terminal chat that has no hooks', () => {
  const page = { pending: 'Bash', since: 1000 };
  assert.deepStrictEqual(workOf(null, { state: 'unknown', hooked: false }, page), { working: true, since: 1000 });
  assert.deepStrictEqual(workOf(null, { state: 'unknown', hooked: false }, { pending: null, since: 1000 }), { working: false, since: null });
  assert.deepStrictEqual(workOf(null, { state: 'needs-you', hooked: true }, page), { working: false, since: null });
  assert.deepStrictEqual(workOf(null, { state: 'idle', mode: 'chat', hooked: false }, page), { working: false, since: null });
});

test('a chat opens at your last message, or at the update that came after what you read', () => {
  const asked = id => ({ id, role: 'user' }), event = (id, more) => ({ id, role: 'event', ...more }), answer = (id, more) => ({ id, role: 'assistant', answered: true, ...more });
  const talk = [asked('u1'), answer('a1'), asked('u2'), answer('a2')];
  const updated = [...talk, event('e1', { replaced: true }), answer('a3', { replaced: true }), event('e2'), answer('a4')];
  assert.strictEqual(lastAnswer(updated), 'a4');
  assert.strictEqual(lastAnswer([asked('u1')]), null);
  assert.strictEqual(lastAnswer([...talk, asked('u3'), answer('a3', { answered: undefined })]), 'a2');
  assert.strictEqual(opensAt(talk), 'u2');
  assert.strictEqual(opensAt(talk, 'a2'), null);
  assert.strictEqual(opensAt(updated, 'a2'), 'e2');
  assert.strictEqual(opensAt(updated, 'a1'), 'u2');
  assert.strictEqual(opensAt([...talk, asked('u3')]), null);
  assert.strictEqual(opensAt([asked('u1'), answer('a1', { answered: false })]), null);
  assert.strictEqual(opensAt([asked('u1'), { id: 'a1', role: 'assistant', dur: 9 }]), 'u1');
  assert.strictEqual(opensAt([]), null);
});
