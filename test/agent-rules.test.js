'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { rulesBlocks, prefsOf, prefsBlock, parseSets, stateOf, withRules, withoutRules, status, install, update, remove, ask, linkStatus, linkInstall, linkRemove, askLinks, MARKS, SETS, PREFS } = require('../bin/agent-rules');

const SCRIPT = path.join(__dirname, '..', 'bin', 'agent-rules.js');
const blocks = rulesBlocks();
const { dashboard, context, code } = blocks;
const dashboardMark = MARKS.dashboard;

function home(t, { company = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-rules-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, '.claude'));
  if (company) fs.mkdirSync(path.join(dir, '.claude-company'));
  return dir;
}
const file = (h, d = '.claude') => path.join(h, d, 'CLAUDE.md');
const read = (h, d) => fs.readFileSync(file(h, d), 'utf8');
const base = (h, logs = [], sets) => ({ home: h, blocks, sets, log: m => logs.push(m) });

test('the guide has three sets, each between its own markers with no code fence inside', () => {
  assert.deepEqual(SETS, ['dashboard', 'context', 'code']);
  for (const set of SETS) {
    assert.ok(blocks[set].startsWith(MARKS[set].start), set);
    assert.ok(blocks[set].endsWith(MARKS[set].end), set);
    assert.ok(!blocks[set].includes('```'), set);
  }
});

test('each set covers its topics', () => {
  for (const topic of ['.pasted', 'plan new', 'bd-recall', 'Stop and ask']) assert.ok(dashboard.includes(topic), topic);
  for (const topic of ['model', 'compact']) assert.ok(context.includes(topic), topic);
  for (const topic of ['comments', 'Edit']) assert.ok(code.includes(topic), topic);
});

test('stateOf tells absent, current, outdated and broken apart', () => {
  assert.equal(stateOf('# mine\n', dashboard, dashboardMark), 'absent');
  assert.equal(stateOf(`# mine\n\n${dashboard}\n`, dashboard, dashboardMark), 'current');
  assert.equal(stateOf(`${dashboardMark.start}\nold\n${dashboardMark.end}\n`, dashboard, dashboardMark), 'outdated');
  assert.equal(stateOf(`${dashboardMark.start}\nno end\n`, dashboard, dashboardMark), 'broken');
  assert.equal(stateOf(`${dashboardMark.end}\n${dashboardMark.start}\n`, dashboard, dashboardMark), 'broken');
  assert.equal(stateOf(`${dashboard}\n${dashboard}\n`, dashboard, dashboardMark), 'broken');
});

test('one set does not see the markers of another', () => {
  const text = `${dashboard}\n`;
  assert.equal(stateOf(text, context, MARKS.context), 'absent');
  assert.equal(stateOf(text, code, MARKS.code), 'absent');
});

test('adding keeps every byte of the file above the block, removing brings it back', () => {
  const mine = '# My rules\n\n- keep this\n  exactly   as it is\n';
  const added = withRules(mine, dashboard, dashboardMark);
  assert.ok(added.startsWith(mine));
  assert.ok(added.endsWith(`${dashboard}\n`));
  assert.equal(withoutRules(added, dashboardMark), mine);
});

test('adding keeps trailing blank lines and a whitespace-only file', () => {
  assert.equal(withRules('mine\n\n\n', dashboard, dashboardMark), `mine\n\n\n\n${dashboard}\n`);
  assert.equal(withRules('  \n', dashboard, dashboardMark), `  \n\n${dashboard}\n`);
});

test('removing from a CRLF file keeps its line endings', () => {
  assert.equal(withoutRules(`above\r\n\r\n${dashboard}\r\n\r\nbelow\r\n`, dashboardMark), 'above\r\n\r\nbelow\r\n');
});

test('adding to a file with no last newline and to an empty file', () => {
  assert.equal(withRules('mine', dashboard, dashboardMark), `mine\n\n${dashboard}\n`);
  assert.equal(withRules('', dashboard, dashboardMark), `${dashboard}\n`);
  assert.equal(withoutRules(`${dashboard}\n`, dashboardMark), '');
});

test('an update only replaces what is between the markers', () => {
  const text = `above\n\n${dashboardMark.start}\nold rules\n${dashboardMark.end}\n\nbelow\n`;
  assert.equal(withRules(text, dashboard, dashboardMark), `above\n\n${dashboard}\n\nbelow\n`);
});

