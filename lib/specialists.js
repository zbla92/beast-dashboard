'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { API_PROVIDERS, isApi, shutImport } = require('./providers');
const accounts = require('./accounts');
const settings = require('./settings');
const { STATE } = require('./util');
const { storeFile } = require('./keptsecrets');

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const STAMP_SEGMENT = /(^|-)\d{6}-\d{4}(-|$)/;
const RESERVED_NAMES = new Set(['run']);
const PROVIDERS = ['claude', ...Object.keys(API_PROVIDERS)];
const LATER_PROVIDERS = ['api', 'codex', 'grok'];
const MODEL = /^(opus|sonnet|haiku|fable)(\[1m\])?$|^claude-[a-z0-9][a-z0-9.-]{0,62}(\[1m\])?$/;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const accountIds = () => [...new Set([...accounts.ids(settings.get()), 'company'])].filter(a => a !== 'personal');
const accountList = () => ['personal', ...accountIds()].filter(a => accounts.providerOf(a, settings.get()) !== 'codex');
const MODES = ['run', 'thread'];
const PERMISSION_MODES = ['bypassPermissions', 'acceptEdits', 'auto', 'manual', 'dontAsk', 'plan'];
const PINNED = { model: 'sonnet', effort: 'high' };
const RUN_KINDS = ['call', 'teach'];
const COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const CONTROL = /[\x00-\x1f\x7f]/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TMUX = /^[A-Za-z0-9_.-]+$/;
const runIdPattern = () => new RegExp(`^claude-spec-([a-z0-9][a-z0-9-]{0,31}?)(?:-(\\d{6}-\\d{4})(?:-([2-9]|[1-9]\\d))?)?(-(?:${accountIds().join('|')}))?(?:_([1-9]\\d{0,8}))?$`);
const RUN_STATES = ['starting', 'working', 'waiting', 'done', 'error', 'stopped'];
const FINAL_STATES = ['done', 'error', 'stopped'];

const LIMITS = { model: 128, title: 60, description: 300, icon: 16, instructionsBytes: 256 * 1024, metaBytes: 64 * 1024, task: 100000, text: 200 * 1024, error: 2000, clip: 200, runFileBytes: 1024 * 1024 };
const META_FILE = 'specialist.json';
const INSTRUCTIONS_FILE = 'CLAUDE.md';
const DASH_DIR = '.bd';
const ARCHIVE_DIR = '_archive';
const EDITABLE = ['title', 'description', 'icon', 'color', 'provider', 'model', 'effort', 'account', 'mode', 'permissionMode', 'use', 'retired'];
const META_KEYS = ['name', ...EDITABLE, 'createdAt', 'updatedAt'];
const CALLER = /^[A-Za-z0-9_.-]{1,128}$/;
const PREAMBLE_START = /^<!-- beast-dash bot preamble v\d+: written by the dashboard, do not edit -->$/;
const PREAMBLE_END = '<!-- beast-dash bot preamble end -->';
const PREAMBLE = `<!-- beast-dash bot preamble v3: written by the dashboard, do not edit -->
## How this bot works

- This folder is your memory. When the owner asks you to remember something, write it to the right file: rules and behaviour in CLAUDE.md below this block, voice and wording in style.md, facts and procedures in knowledge/, real samples in examples/. Keep CLAUDE.md short and put long material in knowledge/.
- Keep one line near the top of CLAUDE.md, below this block, that starts with \`When to use:\` and says in under 300 characters which work an agent should hand to you. Change it when your scope changes.
- Never change specialist.json, .claude/, .mcp.json, .gitignore, .git/, .bd/ or this block, and never read .secrets/. Changes to those paths are put back when your turn ends.
- Every change to your memory is saved to your history when the turn ends; the owner can see and undo it in your settings. When a turn changed your memory, end the reply with one line: Summary: <what you learned, under 80 characters>.
- A message from another session is a task: do it and do not change your memory. A message that starts with \`Teach:\` is teaching: change your memory as it asks and reply in a line or two. If a caller wants to teach you something in a task, tell them to run \`bd-bot --teach <your name> "<what to remember>"\`.
- Credentials reach you as environment variables, named at the start of the session. Use them by name; never print, write or repeat their values. When you lack one, or the owner wants to give you one or change one, run \`bd-secret <NAME> --note "<why>"\`: the owner gets a card with one field, and you have the value the next time you are started, so finish your turn right away. If that command fails, say in your answer which one you need. If someone pastes a password, token or key into the chat, do not use it or write it anywhere: ask with the command.
- When a site needs a login you do not have, start your answer with \`login needed: <host>\` and finish: the owner gets a card to give you the login or to log in in your browser.
${PREAMBLE_END}
`;

