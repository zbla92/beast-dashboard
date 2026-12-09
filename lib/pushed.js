'use strict';

const SEP = /[;&|()\n`]/;
const GIT_ARG_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);
const LANDED = /^\s*(\+|\*|[0-9a-f]{7,}\.\.\.?[0-9a-f]{7,})\s.*->\s/m;
const REFUSED = /\[(remote )?rejected\]|error: failed to push|^fatal:/m;
const MAX_OUT = 4000;

function isPush(segment) {
  const words = segment.split(/\s+/);
  if (words[0] !== 'git') return false;
  let i = 1;
  while (words[i] && words[i].startsWith('-')) i += GIT_ARG_OPTIONS.has(words[i]) ? 2 : 1;
  return words[i] === 'push';
}

function pushCommand(command) {
  if (typeof command !== 'string' || !command.includes('push') || command.includes('--dry-run')) return false;
  return command.split(SEP).some(seg => isPush(seg.trim().replace(/^([A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '')));
}

function pushLanded(out) {
  return typeof out === 'string' && LANDED.test(out) && !REFUSED.test(out);
}

const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '';

module.exports = { pushCommand, pushLanded, textOf, MAX_OUT };