test('removing keeps text on both sides', () => {
  assert.equal(withoutRules(`above\n\n${dashboard}\n\nbelow\n`, dashboardMark), 'above\n\nbelow\n');
});

test('parseSets takes a comma-separated list in set order, no list means all, an unknown name is a usage error', () => {
  assert.deepEqual(parseSets(undefined), SETS);
  assert.deepEqual(parseSets('code,dashboard'), ['dashboard', 'code']);
  assert.throws(() => parseSets('dashboard,nope'), e => e.usage === true);
});

test('install adds all three sets to both logins in order, a second run changes nothing', t => {
  const h = home(t);
  fs.writeFileSync(file(h), '# mine\n');
  install(base(h));
  assert.equal(read(h), `# mine\n\n${dashboard}\n\n${context}\n\n${code}\n`);
  assert.equal(read(h, '.claude-company'), `${dashboard}\n\n${context}\n\n${code}\n`);
  const before = fs.statSync(file(h)).mtimeMs;
  const logs = [];
  install(base(h, logs));
  assert.equal(fs.statSync(file(h)).mtimeMs, before);
  assert.equal(logs.length, 6);
  assert.ok(logs.every(m => m.startsWith('current ')));
  const states = [];
  status(base(h, states));
  assert.ok(states.every(m => m.startsWith('current ')));
});

test('install with a list adds only those sets', t => {
  const h = home(t, { company: false });
  fs.writeFileSync(file(h), '# mine\n');
  install(base(h, [], ['dashboard', 'code']));
  assert.equal(read(h), `# mine\n\n${dashboard}\n\n${code}\n`);
});

test('remove takes out one set and leaves the other sets and the user text', t => {
  const h = home(t, { company: false });
  const mine = '# mine\n\n- keep   this\n';
  fs.writeFileSync(file(h), mine);
  install(base(h));
  remove(base(h, [], ['context']));
  assert.equal(read(h), `${mine}\n${dashboard}\n\n${code}\n`);
  remove(base(h, [], ['dashboard', 'code']));
  assert.equal(read(h), mine);
});

test('an old file with only the previous single block is outdated for dashboard and absent for the others', t => {
  const h = home(t, { company: false });
  fs.writeFileSync(file(h), `# mine\n\n${dashboardMark.start}\nold single block\n${dashboardMark.end}\n`);
  const logs = [];
  status(base(h, logs));
  assert.deepEqual(logs, [`outdated dashboard ${file(h)}`, `absent context ${file(h)}`, `absent code ${file(h)}`]);
  install(base(h));
  assert.equal(read(h), `# mine\n\n${dashboard}\n\n${context}\n\n${code}\n`);
});

test('broken markers in one set do not stop another', t => {
  const h = home(t, { company: false });
  const broken = `# mine\n${MARKS.context.start}\nno end\n`;
  fs.writeFileSync(file(h), broken);
  const logs = [];
  install(base(h, logs));
  const after = read(h);
  assert.ok(after.startsWith(broken));
  assert.ok(after.includes(dashboard));
  assert.ok(after.includes(code));
  assert.equal(after.split(MARKS.context.start).length, 2);
  assert.ok(logs.some(m => m.startsWith('left alone ') && m.includes('context')));
  remove(base(h, [], ['context']));
  assert.equal(read(h), after);
  remove(base(h, [], ['dashboard', 'code']));
  assert.equal(read(h), broken);
});

test('nothing is created for a login that does not exist', t => {
  const h = home(t, { company: false });
  install(base(h));
  assert.ok(!fs.existsSync(path.join(h, '.claude-company')));
  fs.rmSync(path.join(h, '.claude'), { recursive: true });
  install(base(h));
  assert.ok(!fs.existsSync(path.join(h, '.claude')));
});

test('a file that is not UTF-8 is skipped and keeps its bytes', t => {
  const h = home(t, { company: false });
  const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
  fs.writeFileSync(file(h), latin);
  const logs = [];
  install(base(h, logs));
  assert.deepEqual(fs.readFileSync(file(h)), latin);
  assert.ok(logs.some(l => l.includes('not UTF-8')));
});