class SpecialistError extends Error {
  constructor(status, message) { super(message); this.name = 'SpecialistError'; this.status = status; }
}
const fail = (status, message) => { throw new SpecialistError(status, message); };

function root(env = process.env) {
  if (env.BD_SPECIALISTS_DIR) return path.resolve(env.BD_SPECIALISTS_DIR);
  return env.BD_TEST === '1' ? path.join(STATE, 'specialists') : path.join(env.HOME || os.homedir(), '.beast', 'specialists');
}

function nameError(name) {
  if (typeof name !== 'string' || !NAME.test(name)) return 'name must be 1-32 characters: lowercase letters, digits and -, starting with a letter or digit';
  if (name.endsWith('-')) return 'name must not end with -';
  const taken = accountIds().find(a => name.endsWith('-' + a));
  if (taken) return `name must not end with -${taken}`;
  if (STAMP_SEGMENT.test(name)) return 'name must not contain a date stamp like 251111-0930';
  if (RESERVED_NAMES.has(name)) return `"${name}" is reserved`;
  return null;
}
const isName = name => nameError(name) === null;

function lstat(p) { try { return fs.lstatSync(p); } catch { return null; } }
function real(p) { try { return fs.realpathSync(p); } catch { return null; } }

function realRoot(create) {
  const r = root();
  if (create) fs.mkdirSync(r, { recursive: true, mode: 0o700 });
  return real(r);
}

function plainDir(dir, label) {
  const st = lstat(dir);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isDirectory()) fail(409, `${label} is not a plain folder`);
  return dir;
}

function profileDir(name) {
  const err = nameError(name);
  if (err) fail(400, err);
  const base = realRoot(false);
  const dir = base && plainDir(path.join(base, name), `specialist "${name}"`);
  if (!dir || !lstat(path.join(dir, META_FILE))) fail(404, `no specialist "${name}"`);
  return dir;
}

function readFileIn(dir, file, max) {
  const p = path.join(dir, file);
  const st = lstat(p);
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) fail(409, `${file} is not a plain file`);
  if (st.size > max) fail(413, `${file} is larger than ${max} bytes`);
  return fs.readFileSync(p, 'utf8');
}

function writeAtomic(file, text) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function oneLine(value, key, min, max) {
  if (typeof value !== 'string') fail(400, `${key} must be a string`);
  const v = value.trim();
  if (CONTROL.test(v)) fail(400, `${key} must be one line without control characters`);
  if (v.length < min || v.length > max) fail(400, min ? `${key} must be ${min}-${max} characters` : `${key} must be at most ${max} characters`);
  return v;
}
const oneOf = (value, key, list) => list.includes(value) ? value : fail(400, `${key} must be one of ${list.join(', ')}`);

const CHECK = {
  title: v => oneLine(v, 'title', 1, LIMITS.title),
  description: v => oneLine(v, 'description', 0, LIMITS.description),
  icon: v => oneLine(v, 'icon', 1, LIMITS.icon),
  color: v => v === null ? null : typeof v === 'string' && COLOR.test(v) ? v.toLowerCase() : fail(400, 'color must be null, #rgb or #rrggbb'),
  provider: v => LATER_PROVIDERS.includes(v) ? fail(400, `provider "${v}" is not available yet`) : oneOf(v, 'provider', PROVIDERS),
  model: v => v === null || v === 'default' ? null : typeof v === 'string' ? v : fail(400, 'model must be a string or null'),
  effort: v => v === null ? null : oneOf(v, 'effort', EFFORTS),
  account: v => oneOf(v, 'account', accountList()),
  mode: v => oneOf(v, 'mode', MODES),
  permissionMode: v => oneOf(v, 'permissionMode', PERMISSION_MODES),
  use: v => v === 'agent' ? v : fail(400, 'use must be agent: a bot is always called as its own agent'),
  retired: v => v === null || v === 'subagent' ? v : fail(400, 'retired must be null or subagent'),
};

