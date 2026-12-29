#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { accountDirs, writeFileAtomic } = require('./install-hooks');
const { accountOf, list: loginsOf, providerOf } = require('../lib/accounts');

const MARKS = {
  dashboard: { start: '<!-- beast-dash agent rules -->', end: '<!-- /beast-dash agent rules -->' },
  context: { start: '<!-- beast-dash context rules -->', end: '<!-- /beast-dash context rules -->' },
  code: { start: '<!-- beast-dash code rules -->', end: '<!-- /beast-dash code rules -->' },
  prefs: { start: '<!-- beast-dash prefs -->', end: '<!-- /beast-dash prefs -->' },
};
const SETS = ['dashboard', 'context', 'code'];
const PREFS = { clearAfter: 'step', maxSubagents: 0, subagentModel: 'sonnet', planAsk: 'on' };
const PREF_CHOICES = { clearAfter: ['step', 'phase', 'off'], maxSubagents: [0, 1, 2, 3, 4, 5, 6, 7, 8], subagentModel: ['sonnet', 'haiku', 'inherit'], planAsk: ['on', 'off'] };
const CLEAR_AFTER = {
  step: 'On a plan, stop after each finished task: mark it in the plan and report in a few lines. Don\'t ask or remind the user to clear or continue; the plan panel has the switch for that.',
  phase: 'On a plan, carry on through the tasks of a phase; when the phase is done, update the plan and report. Don\'t ask or remind the user to clear or continue; the plan panel has the switch for that.',
  off: "Don't suggest clearing the context yourself; the user decides when to clear.",
};
const ROOT = path.join(__dirname, '..');
const DOC = 'docs/guide/agent-rules.md';
const USAGE = 'usage: node bin/agent-rules.js --status | --install [sets] | --remove [sets] | --print [set] | --ask | --link | --unlink\nsets: dashboard, context, code (comma-separated)';

const occurrences = (text, mark) => text.split(mark).length - 1;

function rulesBlocks(root = ROOT) {
  const doc = fs.readFileSync(path.join(root, DOC), 'utf8');
  const blocks = [...doc.matchAll(/^```markdown\n([\s\S]*?)\n```$/gm)].map(m => m[1]);
  return Object.fromEntries(SETS.map(set => {
    const { start, end } = MARKS[set];
    const block = blocks.find(b => b.startsWith(start));
    if (!block || !block.endsWith(end)) throw new Error(`${DOC} has no ${set} rules block`);
    return [set, block];
  }));
}

function prefsOf(prefs) {
  const given = prefs || {};
  return Object.fromEntries(Object.keys(PREFS).map(k => [k, PREF_CHOICES[k].includes(given[k]) ? given[k] : PREFS[k]]));
}

const subagentLimit = n => (n === 1
  ? 'Run at most one subagent at a time in a chat; wait for it to finish before starting another.'
  : `Run at most ${n} subagents at a time in a chat; wait for one to finish before starting another.`);
const subagentModel = m => (m === 'inherit'
  ? "When a task doesn't name a model, start subagents on the main session's model."
  : `When a task doesn't name a model, start subagents with \`model: "${m}"\`.`);

function prefsBlock(prefs) {
  const p = prefsOf(prefs);
  const lines = [CLEAR_AFTER[p.clearAfter], p.maxSubagents && subagentLimit(p.maxSubagents), subagentModel(p.subagentModel)].filter(Boolean);
  return [
    MARKS.prefs.start,
    '## Preferences',
    'Set in Beast Code → Settings → How Claude works. Change them there; this block is rewritten when they change.',
    ...lines.map(l => `- ${l}`),
    MARKS.prefs.end,
  ].join('\n');
}

const rulesFor = settings => ({ ...rulesBlocks(), prefs: prefsBlock(settings && settings.prefs) });

