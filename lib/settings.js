'use strict';
const fs = require('fs');
const path = require('path');
const { readJson, writeJson, STATE, HOME } = require('./util');
const logins = require('./accounts');

const FILE = path.join(STATE, 'settings.json');
const DEFAULTS = {
  devRoot: path.join(HOME, 'dev'),
  port: 8787,
  publicHost: '',            // '' => auto (tailscale IPv4). Can be set to the MagicDNS name of the server.
  sshHost: '',               // ssh host alias on the client machine, used for vscode://vscode-remote/ssh-remote+<sshHost>/path
  sshUser: '',               // optional login name — makes the vscode link ssh-remote+user@host
  // Display names of the Claude Code logins: 'personal' = ~/.claude, 'company' = ~/.claude-company (CLAUDE_CONFIG_DIR).
  // The ids are fixed (they name the folders); only what you see on the cards is yours to change.
  accountLabels: { personal: 'Personal', company: 'Company' },
  accounts: [],
  folderAccounts: [],
  pushContact: 'mailto:admin@example.com',   // VAPID contact (RFC 8292) sent to push services; any reachable mailto:/https: of yours
  allowedPrefixes: [],       // extra client IP prefixes allowed besides localhost + tailnet, e.g. ['10.8.0.'] for a WireGuard net
  allowedHosts: [],          // extra host names the dashboard answers to besides localhost, IPs, *.ts.net and publicHost, e.g. ['devbox.lan']
  orgColors: {},
  orgAccounts: {},
  sleepButton: false,
  shutdownButton: false,     // Settings → Power → Shut down (nothing turns the machine back on over the network)
  claudeAttach: '',
  attachVia: 'ssh',
  idleStopHours: 0,
  idleKeep: [],
  autoExpose: true,          // auto socat-forward loopback-bound project ports onto tailscale IP
  exposeDeny: [],
  scanDepth: 4,
  gitRefreshSec: 20,
  serverName: '',            // shown in system push titles ("<name> CPU 92 °C"); '' => the hostname
  chatAutoUpgrade: true,
  claudeAutoUpdate: true,
  dashUpdate: true,
  dashUpdateLater: '',
  dashUpdateChat: null,
  plans: false,
  pastedGuard: true,
  autoResume: false,
  promptSuggestions: false,
  memoryScope: 'own',        // whose old chats bd-recall reads: 'own' = the login of the chat that asks, 'all' = every login
  mac: { host: '', dir: 'beast-mac' },   // the Mac bd-mac works on: ssh host or user@host ('' = none), dir = the folder of its copies in the Mac user's home
  prefs: { clearAfter: 'step', maxSubagents: 0, subagentModel: 'sonnet', planAsk: 'on' },
  windowStart: { personal: { on: false, start: '07:00', end: '22:00' }, company: { on: false, start: '07:00', end: '22:00' } },
  autoRestore: false,        // bring Claude sessions back on their own when the dashboard starts and their tmux is gone (reboot)
  notify: { done: true, permission: true, error: true, limit: true, quietFrom: '', quietTo: '' },   // quietFrom/To 'HH:MM' local; empty = never quiet
  hiddenNav: [],
  muted: [],                 // tmux session names that never push
  projects: {}               // per-project overrides: { [id]: { hidden, label, pin } }
};