test('a read-only file is not rewritten', t => {
  const h = home(t, { company: false });
  fs.writeFileSync(file(h), '# mine\n', { mode: 0o444 });
  const logs = [];
  install(base(h, logs));
  assert.equal(read(h), '# mine\n');
  assert.ok(logs.some(l => l.includes('read-only')));
});

test('a symlinked CLAUDE.md stays a link and keeps its mode', t => {
  const h = home(t, { company: false });
  const real = path.join(h, 'dotfiles-claude.md');
  fs.writeFileSync(real, '# mine\n', { mode: 0o600 });
  fs.chmodSync(real, 0o600);
  fs.symlinkSync(real, file(h));
  install(base(h));
  assert.ok(fs.lstatSync(file(h)).isSymbolicLink());
  assert.equal(fs.statSync(real).mode & 0o777, 0o600);
  assert.ok(fs.readFileSync(real, 'utf8').startsWith('# mine\n'));
});

test('a yes uses the file as it is after the answer, not as it was before the question', async t => {
  const h = home(t, { company: false });
  fs.writeFileSync(file(h), '# mine\n');
  await ask({ ...base(h, [], ['dashboard']), prompt: async () => { fs.appendFileSync(file(h), 'added while asking\n'); return 'y'; } });
  const after = read(h);
  assert.ok(after.startsWith('# mine\nadded while asking\n'));
  assert.ok(after.includes(dashboardMark.start));
});

test('a set broken while asking is left alone', async t => {
  const h = home(t, { company: false });
  fs.writeFileSync(file(h), '# mine\n');
  await ask({ ...base(h, [], ['dashboard']), prompt: async () => { fs.writeFileSync(file(h), `${dashboardMark.start}\nno end\n`); return 'y'; } });
  assert.equal(read(h), `${dashboardMark.start}\nno end\n`);
});

test('ask asks per file and set, no is the default, a yes writes only that set', async t => {
  const h = home(t);
  fs.writeFileSync(file(h), '# mine\n');
  const asked = [];
  await ask({ ...base(h), prompt: async q => {
    asked.push(q);
    return q.includes('.claude-company') && q.includes('the code ') ? 'y' : '';
  } });
  assert.equal(asked.length, 6);
  assert.ok(asked.every(q => q.includes('[y/N]') && q.startsWith('Add the ')));
  assert.ok(asked.some(q => q === `Add the context agent rules (docs/guide/agent-rules.md) to ${file(h)}? [y/N] `));
  assert.equal(read(h), '# mine\n');
  assert.equal(read(h, '.claude-company'), `${code}\n`);
});

test('ask answers y and n per set in the same file', async t => {
  const h = home(t, { company: false });
  fs.writeFileSync(file(h), '# mine\n');
  const answers = { dashboard: 'y', context: 'n', code: 'yes' };
  await ask({ ...base(h), prompt: async q => answers[SETS.find(s => q.includes(`the ${s} `))] });
  assert.equal(read(h), `# mine\n\n${dashboard}\n\n${code}\n`);
});

test('ask without a terminal only prints a hint per set and file', async t => {
  const h = home(t);
  fs.writeFileSync(file(h), '# mine\n');
  const logs = [];
  await ask(base(h, logs));
  assert.equal(read(h), '# mine\n');
  assert.ok(!fs.existsSync(file(h, '.claude-company')));
  assert.equal(logs.length, 6);
  assert.ok(logs.every(m => m.includes('--install')));
});

test('ask stays quiet when a set is current and offers an update when it changed', async t => {
  const h = home(t, { company: false });
  install(base(h));
  const asked = [];
  const prompt = async q => { asked.push(q); return 'yes'; };
  await ask({ ...base(h), prompt });
  assert.equal(asked.length, 0);
  fs.writeFileSync(file(h), `# mine\n${MARKS.context.start}\nold\n${MARKS.context.end}\n`);
  await ask({ ...base(h), prompt });
  assert.equal(asked.length, 3);
  assert.ok(asked.find(q => q.includes('the context ')).startsWith('Update '));
  assert.equal(read(h), `# mine\n${context}\n\n${dashboard}\n\n${code}\n`);
});

test('ask leaves a broken set alone and asks about the others', async t => {
  const h = home(t, { company: false });
  const broken = `# mine\n${MARKS.code.start}\nno end\n`;
  fs.writeFileSync(file(h), broken);
  const asked = [];
  await ask({ ...base(h), prompt: async q => { asked.push(q); return 'n'; } });
  assert.equal(asked.length, 2);
  assert.ok(asked.every(q => !q.includes('the code ')));
  assert.equal(read(h), broken);
});

