const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const copy = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-settings-'));
  fs.mkdirSync(path.join(root, 'lib'));
  for (const f of ['util.js', 'settings.js', 'accounts.js']) fs.copyFileSync(path.join(__dirname, '..', 'lib', f), path.join(root, 'lib', f));
  const file = path.join(root, 'state', 'settings.json');
  const settings = require(path.join(root, 'lib', 'settings.js'));
  const disk = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return { root, file, settings, disk, done: () => fs.rmSync(root, { recursive: true }) };
};

test('update keeps keys edited by hand in settings.json after startup', () => {
  const t = copy();
  fs.writeFileSync(t.file, JSON.stringify({ port: 9001 }));
  assert.strictEqual(t.settings.get().port, 9001);
  fs.writeFileSync(t.file, JSON.stringify({ port: 9001, deviceCache: false, serverName: 'box' }));
  const next = t.settings.update({ lastDailyDay: '2026-11-03' });
  assert.strictEqual(next.deviceCache, false);
  assert.deepStrictEqual([t.disk().deviceCache, t.disk().serverName, t.disk().lastDailyDay], [false, 'box', '2026-11-03']);
  assert.strictEqual(t.settings.get().deviceCache, false);
  t.settings.update({ muted: ['claude-x'] });
  assert.strictEqual(t.disk().deviceCache, false);
  t.done();
});

test('devRoot loses a slash at the end, from the file and from an update, and an empty one stays empty', () => {
  const t = copy();
  fs.writeFileSync(t.file, JSON.stringify({ devRoot: '/home/u/dev/' }));
  assert.strictEqual(t.settings.get().devRoot, '/home/u/dev');
  assert.strictEqual(t.settings.update({ devRoot: '/home/u/code//' }).devRoot, '/home/u/code');
  assert.strictEqual(t.disk().devRoot, '/home/u/code');
  assert.strictEqual(t.settings.update({ devRoot: '' }).devRoot, '');
  t.done();
});

test('update merges project overrides with the file on disk', () => {
  const t = copy();
  fs.writeFileSync(t.file, JSON.stringify({ projects: { a: { label: 'A' } } }));
  t.settings.get();
  fs.writeFileSync(t.file, JSON.stringify({ projects: { a: { label: 'A' }, b: { hidden: true } } }));
  t.settings.update({ projects: { ...t.settings.get().projects, c: { pin: true } } });
  assert.deepStrictEqual(t.disk().projects, { a: { label: 'A' }, b: { hidden: true }, c: { pin: true } });
  t.done();
});

test('a file that is not a valid object falls back to the copy in memory', () => {
  const t = copy();
  fs.writeFileSync(t.file, JSON.stringify({ port: 9002 }));
  t.settings.get();
  fs.writeFileSync(t.file, '{"port": 90');
  assert.strictEqual(t.settings.update({ serverName: 'x' }).port, 9002);
  assert.deepStrictEqual([t.disk().port, t.disk().serverName], [9002, 'x']);
  fs.writeFileSync(t.file, '[1]');
  assert.strictEqual(t.settings.update({ serverName: 'y' }).port, 9002);
  t.done();
});

test('the suggested reply is off until it is turned on', () => {
  const t = copy();
  assert.strictEqual(t.settings.get().promptSuggestions, false);
  assert.strictEqual(t.settings.update({ promptSuggestions: true }).promptSuggestions, true);
  assert.strictEqual(t.disk().promptSuggestions, true);
  t.done();
});

test('accounts and folderAccounts are kept as saved and a bad shape is refused', () => {
  const t = copy();
  const patch = { accounts: [{ id: 'work', dir: '~/.claude-work', extra: 1 }], folderAccounts: [{ path: '~/dev/work', account: 'work' }] };
  const ok = t.settings.checkLogins(patch);
  assert.deepStrictEqual(ok.patch, { accounts: [{ id: 'work', dir: '~/.claude-work' }], folderAccounts: [{ path: '~/dev/work', account: 'work' }] });
  t.settings.update(ok.patch);
  assert.deepStrictEqual([t.disk().accounts, t.disk().folderAccounts], [ok.patch.accounts, ok.patch.folderAccounts]);
  for (const bad of [{ accounts: [{ id: 'company', dir: '/x' }] }, { accounts: [{ id: 'Work', dir: '/x' }] }, { accounts: [{ id: 'work', dir: 'rel' }] }, { accounts: 'x' }, { folderAccounts: [{ path: '~/dev/w', account: 'nope' }] }, { folderAccounts: [{ path: 'rel', account: 'work' }] }]) assert.ok(t.settings.checkLogins(bad).error, JSON.stringify(bad));
  t.done();
});

