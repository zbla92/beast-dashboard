'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSetup, parseAction, FEATURES } = require('../lib/setup');
const { rulesBlocks, prefsBlock, MARKS } = require('../bin/agent-rules');

const { code } = rulesBlocks();
const IDLE = { state: 'idle', at: null, version: null, error: null, summary: null, items: [] };

function home(t, { company = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-setup-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.claude'));
  if (company) fs.mkdirSync(path.join(dir, '.claude-company'));
  return dir;
}
const file = (h, d = '.claude') => path.join(h, d, 'CLAUDE.md');
const read = (h, d) => fs.readFileSync(file(h, d), 'utf8');

function setupIn(h, initial = {}) {
  const saved = [];
  const store = { settings: { plans: false, pastedGuard: true, autoResume: false, autoRestore: false, claudeAutoUpdate: true, chatAutoUpgrade: true, ...initial } };
  const save = async patch => { saved.push(patch); store.settings = { ...store.settings, ...patch }; return { settings: store.settings }; };
  return { s: createSetup({ home: h, settings: () => store.settings, save }), saved, store };
}

function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }

async function serve(t, s) {
  const srv = http.createServer(async (req, res) => {
    const parts = new URL(req.url, 'http://x').pathname.split('/').filter(Boolean).slice(1);
    if (!await s.handle(req, res, parts, json)) json(res, 404, { error: 'not found' });
  });
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return srv.address().port;
}

function call(port, url, method, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { 'content-type': 'application/json' } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('the status lists the six features in order, every login with its four sets, the prefs with defaults and an idle scan', t => {
  const h = home(t);
  fs.writeFileSync(file(h), `# mine\n\n${code}\n`);
  const { s } = setupIn(h, { plans: true, prefs: { maxSubagents: 2 } });
  assert.deepEqual(s.status(), {
    features: [
      { id: 'plans', label: 'Plans', on: true },
      { id: 'pastedGuard', label: 'Upload guard', on: true },
      { id: 'autoResume', label: 'Continue after a usage limit', on: false },
      { id: 'autoRestore', label: 'Bring chats back after a reboot', on: false },
      { id: 'claudeAutoUpdate', label: 'Update Claude Code automatically', on: true },
      { id: 'chatAutoUpgrade', label: 'Move chats to a new Claude Code', on: true },
    ],
    rules: [
      { login: 'personal', file: file(h), error: null, sets: { dashboard: 'absent', context: 'absent', code: 'current', prefs: 'absent' } },
      { login: 'company', file: file(h, '.claude-company'), error: null, sets: { dashboard: 'absent', context: 'absent', code: 'absent', prefs: 'absent' } },
    ],
    codex: [],
    prefs: { clearAfter: 'step', maxSubagents: 2, subagentModel: 'sonnet', planAsk: 'on' },
    scan: IDLE,
  });
  assert.ok(!fs.existsSync(file(h, '.claude-company')));
});

test('the scan comes from the function given', t => {
  const h = home(t);
  const running = { ...IDLE, state: 'running', at: 1 };
  assert.deepEqual(createSetup({ home: h, settings: () => ({}), save: async () => ({}), scan: () => running }).status().scan, running);
});

test('only the listed actions parse; anything else is null', () => {
  assert.deepEqual(parseAction('feature:plans:on'), { kind: 'feature', name: 'plans', value: true });
  assert.deepEqual(parseAction('feature:chatAutoUpgrade:off'), { kind: 'feature', name: 'chatAutoUpgrade', value: false });
  assert.deepEqual(parseAction('rules:prefs:remove'), { kind: 'rules', name: 'prefs', value: 'remove' });
  assert.deepEqual(parseAction('pref:maxSubagents:3'), { kind: 'pref', name: 'maxSubagents', value: 3 });
  assert.deepEqual(parseAction('pref:subagentModel:inherit'), { kind: 'pref', name: 'subagentModel', value: 'inherit' });
  assert.deepEqual(parseAction('pref:planAsk:off'), { kind: 'pref', name: 'planAsk', value: 'off' });
  assert.deepEqual(parseAction('links:codex:install'), { kind: 'links', name: 'codex', value: 'install' });
  assert.deepEqual(parseAction('links:codex:remove'), { kind: 'links', name: 'codex', value: 'remove' });
  for (const id of FEATURES.map(f => f.id)) for (const v of ['on', 'off']) assert.ok(parseAction(`feature:${id}:${v}`), id);
  for (const bad of [undefined, null, 3, ['feature:plans:on'], {}, '', 'feature', 'feature:plans', 'feature:plans:on:x', 'feature:plans:yes', 'feature:devRoot:on',
    'feature:__proto__:on', 'feature:plans:toString', 'rules:all:install', 'rules:code:update', 'rules:constructor:install', 'rules:code:__proto__',
    'pref:maxSubagents:9', 'pref:maxSubagents:-1', 'pref:maxSubagents:03', 'pref:maxSubagents: 3', 'pref:maxSubagents:', 'pref:maxSubagents:3.0',
    'pref:clearAfter:never', 'pref:__proto__:step', 'pref:constructor:step', 'pref:subagentModel:opus', 'pref:planAsk:yes', 'links:claude:install', 'links:codex:update', 'links:codex:__proto__', 'links:codex', 'shell:rm:-rf', 'FEATURE:plans:on', ' feature:plans:on']) {
    assert.equal(parseAction(bad), null, String(bad));
  }
});

test('a feature action saves through the given save and returns the new status with an empty log', async t => {
  const h = home(t);
  const { s, saved } = setupIn(h);
  const r = await s.apply('feature:plans:on');
  assert.equal(r.status, 200);
  assert.deepEqual(saved, [{ plans: true }]);
  assert.equal(r.body.features.find(f => f.id === 'plans').on, true);
  assert.deepEqual(r.body.log, []);
  await s.apply('feature:pastedGuard:off');
  assert.deepEqual(saved[1], { pastedGuard: false });
  assert.ok(!fs.existsSync(file(h)));
});

test('a rules action installs and removes one set on every login and logs each file', async t => {
  const h = home(t);
  fs.writeFileSync(file(h), '# mine\n');
  const { s, saved } = setupIn(h);
  const r = await s.apply('rules:code:install');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.log, [`added to code ${file(h)}`, `added to code ${file(h, '.claude-company')}`]);
  assert.deepEqual(r.body.rules.map(x => x.sets.code), ['current', 'current']);
  assert.equal(read(h), `# mine\n\n${code}\n`);
  assert.equal(read(h, '.claude-company'), `${code}\n`);
  const out = await s.apply('rules:code:remove');
  assert.deepEqual(out.body.log, [`removed from code ${file(h)}`, `removed from code ${file(h, '.claude-company')}`]);
  assert.equal(read(h), '# mine\n');
  assert.deepEqual(saved, []);
});