test('status reports each set in each file without changing it', t => {
  const h = home(t);
  fs.writeFileSync(file(h), '# mine\n');
  const logs = [];
  status(base(h, logs));
  assert.deepEqual(logs, SETS.map(s => `absent ${s} ${file(h)}`).concat(SETS.map(s => `absent ${s} ${file(h, '.claude-company')}`)));
  assert.equal(read(h), '# mine\n');
  assert.ok(!fs.existsSync(file(h, '.claude-company')));
});

test('the command line: --ask without a terminal writes nothing, install and remove take a list, --print takes a set', t => {
  const h = home(t, { company: false });
  const env = { ...process.env, HOME: h };
  const cli = (...args) => execFileSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(cli('--ask'), /--install/);
  assert.ok(!fs.existsSync(file(h)));
  assert.equal(cli('--print', 'code').trim(), code);
  assert.equal(cli('--print').trim(), `${dashboard}\n\n${context}\n\n${code}`);
  cli('--install', 'dashboard,code');
  assert.deepEqual(cli('--status').trim().split('\n'), [`current dashboard ${file(h)}`, `absent context ${file(h)}`, `current code ${file(h)}`]);
  cli('--remove', 'code');
  assert.match(cli('--status'), /current dashboard[\s\S]*absent context[\s\S]*absent code/);
  cli('--remove');
  assert.equal(cli('--status').trim().split('\n').every(l => l.startsWith('absent ')), true);
  cli('--install');
  assert.equal(read(h), `${dashboard}\n\n${context}\n\n${code}\n`);
});

test('a wrong flag or an unknown set exits 2', t => {
  const h = home(t, { company: false });
  const env = { ...process.env, HOME: h };
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
  assert.equal(run('--nope').status, 2);
  for (const flag of ['--install', '--remove', '--print']) {
    const result = run(flag, 'nope');
    assert.equal(result.status, 2, flag);
    assert.match(result.stderr, /usage:/);
  }
  assert.ok(!fs.existsSync(file(h)));
});

const ALL = Object.keys(MARKS);
const prefsLines = prefs => prefsBlock(prefs).split('\n').slice(3, -1);

test('the prefs set with the defaults is the example in the guide, which is not read as a set', () => {
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'guide', 'agent-rules.md'), 'utf8');
  const examples = [...doc.matchAll(/^```markdown\n([\s\S]*?)\n```$/gm)].map(m => m[1]);
  assert.deepEqual(examples.filter(b => b.startsWith(MARKS.prefs.start)), [prefsBlock(PREFS)]);
  assert.deepEqual(Object.keys(blocks), SETS);
  assert.equal(prefsBlock(), prefsBlock(PREFS));
  assert.equal(prefsBlock(), [
    MARKS.prefs.start,
    '## Preferences',
    'Set in Beast Code → Settings → How Claude works. Change them there; this block is rewritten when they change.',
    '- On a plan, stop after each finished task: mark it in the plan and report in a few lines. Don\'t ask or remind the user to clear or continue; the plan panel has the switch for that.',
    '- When a task doesn\'t name a model, start subagents with `model: "sonnet"`.',
    MARKS.prefs.end,
  ].join('\n'));
});

test('the prefs set has one line per knob in order and leaves out the subagent limit at 0', () => {
  assert.deepEqual(prefsLines({ clearAfter: 'phase', maxSubagents: 1, subagentModel: 'haiku' }), [
    '- On a plan, carry on through the tasks of a phase; when the phase is done, update the plan and report. Don\'t ask or remind the user to clear or continue; the plan panel has the switch for that.',
    '- Run at most one subagent at a time in a chat; wait for it to finish before starting another.',
    '- When a task doesn\'t name a model, start subagents with `model: "haiku"`.',
  ]);
  assert.deepEqual(prefsLines({ clearAfter: 'off', maxSubagents: 3, subagentModel: 'inherit' }), [
    '- Don\'t suggest clearing the context yourself; the user decides when to clear.',
    '- Run at most 3 subagents at a time in a chat; wait for one to finish before starting another.',
    '- When a task doesn\'t name a model, start subagents on the main session\'s model.',
  ]);
  assert.equal(prefsLines({ maxSubagents: 8 })[1], '- Run at most 8 subagents at a time in a chat; wait for one to finish before starting another.');
  assert.equal(prefsLines({ clearAfter: 'step', maxSubagents: 0 }).length, 2);
});