function stateOf(text, rules, { start, end }) {
  const starts = occurrences(text, start);
  const ends = occurrences(text, end);
  if (!starts && !ends) return 'absent';
  const from = text.indexOf(start);
  const to = text.indexOf(end);
  if (starts !== 1 || ends !== 1 || to < from) return 'broken';
  return text.slice(from, to + end.length) === rules ? 'current' : 'outdated';
}

function withRules(text, rules, mark) {
  if (stateOf(text, rules, mark) === 'absent') return `${text}${!text ? '' : text.endsWith('\n') ? '\n' : '\n\n'}${rules}\n`;
  return text.slice(0, text.indexOf(mark.start)) + rules + text.slice(text.indexOf(mark.end) + mark.end.length);
}

function withoutRules(text, { start, end }) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const before = text.slice(0, text.indexOf(start)).replace(/(\r?\n)+$/, '');
  const after = text.slice(text.indexOf(end) + end.length).replace(/^(\r?\n)+/, '');
  const rest = [before, after].filter(Boolean).join(eol + eol);
  return rest && !rest.endsWith('\n') ? rest + eol : rest;
}

function readTarget(file) {
  try {
    const raw = fs.readFileSync(file);
    const text = raw.toString('utf8');
    return Buffer.from(text).equals(raw) ? { file, text } : { file, error: 'not UTF-8 text' };
  } catch (e) {
    return e.code === 'ENOENT' ? { file, text: '' } : { file, error: e.message };
  }
}

function parseSets(list) {
  if (!list) return SETS;
  const names = list.split(',');
  const unknown = names.filter(n => !SETS.includes(n));
  if (unknown.length) throw Object.assign(new Error(`unknown set ${unknown.join(', ')}`), { usage: true });
  return SETS.filter(s => names.includes(s));
}

function files(home, settings, log) {
  const dirs = accountDirs(home, settings).filter(d => fs.existsSync(d));
  const found = dirs.map(d => ({ login: accountOf(d, settings, { HOME: home }), ...readTarget(path.join(d, 'CLAUDE.md')) }))
    .filter(t => providerOf(t.login, settings) !== 'codex');
  for (const t of found) if (t.error) log(`skip ${t.file}: ${t.error}`);
  return found;
}

function targets(home, settings, blocks, sets, log) {
  return files(home, settings, log).filter(t => !t.error).flatMap(t => sets.map(set => ({ ...t, set, state: stateOf(t.text, blocks[set], MARKS[set]) })));
}

function warnBroken(t, log) {
  log(`left alone ${t.file}: the ${t.set} rules markers are missing or doubled, fix them by hand`);
}

function save(t, text, done, log) {
  try {
    writeFileAtomic(t.file, text);
    log(`${done} ${t.set} ${t.file}`);
    return true;
  } catch (e) {
    log(`warning: could not write ${t.file}: ${e.message}`);
    return false;
  }
}

const verb = t => (t.state === 'absent' ? 'added to' : 'updated in');

function fresh(t, blocks, log) {
  const now = readTarget(t.file);
  if (now.error) {
    log(`skip ${t.file}: ${now.error}`);
    return null;
  }
  return { ...now, login: t.login, set: t.set, state: stateOf(now.text, blocks[t.set], MARKS[t.set]) };
}

function apply(t, blocks, log) {
  if (t.state === 'broken') warnBroken(t, log);
  else if (t.state === 'current') log(`current ${t.set} ${t.file}`);
  else return save(t, withRules(t.text, blocks[t.set], MARKS[t.set]), verb(t), log);
  return false;
}

function each(items, blocks, log, change) {
  return items.map(item => {
    const t = fresh(item, blocks, log) || item;
    return { login: t.login, file: t.file, set: t.set, state: t.state, written: t !== item && change(t) };
  });
}

function status({ home, settings, blocks = rulesFor(settings), sets = SETS, log = () => {} }) {
  const found = files(home, settings, log).map(t => ({
    login: t.login,
    file: t.file,
    error: t.error || null,
    sets: t.error ? null : Object.fromEntries(sets.map(set => [set, stateOf(t.text, blocks[set], MARKS[set])])),
  }));
  for (const t of found) if (t.sets) for (const set of sets) log(`${t.sets[set]} ${set} ${t.file}`);
  return found;
}