test('a codex login keeps its provider and a folder keeps its set of logins', () => {
  const t = copy();
  const accounts = [{ id: 'work', dir: '~/.claude-work', provider: 'claude' }, { id: 'cx', dir: '~/.codex-cx', provider: 'codex' }];
  const folderAccounts = [{ path: '~/dev/work', account: 'cx', accounts: ['work', 'cx', 'personal'] }, { path: '~/dev/solo', account: 'work' }];
  assert.deepStrictEqual(t.settings.checkLogins({ accounts, folderAccounts }).patch, { accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'cx', dir: '~/.codex-cx', provider: 'codex' }], folderAccounts });
  const error = patch => t.settings.checkLogins({ accounts, ...patch }).error;
  assert.match(error({ accounts: [{ id: 'cx', dir: '~/.claude-cx', provider: 'codex' }] }), /must be named \.codex-cx/);
  assert.match(error({ accounts: [{ id: 'cx', dir: '~/.codex-cx' }] }), /must be named \.claude-cx/);
  assert.match(error({ accounts: [{ id: 'cx', dir: '~/.gem-cx', provider: 'gem' }] }), /must be claude or codex/);
  for (const list of [['work'], ['cx', 'cx'], ['cx', 'nope'], 'cx']) assert.match(error({ folderAccounts: [{ path: '~/dev/work', account: 'cx', accounts: list }] }), /includes the default login/, JSON.stringify(list));
  t.done();
});

test('a login folder is named .claude-<id> and is no other login\'s folder', t => {
  const st = copy(), home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-home-')));
  const was = { HOME: process.env.HOME, BD_COMPANY_DIR: process.env.BD_COMPANY_DIR };
  process.env.HOME = home; delete process.env.BD_COMPANY_DIR;
  t.after(() => { for (const [k, v] of Object.entries(was)) if (v === undefined) delete process.env[k]; else process.env[k] = v; fs.rmSync(home, { recursive: true, force: true }); st.done(); });
  for (const d of ['.claude', '.claude-company', '.claude-lab']) fs.mkdirSync(path.join(home, d));
  fs.symlinkSync(path.join(home, '.claude'), path.join(home, '.claude-mine'));
  fs.symlinkSync(path.join(home, '.claude-company'), path.join(home, '.claude-co'));
  const error = accounts => st.settings.checkLogins({ accounts }).error;
  assert.strictEqual(error([{ id: 'work', dir: '~/.claude-work' }, { id: 'lab', dir: path.join(home, '.claude-lab') }]), undefined);
  assert.match(error([{ id: 'work', dir: '~/work' }]), /must be named \.claude-work/);
  assert.match(error([{ id: 'work', dir: '~/.claude-lab' }]), /must be named \.claude-work/);
  assert.match(error([{ id: 'mine', dir: '~/.claude-mine' }]), /same folder as personal/);
  assert.match(error([{ id: 'co', dir: '~/.claude-co' }]), /same folder as company/);
  assert.match(error([{ id: 'lab', dir: '~/.claude-lab' }, { id: 'lab', dir: '/x/.claude-lab' }]), /its own id/);
  fs.mkdirSync(path.join(home, 'alias2')); fs.symlinkSync(path.join(home, '.claude-lab'), path.join(home, 'alias2', '.claude-dup'));
  assert.match(error([{ id: 'lab', dir: '~/.claude-lab' }, { id: 'dup', dir: '~/alias2/.claude-dup' }]), /dup uses the same folder as lab/);
  for (const id of ['days', 'total', 'constructor', 'prototype']) assert.match(error([{ id, dir: `~/.claude-${id}` }]), /is taken/, id);
  assert.match(st.settings.checkLogins({ accounts: [{ id: 'news', dir: '~/.claude-news' }] }, ['news']).error, /news is taken/);
  process.env.BD_COMPANY_DIR = '~/.claude-work';
  assert.match(error([{ id: 'work', dir: '~/.claude-work' }]), /work is taken/);
  assert.strictEqual(error([{ id: 'lab', dir: '~/.claude-lab' }]), undefined);
});

test('no Mac is connected by default, and its host and folder cannot carry options or leave the home folder', () => {
  const t = copy();
  assert.deepStrictEqual(t.settings.get().mac, { host: '', dir: 'beast-mac' });
  for (const mac of [undefined, { host: '' }, { host: 'laptop' }, { host: 'me@laptop.local', dir: 'work/beast mac' }]) assert.strictEqual(t.settings.checkMac({ mac }), null);
  for (const host of ['-v', 'a b', 'me@-x', 'a;b', 5]) assert.match(t.settings.checkMac({ mac: { host } }), /the host must be/);
  for (const dir of ['', '/x', '../x', 'a/..', '~/x', '-x', 'a$b']) assert.match(t.settings.checkMac({ mac: { host: 'laptop', dir } }), /the folder must be/);
  t.done();
});

test('hiddenNav takes only known sidebar ids and is empty by default', () => {
  const t = copy();
  assert.deepStrictEqual(t.settings.get().hiddenNav, []);
  assert.strictEqual(t.settings.checkNav({}), null);
  assert.strictEqual(t.settings.checkNav({ hiddenNav: [] }), null);
  assert.strictEqual(t.settings.checkNav({ hiddenNav: ['code', 'downloads'] }), null);
  assert.match(t.settings.checkNav({ hiddenNav: ['home'] }), /hiddenNav must be a list of/);
  assert.match(t.settings.checkNav({ hiddenNav: 'code' }), /hiddenNav must be a list of/);
  t.done();
});