test('a Codex login shows its links and the links action links and unlinks them, leaving a real file alone', async t => {
  const h = home(t, { company: false });
  const codexDir = path.join(h, '.codex-cx');
  fs.mkdirSync(codexDir);
  fs.writeFileSync(path.join(codexDir, 'AGENTS.md'), 'mine\n');
  const { s } = setupIn(h, { accounts: [{ id: 'cx', dir: codexDir, provider: 'codex' }] });
  assert.deepEqual(s.status().rules.map(r => r.login), ['personal']);
  assert.deepEqual(s.status().codex, [{ login: 'cx', dir: codexDir, links: { agents: 'conflict', skills: 'absent' } }]);
  const r = await s.apply('links:codex:install');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.log, [`left alone ${path.join(codexDir, 'AGENTS.md')}: a real file or folder is there, move it away first`, `linked skills ${path.join(codexDir, 'skills')}`]);
  assert.deepEqual(r.body.codex[0].links, { agents: 'conflict', skills: 'current' });
  assert.equal(fs.readFileSync(path.join(codexDir, 'AGENTS.md'), 'utf8'), 'mine\n');
  const out = await s.apply('links:codex:remove');
  assert.deepEqual(out.body.codex[0].links, { agents: 'conflict', skills: 'absent' });
});

test('installing prefs writes the block for the stored prefs', async t => {
  const h = home(t, { company: false });
  const { s } = setupIn(h, { prefs: { clearAfter: 'phase', maxSubagents: 1, subagentModel: 'haiku' } });
  await s.apply('rules:prefs:install');
  assert.equal(read(h), `${prefsBlock({ clearAfter: 'phase', maxSubagents: 1, subagentModel: 'haiku' })}\n`);
});

