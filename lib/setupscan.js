'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { HOME, readJson, writeJson } = require('./util');
const { childEnv } = require('./windowstart');
const { chatPrompt } = require('./chatprompt');
const rules = require('../bin/agent-rules');

const TIMEOUT = 120e3;
const CLAUDE_MD_MAX = 60000;
const SKILL_MAX = 500;
const SKILLS_MAX = 40;
const MAX_ITEMS = 8;
const GROUPS = ['add', 'could', 'skip'];
const OPEN = ['absent', 'outdated'];
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary', 'items'],
  properties: {
    summary: { type: 'string' },
    items: { type: 'array', maxItems: MAX_ITEMS, items: { type: 'object', additionalProperties: false,
      required: ['group', 'title', 'why', 'action'],
      properties: {
        group: { enum: GROUPS },
        title: { type: 'string' }, why: { type: 'string' },
        action: { type: ['string', 'null'] } } } } },
};
const ARGS = ['-p', '--model', 'sonnet', '--tools', '', '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA)];
const SET_TITLES = { dashboard: 'Working with Beast Code', context: 'Context and tokens', code: 'Writing code', prefs: 'Preferences' };
const PREF_MEANINGS = {
  clearAfter: v => ({
    step: 'On a plan, Claude tells you to clear and continue after every finished task',
    phase: 'On a plan, Claude carries on through a phase and tells you to clear and continue when the phase is done',
    off: 'Claude never suggests clearing the context; you decide',
  })[v],
  maxSubagents: n => (n ? `A chat runs at most ${n} subagent${n === 1 ? '' : 's'} at a time` : 'No limit on how many subagents a chat runs at a time'),
  subagentModel: m => (m === 'inherit' ? "Subagents without a named model run on the main session's model" : `Subagents without a named model run on ${m}`),
  planAsk: v => (v === 'on' ? 'Before a large or unclear request, a chat asks on a card whether to make a plan first and who writes it' : 'Chats never ask whether to make a plan first'),
};
const INTRO = [
  'Beast Code is a dashboard that runs Claude Code chats. It was just installed or updated. Look at what is new and at what this user has set up today, and tell them in plain words what to turn on.',
  'Answer with a summary of one or two sentences and at most 8 items. Put each item in one group: add (worth turning on for this user), could (fine either way) or skip (not needed, for example because their own CLAUDE.md already covers it). Each item has a short title, one line of why, and the id of the action below that does it, or null when it is advice without a button.',
  'The prefs block is the only way clearAfter, maxSubagents and subagentModel reach the chats: where it is absent, adding it belongs in add. For another absent set, count together what every chat already gets from the dashboard, their own CLAUDE.md and their skills. It belongs in skip when these mostly cover it, and in add only when something this user would miss is left out; the why then names what is missing. Never suggest removing a rules set or turning a feature off.',
  'Use only action ids from the list. Nothing is changed by your answer: the user presses a button for each item they want.',
].join('\n\n');

const idle = () => ({ state: 'idle', at: null, version: null, error: null, summary: null, items: [] });

function ownText(text) {
  const cut = Object.values(rules.MARKS).reduce((t, { start, end }) => t.split(start).map((part, i) => {
    if (!i) return part;
    const at = part.indexOf(end);
    return at < 0 ? '' : part.slice(at + end.length);
  }).join('').split(end).join(''), text);
  return cut.replace(/\n{3,}/g, '\n\n').trim().slice(0, CLAUDE_MD_MAX);
}

function readOwn(home) {
  try { return ownText(fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8')); } catch { return ''; }
}

function readSkills(home) {
  const dir = path.join(home, '.claude', 'skills');
  const names = (() => { try { return fs.readdirSync(dir).sort(); } catch { return []; } })();
  return names.flatMap(name => {
    try {
      const front = fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
      const about = front && front[1].match(/^description:([\s\S]*?)(?=\r?\n[\w-]+:|$(?![\s\S]))/m);
      return [`- ${name}: ${about ? about[1].replace(/\s+/g, ' ').trim().slice(0, SKILL_MAX) : '(no description)'}`];
    } catch { return []; }
  }).slice(0, SKILLS_MAX);
}

function realFile(file) {
  try { return fs.realpathSync(file); } catch { return file; }
}

function loginLines(list) {
  const sets = r => (r.sets ? Object.entries(r.sets).map(([set, state]) => `${set} ${state}`).join(', ') : `cannot be read (${r.error})`);
  return list.map((r, i) => {
    const twin = list.slice(0, i).find(x => realFile(x.file) === realFile(r.file));
    return `- ${r.login}: ${twin ? `the same file as ${twin.login}` : sets(r)}`;
  });
}

function offered(status) {
  const ok = status.rules.filter(r => r.sets);
  const features = status.features.filter(f => !f.on).map(f => ({ id: `feature:${f.id}:on`, meaning: `Turn on ${f.label}` }));
  const sets = Object.keys(rules.MARKS).map(set => ({ set, logins: ok.filter(r => OPEN.includes(r.sets[set])).map(r => r.login) })).filter(s => s.logins.length)
    .map(({ set, logins }) => ({ id: `rules:${set}:install`, meaning: `Add or update the ${SET_TITLES[set]} rules in CLAUDE.md of ${logins.join(', ')}` }));
  const unlinked = (status.codex || []).filter(c => Object.values(c.links).some(s => OPEN.includes(s))).map(c => c.login);
  const link = unlinked.length ? [{ id: 'links:codex:install', meaning: `Link CLAUDE.md as AGENTS.md and the Claude skills into the Codex login ${unlinked.join(', ')}` }] : [];
  const prefs = Object.entries(rules.PREF_CHOICES).flatMap(([name, choices]) => choices.filter(v => v !== status.prefs[name])
    .map(v => ({ id: `pref:${name}:${v}`, meaning: PREF_MEANINGS[name](v) })));
  return [...features, ...sets, ...link, ...prefs];
}

function sinceSeen(news) {
  const sections = news.fresh ? news.sections.slice(0, 1) : news.sections.filter(s => s.isNew);
  if (!sections.length) return 'Nothing new since the version they last saw.';
  return sections.map(s => [`### ${s.version === s.upTo ? s.version : `${s.version} – ${s.upTo}`}`, ...s.items.map(i => `- ${i.md}`), s.upgrading].filter(Boolean).join('\n')).join('\n\n');
}

function promptOf({ news, status, own, skills = [], actions }) {
  return [
    INTRO,
    `## What's new\n\n${sinceSeen(news)}`,
    `## Features\n\n${status.features.map(f => `- ${f.label}: ${f.on ? 'on' : 'off'}`).join('\n')}`,
    `## Agent rules in CLAUDE.md, per login\n\n${loginLines(status.rules).join('\n') || '- none'}`,
    `## What every chat already gets from the dashboard, without any rules set\n\n${chatPrompt('', status.prefs.planAsk === 'on', undefined, status.mac)}`,
    ...(status.codex && status.codex.length ? [`## Codex logins, AGENTS.md and skills links\n\n${status.codex.map(c => `- ${c.login}: ${Object.entries(c.links).map(([k, v]) => `${k} ${v}`).join(', ')}`).join('\n')}`] : []),
    `## Preferences\n\n${Object.entries(status.prefs).map(([k, v]) => `- ${k}: ${v}`).join('\n')}`,
    `## Actions\n\n${actions.map(a => `- ${a.id}: ${a.meaning}`).join('\n') || '- none, everything is set'}`,
    `## Their skills\n\n${skills.join('\n') || '- none'}`,
    `## Their own CLAUDE.md (personal login, Beast Code rules cut out)\n\n${own || '(empty)'}`,
  ].join('\n\n');
}

function checked(answer, ids) {
  if (!answer || typeof answer !== 'object' || typeof answer.summary !== 'string' || !Array.isArray(answer.items)) return null;
  const fits = i => i && typeof i === 'object' && GROUPS.includes(i.group) && typeof i.title === 'string' && typeof i.why === 'string'
    && (i.action === null || ids.includes(i.action));
  return {
    summary: answer.summary.slice(0, 300),
    items: answer.items.filter(fits).slice(0, MAX_ITEMS).map(i => ({ group: i.group, title: i.title.slice(0, 80), why: i.why.slice(0, 200), action: i.action })),
  };
}

function verdict(code, out, err) {
  const j = (() => { try { return JSON.parse(out.trim().split('\n').pop()); } catch { return null; } })();
  if (code === 0 && j && j.is_error === false && j.structured_output) return { ok: true, answer: j.structured_output };
  const why = (j && (j.result || j.subtype)) || err.trim().split('\n').pop() || (code === 0 ? 'no structured answer' : `exited ${code}`);
  return { ok: false, error: String(why).slice(0, 200) };
}

function scanEnv(home) {
  const env = childEnv('personal');
  if (path.resolve(home) !== path.resolve(HOME)) env.CLAUDE_CONFIG_DIR = path.join(home, '.claude');
  return env;
}

function ask(prompt, { bin, home, timeout }) {
  return new Promise(resolve => {
    const st = { out: '', err: '', done: false, proc: null, cwd: null };
    const finish = r => {
      if (st.done) return; st.done = true; clearTimeout(timer);
      if (st.proc && st.proc.exitCode == null) { try { st.proc.kill('SIGTERM'); } catch {} setTimeout(() => { try { st.proc.kill('SIGKILL'); } catch {} }, 2000).unref(); }
      if (st.cwd) { try { fs.rmSync(st.cwd, { recursive: true, force: true }); } catch {} }
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, error: `no answer in ${Math.round(timeout / 1000)} s` }), timeout);
    try {
      st.cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-setup-scan-'));
      st.proc = spawn(bin, ARGS, { cwd: st.cwd, env: scanEnv(home), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { return finish({ ok: false, error: e.message }); }
    st.proc.on('error', e => finish({ ok: false, error: e.message }));
    st.proc.stdout.setEncoding('utf8'); st.proc.stdout.on('data', d => { st.out = (st.out + d).slice(-(1 << 20)); });
    st.proc.stderr.setEncoding('utf8'); st.proc.stderr.on('data', d => { st.err = (st.err + d).slice(-2000); });
    st.proc.on('close', code => finish(verdict(code, st.out, st.err)));
    st.proc.stdin.on('error', () => {});
    st.proc.stdin.end(prompt);
  });
}

function createScan(opts) {
  const o = { timeout: TIMEOUT, onChange: () => {}, ...opts };
  const data = { ...idle(), ...readJson(o.file, {}) };
  const set = patch => {
    Object.assign(data, patch);
    try { writeJson(o.file, data); } catch (e) { console.error('setup-scan save failed', e.message); }
    o.onChange(brief());
  };
  if (data.state === 'running') set({ state: 'failed', at: Date.now(), error: 'interrupted' });

  function status() { return { ...data }; }
  function brief() { return { state: data.state, at: data.at, version: data.version }; }

  function prepare() {
    try {
      const news = o.whatsNew(), now = o.status(), actions = offered(now);
      return { version: news.version, prompt: promptOf({ news, status: now, own: readOwn(o.home), skills: readSkills(o.home), actions }), ids: actions.map(a => a.id) };
    } catch (e) {
      return { version: null, error: String(e.message).slice(0, 200) };
    }
  }

  function start() {
    if (data.state === 'running') return { ok: false, error: 'a scan is already running' };
    const job = prepare();
    set({ ...idle(), state: job.error ? 'failed' : 'running', at: Date.now(), version: job.version, error: job.error || null });
    if (job.error) return { ok: true, done: Promise.resolve() };
    const done = ask(job.prompt, { bin: o.bin(), home: o.home, timeout: o.timeout }).then(r => {
      const result = r.ok && checked(r.answer, job.ids);
      if (result) set({ state: 'done', at: Date.now(), ...result });
      else set({ state: 'failed', at: Date.now(), error: r.ok ? 'the answer has the wrong shape' : r.error });
    });
    return { ok: true, done };
  }

  return { status, brief, start };
}

module.exports = { createScan, offered, promptOf, ownText, checked, SCHEMA, ARGS };