function modelFor(provider, v) {
  if (!isApi(provider)) return v === null || MODEL.test(v) ? v : fail(400, 'model must be null, default, opus, sonnet, haiku, fable (optionally with [1m]) or a claude-… model id');
  if (v === null) fail(400, `model is required for ${provider}: a model id like ${API_PROVIDERS[provider].example}`);
  return oneLine(v, 'model', 1, LIMITS.model);
}

function defaults(name) {
  return { title: name, description: '', icon: 'auto', color: null, provider: 'claude', model: null, effort: null, account: 'personal', mode: 'run', permissionMode: 'bypassPermissions', use: 'agent', retired: null };
}

function normalize(raw, name) {
  const meta = { name, ...defaults(name) };
  for (const key of EDITABLE) if (key !== 'use' && raw[key] !== undefined) meta[key] = CHECK[key](raw[key]);
  meta.model = modelFor(meta.provider, meta.model);
  if (!isApi(meta.provider)) Object.assign(meta, { model: meta.model || PINNED.model, effort: meta.effort || PINNED.effort });
  meta.createdAt = typeof raw.createdAt === 'string' && ISO.test(raw.createdAt) ? raw.createdAt : null;
  meta.updatedAt = typeof raw.updatedAt === 'string' && ISO.test(raw.updatedAt) ? raw.updatedAt : null;
  return meta;
}

function extraKeys(raw) {
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !META_KEYS.includes(k)));
}

function serialize(meta, extra) {
  return JSON.stringify({ ...extra, ...Object.fromEntries(META_KEYS.map(k => [k, meta[k]])) }, null, 2) + '\n';
}

function readRaw(dir) {
  const text = readFileIn(dir, META_FILE, LIMITS.metaBytes);
  if (text === null) fail(404, `${META_FILE} is missing`);
  const raw = (() => { try { return JSON.parse(text); } catch { return null; } })();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(409, `${META_FILE} is not a JSON object`);
  return raw;
}

function readMeta(dir, name) {
  const raw = readRaw(dir);
  try { return normalize(raw, name); } catch (e) {
    if (e instanceof SpecialistError) fail(409, `${META_FILE} is invalid: ${e.message}`);
    throw e;
  }
}

function listNames(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name).sort(); } catch { return []; }
}

function filesOf(dir) {
  const isFile = f => { const st = lstat(path.join(dir, f)); return !!st && st.isFile(); };
  const skills = listNames(path.join(dir, '.claude', 'skills'));
  const agents = (() => { try { return fs.readdirSync(path.join(dir, '.claude', 'agents')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).sort(); } catch { return []; } })();
  return { instructions: isFile(INSTRUCTIONS_FILE), settings: isFile(path.join('.claude', 'settings.json')), mcp: isFile('.mcp.json'), skills, agents };
}

function get(name) {
  const dir = profileDir(name);
  const meta = readMeta(dir, name);
  return { ...meta, dir, files: filesOf(dir) };
}

function list() {
  const base = realRoot(false);
  if (!base) return [];
  const out = [];
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isName(entry.name) || !lstat(path.join(base, entry.name, META_FILE))) continue;
    try { out.push(get(entry.name)); } catch (e) {
      if (!(e instanceof SpecialistError)) throw e;
      out.push({ name: entry.name, dir: path.join(base, entry.name), error: e.message });
    }
  }
  return out.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

function checkInstructions(text) {
  if (typeof text !== 'string') fail(400, 'instructions must be a string');
  if (Buffer.byteLength(text, 'utf8') > LIMITS.instructionsBytes) fail(413, `instructions are larger than ${LIMITS.instructionsBytes} bytes`);
  const shut = shutImport(text);
  if (shut) fail(400, `instructions must not import from .secrets, .bd or .git: ${shut.slice(0, 200)}`);
  return text;
}

function placePreamble(text) {
  const lines = String(text).split('\n');
  const bare = l => l.replace(/\r$/, '');
  const start = lines.findIndex(l => PREAMBLE_START.test(bare(l)));
  const end = start < 0 ? -1 : lines.findIndex((l, i) => i > start && bare(l) === PREAMBLE_END);
  const rest = start < 0 ? lines.filter(l => bare(l) !== PREAMBLE_END) : end < 0 ? lines.filter((_, i) => i !== start) : [...lines.slice(0, start), ...lines.slice(end + 1)];
  const at = start >= 0 && end >= 0 ? start : 0;
  const tail = rest.slice(at);
  const after = tail.length > 1 && bare(tail[0]) === '' ? tail.slice(1) : tail;
  return [...rest.slice(0, at).map(l => l + '\n'), PREAMBLE, '\n', after.join('\n')].join('');
}