let cache = null;
const tidy = s => ({ ...s, devRoot: typeof s.devRoot === 'string' && path.isAbsolute(s.devRoot) ? path.resolve(s.devRoot) : s.devRoot });
function get() {
  if (!cache) cache = tidy({ ...DEFAULTS, ...readJson(FILE, {}) });
  return cache;
}
function onDisk() {
  const d = readJson(FILE, null, false);
  return d && typeof d === 'object' && !Array.isArray(d) ? { ...DEFAULTS, ...d } : null;
}
function update(patch) {
  const cur = onDisk() || get();
  const next = tidy({ ...cur, ...patch });
  if (patch.projects) next.projects = { ...cur.projects, ...patch.projects };
  cache = next;
  writeJson(FILE, next);
  return next;
}
const LOGIN_ID = /^[a-z][a-z0-9]{1,15}$/;
const placed = p => typeof p === 'string' && (path.isAbsolute(p) || p === '~' || p.startsWith('~/'));
const real = p => { try { return fs.realpathSync(p); } catch { return p; } };
function checkLogins(patch, taken = []) {
  const list = (v, name) => v === undefined || (Array.isArray(v) && v.length <= 50) ? null : `${name} must be a list`;
  const bad = list(patch.accounts, 'accounts') || list(patch.folderAccounts, 'folderAccounts');
  if (bad) return { error: bad };
  const accounts = patch.accounts && patch.accounts.map(a => a && { id: a.id, dir: a.dir, ...(a.provider === undefined || a.provider === 'claude' ? {} : { provider: a.provider }) });
  if (accounts) {
    const seen = new Set();
    const reserved = ['days', 'total', 'constructor', 'prototype', path.basename(logins.companyDir()).replace(/^\.claude-/, ''), ...taken];
    const dirs = new Map([[real(logins.configDir('personal')), 'personal'], [real(logins.companyDir()), 'company']]);
    for (const a of accounts) {
      if (!a || !LOGIN_ID.test(a.id) || ['personal', 'company'].includes(a.id) || seen.has(a.id)) return { error: 'accounts: each login needs its own id of 2-16 lowercase letters or digits, not personal or company' };
      if (reserved.includes(a.id)) return { error: `accounts: ${a.id} is taken, pick another id` };
      if (!placed(a.dir)) return { error: `accounts: ${a.id} needs an absolute folder` };
      if (a.provider !== undefined && a.provider !== 'codex') return { error: `accounts: the provider of ${a.id} must be claude or codex` };
      const folder = (a.provider === 'codex' ? '.codex-' : '.claude-') + a.id;
      if (path.basename(a.dir) !== folder) return { error: `accounts: the folder of ${a.id} must be named ${folder}` };
      const dir = real(logins.configDir(a.id, process.env, { accounts }));
      if (dirs.has(dir)) return { error: `accounts: ${a.id} uses the same folder as ${dirs.get(dir)}` };
      seen.add(a.id); dirs.set(dir, a.id);
    }
  }
  const known = ['personal', 'company', ...(accounts || get().accounts || []).map(a => a.id)];
  const folderAccounts = patch.folderAccounts && patch.folderAccounts.map(f => f && { path: f.path, account: f.account, ...(f.accounts === undefined ? {} : { accounts: f.accounts }) });
  if (folderAccounts && !folderAccounts.every(f => f && placed(f.path) && known.includes(f.account))) return { error: 'folderAccounts: each entry needs an absolute folder and a login' };
  const allowed = f => f.accounts === undefined || (Array.isArray(f.accounts) && f.accounts.includes(f.account) && new Set(f.accounts).size === f.accounts.length && f.accounts.every(a => known.includes(a)));
  if (folderAccounts && !folderAccounts.every(allowed)) return { error: 'folderAccounts: accounts lists known logins once each and includes the default login' };
  return { patch: { ...patch, ...(accounts ? { accounts } : {}), ...(folderAccounts ? { folderAccounts } : {}) } };
}
const NAV_IDS = ['code', 'bots', 'downloads'];
function checkNav(patch) {
  const v = patch.hiddenNav;
  if (v === undefined) return null;
  return Array.isArray(v) && v.every(x => NAV_IDS.includes(x)) ? null : `hiddenNav must be a list of: ${NAV_IDS.join(', ')}`;
}
function checkMemory(patch) {
  return patch.memoryScope === undefined || ['own', 'all'].includes(patch.memoryScope) ? null : 'memoryScope must be own or all';
}
const MAC_HOST = /^\w[\w.+-]*(@\w[\w.-]*)?$/, MAC_DIR = /^(?!-)[\w. -]+(\/(?!-)[\w. -]+)*$/;
function checkMac(patch) {
  const m = patch.mac;
  if (m === undefined) return null;
  if (!m || typeof m !== 'object' || typeof m.host !== 'string' || (m.host && !MAC_HOST.test(m.host))) return 'mac: the host must be a name or user@name, without spaces';
  const dir = m.dir === undefined ? DEFAULTS.mac.dir : m.dir;
  return typeof dir === 'string' && MAC_DIR.test(dir) && !dir.split('/').some(p => /^[. ]+$/.test(p)) ? null : 'mac: the folder must be a plain path inside the home folder of the Mac';
}
function projectOverride(id) { return (get().projects || {})[id] || {}; }
module.exports = { get, update, checkLogins, checkNav, checkMemory, checkMac, NAV_IDS, projectOverride, DEFAULTS };
