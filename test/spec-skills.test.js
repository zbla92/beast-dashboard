const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-spec-skills-')));
process.env.BD_TEST = '1';
process.env.HOME = tmp;
process.env.BD_SPECIALISTS_DIR = path.join(tmp, 'specialists');
delete process.env.BD_SKILLS_HOME;

const store = require('../lib/specialists');
const { createSkills, render, whenToUse } = require('../lib/specialist-skill');
const { createTraining } = require('../lib/training');
const { createRuns } = require('../lib/specialist-runs');
const { createSpecialistApi } = require('../lib/specialist-api');
const { readBody } = require('../lib/util');

const homes = { n: 0 };
const newHome = (accounts = ['.claude']) => {
  const h = path.join(tmp, `home-${++homes.n}`);
  for (const a of accounts) fs.mkdirSync(path.join(h, a), { recursive: true });
  return h;
};
const logs = [];
const skillsFor = (home, extra = {}) => createSkills({ store, env: { BD_TEST: '1', BD_SKILLS_HOME: home }, log: m => logs.push(m), ...extra });
const counter = { n: 0 };
const fresh = (fields = {}) => store.create({ name: `s${++counter.n}`, ...fields });
const skillFile = (home, name, account = '.claude') => path.join(home, account, 'skills', `specialist-${name}`, 'SKILL.md');
const read = f => fs.readFileSync(f, 'utf8');
const sha = s => crypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');
const states = S => S.accounts.map(a => a.state);

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('SKILL.md is the calling recipe only, with the hash over the file minus the marker line', () => {
  const p = fresh({ title: 'Writer', description: 'Drafts messages; returns only the text.', instructions: '# Writer\n\nWhen to use:  drafting any reply.  \n\nMore.\n' });
  const d = p.dir;
  fs.writeFileSync(path.join(d, 'style.md'), 'warm');
  fs.mkdirSync(path.join(d, 'knowledge'));
  fs.writeFileSync(path.join(d, 'knowledge', 'b.md'), 'secret facts');
  const D = `Writer bot. Drafts messages; returns only the text. When to use: drafting any reply. Call it with bd-bot ${p.name}; do not do its work yourself.`;
  const without = [
    '---',
    `name: specialist-${p.name}`,
    `description: ${JSON.stringify(D)}`,
    '---',
    '',
    '# Writer',
    '',
    'Drafts messages; returns only the text.',
    '',
    `The bot "Writer" does this work in its own run with its own instructions and knowledge. Call it; do not do the work yourself. Its profile is in \`${d}\`: the bot reads it, you do not.`,
    '',
    `1. Start the run with \`bd-bot --no-wait ${p.name} "<task>"\`. It prints the run id. Pass the original material, not your summary: \`-\` reads the task from stdin, \`--source <file>\` adds a file's text, \`--file <path>\` gives it a file to read.`,
    '2. Run `bd-bot --wait <runId> > <scratch file>` as a Bash call with `run_in_background: true`. Right after starting it, run `bd-wait <task-id>` with the id the tool returned, written out in the command.',
    '3. When it completes, read the scratch file. It holds only the bot\'s answer; use or pass on just what is needed.',
    '4. Corrections and follow-ups go to the same run: `bd-bot --continue <runId> "<text>"`, started and waited for the same way. Never start a fresh run for them.',
    '5. Never detach it with `&` or `nohup`, and never poll for it with `pgrep` or `pkill`.',
    '',
    'If the answer says a site or service needs a login, the dashboard has told the owner; do not try to log in yourself.',
    '',
  ].join('\n');
  const lines = without.split('\n');
  const marker = `<!-- beast-dash generated skill · specialist: ${p.name} · sha256: ${sha(without)} -->`;
  const expected = [...lines.slice(0, 4), marker, ...lines.slice(4)].join('\n');
  const r = render(store.get(p.name));
  assert.strictEqual(r.text.toString('utf8'), expected);
  assert.strictEqual(r.whenToUse, 'drafting any reply.');
  assert.strictEqual(r.description, D);
  assert.ok(!expected.includes('warm') && !expected.includes('secret facts') && !expected.includes('allowed-tools'));
});

