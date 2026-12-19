'use strict';
process.env.TZ = 'UTC';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const FIXTURE = path.join(__dirname, 'fixtures', 'analytics');
const expected = JSON.parse(fs.readFileSync(path.join(FIXTURE, 'expected.json'), 'utf8'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-analytics-'));
fs.cpSync(FIXTURE, TMP, { recursive: true });
const HOME = path.join(TMP, expected.config.home);
const STATE = path.join(TMP, expected.config.state);
process.env.HOME = HOME;
process.env.BEAST_PLANS_DIR = path.join(TMP, expected.config.plansRoot);
process.env.BD_SPECIALISTS_DIR = path.join(TMP, expected.config.specialistsRoot);

const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/analytics');

const NOW = Date.parse(expected.now);
const DAY = 86400e3;
const day = ts => new Date(ts).toISOString().slice(0, 10);
const readJson = name => JSON.parse(fs.readFileSync(path.join(STATE, name), 'utf8'));
const logins = Object.entries(expected.config.accounts).map(([id, dir]) => ({ id, dir: path.join(TMP, dir) }));

const scannerFor = (state, list) => A.createScanner({
  logins: () => list,
  state,
  now: () => NOW,
  models: k => ({ days: [{ day: day(NOW - (k - 1) * DAY), main: 0, sub: 0 }], agents: [] }),
  history: () => readJson('usage-history.json'),
  chats: () => readJson('claude-sessions.json'),
  limits: () => readJson('limits.json'),
  problems: () => readJson('problems.json'),
});

const scanner = scannerFor(STATE, logins);
const transcript = path.join(logins[0].dir, 'projects', fs.readdirSync(path.join(logins[0].dir, 'projects'))[0], 'a1000001-0000-4000-8000-000000000001.jsonl');
const session = () => scanner.input().cache.sessions['a1000001-0000-4000-8000-000000000001'];
const promptLine = text => JSON.stringify({ type: 'user', timestamp: '2026-12-16T11:30:00.000Z', turnOrigin: 'human', message: { content: text } });

test('an empty state answers not ready with the progress of the backfill', () => {
  const empty = scannerFor(fs.mkdtempSync(path.join(TMP, 'empty-')), []);
  const out = A.overview(empty.input());
  assert.strictEqual(out.ready, false);
  assert.deepStrictEqual(out.progress, { done: 0, total: 0 });
  assert.deepStrictEqual(A.drill(empty.input(7), 'K3', 7), { id: 'K3', ready: false, days: 7, daily: [], top: [] });
});

test('a full scan of the fixture gives the frozen KPIs and alarms', async () => {
  await scanner.scan();
  const out = A.overview(scanner.input());
  assert.strictEqual(out.ready, true);
  assert.deepStrictEqual(out.kpis, expected.kpis);
  assert.deepStrictEqual(out.alarms, expected.alarms);
  const { progress, cache } = scanner.input();
  assert.strictEqual(progress.done, progress.total);
  assert.strictEqual(progress.total, Object.keys(cache.files).filter(f => f.endsWith('.jsonl')).length);
});

test('a Codex login has no Claude settings, so it is not reported as missing their keys', t => {
  const settings = require('../lib/settings');
  const get = settings.get;
  t.after(() => { settings.get = get; });
  const root = fs.mkdtempSync(path.join(TMP, 'codex-'));
  const list = ['a', 'b', 'cx'].map(id => ({ id, dir: path.join(root, id) }));
  for (const { dir } of list) fs.mkdirSync(dir);
  for (const { dir } of list.slice(0, 2)) fs.writeFileSync(path.join(dir, 'settings.json'), '{"env":{"X":"1"}}');
  const missing = () => A.overview({ ...scanner.input(), accounts: list.map(l => l.id), settings: scannerFor(STATE, list).input().settings }).alarms.filter(a => a.id === 'A2').map(a => a.text);
  assert.deepStrictEqual(missing(), ['cx is missing env X that the other accounts have']);
  settings.get = () => ({ ...get(), accounts: [{ id: 'cx', dir: list[2].dir, provider: 'codex' }] });
  assert.deepStrictEqual(missing(), []);
});

test('the cache is saved with the contract shape and no subagent transcript in it', () => {
  const saved = readJson('analytics.json');
  assert.strictEqual(saved.v, 1);
  assert.strictEqual(saved.backfilled, true);
  assert.strictEqual(saved.scannedAt, NOW);
  assert.ok(Object.keys(saved.files).every(f => f.endsWith('.meta.json') || !f.includes('/subagents/')));
});

test('a second pass reads nothing', async () => {
  const before = JSON.stringify(scanner.input().cache);
  await scanner.scan();
  assert.strictEqual(scanner.input().progress.total, 0);
  assert.strictEqual(JSON.stringify(scanner.input().cache), before);
});

test('an appended line is read from the old offset and a half-written one waits for its newline', async () => {
  const before = session().prompts;
  const offset = scanner.input().cache.files[transcript].offset;
  const line = promptLine('one more');
  fs.appendFileSync(transcript, `${line}\n${line.slice(0, 40)}`);
  await scanner.scan();
  assert.strictEqual(scanner.input().progress.total, 1);
  assert.strictEqual(session().prompts, before + 1);
  assert.strictEqual(scanner.input().cache.files[transcript].offset, offset + Buffer.byteLength(line) + 1);
  fs.appendFileSync(transcript, `${line.slice(40)}\n`);
  await scanner.scan();
  assert.strictEqual(session().prompts, before + 2);
  assert.strictEqual(scanner.input().cache.files[transcript].offset, fs.statSync(transcript).size);
});

test('a transcript that was rewritten shorter is read again from the start', async () => {
  const before = session().prompts;
  fs.writeFileSync(transcript, `${promptLine('fresh')}\n`);
  await scanner.scan();
  assert.strictEqual(session().prompts, before + 1);
  assert.strictEqual(scanner.input().cache.files[transcript].offset, fs.statSync(transcript).size);
});

test('the answer is computed once per scan and the drill-down reads the same input', async () => {
  assert.strictEqual(scanner.overview(), scanner.overview());
  const first = scanner.overview();
  await scanner.scan();
  assert.strictEqual(scanner.overview(), first);
  assert.strictEqual(scanner.drill('K9', 7), null);
  assert.strictEqual(scanner.drill('K3', 7).days, 7);
});

test('a transcript whose last request is older than the retention but whose file is newer is not read twice', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'late-'));
  const project = path.join(dir, 'projects', 'p1');
  fs.mkdirSync(project, { recursive: true });
  const file = path.join(project, 'late-session.jsonl');
  const request = JSON.stringify({ type: 'assistant', timestamp: new Date(NOW - 30 * DAY).toISOString(), requestId: 'req_late', message: { id: 'msg_late', model: 'claude-opus-5-5', role: 'assistant', content: [], usage: { input_tokens: 10, output_tokens: 5 } } });
  const prompt = JSON.stringify({ type: 'user', timestamp: new Date(NOW - 20 * DAY).toISOString(), turnOrigin: 'human', message: { content: 'one more' } });
  fs.writeFileSync(file, `${request}\n${prompt}\n`);
  fs.utimesSync(file, NOW / 1000, NOW / 1000);
  const late = scannerFor(fs.mkdtempSync(path.join(TMP, 'late-state-')), [{ id: 'main', dir }]);
  const prompts = () => Object.values(late.input().cache.sessions).reduce((t, s) => t + s.prompts, 0);
  await late.scan();
  assert.strictEqual(prompts(), 1);
  for (let i = 0; i < 3; i++) {
    await late.scan();
    assert.strictEqual(late.input().progress.total, 0);
    assert.strictEqual(prompts(), 1);
  }
});

test('a line longer than a read chunk is read whole', async () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'long-'));
  const project = path.join(dir, 'projects', 'p1');
  fs.mkdirSync(project, { recursive: true });
  const long = JSON.stringify({ type: 'user', timestamp: new Date(NOW - DAY).toISOString(), turnOrigin: 'human', message: { content: 'x'.repeat(3 * 1024 * 1024) } });
  fs.writeFileSync(path.join(project, 'long-session.jsonl'), `${promptLine('short')}\n${long}\n${promptLine('last')}\n`);
  const reader = scannerFor(fs.mkdtempSync(path.join(TMP, 'long-state-')), [{ id: 'main', dir }]);
  await reader.scan();
  assert.strictEqual(Object.values(reader.input().cache.sessions).reduce((t, s) => t + s.prompts, 0), 3);
});

test('settings carry hook commands and env key names, never env values', () => {
  const { settings } = scanner.input();
  assert.deepStrictEqual(Object.keys(settings).sort(), ['main', 'work']);
  for (const s of Object.values(settings)) assert.ok(Object.values(s.env).every(v => v === ''));
});

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