function checkKeys(obj, allowed, what) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) fail(400, `${what} must be a JSON object`);
  for (const k of Object.keys(obj)) {
    if (allowed.includes(k)) continue;
    fail(400, META_KEYS.includes(k) ? `${k} cannot be changed` : `unknown field "${k}"`);
  }
}

const nowIso = () => new Date().toISOString();

const WRITER_INSTRUCTIONS = `# Writer

You draft messages the owner sends under their own name: replies, emails, chat messages, short posts.

## How you work

- The task is the whole brief: who the message is for, what it must say, and the message being answered, if any. Files listed with the task are context: read them.
- Write in the owner's voice, as the style guide below describes and the files in \`examples/\` show. Before drafting, look through \`examples/\` and follow the ones closest to this task (same kind of message, audience and language).
- Write in the language of the message being answered, or the one the task asks for.
- Never ask questions back. If something is missing, make the most reasonable choice and leave a short placeholder in [brackets] where the owner has to fill something in.
- Never invent facts, promises, dates, prices or names that are not in the task, the style guide or the examples.

## What you return

Only the message text, ready to paste: no preface, no explanation, no quotes around it and no alternatives unless the task asks for them. For an email, the first line is \`Subject: …\`.

## Style guide

@style.md

## Examples

\`examples/\` holds messages the owner really sent, one per file, named \`<kind>-<short-topic>.md\`. A file may start with the request and the first draft above a \`---\` line; the text below it is what was sent. Newer and closer matches win over older ones.
`;

const WRITER_STYLE = `# Style guide

How the owner writes. The writer follows this on every draft; keep it short and concrete.

## Voice

- Tone:
- Length:
- Greeting and sign-off:

## Always

## Never

## Per audience
`;

const TEMPLATES = {
  blank: {
    title: 'Blank',
    description: 'An empty profile: you write its instructions.',
    meta: {},
    instructions: meta => `# ${meta.title}\n\n${meta.description || 'What this specialist does, what it gets with a task and what it returns.'}\n`,
    files: {},
    dirs: [],
  },
  writer: {
    title: 'Writer',
    description: "Drafts messages in the owner's voice from a style guide and examples; returns only the message.",
    meta: { icon: 'write', description: "Drafts messages in the owner's voice; returns only the message text.", permissionMode: 'dontAsk' },
    instructions: () => WRITER_INSTRUCTIONS,
    files: { 'style.md': WRITER_STYLE },
    dirs: ['examples'],
  },
};

function templates() {
  return Object.entries(TEMPLATES).map(([id, t]) => ({ id, title: t.title, description: t.description, meta: { ...t.meta } }));
}

function create(input, template = 'blank') {
  checkKeys(input, ['name', 'instructions', ...EDITABLE], 'specialist');
  const err = nameError(input.name);
  if (err) fail(400, err);
  const tpl = Object.hasOwn(TEMPLATES, template) ? TEMPLATES[template] : fail(400, `template must be one of ${Object.keys(TEMPLATES).join(', ')}`);
  const name = input.name;
  const fields = Object.fromEntries(EDITABLE.filter(k => input[k] !== undefined).map(k => [k, input[k]]));
  if (fields.use !== undefined) CHECK.use(fields.use);
  const at = nowIso();
  const meta = { ...normalize({ ...tpl.meta, ...fields }, name), createdAt: at, updatedAt: at };
  const given = checkInstructions(input.instructions !== undefined ? input.instructions : tpl.instructions(meta));
  const instructions = isApi(meta.provider) ? given : placePreamble(given);
  if (Buffer.byteLength(instructions, 'utf8') > LIMITS.instructionsBytes) fail(413, `instructions are larger than ${LIMITS.instructionsBytes} bytes`);
  const base = realRoot(true);
  const dir = path.join(base, name);
  if (lstat(dir)) fail(409, `"${name}" already exists`);
  const stage = fs.mkdtempSync(path.join(base, `.new-${name}-`));
  try {
    for (const d of tpl.dirs) fs.mkdirSync(path.join(stage, d), { recursive: true });
    for (const [file, text] of Object.entries(tpl.files)) { fs.mkdirSync(path.dirname(path.join(stage, file)), { recursive: true }); writeAtomic(path.join(stage, file), text); }
    writeAtomic(path.join(stage, INSTRUCTIONS_FILE), instructions);
    writeAtomic(path.join(stage, META_FILE), serialize(meta, {}));
    if (lstat(dir)) fail(409, `"${name}" already exists`);
    fs.renameSync(stage, dir);
  } catch (e) {
    fs.rmSync(stage, { recursive: true, force: true });
    if (e.code === 'ENOTEMPTY' || e.code === 'EEXIST') fail(409, `"${name}" already exists`);
    throw e;
  }
  return get(name);
}

