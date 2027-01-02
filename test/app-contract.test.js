const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { freePort } = require('./helpers');
const { writeClaim } = require('../lib/planfile');

const ROOT = path.join(__dirname, '..');
const LIST = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'app-contract.json'), 'utf8'));
const SKIP = new Set(['.git', 'state', 'state-backups', 'node_modules', '.venv', 'target', 'worktrees']);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const REAL = { skip: process.platform !== 'linux' ? 'cards from a chat need Linux' : spawnSync('tmux', ['-V']).status !== 0 ? 'tmux is not installed' : false };

const kindOf = v => v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : typeof v === 'string' ? `the text ${JSON.stringify(v.slice(0, 60))}` : `the ${typeof v} ${v}`;
const isObject = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const nameOf = field => field.replace(/\?$/, '');
const exact = (shapes, name) => Object.entries(shapes[name]).filter(([field, type]) => !field.endsWith('?') && /^('[^|]*'|true)$/.test(type));
const choices = (shapes, type) => type.split('|').flatMap(t => typeof shapes[t] === 'string' ? choices(shapes, shapes[t]) : [t]);

function fits(shapes, type, value) {
  if (type === 'any') return true;
  if (type === 'null') return value === null;
  if (type === 'true') return value === true;
  if (type.startsWith("'")) return value === type.slice(1, -1);
  if (type.endsWith('[]')) return Array.isArray(value);
  if (type.endsWith('{}') || shapes[type]) return isObject(value);
  return typeof value === type;
}

function check(shapes, type, value, at, key, seen = new Set()) {
  const all = choices(shapes, type), able = all.filter(t => fits(shapes, t, value));
  const one = able.length > 1 ? able.find(t => exact(shapes, t).every(([field, text]) => fits(shapes, text, value[field]))) : able[0];
  if (!one && able.length) return [`${at} is none of ${all.join(', ')}: ${exact(shapes, able[0]).map(([field]) => `${at}.${field} is ${kindOf(value[field] ?? null)}`).join(', ')}`];
  if (!one) return [`${at} is ${kindOf(value)}, the app reads ${type}`];
  if (one === 'null') return [];
  seen.add(key);
  if (one.endsWith('[]')) return value.flatMap((v, i) => check(shapes, one.slice(0, -2), v, `${at}[${i}]`, `${key}[]`, seen));
  if (one.endsWith('{}')) return Object.entries(value).flatMap(([k, v]) => check(shapes, one.slice(0, -2), v, `${at}.${k}`, `${key}{}`, seen));
  return Object.entries(shapes[one] || {}).flatMap(([field, t]) => {
    const name = nameOf(field);
    if (!Object.hasOwn(value, name)) return field === name ? [`${at}.${name} is missing, the app reads ${t}`] : [];
    return check(shapes, t, value[name], `${at}.${name}`, `${one}.${name}`, seen);
  });
}

function keysOf(list, unseen = {}) {
  const keys = new Map(), doubtful = Object.keys(unseen);
  const walk = (type, at, key) => {
    if (keys.has(key) || doubtful.includes(key)) return;
    keys.set(key, at);
    for (const one of choices(list.shapes, type)) {
      if (/(\[\]|\{\})$/.test(one)) walk(one.slice(0, -2), at + one.slice(-2), key + one.slice(-2));
      for (const [field, t] of Object.entries(list.shapes[one] || {})) walk(t, `${at}.${nameOf(field)}`, `${one}.${nameOf(field)}`);
    }
  };
  for (const [route, { reply, events = {} }] of Object.entries(list.routes)) {
    if (reply) walk(reply, `${route}:`, route);
    for (const [event, type] of Object.entries(events)) walk(type, `${route}, event ${event}:`, `${route} ${event}`);
  }
  return keys;
}
const missed = (list, seen) => [...keysOf(list, list.unseen)].filter(([key]) => !seen.has(key)).map(([key, at]) => `${at} never came with a value, so nothing guards it (${key})`);

const TOY = {
  shapes: { Reply: { name: 'string', 'note?': 'string|null', items: 'Item[]', by: 'number{}', 'step?': 'Step' }, Item: { id: 'string' }, Step: 'Text|Tool', Text: { k: "'text'", text: 'string' }, Tool: { k: "'tool'", id: 'string' } },
  routes: { 'GET toy': { reply: 'Reply' }, 'GET toys': { events: { toy: 'Reply', end: 'any' } } },
};
const toy = (value, seen) => check(TOY.shapes, 'Reply', value, 'GET toy:', 'GET toy', seen);
const GOOD = { name: 'a', items: [{ id: 'x' }, { id: 'y' }], by: { a: 1 } };

test('the check lets an added field pass and names a missing, renamed or retyped one', () => {
  assert.deepStrictEqual(toy(GOOD), []);
  assert.deepStrictEqual(toy({ ...GOOD, added: 1, items: [{ id: 'x', added: {} }] }), []);
  const { name, ...rest } = GOOD;
  assert.deepStrictEqual(toy(rest), ['GET toy:.name is missing, the app reads string']);
  assert.deepStrictEqual(toy({ ...rest, title: name }), ['GET toy:.name is missing, the app reads string']);
  assert.deepStrictEqual(toy({ ...GOOD, name: 5 }), ['GET toy:.name is the number 5, the app reads string']);
  assert.deepStrictEqual(toy({ ...GOOD, name: null, items: {} }), ['GET toy:.name is null, the app reads string', 'GET toy:.items is an object, the app reads Item[]']);
});