test('prefsOf fills in the defaults and drops values outside the choices', () => {
  assert.deepEqual(prefsOf(undefined), PREFS);
  assert.deepEqual(prefsOf({ clearAfter: 'phase' }), { ...PREFS, clearAfter: 'phase' });
  assert.deepEqual(prefsOf({ clearAfter: 'never', maxSubagents: '3', subagentModel: 'opus' }), PREFS);
  assert.deepEqual(prefsOf({ maxSubagents: 9 }), PREFS);
  assert.deepEqual(prefsOf({ maxSubagents: 8, subagentModel: 'inherit' }), { ...PREFS, maxSubagents: 8, subagentModel: 'inherit' });
});

test('status returns each login with its file and set states, logins from settings.accounts included', t => {
  const h = home(t);
  fs.mkdirSync(path.join(h, '.claude-work'));
  const settings = { accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'lab', dir: '~/.claude-lab' }], prefs: { maxSubagents: 2 } };
  fs.writeFileSync(file(h), `# mine\n\n${dashboard}\n\n${prefsBlock(settings.prefs)}\n`);
  fs.writeFileSync(file(h, '.claude-work'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  const logs = [];
  assert.deepEqual(status({ home: h, settings, sets: ALL, log: m => logs.push(m) }), [
    { login: 'personal', file: file(h), error: null, sets: { dashboard: 'current', context: 'absent', code: 'absent', prefs: 'current' } },
    { login: 'company', file: file(h, '.claude-company'), error: null, sets: { dashboard: 'absent', context: 'absent', code: 'absent', prefs: 'absent' } },
    { login: 'work', file: file(h, '.claude-work'), error: 'not UTF-8 text', sets: null },
  ]);
  assert.equal(logs[0], `skip ${file(h, '.claude-work')}: not UTF-8 text`);
  assert.equal(logs.length, 9);
  assert.equal(status({ home: h, settings: { ...settings, prefs: {} }, sets: ['prefs'] })[0].sets.prefs, 'outdated');
  assert.ok(!fs.existsSync(file(h, '.claude-company')));
  assert.ok(!fs.existsSync(path.join(h, '.claude-lab')));
});

test('install and remove cover the logins in settings.accounts and skip a file that is not UTF-8', t => {
  const h = home(t, { company: false });
  fs.mkdirSync(path.join(h, '.claude-work'));
  fs.mkdirSync(path.join(h, '.claude-lab'));
  const settings = { accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'lab', dir: '~/.claude-lab' }] };
  const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
  fs.writeFileSync(file(h, '.claude-lab'), latin);
  const logs = [];
  const results = install({ home: h, settings, sets: ['code', 'prefs'], log: m => logs.push(m) });
  assert.deepEqual(results.map(r => [r.login, r.set, r.state, r.written]), [
    ['personal', 'code', 'absent', true], ['personal', 'prefs', 'absent', true],
    ['work', 'code', 'absent', true], ['work', 'prefs', 'absent', true],
  ]);
  assert.equal(read(h, '.claude-work'), `${code}\n\n${prefsBlock()}\n`);
  assert.deepEqual(fs.readFileSync(file(h, '.claude-lab')), latin);
  assert.ok(logs.includes(`skip ${file(h, '.claude-lab')}: not UTF-8 text`));
  assert.deepEqual(remove({ home: h, settings, sets: ['prefs'] }).map(r => [r.login, r.written]), [['personal', true], ['work', true]]);
  assert.equal(read(h, '.claude-work'), `${code}\n`);
});