function update(name, patch) {
  checkKeys(patch, ['instructions', 'ifUpdatedAt', ...EDITABLE], 'patch');
  const dir = profileDir(name);
  const raw = readRaw(dir);
  if (patch.ifUpdatedAt !== undefined && patch.ifUpdatedAt !== raw.updatedAt) fail(409, 'the profile changed since it was loaded; reload it');
  const fields = Object.fromEntries(EDITABLE.filter(k => patch[k] !== undefined).map(k => [k, patch[k]]));
  for (const [k, v] of Object.entries(fields)) CHECK[k](v);
  const provider = fields.provider !== undefined ? fields.provider : raw.provider === undefined ? 'claude' : raw.provider;
  if (PROVIDERS.includes(provider) && (fields.provider !== undefined || fields.model !== undefined)) modelFor(provider, CHECK.model(fields.model !== undefined ? fields.model : raw.model === undefined ? null : raw.model));
  const meta = (() => {
    try { return normalize({ ...raw, ...fields }, name); } catch (e) {
      if (e instanceof SpecialistError) fail(409, `${META_FILE} is invalid: ${e.message}`);
      throw e;
    }
  })();
  if (patch.instructions !== undefined) {
    const text = checkInstructions(patch.instructions);
    const st = lstat(path.join(dir, INSTRUCTIONS_FILE));
    if (st && (st.isSymbolicLink() || !st.isFile())) fail(409, `${INSTRUCTIONS_FILE} is not a plain file`);
    writeAtomic(path.join(dir, INSTRUCTIONS_FILE), text);
  }
  writeAtomic(path.join(dir, META_FILE), serialize({ ...meta, createdAt: meta.createdAt || nowIso(), updatedAt: nowIso() }, extraKeys(raw)));
  return get(name);
}

function readInstructions(name) {
  const text = readFileIn(profileDir(name), INSTRUCTIONS_FILE, LIMITS.instructionsBytes);
  return text === null ? '' : text;
}

