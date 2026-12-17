'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { rulesBlocks, parseSets, stateOf, withRules, withoutRules, status, install, remove, ask, MARKS, SETS } = require('../bin/agent-rules');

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
  for (const topic of ['.pasted', 'plan new', 'Stop and ask']) assert.ok(dashboard.includes(topic), topic);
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
