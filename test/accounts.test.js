'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { companyDir, companyDirIn, configDir, addFolder, accountOf, list, ids, providerOf, folderLogins, lockedAccount, pick } = require('../lib/accounts');

function home(t, dirs = []) {
  const h = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-accts-')));
  t.after(() => fs.rmSync(h, { recursive: true, force: true }));
  for (const d of ['.claude', ...dirs]) fs.mkdirSync(path.join(h, d), { recursive: true });
  return { h, env: { HOME: h } };
}

test('the company folder defaults to ~/.claude-company and follows BD_COMPANY_DIR', () => {
  assert.strictEqual(companyDir({ HOME: '/h' }), '/h/.claude-company');
  assert.strictEqual(companyDir({ HOME: '/h', BD_COMPANY_DIR: '~/.claude-work' }), '/h/.claude-work');
  assert.strictEqual(companyDir({ HOME: '/h', BD_COMPANY_DIR: '/abs/work' }), '/abs/work');
});

test('companyDirIn honours BD_COMPANY_DIR only for the real home', () => {
  const env = { HOME: '/h', BD_COMPANY_DIR: '/abs/work' };
  assert.strictEqual(companyDirIn('/h', env), '/abs/work');
  assert.strictEqual(companyDirIn('/tmp/other', env), path.join('/tmp/other', '.claude-company'));
  assert.strictEqual(companyDirIn('/h', { HOME: '/h' }), '/h/.claude-company');
});

test('accountOf without settings treats every folder but ~/.claude as company', () => {
  assert.strictEqual(accountOf(''), 'personal');
  assert.strictEqual(accountOf('/h/.claude/'), 'personal');
  assert.strictEqual(accountOf('/h/.claude-company'), 'company');
  assert.strictEqual(accountOf('/h/.claude-work'), 'company');
});

test('companyDirIn treats a home with a trailing slash as the same home', () => {
  assert.strictEqual(companyDirIn('/h/', { HOME: '/h', BD_COMPANY_DIR: '/abs/work' }), '/abs/work');
});

test('list: personal always, company and extra logins only when their folder exists, in a fixed order', t => {
  const { h, env } = home(t, ['.claude-work', '.claude-lab']);
  const settings = { accounts: [{ id: 'lab', dir: path.join(h, '.claude-lab') }, { id: 'work', dir: '~/.claude-work' }, { id: 'gone', dir: '~/.claude-gone' }] };
  assert.deepStrictEqual(list({}, env), [{ id: 'personal', dir: path.join(h, '.claude') }]);
  assert.deepStrictEqual(ids(settings, env), ['personal', 'lab', 'work']);
  fs.mkdirSync(path.join(h, '.claude-company'));
  assert.deepStrictEqual(list(settings, env), [
    { id: 'personal', dir: path.join(h, '.claude') }, { id: 'company', dir: path.join(h, '.claude-company') },
    { id: 'lab', dir: path.join(h, '.claude-lab') }, { id: 'work', dir: path.join(h, '.claude-work') }]);
  assert.deepStrictEqual(ids(undefined, env), ['personal', 'company']);
});

test('list skips extra logins with a bad id, a built-in id, a relative folder or a repeated id', t => {
  const { env } = home(t, ['.claude-work']);
  const bad = [{ id: 'personal', dir: '~/.claude-work' }, { id: 'company', dir: '~/.claude-work' }, { id: 'Work', dir: '~/.claude-work' }, { id: 'w', dir: '~/.claude-work' },
    { id: 'a'.repeat(17), dir: '~/.claude-work' }, { id: '9work', dir: '~/.claude-work' }, { id: 'rel', dir: '.claude-work' }, { id: 'nodir' }, null, 'work'];
  assert.deepStrictEqual(ids({ accounts: bad }, env), ['personal']);
  assert.deepStrictEqual(ids({ accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'work', dir: '/elsewhere' }] }, env), ['personal', 'work']);
  assert.deepStrictEqual(ids({ accounts: 'work' }, env), ['personal']);
});

test('configDir works for every login, an unknown id gets its own ~/.claude-<id>', () => {
  const env = { HOME: '/h' }, settings = { accounts: [{ id: 'work', dir: '/data/claude-work' }] };
  assert.strictEqual(configDir('personal', env, settings), '/h/.claude');
  assert.strictEqual(configDir('company', env, settings), '/h/.claude-company');
  assert.strictEqual(configDir('company', { HOME: '/h', BD_COMPANY_DIR: '~/.claude-co' }), '/h/.claude-co');
  assert.strictEqual(configDir('work', env, settings), '/data/claude-work');
  assert.strictEqual(configDir('lab', env, settings), '/h/.claude-lab');
  assert.strictEqual(configDir(undefined, env), '/h/.claude');
  assert.strictEqual(configDir('../x', env), '/h/.claude');
});