test('a pref action stores the whole prefs and rewrites the block only where it is in', async t => {
  const h = home(t);
  fs.writeFileSync(file(h), `# mine\n\n${prefsBlock()}\n`);
  fs.writeFileSync(file(h, '.claude-company'), '# work\n');
  const { s, saved, store } = setupIn(h);
  const r = await s.apply('pref:maxSubagents:3');
  assert.equal(r.status, 200);
  assert.deepEqual(saved, [{ prefs: { clearAfter: 'step', maxSubagents: 3, subagentModel: 'sonnet', planAsk: 'on' } }]);
  assert.deepEqual(store.settings.prefs, { clearAfter: 'step', maxSubagents: 3, subagentModel: 'sonnet', planAsk: 'on' });
  assert.deepEqual(r.body.prefs, store.settings.prefs);
  assert.deepEqual(r.body.log, [`updated in prefs ${file(h)}`]);
  assert.deepEqual(r.body.rules.map(x => x.sets.prefs), ['current', 'absent']);
  assert.equal(read(h), `# mine\n\n${prefsBlock(store.settings.prefs)}\n`);
  assert.ok(read(h).includes('Run at most 3 subagents at a time'));
  assert.equal(read(h, '.claude-company'), '# work\n');
  await s.apply('pref:clearAfter:off');
  assert.deepEqual(store.settings.prefs, { clearAfter: 'off', maxSubagents: 3, subagentModel: 'sonnet', planAsk: 'on' });
  const off = await s.apply('pref:planAsk:off');
  assert.deepEqual(store.settings.prefs, { clearAfter: 'off', maxSubagents: 3, subagentModel: 'sonnet', planAsk: 'off' });
  assert.equal(read(h), `# mine\n\n${prefsBlock(store.settings.prefs)}\n`);
  assert.deepEqual(off.body.rules.map(x => x.sets.prefs), ['current', 'absent']);
});

test('a broken block is never written, a file that is not UTF-8 is skipped', async t => {
  const h = home(t);
  const broken = `# mine\n${MARKS.prefs.start}\nno end\n`;
  const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
  fs.writeFileSync(file(h), broken);
  fs.writeFileSync(file(h, '.claude-company'), latin);
  const { s } = setupIn(h);
  for (const action of ['rules:prefs:install', 'pref:subagentModel:haiku', 'rules:prefs:remove']) {
    const r = await s.apply(action);
    assert.equal(r.status, 200, action);
    assert.ok(r.body.log.includes(`skip ${file(h, '.claude-company')}: not UTF-8 text`), action);
    assert.ok(r.body.log.includes(`left alone ${file(h)}: the prefs rules markers are missing or doubled, fix them by hand`), action);
  }
  assert.equal(read(h), broken);
  assert.deepEqual(fs.readFileSync(file(h, '.claude-company')), latin);
  assert.deepEqual(s.status().rules.map(x => [x.login, x.error, x.sets && x.sets.prefs]), [['personal', null, 'broken'], ['company', 'not UTF-8 text', null]]);
});

test('an unknown action is a 400 that saves and writes nothing', async t => {
  const h = home(t);
  const { s, saved } = setupIn(h);
  for (const bad of ['rules:all:install', 'pref:maxSubagents:12', undefined, 7]) assert.deepEqual(await s.apply(bad), { status: 400, body: { error: 'unknown action' } });
  assert.deepEqual(saved, []);
  assert.ok(!fs.existsSync(file(h)));
});

test('the routes: GET /api/setup, POST /api/setup/apply with 400 on a bad body or action and 405 on the wrong method', async t => {
  const h = home(t, { company: false });
  const { s, saved } = setupIn(h);
  const port = await serve(t, s);
  const got = await call(port, '/api/setup', 'GET');
  assert.equal(got.status, 200);
  assert.deepEqual(Object.keys(got.body), ['features', 'rules', 'codex', 'prefs', 'scan']);
  for (const [body, error] of [[undefined, 'unknown action'], ['{}', 'unknown action'], ['{"action":"feature:plans"}', 'unknown action'], ['{"action":["pref:maxSubagents:3"]}', 'unknown action'],
    ['not json', 'bad request body'], ['[]', 'bad request body'], ['null', 'bad request body'], ['"pref:maxSubagents:3"', 'bad request body'], [JSON.stringify({ action: 'x'.repeat(5000) }), 'bad request body']]) {
    assert.deepEqual(await call(port, '/api/setup/apply', 'POST', body), { status: 400, body: { error } }, String(body).slice(0, 40));
  }
  assert.deepEqual(saved, []);
  assert.equal((await call(port, '/api/setup', 'POST', '{}')).status, 405);
  assert.equal((await call(port, '/api/setup/apply', 'GET')).status, 405);
  assert.equal((await call(port, '/api/setup/nope', 'GET')).status, 404);
  const r = await call(port, '/api/setup/apply', 'POST', JSON.stringify({ action: 'pref:maxSubagents:3', file: '/etc/passwd', login: 'root' }));
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body), ['features', 'rules', 'codex', 'prefs', 'scan', 'log']);
  assert.equal(r.body.prefs.maxSubagents, 3);
  assert.deepEqual(saved, [{ prefs: { clearAfter: 'step', maxSubagents: 3, subagentModel: 'sonnet', planAsk: 'on' } }]);
});
