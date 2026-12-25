'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createScan, offered, promptOf, ownText, checked, SCHEMA } = require('../lib/setupscan');
const { createSetup } = require('../lib/setup');
const { rulesBlocks, prefsBlock, MARKS } =require('../bin/agent-rules');

const FAKE = path.join(__dirname, 'fixtures', 'fake-claude-scan');
const { code, context } = rulesBlocks();
const NEWS = {
  version: '4.3.0', seen: '4.2.1', fresh: false, pending: true,
  sections: [
    { version: '4.3', upTo: '4.3', isNew: true, items: [{ lead: 'Shiny', md: '**Shiny.** A new thing.', removed: false }], upgrading: null },
    { version: '4.2.1', upTo: '4.2.1', isNew: false, items: [{ lead: 'Old', md: '**Old.** Seen already.', removed: false }], upgrading: null },
  ],
};

function home(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-setupscan-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.claude'));
  fs.mkdirSync(path.join(dir, '.claude-company'));
  return dir;
}

function fakeEnv(t, env) {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-setupscan-log-')), 'calls.jsonl');
  t.after(() => fs.rmSync(path.dirname(log), { recursive: true, force: true }));
  const all = { FAKE_SCAN_LOG: log, ...env };
  for (const [k, v] of Object.entries(all)) process.env[k] = v;
  t.after(() => { for (const k of Object.keys(all)) delete process.env[k]; });
  return () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}

function scanIn(t, h, { settings = {}, news = NEWS, timeout } = {}) {
  const store = { settings: { plans: false, pastedGuard: true, autoResume: false, autoRestore: false, claudeAutoUpdate: true, chatAutoUpgrade: true, ...settings } };
  const changes = [];
  const file = path.join(h, 'setup-scan.json');
  const ref = {};
  const scan = createScan({ file, home: h, bin: () => FAKE, whatsNew: () => news, status: () => ref.setup.status(), onChange: b => changes.push(b), ...(timeout ? { timeout } : {}) });
  ref.setup = createSetup({ home: h, settings: () => store.settings, save: async p => { store.settings = { ...store.settings, ...p }; }, scan: scan.status });
  return { scan, setup: ref.setup, changes, file };
}

const answer = (items, summary = 'All good.') => JSON.stringify({ summary, items });