function install({ home, settings, blocks = rulesFor(settings), sets = SETS, log = () => {} }) {
  return each(targets(home, settings, blocks, sets, log), blocks, log, t => apply(t, blocks, log));
}

function update({ home, settings, blocks = rulesFor(settings), sets = SETS, log = () => {} }) {
  return each(targets(home, settings, blocks, sets, log), blocks, log, t => t.state !== 'absent' && apply(t, blocks, log));
}

function remove({ home, settings, blocks = rulesFor(settings), sets = SETS, log = () => {} }) {
  return each(targets(home, settings, blocks, sets, log), blocks, log, t => {
    if (t.state === 'broken') warnBroken(t, log);
    else if (t.state !== 'absent') return save(t, withoutRules(t.text, MARKS[t.set]), 'removed from', log);
    return false;
  });
}

function linkTargets(home, settings) {
  const logins = loginsOf(settings, { HOME: home });
  return logins.filter(a => providerOf(a.id, settings) === 'codex').flatMap(a => {
    const twin = logins.find(l => path.basename(l.dir) === path.basename(a.dir).replace(/^\.codex-/, '.claude-'));
    const claudeDir = twin ? twin.dir : path.join(home, '.claude');
    return [
      { login: a.id, link: 'agents', file: path.join(a.dir, 'AGENTS.md'), want: path.join(claudeDir, 'CLAUDE.md') },
      { login: a.id, link: 'skills', file: path.join(a.dir, 'skills'), want: path.join(home, '.claude', 'skills') },
    ];
  });
}

function linkState({ file, want }) {
  try {
    if (!fs.lstatSync(file).isSymbolicLink()) return 'conflict';
    return path.resolve(path.dirname(file), fs.readlinkSync(file)) === want ? 'current' : 'outdated';
  } catch (e) {
    return e.code === 'ENOENT' ? 'absent' : 'conflict';
  }
}

function linkStatus({ home, settings, log = () => {} }) {
  const found = linkTargets(home, settings).map(t => ({ ...t, state: linkState(t) }));
  for (const t of found) log(`${t.state} ${t.link} ${t.file}`);
  return [...new Set(found.map(t => t.login))].map(login => {
    const own = found.filter(t => t.login === login);
    return { login, dir: path.dirname(own[0].file), links: Object.fromEntries(own.map(t => [t.link, t.state])) };
  });
}

function makeLink(t, state) {
  if (state === 'outdated') fs.unlinkSync(t.file);
  fs.symlinkSync(t.want, t.file);
}

function relink(t, change, log) {
  try {
    change();
    return true;
  } catch (e) {
    log(`warning: could not write ${t.file}: ${e.message}`);
    return false;
  }
}

function linkInstall({ home, settings, log = () => {} }) {
  return linkTargets(home, settings).map(t => {
    const state = linkState(t);
    if (state === 'conflict') log(`left alone ${t.file}: a real file or folder is there, move it away first`);
    if (state === 'current') log(`current ${t.link} ${t.file}`);
    const written = (state === 'absent' || state === 'outdated') && relink(t, () => makeLink(t, state), log);
    if (written) log(`${state === 'absent' ? 'linked' : 'relinked'} ${t.link} ${t.file}`);
    return { login: t.login, link: t.link, file: t.file, state, written };
  });
}

function linkRemove({ home, settings, log = () => {} }) {
  return linkTargets(home, settings).map(t => {
    const state = linkState(t);
    if (state === 'conflict' || state === 'outdated') log(`left alone ${t.file}: it is not the link Beast Code made`);
    const written = state === 'current' && relink(t, () => fs.unlinkSync(t.file), log);
    if (written) log(`unlinked ${t.link} ${t.file}`);
    return { login: t.login, link: t.link, file: t.file, state, written };
  });
}