test('no description paragraph when empty, and a fallback when the bot says nothing about its work', () => {
  const odd = path.join(tmp, 'odd dir', 'x');
  fs.mkdirSync(odd, { recursive: true });
  fs.writeFileSync(path.join(odd, 'CLAUDE.md'), '# X\n');
  const text = render({ name: 'x', title: 'X', description: '', provider: 'claude', dir: odd }).text.toString('utf8');
  assert.ok(text.startsWith(`---\nname: specialist-x\ndescription: "X bot. Call it for work in its area. Call it with bd-bot x; do not do its work yourself."\n---\n<!-- beast-dash generated skill · specialist: x · sha256: `));
  assert.ok(text.includes('\n\n# X\n\nThe bot "X" does this work'));
});

test('D: title, description and When to use, one JSON string line, cut to 1024 with …', () => {
  const dir = path.join(tmp, 'desc');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'When to use: "quoted" \\ work\n');
  const r = render({ name: 'x', title: 'T', description: '', provider: 'claude', dir });
  assert.strictEqual(r.description, 'T bot. When to use: "quoted" \\ work Call it with bd-bot x; do not do its work yourself.');
  assert.ok(r.text.toString('utf8').includes('\ndescription: "T bot. When to use: \\"quoted\\" \\\\ work Call it with bd-bot x; do not do its work yourself."\n'));
  const long = render({ name: 'x', title: 'T', description: 'é'.repeat(2000), provider: 'claude', dir }).description;
  assert.strictEqual(long.length, 1024);
  assert.ok(long.endsWith('é…') && long.startsWith('T bot. éé'));
  const emoji = render({ name: 'x', title: 'T', description: '😀'.repeat(600), provider: 'claude', dir }).description;
  assert.ok(emoji.endsWith('😀…') && emoji.length <= 1024);
});

test('whenToUse: the first matching line outside fenced code, trimmed and cut to 300', () => {
  assert.strictEqual(whenToUse('# X\n\nWhen to use: replies\nWhen to use: second\n'), 'replies');
  assert.strictEqual(whenToUse('```\nWhen to use: in code\n```\nWhen to use:\tafter\r\n'), 'after');
  assert.strictEqual(whenToUse('~~~~md\nWhen to use: in code\n~~~\nWhen to use: still code\n~~~~\nWhen to use: out\n'), 'out');
  assert.strictEqual(whenToUse('````\n```\nWhen to use: in code\n```\n````\n'), null);
  assert.strictEqual(whenToUse('  When to use: indented\nwhen to use: lower\n'), null);
  assert.strictEqual(whenToUse(`When to use: ${'a'.repeat(400)}`), 'a'.repeat(300));
  assert.strictEqual(whenToUse('no line'), null);
});