test('the check looks at every element, at free names and at an optional field that is there', () => {
  assert.deepStrictEqual(toy({ ...GOOD, items: [{ id: 'x' }, { key: 'y' }, { id: 3 }] }), ['GET toy:.items[1].id is missing, the app reads string', 'GET toy:.items[2].id is the number 3, the app reads string']);
  assert.deepStrictEqual(toy({ ...GOOD, by: { a: 1, b: '2' } }), ['GET toy:.by.b is the text "2", the app reads number']);
  assert.deepStrictEqual(toy({ ...GOOD, note: null }), []);
  assert.deepStrictEqual(toy({ ...GOOD, note: false }), ['GET toy:.note is the boolean false, the app reads string|null']);
});

test('the check picks the shape of a choice by its exact text', () => {
  assert.deepStrictEqual(toy({ ...GOOD, step: { k: 'tool', id: 'a' } }), []);
  assert.deepStrictEqual(toy({ ...GOOD, step: { k: 'tool', text: 'a' } }), ['GET toy:.step.id is missing, the app reads string']);
  assert.deepStrictEqual(toy({ ...GOOD, step: { k: 'image', id: 'a' } }), ['GET toy:.step is none of Text, Tool: GET toy:.step.k is the text "image"']);
});

test('what never came with a value is named, unless the list says why', () => {
  const seen = new Set();
  toy({ ...GOOD, items: [], note: null, step: { k: 'text', text: 'a' } }, seen);
  const left = missed(TOY, seen).map(line => line.match(/\((.*)\)$/)[1]);
  assert.deepStrictEqual(left, ['Reply.note', 'Reply.items[]', 'Item.id', 'Tool.k', 'Tool.id', 'GET toys toy', 'GET toys end']);
  const unseen = { 'Reply.note': 'why', 'Reply.items[]': 'why', 'Tool.k': 'why', 'Tool.id': 'why', 'GET toys toy': 'why', 'GET toys end': 'why' };
  assert.deepStrictEqual(missed({ ...TOY, unseen }, seen), []);
});

test('the list only names shapes it has and says why something is not seen', () => {
  const plain = new Set(['string', 'number', 'boolean', 'true', 'null', 'any', 'bytes']);
  const known = type => type.split('|').every(t => { const base = t.replace(/(\[\]|\{\})+$/, ''); return plain.has(base) || /^'[^']+'$/.test(base) || !!LIST.shapes[base]; });
  const { routes, shapes, errors, unseen } = LIST;
  const used = [...Object.values(routes).flatMap(r => [r.reply, ...Object.values(r.events || {}), ...Object.values(r.errors || {})]), ...Object.values(errors), ...Object.values(shapes).flatMap(s => typeof s === 'string' ? [s] : Object.values(s))].filter(Boolean);
  assert.deepStrictEqual(used.filter(type => !known(type)), []);
  const keys = keysOf(LIST);
  for (const [key, why] of Object.entries(unseen)) { assert.ok(keys.has(key), `unseen names ${key}, which is not in the list`); assert.ok(why.length > 10, `unseen ${key} needs a reason`); }
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, fn, tries = 800) => { for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(25); } throw new Error('timed out: ' + what); };
const PLAN = (repo, status, extra = '') => `---
topic: shop
title: Shop search
repo: ${repo}
status: ${status}
created: 2026-01-01T08:00:00Z
${extra}---

Goal: a search in the shop.

## Next

T2 Endpoint

## Waiting on you

- q1 Keep the old list? · blocks T3 · asked 2026-01-02T08:00:00Z
  It is short.

## Phase 1 — Index

- [x] T1 Table · Opus · gate ✓ 3 tests
- [~] T2 Endpoint · Sonnet
  Goal: one endpoint.
- [?] T3 Page · Sonnet
`;
const TOOLS = [
  ['Bash', { command: 'false', description: 'Fail' }, 'no'],
  ['Bash', { command: 'echo one', description: 'Say one', run_in_background: true }, 'one', { stdout: 'one', stderr: '' }],
  ['Edit', { file_path: '/srv/a.txt', old_string: 'one', new_string: 'two' }, 'ok', { structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-one', '+two'] }] }],
  ['Write', { file_path: '/srv/b.txt', content: 'one\ntwo' }, 'ok', { type: 'create' }],
  ['Read', { file_path: '/srv/a.txt' }, 'one', { file: { numLines: 1 } }],
  ['Read', { file_path: '/srv/a.png' }, [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } }], { type: 'image' }],
  ['Grep', { pattern: 'one', path: '/srv' }, 'a.txt', { numFiles: 1 }],
  ['Agent', { description: 'Look around', prompt: 'Look around', subagent_type: 'general-purpose' }, 'Nothing there'],
  ['WebSearch', { query: 'one' }, 'A list'],
  ['WebFetch', { url: 'https://example.invalid/', prompt: 'Read' }, 'A page'],
  ['TodoWrite', { todos: [{ content: 'First', status: 'pending', activeForm: 'Doing the first' }] }, 'ok'],
  ['AskUserQuestion', { questions: [{ question: 'Which one?', header: 'Pick', options: [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }] }] }, 'A', { answers: { 'Which one?': 'A' } }],
];
const user = (content, extra) => ({ type: 'user', message: { role: 'user', content }, ...extra });
const says = (content, extra, stop_reason) => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-fake-1', content, stop_reason }, ...extra });
const text = t => [{ type: 'text', text: t }];
const uses = ([name, input], i) => says([{ type: 'tool_use', id: `toolu_demo_${i}`, name, input }], { effort: 'high' });
const gives = ([, , content, toolUseResult], i) => user([{ type: 'tool_result', tool_use_id: `toolu_demo_${i}`, content, is_error: i === 0 }], { toolUseResult });
const CHAT = [
  user('Say hello'),
  says(text('Hello'), {}, 'end_turn'),
  user('Do some work'),
  says(text('Looking')),
  ...TOOLS.flatMap((t, i) => [uses(t, i), gives(t, i)]),
  says(text('All done'), {}, 'end_turn'),
  { type: 'system', subtype: 'turn_duration', durationMs: 4000 },
  { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'And one more thing' } },
  uses(['Bash', { command: 'sleep 9' }], 'left'),
  user(text('[Request interrupted by user]')),
  user('<bash-input>ls</bash-input>'), user('<bash-stdout>a.txt</bash-stdout><bash-stderr></bash-stderr>'),
  user('<task-notification><status>completed</status><summary>The build is ready</summary></task-notification>', { origin: { kind: 'task-notification' } }),
  ...['One', 'Two', 'Three'].flatMap(x => [user(`<task-notification><status>completed</status><summary>${x} is ready</summary></task-notification>`, { origin: { kind: 'task-notification' } }), says(text(`${x} is done`), {}, 'end_turn')]),
  user('Go on'),
  says(text('API Error: overloaded'), { isApiErrorMessage: true }),
  { type: 'ai-title', aiTitle: 'Work in the shop' },
];