test('a scan runs the fake claude with the contract flags on stdin from an empty folder and keeps a checked answer', async t => {
  const h = home(t);
  const calls = fakeEnv(t, { FAKE_SCAN_ANSWER: answer([
    { group: 'add', title: 'Plans', why: 'You plan a lot.', action: 'feature:plans:on' },
    { group: 'could', title: 'Just advice', why: 'No button.', action: null },
  ]) });
  const { scan, setup, changes, file } = scanIn(t, h);
  const r = scan.start();
  assert.equal(r.ok, true);
  assert.equal(setup.status().scan.state, 'running');
  assert.equal(setup.status().scan.version, '4.3.0');
  await r.done;
  const s = setup.status().scan;
  assert.equal(s.state, 'done');
  assert.equal(s.error, null);
  assert.equal(s.summary, 'All good.');
  assert.deepEqual(s.items, [
    { group: 'add', title: 'Plans', why: 'You plan a lot.', action: 'feature:plans:on' },
    { group: 'could', title: 'Just advice', why: 'No button.', action: null },
  ]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), s);
  assert.deepEqual(changes.map(c => c.state), ['running', 'done']);
  const [call] = calls();
  assert.deepEqual(call.argv, ['-p', '--model', 'sonnet', '--tools', '', '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA)]);
  assert.equal(call.config, path.join(h, '.claude'));
  assert.match(path.basename(call.cwd), /^bd-setup-scan-/);
  assert.equal(fs.existsSync(call.cwd), false);
  assert.match(call.prompt, /## What's new\n\n### 4\.3\n- \*\*Shiny\.\*\* A new thing\./);
  assert.doesNotMatch(call.prompt, /Seen already/);
});

test('output that is not JSON fails the scan', async t => {
  const h = home(t);
  fakeEnv(t, { FAKE_SCAN: 'bad' });
  const { scan, setup } = scanIn(t, h);
  await scan.start().done;
  const s = setup.status().scan;
  assert.equal(s.state, 'failed');
  assert.ok(s.error);
  assert.deepEqual(s.items, []);
});

test('an error envelope fails with its reason and an answer of the wrong shape fails too', async t => {
  const h = home(t);
  fakeEnv(t, { FAKE_SCAN: 'error' });
  const { scan, setup } = scanIn(t, h);
  await scan.start().done;
  assert.deepEqual([setup.status().scan.state, setup.status().scan.error], ['failed', 'fake: model error']);
  process.env.FAKE_SCAN = 'ok';
  process.env.FAKE_SCAN_ANSWER = JSON.stringify({ summary: 5, items: [] });
  await scan.start().done;
  assert.deepEqual([setup.status().scan.state, setup.status().scan.error], ['failed', 'the answer has the wrong shape']);
});

test('a claude that does not answer in time is killed and the scan fails', async t => {
  const h = home(t);
  fakeEnv(t, { FAKE_SCAN: 'hang' });
  const { scan, setup } = scanIn(t, h, { timeout: 300 });
  const started = Date.now();
  await scan.start().done;
  assert.ok(Date.now() - started < 5000);
  assert.deepEqual([setup.status().scan.state, setup.status().scan.error], ['failed', 'no answer in 0 s']);
});

test('items with an action that was not offered or a wrong shape are dropped, null actions stay', async t => {
  const h = home(t);
  fakeEnv(t, { FAKE_SCAN_ANSWER: answer([
    { group: 'add', title: 'Unknown', why: 'x', action: 'feature:nope:on' },
    { group: 'add', title: 'Already on', why: 'x', action: 'feature:pastedGuard:on' },
    { group: 'add', title: 'Shell', why: 'x', action: 'rm -rf /' },
    { group: 'maybe', title: 'Bad group', why: 'x', action: null },
    { group: 'add', title: 7, why: 'x', action: null },
    { group: 'add', title: 'No action key', why: 'x' },
    null,
    { group: 'skip', title: 'Advice', why: 'x', action: null },
    { group: 'add', title: 'Turns off', why: 'x', action: 'feature:pastedGuard:off' },
    { group: 'add', title: 'On', why: 'x', action: 'feature:plans:on' },
  ]) });
  const { scan, setup } = scanIn(t, h);
  await scan.start().done;
  assert.deepEqual(setup.status().scan.items.map(i => i.title), ['Advice', 'On']);
});

test('over-long fields are cut and at most eight items are kept', () => {
  const items = Array.from({ length: 11 }, (_, i) => ({ group: 'could', title: 'T'.repeat(100) + i, why: 'W'.repeat(250), action: null }));
  const r = checked({ summary: 'S'.repeat(400), items }, []);
  assert.equal(r.summary.length, 300);
  assert.equal(r.items.length, 8);
  assert.ok(r.items.every(i => i.title.length === 80 && i.why.length === 200));
  assert.equal(checked({ summary: 'x' }, []), null);
  assert.equal(checked(null, []), null);
});

test('more than eight items from claude keep the first eight that pass', async t => {
  const h = home(t);
  fakeEnv(t, { FAKE_SCAN_ANSWER: answer(Array.from({ length: 10 }, (_, i) => ({ group: 'skip', title: 'n' + i, why: 'x', action: null }))) });
  const { scan, setup } = scanIn(t, h);
  await scan.start().done;
  assert.deepEqual(setup.status().scan.items.map(i => i.title), ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7']);
});

test('a second scan while one runs is refused and the first one still finishes', async t => {
  const h = home(t);
  const calls = fakeEnv(t, { FAKE_SCAN_MS: '200' });
  const { scan, setup } = scanIn(t, h);
  const first = scan.start();
  assert.deepEqual(scan.start(), { ok: false, error: 'a scan is already running' });
  await first.done;
  assert.equal(setup.status().scan.state, 'done');
  assert.equal(calls().length, 1);
  assert.equal(scan.start().ok, true);
});

test('a scan found running at start becomes failed with error interrupted', t => {
  const h = home(t);
  const file = path.join(h, 'setup-scan.json');
  fs.writeFileSync(file, JSON.stringify({ state: 'running', at: 1, version: '4.3.0', error: null, summary: null, items: [] }));
  const { scan, changes } = scanIn(t, h);
  assert.equal(scan.status().state, 'failed');
  assert.equal(scan.status().error, 'interrupted');
  assert.equal(scan.status().version, '4.3.0');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).error, 'interrupted');
  assert.deepEqual(changes.map(c => c.state), ['failed']);
});

test('with no scan file the scan is idle and the push carries state, at and version only', t => {
  const { scan } = scanIn(t, home(t));
  assert.deepEqual(scan.status(), { state: 'idle', at: null, version: null, error: null, summary: null, items: [] });
  assert.deepEqual(scan.brief(), { state: 'idle', at: null, version: null });
});

test('the prompt has every beast-dash block cut out of the personal CLAUDE.md and is trimmed to 60 000 characters', async t => {
  const h = home(t);
  const prefs = `${MARKS.prefs.start}\n## Preferences\n- whatever\n${MARKS.prefs.end}`;
  const own = `# Mine\n\nKeep this line.\n\n${code}\n\nAnd this one.\n\n${context}\n\n${prefs}\n\n${MARKS.dashboard.start}\nhalf a block\n\n${'z'.repeat(20000)}`;
  fs.writeFileSync(path.join(h, '.claude', 'CLAUDE.md'), own);
  fs.writeFileSync(path.join(h, '.claude-company', 'CLAUDE.md'), 'COMPANY ONLY');
  const calls = fakeEnv(t, {});
  const { scan } = scanIn(t, h);
  await scan.start().done;
  const { prompt } = calls()[0];
  const tail = prompt.slice(prompt.indexOf('## Their own CLAUDE.md'));
  assert.match(tail, /Keep this line\.\n\nAnd this one\./);
  for (const m of Object.values(MARKS)) { assert.ok(!tail.includes(m.start)); assert.ok(!tail.includes(m.end)); }
  assert.ok(!tail.includes('Writing code'));
  assert.ok(!tail.includes('whatever'));
  assert.ok(!tail.includes('COMPANY ONLY'));
  assert.ok(!prompt.includes('z'.repeat(100)));
  const long = ownText(`intro\n\n${'y'.repeat(70000)}`);
  assert.equal(long.length, 60000);
  assert.ok(long.startsWith('intro'));
});

test('a fresh install gets all of the newest section, and the prompt lists features, rules and prefs', async t => {
  const h = home(t);
  fs.writeFileSync(path.join(h, '.claude', 'CLAUDE.md'), `${code}\n`);
  const calls = fakeEnv(t, {});
  const fresh = { ...NEWS, seen: null, fresh: true, sections: NEWS.sections.map(s => ({ ...s, isNew: false })) };
  const { scan } = scanIn(t, h, { news: fresh, settings: { prefs: { maxSubagents: 2 } } });
  await scan.start().done;
  const { prompt } = calls()[0];
  assert.match(prompt, /### 4\.3\n- \*\*Shiny\.\*\* A new thing\./);
  assert.doesNotMatch(prompt, /Seen already/);
  assert.match(prompt, /- Plans: off\n- Upload guard: on/);
  assert.match(prompt, /- personal: dashboard absent, context absent, code current, prefs absent\n- company: dashboard absent, context absent, code absent, prefs absent/);
  assert.match(prompt, /- clearAfter: step\n- maxSubagents: 2\n- subagentModel: sonnet/);
  assert.match(prompt, /- feature:plans:on: Turn on Plans/);
});

test('the prompt tells what chats already get, which skills there are and which logins share one CLAUDE.md', async t => {
  const h = home(t);
  fs.writeFileSync(path.join(h, '.claude', 'CLAUDE.md'), '# Mine\n');
  fs.symlinkSync(path.join(h, '.claude', 'CLAUDE.md'), path.join(h, '.claude-company', 'CLAUDE.md'));
  const skill = (name, text) => { fs.mkdirSync(path.join(h, '.claude', 'skills', name), { recursive: true }); fs.writeFileSync(path.join(h, '.claude', 'skills', name, 'SKILL.md'), text); };
  skill('my-plans', '---\nname: my-plans\ndescription: How plans\n  are run.\nmodel: opus\n---\n\nBODY TEXT\n');
  skill('last', '---\nname: last\ndescription: Ends the block.\n---\n');
  skill('bare', 'No frontmatter\n');
  fs.mkdirSync(path.join(h, '.claude', 'skills', 'empty'));
  const calls = fakeEnv(t, {});
  const { scan } = scanIn(t, h);
  await scan.start().done;
  const { prompt } = calls()[0];
  assert.match(prompt, /- company: the same file as personal\n/);
  assert.match(prompt, /## What every chat already gets from the dashboard, without any rules set\n\n[\s\S]*bd-secret[\s\S]*bd-wait[\s\S]*bd-chat new/);
  assert.match(prompt, /## Their skills\n\n- bare: \(no description\)\n- last: Ends the block\.\n- my-plans: How plans are run\.\n\n/);
  assert.ok(!prompt.includes('BODY TEXT'));
});

test('the offered actions follow today\'s status', t => {
  const h = home(t);
  fs.writeFileSync(path.join(h, '.claude', 'CLAUDE.md'), `${code}\n`);
  fs.writeFileSync(path.join(h, '.claude-company', 'CLAUDE.md'), `${code.replace('## Writing code', '## Writing code, old')}\n`);
  const { setup } = scanIn(t, h, { settings: { plans: true, prefs: { clearAfter: 'phase', maxSubagents: 3, subagentModel: 'inherit' } } });
  const ids = offered(setup.status()).map(a => a.id);
  assert.ok(!ids.some(id => id.startsWith('feature:plans:')));
  assert.ok(ids.includes('feature:autoResume:on') && !ids.includes('feature:autoResume:off'));
  assert.ok(ids.includes('rules:code:install') && ids.includes('rules:dashboard:install'));
  assert.ok(!ids.includes('pref:clearAfter:phase') && ids.includes('pref:clearAfter:step') && ids.includes('pref:clearAfter:off'));
  assert.ok(!ids.includes('pref:maxSubagents:3') && ids.includes('pref:maxSubagents:0') && ids.includes('pref:maxSubagents:8'));
  assert.ok(!ids.includes('pref:subagentModel:inherit') && ids.includes('pref:subagentModel:haiku'));
  const install = offered(setup.status()).find(a => a.id === 'rules:code:install');
  assert.match(install.meaning, /of company$/);
});

test('the Codex links are offered and described only with a Codex login, while a link is open', t => {
  const h = home(t);
  const plain = scanIn(t, h).setup.status();
  assert.ok(!offered(plain).some(a => a.id.startsWith('links:')));
  assert.doesNotMatch(promptOf({ news: { sections: [] }, status: plain, own: '', actions: offered(plain) }), /Codex logins/);
  const codexDir = path.join(h, '.codex-cx');
  fs.mkdirSync(codexDir);
  const settings = { accounts: [{ id: 'cx', dir: codexDir, provider: 'codex' }] };
  const open = scanIn(t, h, { settings }).setup.status();
  assert.deepEqual(offered(open).filter(a => a.id.startsWith('links:')).map(a => a.id), ['links:codex:install']);
  assert.match(promptOf({ news: { sections: [] }, status: open, own: '', actions: offered(open) }), /## Codex logins, AGENTS.md and skills links\n\n- cx: agents absent, skills absent/);
  fs.symlinkSync(path.join(h, '.claude', 'skills'), path.join(codexDir, 'skills'));
  fs.symlinkSync(path.join(h, '.claude', 'CLAUDE.md'), path.join(codexDir, 'AGENTS.md'));
  const done = scanIn(t, h, { settings }).setup.status();
  assert.deepEqual(offered(done).filter(a => a.id.startsWith('links:')), []);
});

test('a set every login has is neither offered again nor offered for removal', t => {
  const h = home(t);
  for (const dir of ['.claude', '.claude-company']) fs.writeFileSync(path.join(h, dir, 'CLAUDE.md'), `${code}\n\n${prefsBlock()}\n`);
  const { setup } = scanIn(t, h);
  assert.deepEqual(offered(setup.status()).map(a => a.id).filter(id => id.startsWith('rules:')), ['rules:dashboard:install', 'rules:context:install']);
});