test('every state of the table, and what sync and remove do with each', () => {
  const home = newHome(['.claude', '.claude-company']);
  const skills = skillsFor(home);
  const p = store.get(fresh({ instructions: '# A\n' }).name);
  const S0 = skills.state(p);
  assert.deepStrictEqual(S0.accounts.map(a => [a.account, a.path, a.state, a.error]), [
    ['personal', skillFile(home, p.name), 'missing', null], ['company', skillFile(home, p.name, '.claude-company'), 'missing', null]]);
  assert.deepStrictEqual([S0.name, S0.use, S0.whenToUse], [`specialist-${p.name}`, 'agent', null]);
  assert.deepStrictEqual(states(skills.sync(p)), ['ok', 'ok']);
  const f = skillFile(home, p.name);
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o644);
  assert.strictEqual(fs.statSync(path.dirname(f)).mode & 0o777, 0o755);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(f)), ['SKILL.md']);
  fs.writeFileSync(path.join(p.dir, 'CLAUDE.md'), 'When to use: x\n');
  assert.deepStrictEqual(states(skills.state(p)), ['stale', 'stale']);
  assert.deepStrictEqual(states(skills.sync(p)), ['ok', 'ok']);
  assert.ok(read(f).includes('When to use: x'));
  fs.appendFileSync(f, 'my edit\n');
  fs.writeFileSync(skillFile(home, p.name, '.claude-company'), '# not ours\n');
  assert.deepStrictEqual(states(skills.state(p)), ['edited', 'conflict']);
  fs.writeFileSync(path.join(p.dir, 'CLAUDE.md'), 'When to use: y\n');
  assert.deepStrictEqual(states(skills.sync(p)), ['edited', 'conflict']);
  assert.ok(read(f).endsWith('my edit\n'));
  skills.remove(p);
  assert.ok(!fs.existsSync(path.dirname(f)));
  assert.deepStrictEqual(fs.readdirSync(path.join(p.dir, '.bd', 'skill-edited')).length, 1);
  assert.strictEqual(read(skillFile(home, p.name, '.claude-company')), '# not ours\n');
  assert.deepStrictEqual(states(skills.sync(p)), ['ok', 'conflict']);
  fs.writeFileSync(path.join(path.dirname(f), 'notes.txt'), 'mine');
  skills.remove(p);
  assert.deepStrictEqual(fs.readdirSync(path.dirname(f)), ['notes.txt']);
  fs.writeFileSync(path.join(home, 'x'), '');
  fs.chmodSync(path.dirname(f), 0o500);
  const err = skills.sync(p).accounts[0];
  fs.chmodSync(path.dirname(f), 0o755);
  if (process.getuid && process.getuid() !== 0) assert.deepStrictEqual([err.state, /EACCES/.test(err.error)], ['error', true]);
  assert.deepStrictEqual(states(skills.sync(p)), ['ok', 'conflict']);
  fs.rmSync(path.join(p.dir, 'CLAUDE.md'));
  fs.symlinkSync(path.join(home, 'x'), path.join(p.dir, 'CLAUDE.md'));
  const e2 = skills.state(p).accounts[0];
  assert.deepStrictEqual([e2.state, /CLAUDE\.md is a symlink/.test(e2.error)], ['error', true]);
});