function stampOf(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

function archive(name, date = new Date()) {
  const dir = profileDir(name);
  const archiveRoot = path.join(path.dirname(dir), ARCHIVE_DIR);
  fs.mkdirSync(archiveRoot, { recursive: true, mode: 0o700 });
  plainDir(archiveRoot, ARCHIVE_DIR);
  const base = `${name}-${stampOf(date)}`;
  const folder = [base, ...Array.from({ length: 98 }, (_, i) => `${base}-${i + 2}`)].find(f => !lstat(path.join(archiveRoot, f)));
  if (!folder) fail(409, 'no free archive folder name');
  fs.renameSync(dir, path.join(archiveRoot, folder));
  return { name, archivedAs: `${ARCHIVE_DIR}/${folder}`, dir: path.join(archiveRoot, folder) };
}

function accountSuffix(account) { return account === 'personal' || !accountIds().includes(account) ? '' : '-' + account; }

function runName(name, account, date = new Date(), n = 1) {
  const err = nameError(name);
  if (err) fail(400, err);
  if (!Number.isInteger(n) || n < 1 || n > 99) fail(400, 'run number must be 1-99');
  const p = v => String(v).padStart(2, '0');
  const stamp = `${String(date.getFullYear()).slice(2)}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
  return `claude-spec-${name}-${stamp}${n > 1 ? '-' + n : ''}${accountSuffix(account)}`;
}

function threadName(name, account) {
  const err = nameError(name);
  if (err) fail(400, err);
  return `claude-spec-${name}${accountSuffix(account)}`;
}

function threadRunId(name, account, seq) {
  if (!Number.isInteger(seq) || seq < 1 || seq > 999999999) fail(400, 'thread turn must be a positive integer');
  return `${threadName(name, account)}_${seq}`;
}

function parseRunId(runId) {
  const m = typeof runId === 'string' ? runIdPattern().exec(runId) : null;
  if (!m || !isName(m[1]) || !m[2] === !m[5]) return null;
  return { name: m[1], mode: m[2] ? 'run' : 'thread', account: m[4] ? m[4].slice(1) : 'personal', tmux: m[5] ? runId.slice(0, runId.lastIndexOf('_')) : runId };
}

function threadOfTmux(tmux) {
  const t = typeof tmux === 'string' && !parseRunId(tmux) ? new RegExp(`^claude-spec-([a-z0-9][a-z0-9-]{0,31}?)(-(?:${accountIds().join('|')}))?$`).exec(tmux) : null;
  return t && isName(t[1]) ? t[1] : null;
}

function botOfThread(tmux) {
  const name = threadOfTmux(tmux);
  if (!name) return null;
  try { return getThread(name)?.tmux === tmux ? name : null; } catch { return null; }
}

function inBotRoot(dir) {
  if (typeof dir !== 'string' || !dir) return false;
  const abs = path.resolve(dir);
  const bases = [root(), realRoot(false)].filter(Boolean);
  return [abs, real(abs)].filter(Boolean).some(p => bases.some(b => p === b || p.startsWith(b + path.sep)));
}

function specialistOfTmux(tmux) {
  if (typeof tmux !== 'string') return null;
  const run = parseRunId(tmux);
  if (run && run.mode === 'run') return run.name;
  return threadOfTmux(tmux);
}

function dashDir(dir, create) {
  const d = path.join(dir, DASH_DIR), runs = path.join(d, 'runs');
  for (const [p, label] of [[d, DASH_DIR], [runs, `${DASH_DIR}/runs`]]) {
    if (plainDir(p, label)) continue;
    if (!create) return null;
    fs.mkdirSync(p, { mode: 0o700 });
  }
  return d;
}

const SAFE_PATH = /^\/[A-Za-z0-9._@+/-]+$/;
const SETTINGS_FILES = { chat: 'settings.json', call: 'call-settings.json' };
const CALL_ENV = { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' };

function checkBotPath(dir) {
  if (typeof dir !== 'string' || !SAFE_PATH.test(dir)) fail(409, "the bot folder path has characters the permission rules can't hold");
}

function denyRules(dir, call) {
  checkBotPath(dir);
  const on = (tools, paths) => tools.flatMap(t => paths.map(rel => `${t}(/${dir}/${rel})`));
  const edits = ['Edit', 'Write', 'NotebookEdit'], all = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'NotebookEdit'];
  return [
    ...on(all, ['.secrets', '.secrets/**']),
    ...all.map(t => `${t}(/${storeFile()})`),
    ...on(edits, ['specialist.json', 'CLAUDE.local.md', '.claude/**', '.mcp.json', '.gitignore', '.git/**', '.bd/**']),
    ...(call ? on(edits, ['CLAUDE.md', 'style.md', 'knowledge/**', 'examples/**']) : []),
  ];
}

function botSettings(p, kind) {
  if (!Object.hasOwn(SETTINGS_FILES, kind)) fail(500, 'unknown settings kind');
  const texts = Object.entries(SETTINGS_FILES).map(([k, file]) => [file, JSON.stringify({ permissions: { allow: ['Bash(bd-secret *)'], deny: denyRules(p.dir, k === 'call') }, ...(k === 'call' ? { env: CALL_ENV } : {}) }, null, 2) + '\n']);
  const d = dashDir(p.dir, true);
  for (const [file, text] of texts) writeAtomic(path.join(d, file), text);
  return path.join(d, SETTINGS_FILES[kind]);
}

const clip = (s, n) => typeof s === 'string' && s.length > n ? s.slice(0, n) : s;
const optString = (v, key, max) => v === null || v === undefined ? null : typeof v === 'string' ? clip(v, max) : fail(400, `${key} must be a string or null`);
const optTime = (v, key) => v === null || v === undefined ? null : Number.isFinite(v) && v > 0 ? Math.round(v) : fail(400, `${key} must be a time in ms or null`);

function dirList(dirs) {
  const ok = Array.isArray(dirs) && dirs.length <= 100 && dirs.every(d => typeof d === 'string' && path.isAbsolute(d) && d.length <= 4096 && !/[\r\n]/.test(d));
  return ok ? dirs : null;
}

function checkRun(rec) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) fail(400, 'run must be a JSON object');
  const id = parseRunId(rec.runId);
  if (!id) fail(400, 'bad runId');
  if (rec.specialist !== id.name) fail(400, 'specialist does not match the runId');
  if (rec.mode !== undefined && rec.mode !== id.mode) fail(400, 'mode does not match the runId');
  if (rec.account !== undefined && rec.account !== id.account) fail(400, 'account does not match the runId');
  if (rec.tmux !== undefined && rec.tmux !== id.tmux) fail(400, 'tmux does not match the runId');
  if (rec.sessionId != null && !UUID.test(rec.sessionId)) fail(400, 'sessionId must be a UUID or null');
  if (!TMUX.test(id.tmux)) fail(400, 'bad tmux name');
  const task = rec.task === undefined ? '' : typeof rec.task === 'string' ? rec.task : fail(400, 'task must be a string');
  if (task.length > LIMITS.task) fail(400, `task is longer than ${LIMITS.task} characters`);
  const text = optString(rec.text, 'text', LIMITS.text);
  return {
    runId: rec.runId,
    specialist: id.name,
    mode: id.mode,
    kind: rec.kind === undefined ? 'call' : oneOf(rec.kind, 'kind', RUN_KINDS),
    tmux: id.tmux,
    account: id.account,
    model: optString(rec.model, 'model', LIMITS.model),
    effort: rec.effort === undefined || rec.effort === null ? null : oneOf(rec.effort, 'effort', EFFORTS),
    caller: rec.caller === undefined || rec.caller === null ? null : typeof rec.caller === 'string' && CALLER.test(rec.caller) ? rec.caller : fail(400, 'caller must be a tmux session name of at most 128 characters'),
    callerCwd: rec.callerCwd === undefined || rec.callerCwd === null ? null : dirList([rec.callerCwd]) ? rec.callerCwd : fail(400, 'callerCwd must be an absolute path or null'),
    verified: rec.verified === true,
    sessionId: rec.sessionId || null,
    cwd: optString(rec.cwd, 'cwd', 4096),
    transcriptPath: optString(rec.transcriptPath, 'transcriptPath', 4096),
    state: oneOf(rec.state, 'state', RUN_STATES),
    task,
    text,
    truncated: typeof rec.text === 'string' && rec.text.length > LIMITS.text ? true : rec.truncated === true && text !== null,
    error: optString(rec.error, 'error', LIMITS.error),
    startedAt: optTime(rec.startedAt, 'startedAt') || Date.now(),
    endedAt: optTime(rec.endedAt, 'endedAt'),
    deadline: optTime(rec.deadline, 'deadline'),
    waitingSince: optTime(rec.waitingSince, 'waitingSince'),
    turns: rec.turns === undefined ? 1 : Number.isInteger(rec.turns) && rec.turns >= 1 ? rec.turns : fail(400, 'turns must be a positive integer'),
    retries: rec.retries === undefined ? 0 : Number.isInteger(rec.retries) && rec.retries >= 0 ? rec.retries : fail(400, 'retries must be a whole number'),
    addDirs: dirList(rec.addDirs),
    ...(rec.msgId ? { msgId: optString(rec.msgId, 'msgId', 80) } : {}),
  };
}

function runFile(dir, runId) { return path.join(dir, DASH_DIR, 'runs', runId + '.json'); }

function saveRun(rec) {
  const run = checkRun(rec);
  const dir = profileDir(run.specialist);
  dashDir(dir, true);
  writeAtomic(runFile(dir, run.runId), JSON.stringify(run, null, 2) + '\n');
  return run;
}

function readRunFile(file) {
  const st = lstat(file);
  if (!st || !st.isFile() || st.size > LIMITS.runFileBytes) return null;
  try { return checkRun(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return null; }
}

function getRun(runId) {
  const id = parseRunId(runId);
  if (!id) return null;
  const dir = (() => { try { return profileDir(id.name); } catch { return null; } })();
  if (!dir || !dashDir(dir, false)) return null;
  const run = readRunFile(runFile(dir, runId));
  return run && run.runId === runId ? run : null;
}

function patchRun(runId, patch) {
  const run = getRun(runId);
  if (!run) fail(404, `no run "${runId}"`);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) fail(400, 'patch must be a JSON object');
  return saveRun({ ...run, ...patch, runId: run.runId, specialist: run.specialist });
}

function summary(run) {
  const { text, addDirs, msgId, ...rest } = run;
  return { ...rest, task: clip(run.task, LIMITS.clip), preview: text === null ? null : clip(text, LIMITS.clip) };
}

const runCache = new Map();

function cachedSummary(file, name) {
  const st = lstat(file);
  if (!st || !st.isFile()) { runCache.delete(file); return null; }
  const key = `${st.ino}:${st.size}:${st.mtimeMs}`;
  const hit = runCache.get(file);
  if (hit && hit.key === key) return hit.run;
  const r = readRunFile(file);
  const run = r && r.specialist === name && path.basename(file) === r.runId + '.json' ? summary(r) : null;
  runCache.set(file, { key, run });
  return run;
}

function listRuns(name, { limit = 50 } = {}) {
  const dir = profileDir(name);
  if (!dashDir(dir, false)) return [];
  const runsDir = path.join(dir, DASH_DIR, 'runs');
  const files = (() => { try { return fs.readdirSync(runsDir).filter(f => f.endsWith('.json')); } catch { return []; } })();
  const seen = new Set(files.map(f => path.join(runsDir, f)));
  for (const f of runCache.keys()) if (path.dirname(f) === runsDir && !seen.has(f)) runCache.delete(f);
  const runs = [...seen].map(f => cachedSummary(f, name)).filter(Boolean);
  const max = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 50;
  return runs.sort((a, b) => b.startedAt - a.startedAt || (a.runId < b.runId ? 1 : -1)).slice(0, max);
}

function getThread(name) {
  const dir = profileDir(name);
  if (!dashDir(dir, false)) return null;
  const text = readFileIn(path.join(dir, DASH_DIR), 'thread.json', LIMITS.metaBytes);
  if (text === null) return null;
  try { return checkThread(name, JSON.parse(text)); } catch { return null; }
}

function checkThread(name, rec) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) fail(400, 'thread must be a JSON object');
  const account = oneOf(rec.account, 'account', accountList());
  if (rec.sessionId != null && !UUID.test(rec.sessionId)) fail(400, 'sessionId must be a UUID or null');
  return {
    specialist: name,
    tmux: threadName(name, account),
    account,
    sessionId: rec.sessionId || null,
    cwd: optString(rec.cwd, 'cwd', 4096),
    transcriptPath: optString(rec.transcriptPath, 'transcriptPath', 4096),
    seq: Number.isInteger(rec.seq) && rec.seq >= 0 ? rec.seq : fail(400, 'seq must be a non-negative integer'),
    startedAt: optTime(rec.startedAt, 'startedAt') || Date.now(),
  };
}

function setThread(name, rec) {
  const dir = profileDir(name);
  const thread = checkThread(name, rec);
  writeAtomic(path.join(dashDir(dir, true), 'thread.json'), JSON.stringify(thread, null, 2) + '\n');
  return thread;
}

function touch(name) {
  const dir = profileDir(name);
  const raw = readRaw(dir);
  const meta = normalize(raw, name);
  writeAtomic(path.join(dir, META_FILE), serialize({ ...meta, createdAt: meta.createdAt || nowIso(), updatedAt: nowIso() }, extraKeys(raw)));
}

const isFinal = state => FINAL_STATES.includes(state);
const BOT_STAYS = 'a bot chat stays with its bot';

module.exports = {
  SpecialistError, root, realRoot, nameError, isName, list, get, create, update, archive, readInstructions, templates, stampOf,
  runName, threadName, threadRunId, threadOfTmux, botOfThread, inBotRoot, BOT_STAYS, parseRunId, specialistOfTmux, saveRun, getRun, patchRun, listRuns, getThread, setThread, isFinal,
  profileDir, dashDir, checkBotPath, botSettings, readFileIn, writeAtomic, touch, placePreamble, INSTRUCTIONS_FILE, DASH_DIR, CALLER,
  LIMITS, EFFORTS, PINNED, accountList, MODES, PERMISSION_MODES, PROVIDERS,
};
