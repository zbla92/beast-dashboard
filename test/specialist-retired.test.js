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

test('a retired bot is not called: ask is refused with a pointer to the subagent', async () => {
  store.create({ name: 'gone', retired: 'subagent' });
  const runs = createRuns({ store, headless, tmuxHas: async () => false, claudeGet: () => null });
  await assert.rejects(runs.ask('gone', { text: 'go' }), e => status(409)(e) && /gone subagent/.test(e.message));
  assert.deepStrictEqual(launches, []);
});

test('the chat of a retired bot runs its agent file when there is one', async () => {
  const chats = [];
  const runs = createRuns({ store, headless: { launch: async (...args) => { chats.push(args); return { ok: false, error: 'not started' }; } }, tmuxHas: async () => false, claudeGet: () => null });
  const agentOf = () => JSON.stringify(chats.at(-1)).match(/"agent":"([^"]*)"/)?.[1];
  await assert.rejects(runs.chat('gone', {}));
  assert.strictEqual(chats.length, 1);
  assert.strictEqual(agentOf(), undefined);
  fs.mkdirSync(path.join(tmp, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(tmp, '.claude', 'agents', 'gone.md'), '---\nname: gone\ndescription: x\n---\n\nbe brief\n');
  await assert.rejects(runs.chat('gone', {}));
  assert.strictEqual(agentOf(), 'gone');
});

test('the calls of a retired bot are its subagent runs, with the chat that asked', async () => {
  const calls = [{ agentId: 'a2', sessionId: 's2', description: 'second', startedAt: 200, endedAt: null, state: 'working' }, { agentId: 'a1', sessionId: 's1', description: 'first', startedAt: 100, endedAt: 150, state: 'done' }];
  const agents = { callsOf: type => type === 'gone' ? calls : [], callDetail: (type, id) => type === 'gone' && id === 'a1' ? { agentId: 'a1', type, prompt: 'p', result: 'r', steps: [] } : { error: 'no such agent' } };
  const runs = createRuns({ store, headless, tmuxHas: async () => false, claudeGet: () => null, agents, sessionOf: id => id === 's1' ? 'claude-web' : null });
  const d = await runs.detail('gone', 50);
  assert.deepStrictEqual(d.runs.map(r => [r.runId, r.kind, r.state, r.task, r.caller]), [['agent-a2', 'subagent', 'working', 'second', null], ['agent-a1', 'subagent', 'done', 'first', 'claude-web']]);
  assert.strictEqual((await runs.list()).find(p => p.name === 'gone').active, 1);
  assert.deepStrictEqual(runs.agentCall('gone', 'a1'), { prompt: 'p', result: 'r' });
  assert.throws(() => runs.agentCall('gone', 'nope'), status(404));
  store.create({ name: 'normal' });
  assert.deepStrictEqual((await runs.detail('normal', 50)).runs, []);
  assert.throws(() => runs.agentCall('normal', 'a1'), status(404));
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