test('symlinked skills/, skill folder or SKILL.md are an error and nothing is written through them; the config dir may be a symlink', () => {
  const p = store.get(fresh().name);
  const outside = fs.mkdtempSync(path.join(tmp, 'outside-'));
  const h1 = newHome();
  fs.symlinkSync(outside, path.join(h1, '.claude', 'skills'));
  const h2 = newHome();
  fs.mkdirSync(path.join(h2, '.claude', 'skills'));
  fs.symlinkSync(outside, path.join(h2, '.claude', 'skills', `specialist-${p.name}`));
  const h3 = newHome();
  fs.mkdirSync(path.join(h3, '.claude', 'skills', `specialist-${p.name}`), { recursive: true });
  fs.symlinkSync(path.join(outside, 'target.md'), skillFile(h3, p.name));
  for (const [h, what] of [[h1, 'skills/ is a symlink'], [h2, `skills/specialist-${p.name} is a symlink`], [h3, `SKILL.md is a symlink`]]) {
    const s = skillsFor(h);
    const S = s.sync(p, { force: true });
    assert.strictEqual(S.accounts[0].state, 'error');
    assert.ok(S.accounts[0].error.includes(what), S.accounts[0].error);
    s.remove(p);
    assert.deepStrictEqual(fs.readdirSync(outside), []);
  }
  assert.ok(logs.some(l => l.includes('is a symlink')));
  const real = path.join(tmp, 'real-config');
  fs.mkdirSync(real);
  const h4 = path.join(tmp, 'home-link');
  fs.mkdirSync(h4);
  fs.symlinkSync(real, path.join(h4, '.claude-company'));
  const S = skillsFor(h4).sync(p);
  assert.deepStrictEqual(S.accounts.map(a => [a.account, a.state]), [['company', 'ok']]);
  assert.ok(fs.existsSync(path.join(real, 'skills', `specialist-${p.name}`, 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(h4, '.claude')));
});

test('no config dir is ever created; BD_TEST without BD_SKILLS_HOME writes nothing and has no accounts', () => {
  const p = store.get(fresh().name);
  const empty = path.join(tmp, 'empty-home');
  fs.mkdirSync(empty);
  assert.deepStrictEqual(skillsFor(empty).sync(p).accounts, []);
  assert.deepStrictEqual(fs.readdirSync(empty), []);
  const home = newHome(['.claude']);
  const s = createSkills({ store, env: { BD_TEST: '1', HOME: home }, log: () => {} });
  assert.deepStrictEqual(s.sync(p).accounts, []);
  s.boot();
  assert.deepStrictEqual(fs.readdirSync(path.join(home, '.claude')), []);
});

test('bot skills go to every Claude login and leave a Codex login alone', t => {
  const home = newHome(['.claude', '.claude-work', '.codex-cx']);
  const settings = require('../lib/settings');
  const get = settings.get;
  settings.get = () => ({ ...get(), accounts: [{ id: 'work', dir: path.join(home, '.claude-work') }, { id: 'cx', dir: path.join(home, '.codex-cx'), provider: 'codex' }] });
  t.after(() => { settings.get = get; });
  const p = store.get(fresh().name);
  assert.deepStrictEqual(skillsFor(home).sync(p).accounts.map(a => [a.account, a.state]), [['personal', 'ok'], ['work', 'ok']]);
  assert.deepStrictEqual(fs.readdirSync(path.join(home, '.codex-cx')), []);
});

test('force backs up a hand edit and rewrites it; backups get -2 when the name is taken', () => {
  const home = newHome();
  const at = new Date(Date.UTC(2026, 10, 11, 8, 30, 5));
  const skills = skillsFor(home, { now: () => at });
  const p = store.get(fresh().name);
  skills.sync(p);
  const f = skillFile(home, p.name);
  const good = read(f);
  fs.writeFileSync(f, good.replace('# ', '# Edited '));
  assert.deepStrictEqual(states(skills.sync(p)), ['edited']);
  assert.deepStrictEqual(states(skills.sync(p, { force: true })), ['ok']);
  assert.strictEqual(read(f), good);
  fs.writeFileSync(f, good + 'again\n');
  skills.sync(p, { force: true });
  const dir = path.join(p.dir, '.bd', 'skill-edited');
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['personal-20261111-083005-2.md', 'personal-20261111-083005.md']);
  assert.strictEqual(read(path.join(dir, 'personal-20261111-083005.md')), good.replace('# ', '# Edited '));
  assert.strictEqual(read(path.join(dir, 'personal-20261111-083005-2.md')), good + 'again\n');
  fs.writeFileSync(f, good.replace(`specialist: ${p.name} ·`, 'specialist: other ·'));
  assert.deepStrictEqual(states(skills.sync(p, { force: true })), ['conflict']);
  skills.remove(p);
  assert.ok(read(f).includes('specialist: other ·'));
  assert.strictEqual(fs.readdirSync(dir).length, 2);
});

test('every bot is called as an agent and gets a trigger skill; skill and both are refused; a legacy profile without use or with skill reads agent and is written as agent on the next change', () => {
  const o = fresh({ provider: 'openai', model: 'gpt-5' });
  assert.strictEqual(o.use, 'agent');
  assert.strictEqual(JSON.parse(read(path.join(o.dir, 'specialist.json'))).use, 'agent');
  for (const use of ['skill', 'both', 'sometimes']) {
    assert.throws(() => fresh({ use }), e => e.status === 400 && e.message === 'use must be agent: a bot is always called as its own agent');
    assert.throws(() => store.update(o.name, { use }), e => e.status === 400);
  }
  const c = fresh();
  assert.strictEqual(c.use, 'agent');
  assert.strictEqual(store.update(c.name, { provider: 'xai', model: 'grok-4' }).use, 'agent');
  assert.strictEqual(store.update(c.name, { provider: 'claude', model: null, use: 'agent' }).use, 'agent');
  const home = newHome();
  for (const name of [o.name, c.name]) {
    const S = skillsFor(home).sync(store.get(name));
    assert.deepStrictEqual([S.use, states(S)], ['agent', ['ok']]);
  }
  const legacy = fresh();
  const file = path.join(legacy.dir, 'specialist.json');
  const raw = JSON.parse(read(file));
  delete raw.use;
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n');
  assert.strictEqual(store.get(legacy.name).use, 'agent');
  store.touch(legacy.name);
  store.update(legacy.name, { title: 'Old one' });
  assert.strictEqual(JSON.parse(read(file)).use, 'agent');
  fs.writeFileSync(file, JSON.stringify({ ...raw, use: 'skill' }, null, 2) + '\n');
  assert.strictEqual(store.get(legacy.name).use, 'agent');
  store.touch(legacy.name);
  assert.strictEqual(JSON.parse(read(file)).use, 'agent');
  raw.title = 5;
  fs.writeFileSync(file, JSON.stringify(raw));
  assert.throws(() => store.get(legacy.name), e => e.status === 409);
});

