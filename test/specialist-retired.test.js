const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-spec-retired-')));
process.env.BD_TEST = '1';
process.env.HOME = tmp;
process.env.BD_SPECIALISTS_DIR = path.join(tmp, 'specialists');
delete process.env.BD_SKILLS_HOME;

const store = require('../lib/specialists');
const { createRuns } = require('../lib/specialist-runs');
const { createSkills } = require('../lib/specialist-skill');

const status = code => e => e instanceof store.SpecialistError && e.status === code;
const launches = [];
const headless = { launch: async (...args) => { launches.push(args); return { ok: false, error: 'not started' }; } };

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('retired is null by default, accepts subagent only, and is written to specialist.json', () => {
  assert.strictEqual(store.create({ name: 'old' }).retired, null);
  assert.strictEqual(store.update('old', { retired: 'subagent' }).retired, 'subagent');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'specialists', 'old', 'specialist.json'), 'utf8')).retired, 'subagent');
  assert.strictEqual(store.list().find(p => p.name === 'old').retired, 'subagent');
  for (const bad of ['agent', true, '']) assert.throws(() => store.update('old', { retired: bad }), status(400), String(bad));
  assert.strictEqual(store.update('old', { retired: null }).retired, null);
});

test('a retired bot is never started: ask and chat are refused with a pointer to the subagent', async () => {
  store.create({ name: 'gone', retired: 'subagent' });
  const runs = createRuns({ store, headless, tmuxHas: async () => false, claudeGet: () => null });
  for (const call of [() => runs.ask('gone', { text: 'go' }), () => runs.chat('gone', {})]) {
    await assert.rejects(call, e => status(409)(e) && /gone subagent/.test(e.message));
  }
  assert.deepStrictEqual(launches, []);
});

test('skill sync leaves a retired bot alone', () => {
  const home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const skills = createSkills({ store, env: { BD_TEST: '1', BD_SKILLS_HOME: home }, log: () => {} });
  skills.sync(store.get('gone'));
  assert.deepStrictEqual(fs.readdirSync(path.join(home, '.claude')), []);
});
