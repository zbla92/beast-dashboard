'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { companyDirIn, list, providerOf } = require('./accounts');
const settings = require('./settings');

const ACCOUNT_DIRS = [['personal', h => path.join(h, '.claude')], ['company', companyDirIn]];
const SKILL_FILE = 'SKILL.md';
const BACKUP_DIR = 'skill-edited';
const DESCRIPTION_MAX = 1024;
const WHEN_MAX = 300;
const MARKER = /^<!-- beast-dash generated skill · specialist: ([a-z0-9-]+) · sha256: ([0-9a-f]{64}) -->$/;
const WHEN = /^When to use:[ \t]*(.+)$/s;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const UNSAFE_ALL = new RegExp(UNSAFE.source, 'g');

const lstat = p => { try { return fs.lstatSync(p); } catch { return null; } };
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const skillName = name => `specialist-${name}`;
const clean = text => String(text).replace(UNSAFE_ALL, '');
const quoted = text => JSON.stringify(text).replace(UNSAFE_ALL, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const markerLine = (name, hash) => `<!-- beast-dash generated skill · specialist: ${name} · sha256: ${hash} -->`;

function whenToUse(text) {
  const open = { fence: null };
  for (const raw of String(text).split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const f = FENCE.exec(line);
    if (open.fence) {
      if (f && f[1][0] === open.fence[0] && f[1].length >= open.fence.length && !line.slice(f[0].length).trim()) open.fence = null;
      continue;
    }
    if (f) { open.fence = f[1]; continue; }
    const m = WHEN.exec(line);
    if (m) return m[1].trim().slice(0, WHEN_MAX) || null;
  }
  return null;
}

function cut(text, max) {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  return (/[\ud800-\udbff]$/.test(head) ? head.slice(0, -1) : head) + '…';
}

function describe(p, when) {
  const tail = p.description || when ? `${p.description ? ` ${p.description}` : ''}${when ? ` When to use: ${when}` : ''}` : ' Call it for work in its area.';
  return cut(`${p.title} bot.${tail} Call it with bd-bot ${p.name}; do not do its work yourself.`, DESCRIPTION_MAX);
}

function plain(p, label, kind) {
  const st = lstat(p);
  if (!st) return false;
  if (st.isSymbolicLink()) throw new Error(`${label} is a symlink`);
  if (kind === 'dir' ? !st.isDirectory() : !st.isFile()) throw new Error(`${label} is not a ${kind === 'dir' ? 'folder' : 'file'}`);
  return true;
}

function readNoFollow(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { return fs.readFileSync(fd); } finally { fs.closeSync(fd); }
}

function instructionsOf(dir) {
  const file = path.join(dir, 'CLAUDE.md');
  return plain(file, 'CLAUDE.md', 'file') ? readNoFollow(file).toString('utf8') : null;
}

function compose(p, description) {
  const front = ['---', `name: ${skillName(p.name)}`, `description: ${quoted(description)}`, '---'];
  const title = clean(p.title);
  const about = clean(p.description || '');
  const body = [
    '', `# ${title}`, '',
    ...(about ? [about, ''] : []),
    `The bot "${title}" does this work in its own run with its own instructions and knowledge. Call it; do not do the work yourself. Its profile is in \`${p.dir}\`: the bot reads it, you do not.`, '',
    `1. Start the run with \`bd-bot --no-wait ${p.name} "<task>"\`. It prints the run id. Pass the original material, not your summary: \`-\` reads the task from stdin, \`--source <file>\` adds a file's text, \`--file <path>\` gives it a file to read.`,
    `2. Run \`bd-bot --wait <runId> > <scratch file>\` as a Bash call with \`run_in_background: true\`. Right after starting it, run \`bd-wait <task-id>\` with the id the tool returned, written out in the command.`,
    '3. When it completes, read the scratch file. It holds only the bot\'s answer; use or pass on just what is needed.',
    '4. Corrections and follow-ups go to the same run: \`bd-bot --continue <runId> "<text>"\`, started and waited for the same way. Never start a fresh run for them.',
    '5. Never detach it with `&` or `nohup`, and never poll for it with `pgrep` or `pkill`.', '',
    'If the answer says a site or service needs a login, the dashboard has told the owner; do not try to log in yourself.',
  ];
  const hash = sha256(Buffer.from([...front, ...body].join('\n') + '\n', 'utf8'));
  return Buffer.from([...front, markerLine(p.name, hash), ...body].join('\n') + '\n', 'utf8');
}

function render(p) {
  const instructions = instructionsOf(p.dir);
  const when = instructions === null ? null : whenToUse(instructions);
  const description = describe(p, when);
  return { text: compose(p, description), whenToUse: when, description };
}

function markerOf(buf) {
  const pos = { start: 0 };
  while (pos.start < buf.length) {
    const nl = buf.indexOf(0x0a, pos.start);
    const end = nl < 0 ? buf.length : nl;
    const m = MARKER.exec(buf.subarray(pos.start, end).toString('utf8'));
    if (m) return { name: m[1], hash: m[2], rest: Buffer.concat([buf.subarray(0, pos.start), buf.subarray(nl < 0 ? end : end + 1)]) };
    pos.start = end + 1;
  }
  return null;
}

function classify(buf, name, want) {
  if (buf === null) return 'missing';
  const m = markerOf(buf);
  if (!m || m.name !== name) return 'conflict';
  if (m.hash !== sha256(m.rest)) return 'edited';
  return want && buf.equals(want) ? 'ok' : 'stale';
}

function locate(acc, name) {
  const skills = path.join(acc.real, 'skills');
  const folder = path.join(skills, skillName(name));
  return { skills, folder, file: path.join(folder, SKILL_FILE), shown: path.join(acc.dir, 'skills', skillName(name), SKILL_FILE), label: `skills/${skillName(name)}` };
}

function sameFolder(loc) {
  if (fs.realpathSync(loc.folder) !== loc.folder) throw new Error(`${loc.label} does not resolve to ${loc.folder}`);
}

function readSkill(loc) {
  if (!plain(loc.skills, 'skills/', 'dir') || !plain(loc.folder, loc.label, 'dir')) return null;
  sameFolder(loc);
  return plain(loc.file, `${loc.label}/${SKILL_FILE}`, 'file') ? readNoFollow(loc.file) : null;
}

function ensureDir(dir, label) {
  if (plain(dir, label, 'dir')) return;
  fs.mkdirSync(dir, { mode: 0o755 });
  fs.chmodSync(dir, 0o755);
  plain(dir, label, 'dir');
}

function writeSkill(loc, text) {
  ensureDir(loc.skills, 'skills/');
  ensureDir(loc.folder, loc.label);
  sameFolder(loc);
  plain(loc.file, `${loc.label}/${SKILL_FILE}`, 'file');
  const tmp = path.join(loc.folder, `.${SKILL_FILE}.${crypto.randomBytes(8).toString('hex')}`);
  try {
    const fd = fs.openSync(tmp, 'wx', 0o644);
    try { fs.fchmodSync(fd, 0o644); fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, loc.file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

function removeSkill(loc) {
  fs.unlinkSync(loc.file);
  try { fs.rmdirSync(loc.folder); } catch {}
}

function createSkills({ store, env = process.env, log = msg => console.error(msg), now = () => new Date() }) {
  function home() {
    if (env.BD_SKILLS_HOME) return path.resolve(env.BD_SKILLS_HOME);
    return env.BD_TEST === '1' ? null : env.HOME || os.homedir();
  }

  function accounts() {
    const h = home();
    if (!h) return [];
    const extras = list(settings.get(), { HOME: h }).filter(a => !ACCOUNT_DIRS.some(([id]) => id === a.id) && providerOf(a.id, settings.get()) !== 'codex').map(a => [a.id, () => a.dir]);
    return [...ACCOUNT_DIRS, ...extras].map(([account, d]) => {
      const dir = d(h, env);
      const real = (() => { try { return fs.statSync(dir).isDirectory() ? fs.realpathSync(dir) : null; } catch { return null; } })();
      return { account, dir, real };
    }).filter(a => a.real);
  }

  function rendered(p) {
    try { return { ...render(p), error: null }; } catch (e) {
      const when = (() => { try { const t = instructionsOf(p.dir); return t === null ? null : whenToUse(t); } catch { return null; } })();
      return { text: null, whenToUse: when, description: describe(p, when), error: `the skill could not be made: ${e.message}` };
    }
  }

  function inspect(acc, name, keep, r) {
    const loc = locate(acc, name);
    try {
      const buf = readSkill(loc);
      const state = classify(buf, name, r.text);
      if (keep && r.error && ['missing', 'ok', 'stale'].includes(state)) return { loc, buf, state: 'error', error: r.error };
      return { loc, buf, state, error: null };
    } catch (e) {
      return { loc, buf: null, state: 'error', error: e.message };
    }
  }

  function backup(p, account, buf) {
    const dash = store.dashDir(p.dir, true);
    const dir = path.join(dash, BACKUP_DIR);
    if (!plain(dir, `${store.DASH_DIR}/${BACKUP_DIR}`, 'dir')) fs.mkdirSync(dir, { mode: 0o700 });
    const base = `${account}-${store.stampOf(now())}`;
    for (const n of Array.from({ length: 99 }, (_, i) => i + 1)) {
      const file = path.join(dir, n === 1 ? `${base}.md` : `${base}-${n}.md`);
      try {
        const fd = fs.openSync(file, 'wx', 0o600);
        try { fs.writeSync(fd, buf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        return file;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
    throw new Error('no free name for the backup of the edited skill');
  }

  function apply(p, acc, keep, r, force) {
    const s = inspect(acc, p.name, keep, r);
    if (s.state === 'conflict') return;
    if (s.state === 'error') throw new Error(s.error);
    if (keep) {
      if (s.state === 'ok' || (s.state === 'edited' && !force)) return;
      if (s.state === 'edited') backup(p, acc.account, s.buf);
      writeSkill(s.loc, r.text);
      return;
    }
    if (s.state === 'missing') return;
    if (s.state === 'edited') backup(p, acc.account, s.buf);
    removeSkill(s.loc);
  }

  function state(p, failed = new Map()) {
    const r = rendered(p);
    const list = accounts().map(acc => {
      const s = inspect(acc, p.name, true, r);
      const error = failed.get(acc.account);
      return error ? { account: acc.account, path: s.loc.shown, state: 'error', error } : { account: acc.account, path: s.loc.shown, state: s.state, error: s.error };
    });
    return { name: skillName(p.name), use: 'agent', whenToUse: r.whenToUse, description: r.description, accounts: list };
  }

  function run(p, keep, force) {
    const failed = new Map();
    const r = rendered(p);
    for (const acc of accounts()) {
      try { apply(p, acc, keep, r, force); } catch (e) {
        failed.set(acc.account, e.message);
        log(`specialist skill ${p.name} (${acc.account}): ${e.message}`);
      }
    }
    return failed;
  }

  function sync(p, { force = false } = {}) {
    const failed = (() => { try { return run(p, !p.retired, force); } catch (e) { log(`specialist skill ${p.name}: ${e.message}`); return new Map(); } })();
    return state(p, failed);
  }

  function dropUnedited(name) {
    const taken = [];
    for (const acc of accounts()) {
      try {
        const loc = locate(acc, name);
        const buf = readSkill(loc);
        if (buf && classify(buf, name, null) === 'stale') { removeSkill(loc); taken.push({ acc, loc, buf }); }
      } catch (e) { log(`specialist skill ${name} (${acc.account}): ${e.message}`); }
    }
    return taken;
  }

  function remove(p) {
    if (p.error) {
      const taken = dropUnedited(p.name);
      return () => {
        for (const t of taken) {
          try { writeSkill(t.loc, t.buf); } catch (e) { log(`specialist skill ${p.name} (${t.acc.account}): ${e.message}`); }
        }
      };
    }
    try { run(p, false, false); } catch (e) { log(`specialist skill ${p.name}: ${e.message}`); }
    return () => { sync(p); };
  }

  function namesProfile(buf, name) {
    const base = store.realRoot(false);
    return !!base && buf.toString('utf8').includes(`\`${path.join(base, name)}\``);
  }

  function orphans(known) {
    for (const acc of accounts()) {
      try {
        const skills = path.join(acc.real, 'skills');
        if (!plain(skills, 'skills/', 'dir')) continue;
        for (const e of fs.readdirSync(skills, { withFileTypes: true })) {
          const name = e.isDirectory() && e.name.startsWith('specialist-') ? e.name.slice('specialist-'.length) : null;
          if (!name || known.has(name) || !store.isName(name)) continue;
          try {
            const loc = locate(acc, name);
            const buf = readSkill(loc);
            if (buf && classify(buf, name, null) === 'stale' && namesProfile(buf, name)) removeSkill(loc);
          } catch (err) { log(`specialist skill orphan ${name} (${acc.account}): ${err.message}`); }
        }
      } catch (err) { log(`specialist skills (${acc.account}): ${err.message}`); }
    }
  }

  function boot() {
    const all = (() => { try { return store.list(); } catch (e) { log(`specialist skills: ${e.message}`); return null; } })();
    if (!all) return;
    for (const p of all) if (!p.error) sync(p);
    orphans(new Set(all.map(p => p.name)));
  }

  return { state, sync, remove, boot };
}

module.exports = { createSkills, render, whenToUse };