test('boot writes the skill of every valid bot and removes unedited orphans; edited orphans and invalid profiles are left alone', () => {
  const home = newHome(['.claude', '.claude-company']);
  const skills = skillsFor(home);
  const gone = store.get(fresh().name), edited = store.get(fresh().name), broken = store.get(fresh().name), kept = store.get(fresh().name);
  for (const p of [gone, edited, broken, kept]) skills.sync(p);
  fs.appendFileSync(skillFile(home, edited.name), 'edit\n');
  fs.rmSync(gone.dir, { recursive: true });
  fs.rmSync(edited.dir, { recursive: true });
  fs.writeFileSync(path.join(broken.dir, 'specialist.json'), '[]');
  fs.mkdirSync(path.join(home, '.claude', 'skills', 'specialist-stranger'));
  fs.writeFileSync(path.join(home, '.claude', 'skills', 'specialist-stranger', 'SKILL.md'), 'no marker');
  skills.boot();
  for (const acc of ['.claude', '.claude-company']) {
    assert.ok(!fs.existsSync(path.dirname(skillFile(home, gone.name, acc))), acc);
    assert.ok(fs.existsSync(skillFile(home, broken.name, acc)), acc);
    assert.ok(fs.existsSync(skillFile(home, kept.name, acc)), acc);
  }
  assert.ok(read(skillFile(home, edited.name)).endsWith('edit\n'));
  assert.ok(!fs.existsSync(skillFile(home, edited.name, '.claude-company')));
  assert.strictEqual(read(path.join(home, '.claude', 'skills', 'specialist-stranger', 'SKILL.md')), 'no marker');
  fs.writeFileSync(path.join(broken.dir, 'specialist.json'), JSON.stringify({ title: 'Fixed' }));
});

