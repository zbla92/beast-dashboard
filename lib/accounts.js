'use strict';
// Where the Claude Code logins keep their config.
//   personal  ~/.claude
//   company   ~/.claude-company, or the folder in BD_COMPANY_DIR when the second login lives elsewhere
//             (started with CLAUDE_CONFIG_DIR=~/.claude-work, say). Claude Code ties a login to its config path, so
//             renaming that folder would mean signing in again; naming it here doesn't.
// The dashboard, the chat runner, bd-chat and the hook installer all ask here, so they agree.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ID = /^[a-z][a-z0-9]{1,15}$/;
const BUILT_IN = ['personal', 'company'];
const homeOf = env => env.HOME || os.homedir();
const placed = p => typeof p === 'string' && (path.isAbsolute(p) || p === '~' || p.startsWith('~/'));
const real = p => { try { return fs.realpathSync(p); } catch { return p; } };
function expand(p, env) { return path.resolve(p === '~' ? homeOf(env) : p.startsWith('~/') ? path.join(homeOf(env), p.slice(2)) : p); }

function companyDir(env = process.env) {
  return env.BD_COMPANY_DIR ? expand(env.BD_COMPANY_DIR, env) : path.join(homeOf(env), '.claude-company');
}
function companyDirIn(home, env = process.env) {
  return path.resolve(home) === path.resolve(homeOf(env)) ? companyDir(env) : path.join(home, '.claude-company');
}
const extrasOf = settings => (settings && Array.isArray(settings.accounts) ? settings.accounts : []).filter(a => a && typeof a.id === 'string' && ID.test(a.id) && !BUILT_IN.includes(a.id) && placed(a.dir));
function logins(settings, env) {
  return [{ id: 'personal', dir: path.join(homeOf(env), '.claude') }, { id: 'company', dir: companyDir(env) }, ...extrasOf(settings).map(a => ({ id: a.id, dir: expand(a.dir, env) }))]
    .filter((a, i, all) => all.findIndex(b => b.id === a.id) === i);
}
function list(settings, env = process.env) { return logins(settings, env).filter(a => a.id === 'personal' || fs.existsSync(a.dir)); }
function ids(settings, env = process.env) { return list(settings, env).map(a => a.id); }
function configDir(account, env = process.env, settings) {
  const hit = logins(settings, env).find(a => a.id === account);
  return hit ? hit.dir : path.join(homeOf(env), typeof account === 'string' && ID.test(account) ? '.claude-' + account : '.claude');
}
function addFolder(account, settings, env = process.env) {
  const dir = configDir(account, env, settings);
  if (fs.existsSync(dir)) return null;
  try { fs.mkdirSync(dir, { mode: 0o700 }); return null; } catch (e) { return `accounts: could not create ${dir} (${e.code})`; }
}
// The login a CLAUDE_CONFIG_DIR belongs to.
function accountOf(configDirValue, settings, env = process.env) {
  const d = String(configDirValue || '').replace(/\/+$/, '');
  if (!d) return 'personal';
  const hit = logins(settings, env).find(a => a.dir === expand(d, env));
  return hit ? hit.id : path.basename(d) === '.claude' ? 'personal' : 'company';
}
function providerOf(account, settings) {
  const hit = extrasOf(settings).find(a => a.id === account);
  return hit && hit.provider === 'codex' ? 'codex' : 'claude';
}
function folderLogins(cwd, settings, env = process.env) {
  if (!placed(cwd)) return null;
  const here = [expand(cwd, env), real(expand(cwd, env))];
  const under = p => here.some(d => d === p || d.startsWith(p + path.sep));
  const locks = (settings && Array.isArray(settings.folderAccounts) ? settings.folderAccounts : []).filter(f => f && placed(f.path) && typeof f.account === 'string' && ID.test(f.account));
  const hit = locks.flatMap(f => [expand(f.path, env), real(expand(f.path, env))].filter(under).map(p => ({ p, f }))).sort((a, b) => b.p.length - a.p.length)[0];
  if (!hit) return null;
  const allowed = (Array.isArray(hit.f.accounts) ? hit.f.accounts : []).filter(a => typeof a === 'string' && ID.test(a));
  return { account: hit.f.account, accounts: [...new Set(allowed.includes(hit.f.account) ? allowed : [hit.f.account, ...allowed])] };
}
function lockedAccount(cwd, settings, env = process.env) {
  const lock = folderLogins(cwd, settings, env);
  return lock ? lock.account : null;
}
function pick(requested, cwd, settings, env = process.env) {
  const lock = folderLogins(cwd, settings, env);
  const present = ids(settings, env).includes(requested);
  if (lock) return present && lock.accounts.includes(requested) ? requested : lock.account;
  return present ? requested : 'personal';
}

module.exports = { companyDir, companyDirIn, configDir, addFolder, accountOf, list, ids, providerOf, folderLogins, lockedAccount, pick };