test('addFolder makes the folder of a new login, keeps one that is there and reports a missing parent', t => {
  const { h, env } = home(t, ['.claude-work']);
  fs.writeFileSync(path.join(h, '.claude-work', 'settings.json'), '{}');
  const settings = { accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'cx', dir: '~/.codex-cx', provider: 'codex' }, { id: 'lab', dir: '~/gone/.claude-lab' }] };
  assert.deepStrictEqual(ids(settings, env), ['personal', 'work']);
  assert.strictEqual(addFolder('cx', settings, env), null);
  assert.strictEqual(fs.statSync(path.join(h, '.codex-cx')).mode & 0o777, 0o700);
  assert.strictEqual(addFolder('work', settings, env), null);
  assert.deepStrictEqual(fs.readdirSync(path.join(h, '.claude-work')), ['settings.json']);
  assert.match(addFolder('lab', settings, env), /could not create .*\.claude-lab \(ENOENT\)/);
  assert.deepStrictEqual(ids(settings, env), ['personal', 'work', 'cx']);
});

test('accountOf names the login whose folder it is', () => {
  const env = { HOME: '/h' }, settings = { accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'lab', dir: '/data/lab' }] };
  assert.strictEqual(accountOf('/h/.claude-work/', settings, env), 'work');
  assert.strictEqual(accountOf('/data/lab', settings, env), 'lab');
  assert.strictEqual(accountOf('/h/.claude', settings, env), 'personal');
  assert.strictEqual(accountOf('/h/.claude-company', settings, env), 'company');
  assert.strictEqual(accountOf('/h/.claude-other', settings, env), 'company');
  assert.strictEqual(accountOf('/h/.claude-co', settings, { HOME: '/h', BD_COMPANY_DIR: '/h/.claude-co' }), 'company');
  assert.strictEqual(accountOf(undefined, settings, env), 'personal');
});

test('lockedAccount: a folder and everything under it, longest path wins, ~ expanded', () => {
  const env = { HOME: '/h' };
  const settings = { folderAccounts: [{ path: '~/dev/work', account: 'work' }, { path: '/h/dev/work/oss/', account: 'personal' }, { path: '~/dev/co', account: 'company' }] };
  assert.strictEqual(lockedAccount('/h/dev/work', settings, env), 'work');
  assert.strictEqual(lockedAccount('/h/dev/work/', settings, env), 'work');
  assert.strictEqual(lockedAccount('/h/dev/work/app/src', settings, env), 'work');
  assert.strictEqual(lockedAccount('~/dev/work/app', settings, env), 'work');
  assert.strictEqual(lockedAccount('/h/dev/work/app/../oss/lib', settings, env), 'personal');
  assert.strictEqual(lockedAccount('/h/dev/work/oss', settings, env), 'personal');
  assert.strictEqual(lockedAccount('/h/dev/co/x', settings, env), 'company');
  assert.strictEqual(lockedAccount('/h/dev/workshop', settings, env), null);
  assert.strictEqual(lockedAccount('/h/dev', settings, env), null);
  assert.strictEqual(lockedAccount('/h/dev/work', {}, env), null);
  assert.strictEqual(lockedAccount('', settings, env), null);
  assert.strictEqual(lockedAccount(null, settings, env), null);
  const whole = { folderAccounts: [{ path: '~', account: 'work' }] };
  assert.deepStrictEqual(['/h', '/h/dev/x', '~', '/srv/x', '/'].map(p => lockedAccount(p, whole, env)), ['work', 'work', 'work', null, null]);
});

test('lockedAccount ignores broken entries and follows symlinks into a locked folder', t => {
  const { h, env } = home(t, ['dev/work/app']);
  fs.symlinkSync(path.join(h, 'dev', 'work'), path.join(h, 'link'));
  const bad = [{ path: 'dev/work', account: 'work' }, { path: '~/dev/work', account: 'Work' }, { path: '~/dev/work' }, { account: 'work' }, null];
  assert.strictEqual(lockedAccount(path.join(h, 'dev/work/app'), { folderAccounts: bad }, env), null);
  assert.strictEqual(lockedAccount(path.join(h, 'dev/work/app'), { folderAccounts: 'x' }, env), null);
  const settings = { folderAccounts: [{ path: '~/dev/work', account: 'work' }] };
  assert.strictEqual(lockedAccount(path.join(h, 'link', 'app'), settings, env), 'work');
  assert.strictEqual(lockedAccount(path.join(h, 'dev'), settings, env), null);
});