test('API: create, update, list and GET carry S; skill and both are refused; the sync endpoint rewrites the skill and archive removes it', async () => {
  const home = newHome();
  const skills = skillsFor(home);
  const headless = { status: async () => null };
  const tmuxHas = async () => false;
  const training = createTraining({ store, headless, tmuxHas, skills });
  const runs = createRuns({ store, headless, tmuxHas, training, skills, liveSessions: async () => [] });
  const api = createSpecialistApi({ store, runs, training, skills, readBody });
  const reply = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!(await api.handle(req, res, url.pathname.split('/').filter(Boolean).slice(1), url, reply))) reply(res, 418, {});
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, p, body, raw) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': raw ? 'application/octet-stream' : 'application/json' }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
    return [r.status, await r.json()];
  };
  try {
    const name = `api${++counter.n}`;
    const f = skillFile(home, name);
    const [c, created] = await call('POST', '/api/specialist', { name, title: 'Api', instructions: '# Api\n\nWhen to use: api work.\n' });
    assert.strictEqual(c, 201);
    assert.deepStrictEqual([created.specialist.use, created.specialist.skill.whenToUse, states(created.specialist.skill)], ['agent', 'api work.', ['ok']]);
    assert.ok(read(f).includes(`bd-bot --no-wait ${name}`));
    const [, listed] = await call('GET', '/api/specialists');
    assert.deepStrictEqual(states(listed.specialists.find(s => s.name === name).skill), ['ok']);
    const [, got] = await call('GET', `/api/specialist/${name}`);
    assert.strictEqual(got.specialist.skill.name, `specialist-${name}`);
    for (const use of ['skill', 'both']) assert.strictEqual((await call('POST', `/api/specialist/${name}`, { use }))[0], 400);
    const [u, updated] = await call('POST', `/api/specialist/${name}`, { description: 'Does api things.' });
    assert.deepStrictEqual([u, updated.specialist.use, states(updated.specialist.skill)], [200, 'agent', ['ok']]);
    assert.ok(read(f).includes('Does api things.'));
    fs.appendFileSync(f, 'edit\n');
    const [s1, auto] = await call('POST', `/api/specialist/${name}/skill/sync`, {});
    assert.deepStrictEqual([s1, auto.ok, states(auto.skill)], [200, true, ['edited']]);
    assert.ok(read(f).endsWith('edit\n'));
    const [s2, forced] = await call('POST', `/api/specialist/${name}/skill/sync`, { force: true });
    assert.deepStrictEqual([s2, states(forced.skill)], [200, ['ok']]);
    assert.ok(!read(f).endsWith('edit\n'));
    const [s3] = await call('POST', `/api/specialist/${name}/skill/sync`);
    assert.strictEqual(s3, 200);
    const bad = await Promise.all([
      call('POST', `/api/specialist/${name}/skill/sync`, { force: 'yes' }),
      call('POST', `/api/specialist/${name}/skill/sync`, { other: 1 }),
      call('POST', `/api/specialist/${name}/skill/sync`, []),
      call('POST', '/api/specialist/nobody/skill/sync', {}),
      call('GET', `/api/specialist/${name}/skill/sync`),
    ]);
    assert.deepStrictEqual(bad.map(b => b[0]), [400, 400, 400, 404, 404]);
    fs.appendFileSync(f, 'edit\n');
    const [ar] = await call('POST', `/api/specialist/${name}/archive`);
    assert.strictEqual(ar, 200);
    assert.ok(!fs.existsSync(path.dirname(f)));
    const archived = fs.readdirSync(path.join(process.env.BD_SPECIALISTS_DIR, '_archive')).find(d => d.startsWith(`${name}-`));
    assert.strictEqual(fs.readdirSync(path.join(process.env.BD_SPECIALISTS_DIR, '_archive', archived, '.bd', 'skill-edited')).length, 2);
    const bn = `api${++counter.n}`;
    await call('POST', '/api/specialist', { name: bn });
    fs.writeFileSync(path.join(store.profileDir(bn), 'specialist.json'), '{"title": 5}');
    const [inv] = await call('POST', `/api/specialist/${bn}/skill/sync`, {});
    assert.strictEqual(inv, 409);
  } finally {
    srv.close();
  }
});

const UNSAFE_RAW = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufffe\uffff\ud800-\udfff]/;
const strictScalar = line => /^description: "(?:[^"\\\u0000-\u001f\u007f-\u009f\u2028\u2029\ufffe\uffff\ud800-\udfff]|\\["\\/bfnrt]|\\u[0-9a-f]{4})*"$/.test(line);

test('control characters, U+2028/2029, U+FFFE/FFFF and lone surrogates are escaped in D, stripped from the body', () => {
  const dir = path.join(tmp, 'escapes');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'When to use: a\u007fb\u0085c\u2028d\u2029e\ufffef\uffffg end\n');
  const r = render({ name: 'x', title: 'T\u0001i\u009ftle\ud800', description: 'd\nescr\udc00\u2029', provider: 'claude', dir });
  assert.strictEqual(r.whenToUse, 'a\u007fb\u0085c\u2028d\u2029e\ufffef\uffffg end');
  assert.strictEqual(r.description, 'T\u0001i\u009ftle\ud800 bot. d\nescr\udc00\u2029 When to use: a\u007fb\u0085c\u2028d\u2029e\ufffef\uffffg end Call it with bd-bot x; do not do its work yourself.');
  const text = r.text.toString('utf8');
  const line = text.split('\n').find(l => l.startsWith('description: '));
  assert.ok(strictScalar(line), line);
  assert.strictEqual(JSON.parse(line.slice('description: '.length)), r.description);
  assert.ok(line.includes('\\u007f') && line.includes('\\u0085') && line.includes('\\u2028') && line.includes('\\ufffe') && line.includes('\\ud800'));
  for (const l of text.split('\n')) assert.ok(!UNSAFE_RAW.test(l), JSON.stringify(l));
  assert.ok(text.includes('\n# Title\n\ndescr\n\nThe bot "Title" does this work'));
});