test('a knob change makes prefs outdated and update rewrites it where it is in, never adding it', t => {
  const h = home(t);
  fs.writeFileSync(file(h), '# mine\n');
  install({ home: h, sets: ['prefs'] });
  fs.writeFileSync(file(h, '.claude-company'), '# work\n');
  const settings = { prefs: { clearAfter: 'off', maxSubagents: 4 } };
  assert.deepEqual(status({ home: h, settings, sets: ['prefs'] }).map(r => r.sets.prefs), ['outdated', 'absent']);
  const logs = [];
  const results = update({ home: h, settings, sets: ['prefs'], log: m => logs.push(m) });
  assert.deepEqual(results.map(r => [r.login, r.state, r.written]), [['personal', 'outdated', true], ['company', 'absent', false]]);
  assert.deepEqual(logs, [`updated in prefs ${file(h)}`]);
  assert.equal(read(h), `# mine\n\n${prefsBlock(settings.prefs)}\n`);
  assert.equal(read(h, '.claude-company'), '# work\n');
  const again = [];
  update({ home: h, settings, sets: ['prefs'], log: m => again.push(m) });
  assert.deepEqual(again, [`current prefs ${file(h)}`]);
});

test('a broken prefs set is never rewritten', t => {
  const h = home(t, { company: false });
  const broken = `# mine\n${MARKS.prefs.start}\nno end\n`;
  fs.writeFileSync(file(h), broken);
  const logs = [];
  for (const run of [install, update, remove]) assert.equal(run({ home: h, sets: ['prefs'], log: m => logs.push(m) })[0].written, false);
  assert.equal(read(h), broken);
  assert.equal(logs.length, 3);
  assert.ok(logs.every(m => m === `left alone ${file(h)}: the prefs rules markers are missing or doubled, fix them by hand`));
  assert.equal(status({ home: h, sets: ['prefs'] })[0].sets.prefs, 'broken');
});

test('a rewrite keeps the file mode and replaces the file in one step', t => {
  const h = home(t, { company: false });
  fs.writeFileSync(file(h), '# mine\n', { mode: 0o600 });
  fs.chmodSync(file(h), 0o600);
  const before = fs.statSync(file(h)).ino;
  install({ home: h, sets: ['prefs'] });
  assert.notEqual(fs.statSync(file(h)).ino, before);
  update({ home: h, settings: { prefs: { subagentModel: 'haiku' } }, sets: ['prefs'] });
  assert.equal(read(h), `# mine\n\n${prefsBlock({ subagentModel: 'haiku' })}\n`);
  assert.equal(fs.statSync(file(h)).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.join(h, '.claude')), ['CLAUDE.md']);
});

function codexHome(t, folder = '.codex-cx') {
  const h = home(t, { company: false });
  fs.mkdirSync(path.join(h, folder));
  const settings = { accounts: [{ id: 'cx', dir: `~/${folder}`, provider: 'codex' }] };
  return { h, settings, dir: path.join(h, folder) };
}

test('a Codex login gets no agent rules in its folder', t => {
  const { h, settings, dir } = codexHome(t);
  assert.deepEqual(status({ home: h, settings }).map(r => r.login), ['personal']);
  install({ home: h, settings });
  assert.ok(!fs.existsSync(path.join(dir, 'CLAUDE.md')));
});

test('link status is empty without a Codex login and lists the two links of each one', t => {
  const plain = home(t);
  assert.deepEqual(linkStatus({ home: plain }), []);
  const { h, settings, dir } = codexHome(t);
  const logs = [];
  assert.deepEqual(linkStatus({ home: h, settings, log: m => logs.push(m) }), [{ login: 'cx', dir, links: { agents: 'absent', skills: 'absent' } }]);
  assert.deepEqual(logs, [`absent agents ${path.join(dir, 'AGENTS.md')}`, `absent skills ${path.join(dir, 'skills')}`]);
});

test('link install points AGENTS.md at ~/.claude/CLAUDE.md and skills at ~/.claude/skills, and a second run changes nothing', t => {
  const { h, settings, dir } = codexHome(t);
  const logs = [];
  assert.deepEqual(linkInstall({ home: h, settings, log: m => logs.push(m) }).map(r => [r.link, r.state, r.written]), [['agents', 'absent', true], ['skills', 'absent', true]]);
  assert.equal(fs.readlinkSync(path.join(dir, 'AGENTS.md')), path.join(h, '.claude', 'CLAUDE.md'));
  assert.equal(fs.readlinkSync(path.join(dir, 'skills')), path.join(h, '.claude', 'skills'));
  assert.deepEqual(logs, [`linked agents ${path.join(dir, 'AGENTS.md')}`, `linked skills ${path.join(dir, 'skills')}`]);
  assert.deepEqual(linkStatus({ home: h, settings })[0].links, { agents: 'current', skills: 'current' });
  assert.deepEqual(linkInstall({ home: h, settings }).map(r => [r.state, r.written]), [['current', false], ['current', false]]);
});