test('pick: the lock wins, otherwise a present login, otherwise personal', t => {
  const { h, env } = home(t, ['.claude-work', 'dev/work', 'dev/other']);
  const settings = { accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'lab', dir: '~/.claude-lab' }], folderAccounts: [{ path: '~/dev/work', account: 'work' }] };
  const work = path.join(h, 'dev', 'work', 'app'), other = path.join(h, 'dev', 'other');
  for (const asked of ['personal', 'company', 'work', 'lab', undefined, 'nope']) assert.strictEqual(pick(asked, work, settings, env), 'work');
  assert.strictEqual(pick('work', other, settings, env), 'work');
  assert.strictEqual(pick('personal', other, settings, env), 'personal');
  assert.strictEqual(pick('company', other, settings, env), 'personal');
  assert.strictEqual(pick('lab', other, settings, env), 'personal');
  assert.strictEqual(pick('nope', other, settings, env), 'personal');
  assert.strictEqual(pick(undefined, other, settings, env), 'personal');
  fs.mkdirSync(path.join(h, '.claude-company'));
  assert.strictEqual(pick('company', other, settings, env), 'company');
  assert.strictEqual(pick('company', work, settings, env), 'work');
});

test('providerOf: codex only when an extra login says so, claude otherwise', () => {
  const settings = { accounts: [{ id: 'cx', dir: '~/.codex-cx', provider: 'codex' }, { id: 'work', dir: '~/.claude-work' }, { id: 'odd', dir: '~/.claude-odd', provider: 'gem' }, { id: 'company', dir: '/x', provider: 'codex' }] };
  assert.strictEqual(providerOf('cx', settings), 'codex');
  for (const id of ['work', 'odd', 'company', 'personal', 'nope', undefined]) assert.strictEqual(providerOf(id, settings), 'claude', id);
  assert.strictEqual(providerOf('cx', undefined), 'claude');
  assert.strictEqual(providerOf('cx', { accounts: [{ id: 'cx', provider: 'codex' }] }), 'claude');
});

test('folderLogins: a single lock is a set of one, a set keeps its default first in line', () => {
  const env = { HOME: '/h' };
  const settings = { folderAccounts: [{ path: '~/dev/work', account: 'work' }, { path: '~/dev/both', account: 'cx', accounts: ['work', 'cx', 'work', 'Bad', 7] }, { path: '~/dev/odd', account: 'cx', accounts: ['work'] }, { path: '~/dev/str', account: 'work', accounts: 'cx' }] };
  assert.deepStrictEqual(folderLogins('/h/dev/work/app', settings, env), { account: 'work', accounts: ['work'] });
  assert.deepStrictEqual(folderLogins('/h/dev/both', settings, env), { account: 'cx', accounts: ['work', 'cx'] });
  assert.deepStrictEqual(folderLogins('/h/dev/odd', settings, env), { account: 'cx', accounts: ['cx', 'work'] });
  assert.deepStrictEqual(folderLogins('/h/dev/str', settings, env), { account: 'work', accounts: ['work'] });
  assert.strictEqual(folderLogins('/h/dev/other', settings, env), null);
  assert.strictEqual(lockedAccount('/h/dev/both/x', settings, env), 'cx');
});

test('pick: inside a set a present member is kept, anything else falls back to the default', t => {
  const { h, env } = home(t, ['.claude-work', '.codex-cx', 'dev/both']);
  const settings = { accounts: [{ id: 'work', dir: '~/.claude-work' }, { id: 'cx', dir: '~/.codex-cx', provider: 'codex' }, { id: 'lab', dir: '~/.claude-lab' }], folderAccounts: [{ path: '~/dev/both', account: 'cx', accounts: ['cx', 'work', 'lab'] }] };
  const both = path.join(h, 'dev', 'both');
  assert.strictEqual(pick('work', both, settings, env), 'work');
  assert.strictEqual(pick('cx', both, settings, env), 'cx');
  for (const asked of ['personal', 'company', 'lab', undefined, 'nope']) assert.strictEqual(pick(asked, both, settings, env), 'cx', asked);
});