const failingArchive = () => {
  const root = path.join(process.env.BD_SPECIALISTS_DIR, '_archive');
  const moved = fs.existsSync(root) ? `${root}.away` : null;
  if (moved) fs.renameSync(root, moved);
  fs.writeFileSync(root, 'not a folder');
  return () => { fs.rmSync(root); if (moved) fs.renameSync(moved, root); };
};

test('archive removes an invalid profile\'s skill by name when ours and unedited, under the training lock, and writes the skill again when the move fails', async () => {
  const home = newHome(['.claude', '.claude-company']);
  const skills = skillsFor(home);
  const headless = { status: async () => null };
  const training = createTraining({ store, headless, tmuxHas: async () => false, skills });
  const runs = createRuns({ store, headless, tmuxHas: async () => false, training, skills, liveSessions: async () => [] });
  const broken = store.get(fresh().name), edited = store.get(fresh().name);
  skills.sync(broken); skills.sync(edited);
  fs.appendFileSync(skillFile(home, edited.name), 'edit\n');
  for (const p of [broken, edited]) fs.writeFileSync(path.join(p.dir, 'specialist.json'), '{"title": 5}');
  const order = [];
  const held = training.serial(broken.name, async () => { await new Promise(r => setTimeout(r, 50)); order.push('lock'); });
  await runs.archive(broken.name);
  await held;
  order.push('archived');
  assert.deepStrictEqual(order, ['lock', 'archived']);
  for (const acc of ['.claude', '.claude-company']) assert.ok(!fs.existsSync(path.dirname(skillFile(home, broken.name, acc))), acc);
  await runs.archive(edited.name);
  assert.ok(read(skillFile(home, edited.name)).endsWith('edit\n'));

  const valid = store.get(fresh().name), invalid = store.get(fresh().name);
  skills.sync(valid); skills.sync(invalid);
  const before = read(skillFile(home, invalid.name));
  fs.writeFileSync(path.join(invalid.dir, 'specialist.json'), '{"title": 5}');
  const undo = failingArchive();
  try {
    await assert.rejects(runs.archive(valid.name));
    await assert.rejects(runs.archive(invalid.name));
  } finally { undo(); }
  assert.ok(fs.existsSync(valid.dir) && fs.existsSync(invalid.dir));
  assert.deepStrictEqual(states(skills.state(store.get(valid.name))), ['ok', 'ok']);
  for (const acc of ['.claude', '.claude-company']) assert.strictEqual(read(skillFile(home, invalid.name, acc)), before, acc);
  fs.writeFileSync(path.join(invalid.dir, 'specialist.json'), JSON.stringify({ title: 'Fixed' }));
});

test('an orphan whose body names another store root is left alone at boot', () => {
  const home = newHome();
  const skills = skillsFor(home);
  const otherRoot = path.join(tmp, 'other-store');
  const dir = path.join(otherRoot, 'elsewhere');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# E\n');
  const text = render({ name: 'elsewhere', title: 'E', description: '', provider: 'claude', dir }).text;
  fs.mkdirSync(path.dirname(skillFile(home, 'elsewhere')), { recursive: true });
  fs.writeFileSync(skillFile(home, 'elsewhere'), text);
  const gone = store.get(fresh().name);
  skills.sync(gone);
  fs.rmSync(gone.dir, { recursive: true });
  skills.boot();
  assert.ok(fs.readFileSync(skillFile(home, 'elsewhere')).equals(text));
  assert.ok(!fs.existsSync(skillFile(home, gone.name)));
});
