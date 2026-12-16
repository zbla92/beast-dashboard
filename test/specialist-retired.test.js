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

test('teach and send on a retired bot are refused with 409 and start nothing', async () => {
  const runs = createRuns({ store, headless, tmuxHas: async () => false, claudeGet: () => null, training: {} });
  await assert.rejects(runs.teach('gone', { text: 'remember' }), e => status(409)(e) && /gone subagent/.test(e.message));
  store.create({ name: 'older' });
  store.saveRun({ runId: 'claude-spec-older-261111-0912', specialist: 'older', mode: 'run', tmux: 'claude-spec-older-261111-0912', account: 'personal', sessionId: '0b8f7a2c-1111-4222-8333-444455556666', cwd: store.get('older').dir, transcriptPath: null, state: 'done', task: 'x', text: 'y', turns: 1 });
  store.update('older', { retired: 'subagent' });
  await assert.rejects(runs.send('claude-spec-older-261111-0912', { text: 'again' }), e => status(409)(e) && /older subagent/.test(e.message));
  assert.deepStrictEqual(launches, []);
});

test('skill sync of a retired bot removes its unedited skill and backs up an edited one first', () => {
  const home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const skills = createSkills({ store, env: { BD_TEST: '1', BD_SKILLS_HOME: home }, log: () => {} });
  const file = path.join(home, '.claude', 'skills', 'specialist-gone', 'SKILL.md');
  const backups = path.join(store.get('gone').dir, '.bd', 'skill-edited');
  skills.sync({ ...store.get('gone'), retired: null });
  assert.ok(fs.existsSync(file));
  skills.sync(store.get('gone'));
  assert.ok(!fs.existsSync(file));
  assert.ok(!fs.existsSync(backups));
  skills.sync({ ...store.get('gone'), retired: null });
  fs.appendFileSync(file, 'edited by hand\n');
  skills.sync(store.get('gone'));
  assert.ok(!fs.existsSync(file));
  assert.strictEqual(fs.readdirSync(backups).length, 1);
});
