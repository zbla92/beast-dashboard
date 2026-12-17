#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { accountDirs, writeFileAtomic } = require('./install-hooks');

const MARKS = {
  dashboard: { start: '<!-- beast-dash agent rules -->', end: '<!-- /beast-dash agent rules -->' },
  context: { start: '<!-- beast-dash context rules -->', end: '<!-- /beast-dash context rules -->' },
  code: { start: '<!-- beast-dash code rules -->', end: '<!-- /beast-dash code rules -->' },
};
const SETS = Object.keys(MARKS);
const ROOT = path.join(__dirname, '..');
const DOC = 'docs/guide/agent-rules.md';
const USAGE = 'usage: node bin/agent-rules.js --status | --install [sets] | --remove [sets] | --print [set] | --ask\nsets: dashboard, context, code (comma-separated)';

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

function targets(home, blocks, sets, log) {
  const dirs = accountDirs(home).filter(d => fs.existsSync(d));
  const found = dirs.map(d => readTarget(path.join(d, 'CLAUDE.md')));
  for (const t of found) if (t.error) log(`skip ${t.file}: ${t.error}`);
  return found.filter(t => !t.error).flatMap(t => sets.map(set => ({ ...t, set, state: stateOf(t.text, blocks[set], MARKS[set]) })));
}

function warnBroken(t, log) {
  log(`left alone ${t.file}: the ${t.set} rules markers are missing or doubled, fix them by hand`);
}

function save(t, text, done, log) {
  try {
    writeFileAtomic(t.file, text);
    log(`${done} ${t.set} ${t.file}`);
  } catch (e) {
    log(`warning: could not write ${t.file}: ${e.message}`);
  }
}

const verb = t => (t.state === 'absent' ? 'added to' : 'updated in');

function fresh(t, blocks, log) {
  const now = readTarget(t.file);
  if (now.error) {
    log(`skip ${t.file}: ${now.error}`);
    return null;
  }
  return { ...now, set: t.set, state: stateOf(now.text, blocks[t.set], MARKS[t.set]) };
}

function apply(t, blocks, log) {
  if (t.state === 'broken') warnBroken(t, log);
  else if (t.state === 'current') log(`current ${t.set} ${t.file}`);
  else save(t, withRules(t.text, blocks[t.set], MARKS[t.set]), verb(t), log);
}

function status({ home, blocks, sets = SETS, log }) {
  for (const t of targets(home, blocks, sets, log)) log(`${t.state} ${t.set} ${t.file}`);
}

function install({ home, blocks, sets = SETS, log }) {
  for (const item of targets(home, blocks, sets, log)) {
    const t = fresh(item, blocks, log);
    if (t) apply(t, blocks, log);
  }
}

function remove({ home, blocks, sets = SETS, log }) {
  for (const item of targets(home, blocks, sets, log)) {
    const t = fresh(item, blocks, log);
    if (!t) continue;
    if (t.state === 'broken') warnBroken(t, log);
    else if (t.state !== 'absent') save(t, withoutRules(t.text, MARKS[t.set]), 'removed from', log);
  }
}

async function ask({ home, blocks, sets = SETS, log, prompt }) {
  const all = targets(home, blocks, sets, log);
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

module.exports = { rulesBlocks, parseSets, stateOf, withRules, withoutRules, status, install, remove, ask, MARKS, SETS };

async function main() {
  const [flag, list] = process.argv.slice(2);
  const base = { home: process.env.HOME, blocks: rulesBlocks(), log: m => console.log(m) };
  if (flag === '--print') return console.log(parseSets(list).map(s => base.blocks[s]).join('\n\n'));
  if (flag === '--status') return status(base);
  if (flag === '--install') return install({ ...base, sets: parseSets(list) });
  if (flag === '--remove') return remove({ ...base, sets: parseSets(list) });
  if (flag !== '--ask') throw Object.assign(new Error('unknown option'), { usage: true });
  if (!process.stdin.isTTY || !process.stdout.isTTY) return ask(base);
  const terminal = terminalPrompt();
  try { return await ask({ ...base, prompt: terminal.prompt }); } finally { terminal.close(); }
}

if (require.main === module) {
  main().catch(e => {
    console.error(e.usage ? `${e.message}\n${USAGE}` : `agent rules: ${e.message}`);
    process.exitCode = e.usage ? 2 : 1;
  });
}
