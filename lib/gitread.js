'use strict';
// A repo's own config can name programs that git starts even for a status or a diff.
const { run } = require('./util');

const OFF = ['core.fsmonitor=false', 'core.hooksPath=/dev/null', 'log.showSignature=false', 'diff.submodule=short'].flatMap(x => ['-c', x]);
const DRIVERS = ['--no-ext-diff', '--no-textconv'];
const FLAGS = { diff: [...DRIVERS, '--ignore-submodules=dirty'], show: [...DRIVERS, '--ignore-submodules=dirty'], log: DRIVERS, status: ['--ignore-submodules=dirty'] };
const LFS = { clean: ['git-lfs clean -- %f'], smudge: ['git-lfs smudge -- %f', 'git-lfs smudge --skip -- %f'], process: ['git-lfs filter-process', 'git-lfs filter-process --skip'] };
const KEEP_MS = 10000;
const cache = new Map();

async function filtersOff(dir) {
  const hit = cache.get(dir);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit;
  const r = await run('git', ['-C', dir, 'config', '--show-scope', '-z', '--get-regexp', '^(filter|lfs\\.extension)\\.'], { timeout: 5000 });
  if (!r.ok && r.code !== 1) return { failed: r };
  const names = new Set(), items = r.stdout.split('\0');
  for (let i = 0; i + 1 < items.length; i += 2) {
    const at = items[i + 1].indexOf('\n'), key = at < 0 ? items[i + 1] : items[i + 1].slice(0, at), value = at < 0 ? '' : items[i + 1].slice(at + 1);
    if (items[i] === 'global' || items[i] === 'system') continue;
    if (key.startsWith('lfs.')) names.add('lfs');
    const m = /^filter\.([\s\S]+)\.(clean|smudge|process)$/.exec(key);
    if (m && !(m[1] === 'lfs' && LFS[m[2]].includes(value))) names.add(m[1]);
  }
  const pairs = [...names].flatMap(n => [...['clean', 'smudge', 'process'].map(k => [`filter.${n}.${k}`, '']), [`filter.${n}.required`, 'false']]);
  const env = pairs.length ? { GIT_CONFIG_COUNT: String(pairs.length), ...Object.fromEntries(pairs.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])) } : {};
  if (cache.size > 500) cache.clear();
  const found = { at: Date.now(), env };
  cache.set(dir, found);
  return found;
}

async function gitRead(dir, [cmd, ...args], opts = {}) {
  const { env: off, failed } = await filtersOff(dir);
  if (failed) return failed;
  const env = { ...(opts.env || process.env), GIT_ALLOW_PROTOCOL: 'none', ...off };
  return run('git', [...OFF, '-C', dir, cmd, ...(FLAGS[cmd] || []), ...args], { ...opts, env });
}

module.exports = { gitRead, OFF };