let tmp, app, home, base, port, proc, quiet, busy, local, token, log = '';
const seen = new Set(), problems = new Set(), streams = [], replies = {};
const tmux = (...args) => execFileSync('tmux', ['-S', path.join(tmp, 'tmux', `tmux-${process.getuid()}`, 'default'), ...args], { env: { ...process.env, HOME: home, TMUX: '', TMUX_PANE: '' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const note = (type, value, at, key) => { for (const p of check(LIST.shapes, type, value, at, key, seen)) problems.add(p.replace(/\[\d+\]/g, '[]')); };

async function call(route, { params = {}, query = {}, body, status = 200 } = {}) {
  const { reply, errors = {}, ...sends } = LIST.routes[route], [method, where] = route.split(' ');
  for (const k of Object.keys(query)) assert.ok(sends.query?.includes(k), `${route} has no query ${k} in the list`);
  if (body && !Buffer.isBuffer(body)) for (const k of Object.keys(body)) assert.ok(sends.body?.includes(k), `${route} has no body field ${k} in the list`);
  const url = new URL(`${base}/api/${where.replace(/:(\w+)/g, (_, k) => encodeURIComponent(params[k]))}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${token}`, 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' }, ...(method === 'POST' ? { body: Buffer.isBuffer(body) ? body : JSON.stringify(body || {}) } : {}) });
  if (![status].flat().includes(r.status)) problems.add(`${route} answered ${r.status} instead of ${status}: ${(await r.clone().text()).slice(0, 300)}`);
  if (r.ok && reply === 'bytes') { assert.ok((await r.arrayBuffer()).byteLength > 0, route); seen.add(route); return null; }
  const data = await r.json();
  if (r.ok) note(reply, data, `${route}:`, route);
  else note(errors[r.status] || LIST.errors[r.status] || LIST.errors['*'], data, `${route} ${r.status}:`, `${route} ${r.status}`);
  return data;
}

const own = (route, body, headers) => fetch(`${base}/api/${route}`, { method: 'POST', headers: { authorization: `Bearer ${local}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }).then(r => r.json());

async function open(route, params = {}, onEvent = () => {}) {
  const where = route.split(' ')[1].replace(/:(\w+)/g, (_, k) => encodeURIComponent(params[k])), abort = new AbortController(), got = [];
  const r = await fetch(`${base}/api/${where}`, { headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' }, signal: abort.signal });
  assert.strictEqual(r.status, 200, route);
  const read = async () => {
    const lines = new TextDecoder();
    let left = '';
    for await (const part of r.body) {
      left += lines.decode(part, { stream: true });
      const blocks = left.split('\n\n'); left = blocks.pop();
      for (const block of blocks) {
        const name = block.match(/^event: (.*)$/m)?.[1], data = JSON.parse(block.match(/^data: (.*)$/m)?.[1] ?? 'null');
        if (LIST.routes[route].events[name]) note(LIST.routes[route].events[name], data, `${route}, event ${name}:`, `${route} ${name}`);
        got.push({ name, data }); onEvent(name, data);
      }
    }
  };
  const stream = { got, of: name => got.filter(e => e.name === name).map(e => e.data), next: (name, n = 1) => until(`${n}. ${name} on ${where}`, () => stream.of(name)[n - 1]), close: () => abort.abort(), done: read().catch(() => {}) };
  streams.push(stream);
  return stream;
}

function patched(state, ops) {
  const next = structuredClone(state);
  for (const [where, ...value] of ops) {
    const parent = where.slice(0, -1).reduce((at, k) => at[k], next), last = where.at(-1);
    if (value.length) parent[last] = value[0]; else delete parent[last];
  }
  return next;
}

function silentRunner(name, dir, more) {
  const tasks = [{ id: 'b1', kind: 'shell', description: 'Run the tests', startedAt: Date.now(), progress: '12 of 30', owed: false }];
  const snapshot = { ev: 'snapshot', v: 4, sessionId: uuid(3), state: 'idle', since: Date.now(), turn: null, pending: [], inbox: [], error: null, shells: [], tasks, stopTask: true, ...more };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return net.createServer(s => {
    s.on('error', () => {});
    s.on('data', d => { for (const l of String(d).split('\n').filter(Boolean)) { const m = JSON.parse(l); if (m.op === 'hello') s.write(JSON.stringify(snapshot) + '\n'); else if (m.op === 'stop-task') s.write(JSON.stringify({ ev: 'tasks', tasks }) + '\n' + JSON.stringify({ ev: 'ack', cid: m.cid }) + '\n'); else if (l.includes('hang up')) s.destroy(); } });
  }).listen(path.join(dir, name + '.sock'));
}

function transcript(sessionId, lines, folder) {
  const file = path.join(home, '.claude', 'projects', folder.replace(/[^A-Za-z0-9]/g, '-'), sessionId + '.jsonl');
  let parentUuid = null;
  const text = lines.map((line, i) => { const id = crypto.randomUUID(), record = { uuid: id, parentUuid, isSidechain: false, sessionId, cwd: folder, version: '9.9.9', timestamp: new Date(Date.now() - (lines.length - i) * 1000).toISOString(), ...line }; parentUuid = id; return JSON.stringify(record) + '\n'; }).join('');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

async function boot() {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-app-')));
  app = path.join(tmp, 'app'); home = path.join(tmp, 'home');
  fs.cpSync(ROOT, app, { recursive: true, verbatimSymlinks: true, filter: src => !SKIP.has(path.basename(src)) || src === ROOT });
  const at = (...p) => path.join(tmp, ...p), shop = path.join(home, 'dev', 'demo', 'web', 'shop'), plans = at('plans');
  for (const d of [at('bin'), at('run'), at('tmux', `tmux-${process.getuid()}`), path.join(app, 'state'), path.join(shop, 'src'), path.join(home, '.claude-work'), path.join(home, '.codex'), path.join(home, 'Downloads')]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const script = (name, body) => fs.writeFileSync(at('bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  for (const name of ['tailscale', 'docker', 'systemctl', 'loginctl', 'mise']) script(name, 'exit 1');
  script('gh', `echo '{"title":"Add a card","author":"ann","state":"open","draft":false,"merged":false}'`);
  script('nvidia-smi', '[ "$1" = pmon ] || echo "Demo card, 5, 100, 1000, 40, 9"');
  script('claude', `[ "$1" = --version ] && echo '9.9.9 (Claude Code)' && exit 0\nexec '${process.execPath}' '${path.join(app, 'test', 'fixtures', 'fake-claude.js')}' "$@"`);
  script('codex', `exec '${process.execPath}' '${path.join(app, 'test', 'fixtures', 'fake-codex-rpc.js')}' "$@"`);

  fs.writeFileSync(path.join(shop, 'package.json'), JSON.stringify({ name: 'shop', dependencies: { next: '1' }, scripts: { dev: 'next' } }));
  fs.writeFileSync(path.join(shop, 'src', 'a.txt'), 'one\n');
  fs.mkdirSync(path.join(shop, 'public'));
  fs.writeFileSync(path.join(shop, 'public', 'favicon.png'), PNG);
  fs.writeFileSync(path.join(app, 'app-update.json'), JSON.stringify({ build: 2, stores: { ios: { build: 1, fingerprint: 'i' }, android: { build: 1, fingerprint: 'a' } } }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...args], { cwd: shop, env: { ...process.env, HOME: home }, stdio: 'ignore' });
  git('init', '-q', '-b', 'main'); git('add', '.'); git('commit', '-q', '-m', 'Start'); git('worktree', 'add', '-q', at('home', 'dev', 'demo', 'web', 'shop-wt'), '-b', 'side');

  for (const [where, status, extra] of [[['shop', 'shop'], 'active', ''], [['shop', '_archive', 'shop-old'], 'done', `archived: ${new Date().toISOString()}\n`]]) {
    fs.mkdirSync(path.join(plans, ...where), { recursive: true });
    fs.writeFileSync(path.join(plans, ...where, 'plan.md'), PLAN(shop, status, extra));
    fs.writeFileSync(path.join(plans, ...where, 'events.jsonl'), '');
  }
  fs.writeFileSync(path.join(plans, 'shop', '.repo'), shop + '\n');
  writeClaim(plans, 'claude-shop-old', 'shop', 'shop');

  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const write = (name, value) => fs.writeFileSync(path.join(app, 'state', name), JSON.stringify(value));
  const now = Date.now(), window = (pct, resetsAt, extra) => ({ pct, resetsAt, severity: 'normal', active: true, ...extra });
  const record = (tmuxName, n, extra) => ({ tmux: tmuxName, account: 'personal', sessionId: uuid(n), cwd: shop, transcriptPath: null, state: 'idle', since: now, firstSeen: now, mode: 'chat', specialist: null, ...extra });
  write('settings.json', { port, autoExpose: false, devRoot: path.join(home, 'dev'), serverName: 'Demo', accounts: [{ id: 'work', dir: path.join(home, '.claude-work') }, { id: 'codex', dir: path.join(home, '.codex'), provider: 'codex' }], accountLabels: { work: 'Work' }, folderAccounts: [{ path: path.join(home, 'dev', 'demo'), account: 'personal', accounts: ['personal', 'work', 'codex'] }] });
  write('secrets.json', { '/demo/blog': { DEMO_KEY: { value: 'demo', note: null, at: now } } });
  write('pairing.json', { require: true, devices: [] });
  fs.mkdirSync(path.join(app, 'state', 'site-icons'));
  fs.writeFileSync(path.join(app, 'state', 'site-icons', crypto.createHash('sha256').update('npmjs.com').digest('hex')), PNG);
  write('limits.json', { accounts: {
    personal: { plan: 'max', session: window(12, now + 3600e3), weekly: window(40, now - 1000), scoped: [{ ...window(5, now + 86400e3), name: 'Demo model' }, { ...window(6, now - 1000), name: 'Other model' }], fetchedAt: now, error: null },
    work: { plan: 'pro', session: null, weekly: null, scoped: [], fetchedAt: now, error: 'token expired' } }, lastFetch: now, lastCodexFetch: now });
  const before = transcript(uuid(1), [user('First question'), says(text('First answer'))], shop), after = transcript(uuid(2), CHAT, shop);
  write('claude-sessions.json', { 'claude-shop-old': record('claude-shop-old', 2, { transcriptPath: after, pastTranscripts: [before] }), 'claude-shop-quiet': record('claude-shop-quiet', 3),
    'claude-shop-busy': record('claude-shop-busy', 5, { state: 'working', lastPrompt: 'Look around' }), 'claude-shop-lost': record('claude-shop-lost', 6, { state: 'working', lastPrompt: 'Go on', lastEventAt: now }),
    'claude-shop-term': record('claude-shop-term', 7, { mode: undefined, state: 'working', lastPrompt: 'Go on', lastEventAt: now - 11 * 60000 }) });
  write('analytics.json', { v: 1, backfilled: true, scannedAt: now, files: {}, days: {}, sessions: { [uuid(3)]: { account: 'personal', autoCompacts: 4 } }, subs: {} });
  quiet = silentRunner('claude-shop-quiet',at('run', `beast-dash-test-${port}`));
  busy = silentRunner('claude-shop-busy', at('run', `beast-dash-test-${port}`), { sessionId: uuid(5), state: 'working', since: now,
    turn: { startedAt: now, text: '', tools: [{ id: 't1', name: 'Read', what: 'Read a.txt', done: true, at: now }, { id: 't2', name: 'Bash', what: 'bun test', done: false, at: now }] },
    tasks: [{ id: 'a1', kind: 'agent', description: 'Look around', startedAt: now, awaited: true }, { id: 'b2', kind: 'shell', description: 'Run the tests', startedAt: now, awaited: true }] });
  for (const [name, command] of [['claude-shop-old', 'sleep 600'], ['claude-shop-quiet', `timeout 15 sh -c 'while :; do :; done'; sleep 600`], ['claude-shop-busy', 'sleep 600'], ['claude-shop-lost', 'sleep 600'], ['claude-shop-term', 'sleep 600']]) tmux('-f', '/dev/null', 'new-session', '-d', '-s', name, '-c', shop, command);
  fs.writeFileSync(at('one-cpu.js'), `const os = require('node:os'), all = os.cpus(); os.cpus = () => all.slice(0, 1);`);

  const env = { ...process.env, HOME: home, PATH: at('bin') + ':' + process.env.PATH, TMUX_TMPDIR: at('tmux'), XDG_RUNTIME_DIR: at('run'), BD_TEST: '1', BD_STALE_MS: '1000', BD_PROBE: 'node', NODE_OPTIONS: `--require ${at('one-cpu.js')}`, BD_FAKE_CLAUDE: at('bin', 'claude'), BEAST_PLANS_DIR: plans, BD_SPECIALISTS_DIR: at('specialists'), BD_SKILLS_HOME: home, BD_PROVIDERS_FILE: at('providers.json'), FAKE_AUTH_DIR: at('fake-auth'), FAKE_CODEX_LOG: at('codex.log') };
  for (const k of ['TMUX', 'TMUX_PANE', 'CLAUDE_CONFIG_DIR', 'BD_COMPANY_DIR', 'BD_CODEX']) delete env[k];
  proc = spawn(process.execPath, ['server.js'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const out of [proc.stdout, proc.stderr]) out.on('data', d => { log += d; });
  await until('boot', () => fetch(`${base}/api/version`).then(r => r.ok, () => false));
  local = fs.readFileSync(path.join(app, 'state', 'local-token'), 'utf8').trim();
  return shop;
}

async function walkThrough() {
  const shop = await boot();
  await call('GET version');
  token = 'nobody';
  await call('GET state', { status: 401 });
  await call('GET pair');
  const pairAs = async label => call('POST pair', { body: { code: (await own('pair/code', {})).code, label, kind: 'tool' } });
  const phone = await pairAs('Phone'), other = await pairAs('Other');
  token = phone.token;
  await call('POST pair/remove', { body: { id: other.id } });

  let state = null;
  const dash = await open('GET events', {}, (name, data) => {
    if (name === 'state') state = data;
    if (name !== 'patch') return;
    state = { ...patched(state, data.ops), seq: data.to };
    note('StreamState', state, 'GET events, state after event patch:', 'GET events state');
  });
  const chat = name => state?.runtime.sessions.find(s => s.name === name)?.claude;
  await dash.next('state');
  const { projects: [project] } = await until('the project', () => state.projects.length && state);

  const old = 'claude-shop-old', quietChat = 'claude-shop-quiet';
  await until('the first chat', () => chat(old));
  await until('the long chat', () => chat(quietChat)?.long);
  await call('POST claude-long-dismiss', { body: { session: quietChat } });
  await until('the long chat dismissed', () => !chat(quietChat).long);
  const page = await call('GET transcript/:session', { params: { session: old }, query: { n: 40 } });
  replies.interrupted = page.turns.find(t => t.role === 'event')?.status;
  await call('GET transcript/:session', { params: { session: old }, query: { n: 40, v: page.ver } });
  await call('GET transcript/:session', { params: { session: 'claude-nobody' }, query: { n: 40 } });
  const past = await call('GET transcript-past/:session', { params: { session: old }, query: { sid: uuid(2), before: page.turns[0].id, ts: page.turns[0].ts, n: 40 } });
  assert.strictEqual(past.turns.length, 2);
  await call('GET transcript-past/:session', { params: { session: old }, query: { sid: uuid(2), before: 'gone', ts: Date.now(), n: 2 } });
  for (const i of TOOLS.keys()) await call('GET transcript-tool', { query: { session: old, id: `toolu_demo_${i}` }, status: i ? 200 : 404 });
  await call('GET transcript-tool', { query: { file: page.file, id: 'toolu_demo_1' } });
  await call('GET transcript-tool', { query: { session: old, id: 'toolu_nobody' }, status: 404 });

  const hook = (event, extra) => own('hook', { hook_event_name: event, session_id: uuid(2), cwd: shop, transcript_path: page.file, ...extra }, { 'x-tmux-session': old, 'x-ts': String(Date.now()) });
  await call('POST claude-label', { body: { session: old, label: 'My chat' } });
  await hook('UserPromptSubmit', { prompt: 'Do some work' });
  await hook('Stop', { last_assistant_message: 'All done' });
  await until('the end of a turn', () => chat(old)?.lastMessage === 'All done');
  await call('GET state');
  await call('POST claude-seen', { body: { session: old } });
  await call('POST claude-handled', { body: { session: old }, status: 409 });
  await call('POST claude-unread', { body: { session: old } });
  await hook('Stop', { last_assistant_message: 'All done. Shall I go on?' });
  await until('a question', () => chat(old).status.asks === 'Shall I go on?' && chat(old).unseen);
  replies.glance = await call('GET glance/:session', { params: { session: old } });
  await call('GET state');
  replies.afterGlance = chat(old).unseen;
  await call('POST claude-seen', { body: { session: old } });
  await until('a question that was read', () => chat(old).status.open === 'question');
  await call('GET state');
  await call('POST claude-handled', { body: { session: old } });
  await until('no reply needed', () => chat(old).status.open === null && chat(old).status.asks === null);
  await until('the chat without a runner', () => chat('claude-shop-lost').status.stale);
  await until('the quiet chat in a terminal', () => chat('claude-shop-term').status.quietSince);
  replies.busy = await call('GET glance/:session', { params: { session: 'claude-shop-busy' } });
  await call('GET glance/:session', { params: { session: 'claude-nobody' }, status: 404 });
  await call('GET glance/:session', { params: { session: '../state' }, status: 400 });
  replies.strangers = await Promise.all([{}, { authorization: `Bearer ${token}`, 'sec-fetch-site': 'cross-site' }].map(headers => fetch(`${base}/api/glance/${old}`, { headers }).then(r => r.status)));
  await call('POST clientlog', { body: { ua: 'Beast Dash app', msg: 'Error: a', where: 'Chats' } });
  await hook('StopFailure', { error: 'rate_limit', last_assistant_message: "You've hit your limit" });
  await until('a limit', () => chat(old)?.state === 'limit');

  const inChat = (...args) => tmux('new-window', '-d', '-t', old, '-c', shop, `BEAST_DASH_PORT=${port} '${process.execPath}' '${path.join(app, 'bin', args[0])}' ${args.slice(1).map(a => `'${a}'`).join(' ')}`);
  inChat('bd-secret', 'DEMO_KEY', '--note', 'For the test');
  inChat('bd-sudo', '--note', 'For the test', 'true');
  inChat('bd-report', 'The build is red');
  const askMac = `require("${path.join(app, 'bin', 'bd-ask')}").call(${port}, "POST", "/api/secret/ask", ${JSON.stringify({ kind: 'mac', argv: ['rm', 'a'], cwd: '~/copy', paths: ['a'], note: 'For the test' })}, 60000)`;
  tmux('new-window', '-d', '-t', old, '-c', shop, `'${process.execPath}' -e '${askMac}'`);
  await until('the cards', () => state.secrets.length === 3 && state.problems.length === 1);
  await until('the chat says it needs the user', () => chat(old).status.needs === true);
  inChat('bd-report', 'The build is red');
  await until('the repeated report', () => state.problems[0].count === 2);
  await call('GET state');
  const card = kind => state.secrets.find(c => c.kind === kind).id;
  await call('POST secret/:id/answer', { params: { id: card('secret') }, body: { use: '/demo/blog', all: true } });
  await call('POST secret/:id/decline', { params: { id: card('sudo') } });
  await call('POST secret/:id/answer', { params: { id: card('mac') }, body: {} });

  const slow = call('POST send', { body: { session: quietChat, text: 'say nothing' }, status: 400 });
  const aside = call('POST side-open', { body: { session: old } }).then(() => until('the side chat in the state', () => state.runtime.sides[old]));
  Promise.allSettled([slow, aside]);

  const { name: main } = await call('POST chat-new', { body: { target: { kind: 'project', id: project.id }, account: 'personal', empty: true } });
  const live = await open('GET hl-live/:session', { session: main });
  const say = t => call('POST send', { body: { session: main, text: t, msgId: crypto.randomUUID() } });
  let turns = 0;
  const end = () => live.next('result', ++turns);
  await say('slow'); await end();
  await call('POST claude-model', { body: { session: main, model: 'opus' } });
  await call('POST claude-model', { body: { session: main, effort: 'high' } });
  await say('perm');
  const { req } = await live.next('pending');
  await until('the permission in the state', () => chat(main)?.ask?.rid === req.rid);
  await call('GET state');
  await call('POST answer', { body: { session: main, since: chat(main).ask.at, choice: 'allow' } });
  await end();
  replies['that question is no longer open'] = (await call('POST answer', { body: { session: main, since: req.at, choice: 'allow' }, status: 409 })).error;
  await say('ask');
  const { req: question } = await live.next('pending', 2);
  await until('the question in the state', () => chat(main)?.ask?.rid === question.rid);
  await call('GET state');
  await call('POST hl-answer', { body: { session: main, since: question.at, rid: question.rid, decision: 'allow', answers: { 'Which color?': 'Red' } } });
  await end();
  replies['no such request'] = (await call('POST hl-answer', { body: { session: main, rid: question.rid, decision: 'deny', message: 'No' }, status: 409 })).error;

  await say('longtool');
  await live.next('tool', live.of('tool').length + 1);
  await say('later');
  await live.next('inbox');
  const second = await open('GET hl-live/:session', { session: main });
  await second.next('snapshot');
  const queued = async t => (await call('POST schedule', { body: { session: main, prompts: [t], whenFree: true, msgId: crypto.randomUUID() } })).job;
  const first = await queued('queued'), next = await queued('queued too');
  await until('the queue in the state', () => state.claude.schedule.length === 2);
  await call('GET state');
  await call('POST schedule-remove', { body: { id: first.id } });
  await call('POST schedule-now', { body: { id: next.id } });
  await call('POST key', { body: { session: main, key: 'esc' } });
  await end();

  replies['runner did not answer'] = (await slow).error;
  replies['runner went away'] = (await call('POST send', { body: { session: quietChat, text: 'hang up' }, status: 400 })).error;
  const { name: hello } = await call('POST chat-new', { body: { cwd: shop, text: 'hello' } });
  await aside;
  await until('the new chat in the state', () => chat(hello));
  await call('GET state');
  await call('POST schedule', { body: { session: 'claude-nobody', prompts: ['queued'], whenFree: true } });
  await until('a queued message that failed', () => state.claude.schedule.some(j => j.error));
  const crashing = await open('GET hl-live/:session', { session: hello });
  await crashing.next('snapshot');
  await call('POST send', { body: { session: hello, text: 'crash' } });
  await until('the error of a chat', () => crashing.of('snapshot').some(s => s.error));
  await call('POST send', { body: { session: hello, text: 'die' } });
  await crashing.next('delta');
  await call('POST send', { body: { session: hello, text: 'never taken in', msgId: crypto.randomUUID() } });
  await until('a message that was never taken in', () => crashing.of('inbox').some(e => e.dropped.length) && crashing.of('snapshot').some(s => s.dropped.length));
  const { models } = await call('POST codex-models', { body: { account: 'codex' } });
  assert.strictEqual(models.length, 2);
  const { name: codex } = await call('POST chat-new', { body: { cwd: shop, account: 'codex', text: 'ask later' } });
  await until('the question of the other login', () => chat(codex)?.ask?.async);
  await open('GET hl-live/:session', { session: codex }).then(s => s.next('snapshot'));
  await call('GET state');

  const { name: runner } = await call('POST chat-new', { body: { cwd: shop, text: 'longtool' } });
  await until('the chat that works on the plan', () => chat(runner)?.state === 'working');
  writeClaim(path.join(tmp, 'plans'), runner, 'shop', 'shop');
  await call('POST plan-auto', { body: { session: runner, topic: 'shop', on: true } });
  await until('the run in the state', () => state.claude.planAuto[runner]);
  await call('GET state');
  assert.strictEqual((await call('POST plan-auto', { body: { session: runner, topic: 'shop', on: false } })).told, true);
  await until('the run that stops', () => state.claude.planAuto[runner]?.stopping);
  await call('GET state');

  const signIn = account => state.claude.auth[account];
  await say('signed out'); await end();
  await until('the chat that waits for a sign-in', () => signIn('personal').retry.includes(main));
  await call('POST auth/retry', { body: { session: main }, status: 409 });
  await call('POST auth/start', { body: { account: 'personal' } });
  const { id: login } = await until('the sign-in page', () => signIn('personal').login?.url && signIn('personal').login);
  await call('GET state');
  await call('POST auth/code', { body: { account: 'personal', id: login, code: 'GOOD-fake-code-1234' } });
  await until('the new login', () => signIn('personal').login?.state === 'ok' && !signIn('personal').needsLogin);
  await call('POST auth/retry', { body: { session: main } });
  await until('the message sent again', () => signIn('personal').needsLogin);
  await say('hello');
  await until('an answer after the sign-in', () => !signIn('personal').needsLogin && !signIn('personal').retry.includes(main));
  await say('signed out');
  await until('the chat that waits for a sign-in again', () => signIn('personal').needsLogin && signIn('personal').retry.includes(main));
  await call('POST auth/retry', { body: { session: main, dismiss: true } });
  await call('POST auth/start', { body: { account: 'codex' } });
  await until('the code for the other login', () => signIn('codex').login?.deviceCode);
  await call('POST auth/cancel', { body: { account: 'codex' } });

  const { plans } =await call('GET plans');
  for (const { id } of plans) await call('GET plan/:repo/:topic', { params: { repo: id.split('/')[0], topic: id.split('/').slice(1).join('/') } });
  await call('POST plan-answer', { body: { id: 'shop/shop', q: 'q1', text: 'Yes' } });
  const { id: archivedId } = await call('POST plan-archive', { body: { id: 'shop/shop' } });
  await call('POST plan-restore', { body: { id: archivedId } });
  await dash.next('plan');
  await call('POST watching', { body: { id: 'phone-demo', session: main, active: true } });
  await call('POST paste-image', { query: { ext: 'png', name: 'a.png', session: main }, body: PNG });
  await call('GET transcribe');
  await call('POST transcribe/warm');
  await call('POST transcribe', { query: { lang: 'en' }, body: PNG, status: 503 });

  await call('GET push/key');
  const endpoint = 'https://fcm.googleapis.com/fcm/send/demo';
  await call('POST push-subscribe', { body: { subscription: { endpoint, keys: { p256dh: 'demo', auth: 'demo' } }, label: 'Phone' } });
  await call('POST push-unsubscribe', { body: { endpoint } });
  const key = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  fs.writeFileSync(path.join(app, 'state', 'apns.env'), `APNS_KEY_ID=DEMO\nAPNS_TEAM_ID=DEMO\nAPNS_TOPIC=demo\nAPNS_KEY_B64=${Buffer.from(key).toString('base64')}\n`, { mode: 0o600 });
  await call('POST push-ios-subscribe', { body: { token: 'ab'.repeat(32), key: crypto.randomBytes(32).toString('base64'), env: 'sandbox', label: 'Phone' } });
  await call('POST push-ios-unsubscribe', { body: { token: 'ab'.repeat(32) } });

  const file = await call('GET locate-file', { query: { p: path.join(shop, 'src', 'a.txt') } });
  await call('GET read/:id', { params: { id: file.id }, query: { path: file.rel } });
  await call('GET tree/:id', { params: { id: file.id }, query: { path: '' } });
  await call('GET download/:id', { params: { id: file.id }, query: { path: file.rel, inline: 1 } });
  await call('GET locate-file?image=1', { query: { p: path.join(shop, 'public', 'favicon.png') } });
  const id = 'contract01234567';
  fs.mkdirSync(path.join(app, 'state', 'shows'), { recursive: true });
  fs.writeFileSync(path.join(app, 'state', 'shows', `${id}.html`), '<p>demo</p>');
  await call('GET show/:id', { params: { id } });
  assert.match(project.icon, /^\/api\/icon\//);
  await call('GET icon/:project', { params: { project: project.id } });
  await call('GET site-icon', { query: { host: 'npmjs.com' } });
  await call('GET pull', { query: { repo: 'acme/shop', number: '12' } });
  await call('GET app-update');
  await Promise.all([dash.next('stats'), dash.next('history'), dash.next('patch')]);
  await until('the load of a chat', () => seen.has('ChatLoad.pct') && seen.has('CpuChat.pct'));

  const quietLive = await open('GET hl-live/:session', { session: quietChat });
  await quietLive.next('snapshot');
  await call('POST hl-task-stop', { body: { session: quietChat, id: 'b1' } });
  await quietLive.next('tasks');
  const dead = call('POST send', { body: { session: quietChat, text: 'hang up' }, status: 400 });
  await quietLive.next('gone');
  await dead;
  await call('POST stop', { body: { session: main } });
  await open('GET hl-live/:session', { session: quietChat }).then(s => s.next('snapshot'));
}

let failed = null;
test.before(async () => { if (!REAL.skip) try { await Promise.race([walkThrough(), new Promise((_, no) => { setTimeout(() => no(new Error('not done in 90 s')), 90000).unref(); })]); } catch (e) { failed = e; } });
test.after(async () => {
  if (!tmp) return;
  for (const s of streams) s.close();
  if (proc) proc.kill('SIGKILL');
  quiet?.close(); busy?.close();
  try { for (const name of tmux('list-sessions', '-F', '#{session_name}').split('\n').filter(Boolean)) tmux('kill-session', '-t', '=' + name); } catch {}
  await sleep(200);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('every reply and every event has what the app reads', REAL, () => {
  assert.deepStrictEqual([...problems, ...(failed ? [`${failed.stack}\n${log.slice(-2000)}`] : [])], []);
});

test('everything in the list came with a value, or the list says why not', REAL, () => {
  assert.deepStrictEqual(missed(LIST, seen), []);
});

test('a glance names what runs, marks nothing seen and is closed to strangers', REAL, () => {
  const { now, steps, agents, commands } = replies.busy;
  assert.deepStrictEqual([now, steps, agents, commands.map(c => c.what)], ['Running bun test', ['Read a.txt'], ['Look around'], ['Run the tests']]);
  assert.deepStrictEqual([replies.glance.now, replies.afterGlance], [null, true]);
  assert.deepStrictEqual(replies.strangers, [401, 403]);
});

test('the words the app compares with are the words of the server', REAL, () => {
  for (const [words, { match, from }] of Object.entries(LIST.texts)) {
    const got = String(replies[words]);
    assert.ok(match.includes('starts with') ? got.startsWith(words) : got === words, `the app waits for "${words}" (${from}), the server said "${got}"`);
    assert.ok(fs.readFileSync(path.join(ROOT, from), 'utf8').includes(words), `${from} no longer says "${words}"`);
  }
});