async function askLinks({ home, settings, log, prompt }) {
  const pending = linkTargets(home, settings).map(t => ({ ...t, state: linkState(t) }));
  for (const t of pending) if (t.state === 'conflict') log(`left alone ${t.file}: a real file or folder is there, move it away first`);
  const open = pending.filter(t => t.state === 'absent' || t.state === 'outdated');
  if (!open.length) return;
  if (!prompt) {
    for (const t of open) log(`not linked ${t.file}: run node bin/agent-rules.js --link`);
    return;
  }
  for (const t of open) {
    const answer = await prompt(`Link ${t.file} to ${t.want} so Codex reads the same ${t.link === 'agents' ? 'rules' : 'skills'}? [y/N] `);
    if (!/^y(es)?$/i.test(answer.trim())) { log(`left alone ${t.link} ${t.file}`); continue; }
    const now = linkState(t);
    if ((now === 'absent' || now === 'outdated') && relink(t, () => makeLink(t, now), log)) log(`${now === 'absent' ? 'linked' : 'relinked'} ${t.link} ${t.file}`);
  }
}

async function ask({ home, settings, blocks, sets = SETS, log, prompt }) {
  const all = targets(home, settings, blocks, sets, log);
  for (const t of all) if (t.state === 'broken') warnBroken(t, log);
  const pending = all.filter(t => t.state === 'absent' || t.state === 'outdated');
  if (!pending.length) return;
  if (!prompt) {
    for (const t of pending) log(`not ${verb(t)} ${t.file} (${t.set}): see ${DOC}, or run node bin/agent-rules.js --install ${t.set}`);
    return;
  }
  for (const t of pending) {
    const answer = await prompt(`${t.state === 'absent' ? 'Add' : 'Update'} the ${t.set} agent rules (${DOC}) ${t.state === 'absent' ? 'to' : 'in'} ${t.file}? [y/N] `);
    if (!/^y(es)?$/i.test(answer.trim())) { log(`left alone ${t.set} ${t.file}`); continue; }
    const now = fresh(t, blocks, log);
    if (now) apply(now, blocks, log);
  }
}

function terminalPrompt() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on('SIGINT', () => { rl.close(); process.exit(130); });
  const closed = new Promise(resolve => rl.once('close', () => resolve('')));
  const prompt = question => Promise.race([closed, new Promise(resolve => rl.question(question, resolve))]);
  return { prompt, close: () => rl.close() };
}

module.exports = { rulesBlocks, rulesFor, prefsOf, prefsBlock, parseSets, stateOf, withRules, withoutRules, status, install, update, remove, ask, linkStatus, linkInstall, linkRemove, askLinks, MARKS, SETS, PREFS, PREF_CHOICES };

async function main() {
  const [flag, list] = process.argv.slice(2);
  const base = { home: process.env.HOME, settings: require('../lib/settings').get(), blocks: rulesBlocks(), log: m => console.log(m) };
  if (flag === '--print') return console.log(parseSets(list).map(s => base.blocks[s]).join('\n\n'));
  if (flag === '--status') return status(base);
  if (flag === '--install') return install({ ...base, sets: parseSets(list) });
  if (flag === '--remove') return remove({ ...base, sets: parseSets(list) });
  if (flag === '--link') return linkInstall(base);
  if (flag === '--unlink') return linkRemove(base);
  if (flag !== '--ask') throw Object.assign(new Error('unknown option'), { usage: true });
  const askAll = async o => { await ask(o); await askLinks(o); };
  if (!process.stdin.isTTY || !process.stdout.isTTY) return askAll(base);
  const terminal = terminalPrompt();
  try { return await askAll({ ...base, prompt: terminal.prompt }); } finally { terminal.close(); }
}

if (require.main === module) {
  main().catch(e => {
    console.error(e.usage ? `${e.message}\n${USAGE}` : `agent rules: ${e.message}`);
    process.exitCode = e.usage ? 2 : 1;
  });
}