test('AGENTS.md follows the Claude login whose folder has the same name, skills always come from ~/.claude', t => {
  const { h, settings, dir } = codexHome(t, '.codex-work');
  fs.mkdirSync(path.join(h, '.claude-work'));
  settings.accounts.push({ id: 'work', dir: '~/.claude-work' });
  linkInstall({ home: h, settings });
  assert.equal(fs.readlinkSync(path.join(dir, 'AGENTS.md')), path.join(h, '.claude-work', 'CLAUDE.md'));
  assert.equal(fs.readlinkSync(path.join(dir, 'skills')), path.join(h, '.claude', 'skills'));
});

test('a real file or folder is never replaced or removed, a link pointing elsewhere is replaced on install and kept on remove', t => {
  const { h, settings, dir } = codexHome(t);
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'mine\n');
  fs.symlinkSync('/tmp/elsewhere', path.join(dir, 'skills'));
  assert.deepEqual(linkStatus({ home: h, settings })[0].links, { agents: 'conflict', skills: 'outdated' });
  const logs = [];
  assert.deepEqual(linkRemove({ home: h, settings, log: m => logs.push(m) }).map(r => r.written), [false, false]);
  assert.equal(fs.readlinkSync(path.join(dir, 'skills')), '/tmp/elsewhere');
  assert.deepEqual(logs, [`left alone ${path.join(dir, 'AGENTS.md')}: it is not the link Beast Code made`, `left alone ${path.join(dir, 'skills')}: it is not the link Beast Code made`]);
  logs.length = 0;
  assert.deepEqual(linkInstall({ home: h, settings, log: m => logs.push(m) }).map(r => [r.state, r.written]), [['conflict', false], ['outdated', true]]);
  assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), 'mine\n');
  assert.equal(fs.readlinkSync(path.join(dir, 'skills')), path.join(h, '.claude', 'skills'));
  assert.deepEqual(logs, [`left alone ${path.join(dir, 'AGENTS.md')}: a real file or folder is there, move it away first`, `relinked skills ${path.join(dir, 'skills')}`]);
  fs.rmSync(path.join(dir, 'skills'));
  fs.mkdirSync(path.join(dir, 'skills'));
  assert.equal(linkInstall({ home: h, settings })[1].state, 'conflict');
  assert.ok(fs.statSync(path.join(dir, 'skills')).isDirectory() && !fs.lstatSync(path.join(dir, 'skills')).isSymbolicLink());
});

test('link remove deletes only the links it made', t => {
  const { h, settings, dir } = codexHome(t);
  linkInstall({ home: h, settings });
  assert.deepEqual(linkRemove({ home: h, settings }).map(r => [r.state, r.written]), [['current', true], ['current', true]]);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(linkRemove({ home: h, settings }).map(r => [r.state, r.written]), [['absent', false], ['absent', false]]);
});

test('askLinks asks for each open link, leaves a no alone and says what it would do without a terminal', async t => {
  const { h, settings, dir } = codexHome(t);
  const logs = [];
  await askLinks({ home: h, settings, log: m => logs.push(m) });
  assert.deepEqual(logs, [`not linked ${path.join(dir, 'AGENTS.md')}: run node bin/agent-rules.js --link`, `not linked ${path.join(dir, 'skills')}: run node bin/agent-rules.js --link`]);
  assert.ok(!fs.existsSync(path.join(dir, 'AGENTS.md')));
  const answers = ['y', 'n'];
  const questions = [];
  logs.length = 0;
  await askLinks({ home: h, settings, log: m => logs.push(m), prompt: async q => { questions.push(q); return answers.shift(); } });
  assert.equal(questions.length, 2);
  assert.match(questions[0], /^Link .*AGENTS\.md to .*CLAUDE\.md so Codex reads the same rules\? \[y\/N\] $/);
  assert.deepEqual(linkStatus({ home: h, settings })[0].links, { agents: 'current', skills: 'absent' });
  assert.deepEqual(logs, [`linked agents ${path.join(dir, 'AGENTS.md')}`, `left alone skills ${path.join(dir, 'skills')}`]);
});
