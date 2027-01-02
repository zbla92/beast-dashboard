'use strict';
const http = require('http');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
try { fs.writeFileSync('/proc/self/comm', 'beast-dash'); } catch {}
const { spawn } = require('child_process');
const { run, readBody, corrupted, readJson, writeJson, lockDir, sweepState, pruneBackups, flushCaches, dayWindow, readSmall, STATE, ROOT, HOME, appVersion } = require('./lib/util');
const { gitRead } = require('./lib/gitread');
const { createWhisper } = require('./lib/whisper');
const { createBundle } = require('./lib/ui-bundle');
const settings = require('./lib/settings');
const whatsnew = require('./lib/whatsnew');
const SETTINGS_FILE = path.join(STATE, 'settings.json');
const firstrun = require('./lib/firstrun');
if (settings.get().seenVersion === undefined) settings.update(fs.existsSync(SETTINGS_FILE) || corrupted().some(c => c.file === SETTINGS_FILE) ? { seenVersion: '4.2.1' } : { seenVersion: '', firstRun: firstrun.begin() });
const logins = require('./lib/accounts');
const codexcall = require('./lib/codexcall');
const discovery = require('./lib/discovery');
const newproject = require('./lib/newproject');
const git = require('./lib/gitinfo');
const gitops = require('./lib/gitops');
const rt = require('./lib/runtime');
const sys = require('./lib/sys');
const hogs = require('./lib/hogs');
const chatload = require('./lib/chatload');
const probe = require('./lib/probe');
const { detachHelpers, protectChats } = require('./lib/detach');
// a process's cwd -> the project it runs in (deepest matching project path)
hogs.setResolver(cwd => { const id = rt.attributeTo(projects, cwd); return id ? projects.find(p => p.id === id) : null; });
const expose = require('./lib/expose');
const actions = require('./lib/actions');
const SAFE_NAME = /^[\w.-]+$/;
function decodeSeg(s) { try { return decodeURIComponent(s); } catch { return null; } }
const claude = require('./lib/claude');
const files = require('./lib/files');
const pasted = require('./lib/pasted');
const { createShows, CSP: SHOW_CSP } = require('./lib/shows');
const shows = createShows({ dir: path.join(STATE, 'shows') });
const appUpdates = require('./lib/appupdates').createAppUpdates({ pointer: path.join(__dirname, 'app-update.json'), file: path.join(STATE, 'app-updates.gz') });
const transcript = require('./lib/transcript');
const health = require('./lib/health');
const search = require('./lib/search');
const history = require('./lib/history');
const guess = require('./lib/guess');
const icons = require('./lib/icons');
const siteicons = require('./lib/siteicons');
const pulls = require('./lib/pulls');
const videoposter = require('./lib/videoposter');
const schedule = require('./lib/schedule');
const msgid = require('./lib/msgid');
const chatnotify = require('./lib/chatnotify');
const autoresume = require('./lib/autoresume');
const planAuto = require('./lib/planauto');
const windowstart = require('./lib/windowstart');
const usage = require('./lib/usage');
const limits = require('./lib/limits');
const sleepMod = require('./lib/sleep');
const poweroff = require('./lib/poweroff');
const idlestop = require('./lib/idlestop');
let POWER_OFF = null;   // { at, error }: the last Shut down; error is set when the machine was still on afterwards
const UPLOAD_MAX = 500e6;   // /api/paste-image: any file up to this, into <devRoot>/.pasted
const UPLOAD_TIMEOUT = 60 * 60e3;   // a video from a phone on a slow network; Node ends a request after 5 min by itself
const pastedDir = () => path.join(settings.get().devRoot, '.pasted');
const push = require('./lib/push');
const pairing = require('./lib/pairing');
const { cookieOf } = pairing;
const apns = require('./lib/apns');
// Feature routes: plans, worktrees, subagents (stable API)
const planStore = require('./lib/plans2').createPlanStore({ askedFile: path.join(STATE, 'plan-asked.json') });
const planOps = require('./lib/planops').createPlanOps({ store: planStore, startChat: b => newChat(b) });
const worktrees = require('./lib/worktrees');
const roots = require('./lib/roots');
const edits = require('./lib/edits');
const wip = require('./lib/wip');
const checkpoints = require('./lib/checkpoints');
const settle = require('./lib/settle');
const longchat = require('./lib/longchat');
const statelog = require('./lib/statelog');
const { statusOf } = require('./lib/chatstatus');
const glance = require('./lib/glance');
const eventlog = require('./lib/eventlog');
const diagnostics = require('./lib/diagnostics');
const side = require('./lib/side');
const subagents = require('./lib/subagents');
// BD_TEST=1: a test copy (own state/, own port) — loopback only, no Anthropic limits polling, no push, no scheduler, no auto-expose
const TEST = process.env.BD_TEST === '1';
if (TEST) push.notify = async () => ({ sent: 0, test: true });
const idleStop = idlestop.createIdleStop({ hours: () => settings.get().idleStopHours, keep: () => settings.get().idleKeep, roots: () => projects.flatMap(p => [p.path, ...(p.worktreePaths || [])]), file: path.join(STATE, 'idle-stop.json'), probed: health.probed, notify: m => push.notify({ title: '⏹ ' + m.title, body: oneLine(m.body, 120), url: '/?view=home', tag: 'idle-stop' }).catch(() => {}) });
const headless = require('./lib/headless');
const { groupDeltas } = require('./lib/deltas');
const PUSH_MS = 25;
let pushTimer = null, pushForced = false;
const claudever = require('./lib/claudever');
const claudeupdate = require('./lib/claudeupdate');
const dashupdate = require('./lib/dashupdate');
const installcount = require('./lib/installcount');
claudever.init({ stateDir: STATE, versionsDir: process.env.BD_CLAUDE_VERSIONS, link: process.env.BD_CLAUDE_LINK, fake: TEST && !(process.env.BD_CLAUDE_VERSIONS && process.env.BD_CLAUDE_LINK) ? (process.env.BD_FAKE_CLAUDE || 'claude') : null, onChange: (st, prev) => { pushState(false); if (st.using && st.using !== prev) setTimeout(rollChats, 0); } });
headless.init({ port: settings.get().port, test: TEST, claudeBin: () => claudever.chatBin() });
const autorestore = require('./lib/autorestore');
const specialists = require('./lib/specialists');
const accesses = require('./lib/accesses');
const credentialRefusal = (session, texts) => { try { accesses.refuseInSession(session, texts); return null; } catch (e) { return { status: e.status || 500, error: e.message }; } };
const specialistSkills = require('./lib/specialist-skill').createSkills({ store: specialists });
const training = require('./lib/training').createTraining({ store: specialists, headless, tmuxHas: actions.sessionExists, claudeGet: claude.get, skills: specialistSkills });
const specialistRuns = require('./lib/specialist-runs').createRuns({ store: specialists, headless, tmuxHas: actions.sessionExists, claudeGet: claude.get, setRunner: claude.setRunner, training, skills: specialistSkills, agents: subagents, sessionOf: id => Object.entries(claude.all()).find(([, r]) => r.sessionId === id)?.[0] || null, raiseProblem: p => problems.raise(p), onArchived: name => problems.closeCards(name), endSession: async tmux => { await actions.stop(tmux); claude.forget(tmux); }, liveSessions: async () => { const r = await run('tmux', ['list-sessions', '-F', '#{session_name}']); if (!r.ok && !/no server running|error connecting to/.test(r.stderr || '')) throw new Error('tmux list-sessions failed'); return r.ok ? r.stdout.split('\n').filter(Boolean) : []; } });
const specialistApi = require('./lib/specialist-api').createSpecialistApi({ store: specialists, runs: specialistRuns, training, skills: specialistSkills, readBody, caller: req => secrets.caller(req), fromBot: req => secrets.fromBot(req), onChange: () => setTimeout(tick, 200) });
claude.setProjects(p => history.projectFor(p, projects));
roots.init({ projects: () => projects });
const liveOf = id => { const r = Object.values(claude.all()).find(x => !x.gone && x.sessionId === id); return r ? r.tmux : null; };
const codexAccountOf = (cwd, sessionId) => {
  const codexLogins = accounts().filter(a => logins.providerOf(a, settings.get()) === 'codex');
  const chat = Object.values(claude.all()).find(r => r.mode === 'chat' && r.sessionId === sessionId && codexLogins.includes(r.account));
  const folder = logins.folderLogins(cwd, settings.get());
  return chat ? chat.account : codexLogins.find(a => !folder || folder.accounts.includes(a)) || null;
};
history.init({ projects: () => projects, live: liveOf, codexAccount: codexAccountOf });
edits.init({ file: path.join(STATE, 'edits-index.json'), entries: history.entries, live: liveOf, label: history.labelOf });
wip.init({ projects: () => projects, sessions: () => Object.values(claude.all()), onChange: () => { gitStatus = { ...gitStatus, ...wip.gitStatus() }; pushState(false); } });
claude.setLive(headless.live);
claude.setLimitOn(info => schedule.atLimit(info, limits.all()));
const isChat = name => typeof name === 'string' && claude.get(name)?.mode === 'chat';
const codexChat = name => isChat(name) && logins.providerOf(headless.recordAccount(claude.get(name)) || 'personal', settings.get()) === 'codex';
const NOT_IN_CODEX = what => `${what} is not available in Codex chats`;
const codexCompact = (name, text) => codexChat(name) && /^\s*\/compact\s*$/.test(text);
const sessionSend = (name, text, steer, msgId) => {
  if (codexCompact(name, text)) return { ok: false, refused: true, status: 400, error: NOT_IN_CODEX('Compact') };
  const held = credentialRefusal(name, [text]);
  if (held) return { ok: false, refused: true, status: held.status, error: held.error };
  return isChat(name) ? chatSend(name, text, steer, msgId) : { ok: false, error: 'not a chat session' };
};
async function uploadCwd(params) {
  const session = params.get('session');
  if (session) {
    const record = claude.get(session);
    if (record?.mode === 'chat' && record.cwd) return record.cwd;
    const pane = await run('tmux', ['display-message', '-p', '-t', '=' + session + ':', '#{pane_current_path}']);
    return (pane.ok && pane.stdout.trim()) || record?.cwd || null;
  }
  try { return targetCwd(JSON.parse(params.get('target'))); } catch { return null; }
}

function targetCwd(target) {
  const t = target && typeof target === 'object' ? target : {};
  const devRoot = settings.get().devRoot;
  if (t.kind === 'project') return projects.find(p => p.id === t.id)?.path || null;
  if (t.kind === 'org' && typeof t.org === 'string') {
    const rel = [t.org, typeof t.group === 'string' ? t.group : ''].filter(Boolean).join('/');
    return projects.some(p => p.org === t.org && (p.rel === rel || String(p.rel).startsWith(rel + '/'))) ? path.join(devRoot, rel) : null;
  }
  return t.kind === 'root' ? devRoot : null;
}
async function resumeChat(cwd, acc, sessionId) {
  const liveName = sessionId ? liveOf(sessionId) : null;
  if (liveName) { claude.forgetGone(sessionId, liveName); return { ok: true, name: liveName, existed: true }; }
  const on = logins.pick(acc, cwd, settings.get()); const base = headless.chatBase(path.basename(cwd)); const suffix = on === 'personal' ? '' : '-' + on;
  let name = `claude-${base}${suffix}`; let n = 2; while (claude.get(name) || await actions.sessionExists(name)) name = `claude-${base}-${n++}${suffix}`;
  const r = await headless.launch(name, cwd, acc, sessionId ? { start: 'resume', sessionId } : { start: 'new' });
  if (r.ok && !r.existed && sessionId) claude.forgetGone(sessionId, r.name || name);
  const hl = r.ok && sessionId ? history.labelOf(sessionId) : null; if (hl) claude.setLabel(r.name || name, hl);
  return r;
}
async function resumeLastChat(cwd, acc) {
  acc = logins.pick(acc, cwd, settings.get());
  const e = await history.latestFor(cwd, acc);
  if (!e) return { ok: false, error: 'no earlier conversation in this folder' };
  if (e.live) return { ok: true, name: e.live, existed: true };
  return resumeChat(cwd, acc, e.id);
}
const ROLL = { version: null, at: 0, total: 0, done: 0, failed: 0, waiting: 0 };
let rollQueue = [], rollTimer = null, rollGen = 0, snapshotReady = false;
const rollOn = st => settings.get().chatAutoUpgrade !== false && !!st.using && path.isAbsolute(st.bin || '');
const outdated = (name, st) => { const L = headless.live(name); return !L || !!L.stale || (!L.provider && L.claude !== st.bin && (L.version || '') !== st.using); };
const hookBusy = name => ['working', 'background', 'permission'].includes(claude.info(name).state);
const runsToolShells = name => { const s = snapshot.sessions.find(x => x.name === name); return !!(s && s.toolShells); };
const quietChat = name => { const L = headless.live(name); return !!(L && !L.stale && L.state === 'idle' && !L.turn && !(L.pending || []).length && !SWITCHING.has(name) && !hookBusy(name) && !runsToolShells(name) && !autoresume.holdsChat(claude.info(name))); };
function rollChats() {
  if (!snapshotReady) { setTimeout(rollChats, 5000); return; }
  clearTimeout(rollTimer); rollTimer = null; const gen = ++rollGen; rollQueue = [];
  const st = claudever.status();
  if (!rollOn(st)) return;
  rollQueue = snapshot.sessions.map(s => s.name).filter(n => isChat(n) && outdated(n, st));
  Object.assign(ROLL, { version: st.using, at: Date.now(), total: rollQueue.length, done: 0, failed: 0, waiting: rollQueue.length });
  if (rollQueue.length) rollTimer = setTimeout(rollNext, 2000, gen);
}
async function rollNext(gen) {
  if (gen !== rollGen) return;
  rollTimer = null;
  const st = claudever.status();
  if (!rollOn(st) || st.using !== ROLL.version || Date.now() - ROLL.at > 6 * 3600e3) rollQueue = [];
  rollQueue = rollQueue.filter(n => isChat(n) && snapshot.sessions.some(s => s.name === n) && outdated(n, st));
  const pick = rollQueue.find(quietChat);
  if (pick) { await tick(); if (gen !== rollGen) return; }
  const name = pick && quietChat(pick) ? pick : null;
  if (name) {
    rollQueue = rollQueue.filter(n => n !== name);
    let r = await headless.upgrade(name, st.bin).catch(e => ({ ok: false, error: e.message }));
    if (gen !== rollGen) return;
    if (!r.ok && r.error === 'unknown op') r = await oldRunnerUpgrade(name);
    if (gen !== rollGen) return;
    if (r.ok && r.when === 'busy') rollQueue.push(name); else if (r.ok) ROLL.done++; else { ROLL.failed++; console.error(`chat upgrade ${name}: ${r.error}`); }
  }
  ROLL.waiting = rollQueue.length;
  if (rollQueue.length) rollTimer = setTimeout(rollNext, name ? 2000 : 15000, gen); else pushState(false);
}
const SWITCHING = new Set();
const pathVersion = () => claudever.status().current || CLAUDE_VERSION;
const chatBinFor = () => { const st = claudever.status(); return st.using && path.isAbsolute(st.bin || '') ? st.bin : null; };
const isBotChat = name => !!specialists.botOfThread(name);
const once = msgid.createOnce();
const chatSend = async (name, text, steer, msgId) => {
  const held = credentialRefusal(name, [text]);
  if (held) return { ok: false, refused: true, status: held.status, error: held.error };
  const deliver = () => isBotChat(name) ? training.chatTurn(name, text, steer, msgId) : headless.send(name, text, undefined, undefined, steer, msgId);
  if (!msgId) return deliver();
  const { repeat, ...reply } = await once(name + '|' + msgId, deliver, () => !headless.live(name)?.msgIds);
  return reply;
};
const isBotSession = name => { const rec = claude.get(name); return !!((rec && rec.specialist) || specialists.specialistOfTmux(name)); };
const BOT_STAYS = specialists.BOT_STAYS;
const botFolder = cwd => specialists.inBotRoot(cwd);
const MODELS = ['default', 'opus', 'sonnet', 'haiku', 'fable'], EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'], CODEX_EFFORTS = [...EFFORTS, 'ultra'];
function modelProblem(codex, model, effort) {
  if (model != null && !(codex ? typeof model === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(model) : MODELS.includes(model))) return codex ? 'model must be a Codex model id' : 'model must be one of ' + MODELS.join(', ');
  if (effort != null && !(codex ? typeof effort === 'string' && /^[a-z]{3,10}$/.test(effort) : EFFORTS.includes(effort))) return codex ? 'effort must be a Codex effort level' : 'effort must be one of ' + EFFORTS.join(', ');
  return null;
}
async function newChat(b) {
  const cwd = b.cwd === undefined ? targetCwd(b.target) : typeof b.cwd === 'string' && path.isAbsolute(b.cwd) && path.resolve(b.cwd) === __dirname ? __dirname : roots.chatFolder(b.cwd, settings.get().devRoot, projects.map(p => p.path));
  if (!cwd) return { status: 400, body: { ok: false, error: b.cwd !== undefined ? 'cwd must be an existing folder inside the dev folder or the Beast Code folder' : 'unknown target' } };
  if (botFolder(cwd)) return { status: 409, body: { ok: false, error: BOT_STAYS } };
  const codex = logins.providerOf(logins.pick(b.account, cwd, settings.get()), settings.get()) === 'codex';
  const bad = modelProblem(codex, b.model, b.effort) || (codex && b.effort != null && !CODEX_EFFORTS.includes(b.effort) ? 'effort must be one of ' + CODEX_EFFORTS.join(', ') : null);
  if (bad) return { status: 400, body: { ok: false, error: bad } };
  const runner = { model: b.model === 'default' ? null : b.model, effort: b.effort };
  const r = b.empty === true ? await headless.startEmptyChat(cwd, b.account, runner) : await headless.startChat(cwd, b.account, b.text, runner);
  if (r.ok) await firstRun.mark('chat');
  setTimeout(tick, 300);
  return { status: r.ok ? 200 : r.status || 400, body: r };
}
async function restartChat(name) {
  SWITCHING.add(name);
  try {
    const r = await actions.restartClaude(name, claude.get(name), chatBinFor()).catch(e => ({ ok: false, error: e.message }));
    if (!r.ok) return r;
    const { live, ...rest } = r;
    return { ...rest, version: headless.liveVersion(live, pathVersion()) };
  } finally { SWITCHING.delete(name); setTimeout(tick, 500); setTimeout(tick, 3000); }
}
async function chatIdle(name) {
  const L = await headless.status(name);
  return !L || (['idle', 'exited'].includes(L.state) && !L.turn && !(L.pending || []).length && !(L.inbox || []).length);
}
async function oldRunnerUpgrade(name) {
  const r = await restartChat(name);
  if (r.ok) console.log(`chat upgrade ${name}: its runner predates live upgrades, restarted it on the current runner`);
  return r;
}
const codexRolled = new Set();
const codexAnswered = name => { try { return fs.readFileSync(claude.get(name).transcriptPath, 'utf8').includes('"type":"assistant"'); } catch { return false; } };
async function rollCodexChats() {
  if (settings.get().chatAutoUpgrade === false || SWITCHING.size) return;
  const s = snapshot.sessions.find(({ name, codexRuns }) => codexRuns === 0 && !codexRolled.has(name) && isChat(name) && !isBotSession(name) && headless.oldCodexRunner(headless.live(name))
    && quietChat(name) && !(headless.live(name).inbox || []).length && !(headless.live(name).dropped || []).length && !(headless.live(name).shells || []).length && codexAnswered(name));
  if (!s) return;
  codexRolled.add(s.name);
  const r = await restartChat(s.name);
  console.log(`codex chat ${s.name}: ${r.ok ? 'moved to the current runner' : r.error}`);
}
let chatPushTimer = null;
const providers = require('./lib/providers');
const authLogin = require('./lib/authlogin').createAuthLogin({
  accounts: () => accounts(),
  claudeBin: () => TEST ? process.env.BD_FAKE_CLAUDE_AUTH || path.join(__dirname, 'test', 'fixtures', 'fake-claude-auth') : claudever.bin(),
  codexBin: () => TEST ? process.env.BD_FAKE_CODEX_AUTH || path.join(__dirname, 'test', 'fixtures', 'fake-codex-login.js') : process.env.BD_CODEX || 'codex',
  sessionAccount: name => { const rec = claude.get(name); return rec?.mode === 'chat' && !providers.isApi(rec.runner?.provider) ? headless.recordAccount(rec) || 'personal' : null; },
  restart: name => restartChat(name),
  send: (name, text) => chatSend(name, text),
  idle: name => chatIdle(name),
  onChange: () => pushState(false),
});
const liveUsage = require('./lib/live-usage').create();
headless.onEvent((name, o) => {
  if (o.ev !== 'rate') return;
  const snap = headless.live(name), rec = claude.get(name);
  if (!snap || !rec?.account || !snap.sessionId || rec.sessionId !== snap.sessionId) return;
  const provider = snap.provider || 'claude';
  if (!accounts().includes(rec.account) || logins.providerOf(rec.account, settings.get()) !== provider) return;
  if (provider === 'codex' && !o.subscription) return;
  liveUsage.observe(rec.account, o.rate, limits.all()[rec.account]);
  pushState(false);
});
headless.onEvent((name, o) => authLogin.onEvent(name, o));
const secrets = require('./lib/secrets').createSecrets({
  sessionOf: name => isChat(name) && !claude.get(name).gone ? claude.get(name) : null,
  isBot: name => botAccess.isBot(name),
  askBot: (...a) => botAccess.ask(...a),
  onChange: () => pushState(true),
  onAsk: card => secretAsked(card),
  kept: require('./lib/keptsecrets').createKeptSecrets(),
  ...(TEST ? { leftTmux: () => false } : {}),
});
const problems = require('./lib/problems').createProblems({
  file: path.join(STATE, 'problems.json'),
  caller: req => secrets.caller(req),
  fromChat: req => secrets.fromChat(req),
  isBot: cwd => specialists.inBotRoot(cwd),
  onSave: (p, values) => botAccess.save(p, values),
  onLoggedIn: p => botAccess.loggedIn(p),
  onSeen: p => botAccess.settled(p),
  onChange: () => pushState(true),
  onReport: p => problemReported(p),
});
const botAccess = require('./lib/bot-access').createBotAccess({
  store: specialists,
  training,
  claudeGet: claude.get,
  raise: p => problems.raise(p),
  hasOpenCard: (session, bot) => problems.hasOpenCard(session, bot),
  openChat: bot => specialistRuns.chat(bot, {}),
  isIdle: async name => await chatIdle(name) && !hookBusy(name) && !runsToolShells(name) && !((headless.live(name) || {}).tasks || []).length,
  restart: name => restartChat(name),
  send: (name, text) => chatSend(name, text),
});
headless.onEvent((name, o) => { if (o.ev === 'result' && o.subtype === 'success') botAccess.chatAnswered(name, o.text); });
const SETUP_HOME = process.env.BD_SKILLS_HOME ? path.resolve(process.env.BD_SKILLS_HOME) : TEST ? path.join(STATE, 'test-home') : HOME;
const setupScan = require('./lib/setupscan').createScan({
  file: path.join(STATE, 'setup-scan.json'),
  home: SETUP_HOME,
  bin: () => TEST ? path.join(__dirname, 'test', 'fixtures', 'fake-claude-scan') : claudever.bin(),
  whatsNew: () => whatsNewBody(),
  status: () => ({ ...setup.status(), mac: !!(settings.get().mac || {}).host }),
  onChange: () => pushState(false),
});
const macSetup = require('./lib/macsetup').createMacSetup({
  settings, save: mac => { settings.update({ mac }); pushState(true); },
  peers: async () => (await expose.tailscaleInfo()).peers, startChat: (account, prompt) => headless.startChat(settings.get().devRoot, account, prompt),
});
const setup = require('./lib/setup').createSetup({
  home: SETUP_HOME,
  settings: () => (TEST ? { ...settings.get(), accounts: [] } : settings.get()),
  save: saveSettings,
  scan: () => setupScan.status(),
});
const recall = require('./lib/recall').createRecall({
  state: path.join(STATE, 'recall'),
  roots: () => Object.entries(search.roots()).filter(([, dir]) => fs.existsSync(dir)).map(([account, dir]) => ({ account, dir })),
  skip: () => [specialists.root(), specialists.realRoot(false), require('os').tmpdir(), fs.realpathSync(require('os').tmpdir()), '/tmp', '/private/tmp'].filter(Boolean),
});
const memory = require('./lib/memory').createMemory({
  recall,
  settings: settings.get,
});
const analytics = require('./lib/analytics').createScanner({ limits: () => ({ accounts: limits.all() }), problems: problems.all });
headless.onEvent((name, o) => { if (o.ev !== 'rate' && !chatPushTimer) chatPushTimer = setTimeout(() => { chatPushTimer = null; tick(); }, 150); });

const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };

// ---- state ----
let projects = []; let devRootIssue = null;
let gitStatus = {};
let snapshot = { sessions: [], external: [], containers: [], otherPorts: [], exposures: [], ports: [] };
let lastGit = 0, scanning = false, gitBusy = false;
const clients = new Set();
let lastStateJson = '';

function stateObj() {
  icons.poll(projects);
  const s = settings.get();
  const work = wip.state();
  return { projects: projects.map(({ pkgName, setName, iconCustom, orgIconCustom, ...p }) => ({ ...p, git: gitStatus[p.id] || null })), wip: { ...work, roots: work.roots.map(({ repoPath, oldest, editors, ...r }) => r) }, runtime: { ...snapshot, containers: snapshot.containers.map(({ composeDir, composeFiles, networks, ...c }) => c), manual: expose.manual(), idle: idleStop.idle() }, settings: s, host: { version: appVersion(), update: dashUpdate.status(), installs: installs.status(), test: TEST, nextWake: s.sleepButton ? (sleepMod.nextWake() || 0) && sleepMod.nextWake().getTime() : 0, powerOff: s.shutdownButton ? POWER_OFF : null, tsIp: TS_IP, tsName: expose.tailscaleName(), tailscale: TS_INFO, chatRoll: ROLL, publicHost: s.publicHost || TS_IP || 'localhost', hostname: require('os').hostname(), home: require('os').homedir(), devRoot: s.devRoot, devRootReal: roots.realp(s.devRoot), devRootIssue, firstRun: firstRun.status(), user: process.env.USER || 'user', startedAt: STARTED_AT, build: build(), pushSubs: push.subscriptions().length, probe: probe.status(), stateErrors: corrupted(), claudeVer: claudever.status(), accounts: accounts() }, claude: { restorable: claude.restorable(), usage: usage.summary(), limits: liveUsage.display(limits.all()), windowStart: windowStarter.status(), installed: CLAUDE_VERSION, update: CLAUDE_UPDATE || claudeUpdater.status(), schedule: schedule.all(), planAuto: planAuto.all(), auth: authLogin.state() }, health: health.all(), secrets: secrets.pending(), problems: problems.unseen(), setupScan: setupScan.brief(), stats: sys.latest(), statsHistory: sys.history() };
}
let ACCTS = null, acctsAt = 0;
const nameSuffix = () => new RegExp('-(' + [...new Set([...accounts(), 'company'])].filter(a => a !== 'personal').join('|') + ')$');
function accounts() { if (!ACCTS || Date.now() - acctsAt > 30000) { acctsAt = Date.now(); ACCTS = logins.ids(settings.get()); } return ACCTS; }
let TS_IP = null, TS_INFO = null, LAST_TICK = Date.now();
// front-end build id = newest mtime of public/*: a client that sees it change reloads itself, so a PWA that sat open
// on the phone for hours never runs yesterday's app.js against today's server
let BUILD = 0, buildAt = 0;
function build() { if (Date.now() - buildAt > 5000) { buildAt = Date.now(); try { BUILD = Math.max(...fs.readdirSync(path.join(__dirname, 'public')).map(f => fs.statSync(path.join(__dirname, 'public', f)).mtimeMs)); } catch {} } return Math.round(BUILD); }
const STARTED_AT = Date.now();
const API = 1, API_MIN = 1;
const firstRun = firstrun.createFirstRun({ home: require('os').homedir(), version: appVersion, settings: settings.get, save: saveSettings });
const WHATS_NEW = path.join(ROOT, 'docs', 'guide', 'whats-new.md');
const whatsNewBody = () => whatsnew.body(fs.existsSync(WHATS_NEW) ? fs.readFileSync(WHATS_NEW, 'utf8') : '', appVersion(), settings.get().seenVersion);

const MAX_CLIENT_BACKLOG = 8 * 1024 * 1024;
const backlog = res => res.writableLength + (res.gz ? res.gz.writableLength : 0);
function dropClient(res) { if (!clients.delete(res)) return; clearInterval(res.ka); if (res.gz) res.gz.destroy(); res.destroy(); setPace(); }
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of [...clients]) {
    try { if (backlog(res) > MAX_CLIENT_BACKLOG) dropClient(res); else (res.gz || res).write(msg); } catch (e) { console.error('broadcast: dropped a client', e.message); dropClient(res); }
  }
}
let base = null, baseSeq = 0;
const isObjOrArr = x => x !== null && typeof x === 'object';
function diffOps(a, b, p = [], ops = []) {
  if (a === b) return ops;
  if (b === undefined) { ops.push([p.slice()]); return ops; }
  if (isObjOrArr(a) && isObjOrArr(b) && Array.isArray(a) === Array.isArray(b) && (!Array.isArray(a) || a.length === b.length)) {
    for (const k of Object.keys(b)) { p.push(k); diffOps(a[k], b[k], p, ops); p.pop(); }
    if (!Array.isArray(a)) for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) ops.push([[...p, k]]);
    return ops;
  }
  ops.push([p.slice(), b]);
  return ops;
}
function pushState(force) {
  if (force) pushForced = true;
  if (!pushTimer) pushTimer = setTimeout(() => { try { pushNow(pushForced); } catch (e) { console.error('push state', e); } }, PUSH_MS);
}
function pushNow(force) {
  clearTimeout(pushTimer); pushTimer = null; pushForced = false;
  const s = stateObj(); delete s.statsHistory; delete s.stats;
  const j = JSON.stringify(s);
  if (!force && j === lastStateJson) return;
  const next = JSON.parse(j); const prev = base;
  lastStateJson = j; base = next; baseSeq++;
  if (prev) broadcast('patch', { from: baseSeq - 1, to: baseSeq, ops: diffOps(prev, next) });
  else broadcast('state', { ...next, seq: baseSeq });
}

async function rescan() {
  if (scanning) return; scanning = true;
  try { const root = settings.get().devRoot; projects = await discovery.scan(); devRootIssue = discovery.devRootIssue(root, projects.length); try { icons.refresh(projects); icons.decorate(projects); } catch (e) { console.error('icons failed', e.message); } await refreshGit(true); watchGit(); } catch (e) { console.error('scan failed', e); } finally { scanning = false; }
}
async function refreshGit(force) {
  if (gitBusy) return; if (!force && Date.now() - lastGit < settings.get().gitRefreshSec * 1000) return;
  gitBusy = true; try { await wip.sweep({ quick: !force }); gitStatus = wip.gitStatus(); lastGit = Date.now(); } finally { gitBusy = false; }
}
async function refreshGitOne(id) { const r = await wip.refreshOne(id); if (r && !r.worktree) gitStatus[id] = wip.gitStatusOf(id); }
// Watch each repo's .git directory (index = staging, HEAD/refs = commits, checkouts, pulls) so the branch, ahead/behind
// and dirty counts update the moment something happens, instead of on the next poll. Working-tree edits still come
// from the poll (watching whole trees would mean watching node_modules too).
const gitWatchers = new Map(); const gitDebounce = new Map(); const gitRewatch = new Map();
function gitWatchDirs(gitDir) {
  const dirs = [''];
  const walk = rel => { let ents; try { ents = fs.readdirSync(path.join(gitDir, rel), { withFileTypes: true }); } catch { return; } dirs.push(rel); for (const e of ents) if (e.isDirectory()) walk(rel + '/' + e.name); };
  for (const d of ['refs', 'reftable']) if (isDir(path.join(gitDir, d))) dirs.push(d);
  walk('refs/heads'); walk('refs/remotes');
  try { const wts = fs.readdirSync(path.join(gitDir, 'worktrees'), { withFileTypes: true }); dirs.push('worktrees'); for (const e of wts) if (e.isDirectory()) dirs.push('worktrees/' + e.name); } catch {}
  return dirs;
}
const isDir = f => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };
function unwatchGit(id) { for (const w of gitWatchers.get(id) || []) { try { w.close(); } catch {} } gitWatchers.delete(id); }
function watchGit() {
  const want = new Set(projects.filter(p => p.isGit).map(p => p.id));
  for (const id of [...gitWatchers.keys()]) if (!want.has(id)) unwatchGit(id);
  for (const p of projects) {
    if (!p.isGit || gitWatchers.has(p.id)) continue;
    const gitDir = path.join(p.path, '.git'); const group = []; const dirs = gitWatchDirs(gitDir); const watched = new Set(dirs);
    const onEvent = (sub, ev, file) => {
      const name = file && (sub ? sub + '/' + file : String(file));
      if (ev === 'rename' && name && !name.endsWith('.lock') && (sub || name === 'worktrees') && (watched.has(name) !== isDir(path.join(gitDir, name)))) { clearTimeout(gitRewatch.get(p.id)); gitRewatch.set(p.id, setTimeout(() => { gitRewatch.delete(p.id); unwatchGit(p.id); watchGit(); refreshGitOne(p.id).then(() => pushState(false)).catch(() => {}); }, 1000)); }
      if (name && /\.lock$|^objects\/|^logs\//.test(name)) return;   // object writes and reflog noise; index/HEAD/refs are what matter
      const wt = name && name.match(/^worktrees\/([^/]+)\//);
      if (wt) { const dir = wip.worktreeGitDir(p.path, wt[1]); if (dir) wip.bump(p.id + '~' + roots.hashOf(dir), 400); return; }
      clearTimeout(gitDebounce.get(p.id));
      gitDebounce.set(p.id, setTimeout(() => refreshGitOne(p.id).then(() => pushState(false)).catch(() => {}), 400));
    };
    for (const dir of dirs) {
      try {
        const w = fs.watch(dir ? path.join(gitDir, dir) : gitDir, (ev, file) => onEvent(dir, ev, file));
        w.on('error', () => unwatchGit(p.id));
        group.push(w);
      } catch {}
    }
    if (group.length) gitWatchers.set(p.id, group);
  }
}

const TICK_STUCK_MS = 60000;
let tickRun = null, tickNext = null, tickStartedAt = 0;
function tick() {
  if (tickRun && Date.now() - tickStartedAt < TICK_STUCK_MS) {
    if (!tickNext) tickNext = tickRun.then(() => { tickNext = null; return tick(); });
    return tickNext;
  }
  if (tickRun) console.error(`tick: previous tick still running after ${TICK_STUCK_MS / 1000} s, starting a new one`);
  tickStartedAt = Date.now();
  const run = tickBody().finally(() => { if (tickRun === run) tickRun = null; });
  tickRun = run;
  return run;
}
async function tickBody() {
  try {
    const now = Date.now();
    if (now - LAST_TICK > 45000) console.log(`resume detected (gap ${Math.round((now - LAST_TICK) / 1000)}s)`);
    LAST_TICK = now;
    TS_IP = await expose.tailscaleIp(); TS_INFO = await expose.tailscaleInfo();
    let snap = await rt.snapshot(projects);
    if (!TEST && await expose.reconcile(snap, settings.get().autoExpose, settings.get().exposeDeny)) snap = { ...snap, exposures: await rt.exposures() };
    const alive = snap.sessions.length ? new Set(snap.sessions.map(s => s.name)) : null;
    settle.expire(Date.now(), alive);
    longchat.expire(alive);
    lookAtCommands(snap);
    await decorateClaude(snap, now);
    snap = side.hide(snap, claude.get);
    checkpoints.sweep(n => claude.get(n)?.state);
    await dropAbandonedSides();
    snapshot = snap; snapshotReady = true;
    await probeHealth();
    await claudeVersion();
    weeklyDigest().catch(() => {}); backupState();
    if (!TEST) detachHelpers().then(() => protectChats(rt.panesOf(isChat))).catch(e => console.error('detach', e));
    if (!TEST) startWindows();
    pushState(false);
    autoRestore(snap.sessions.length).catch(e => console.error('auto-restore', e));
    rollCodexChats().catch(e => console.error('codex chats', e));
    refreshGit(false).then(() => pushState(false)).catch(e => console.error('refresh-git:', e.message));
  } catch (e) { console.error('tick failed', e); }
}
// Port health for every chip the UI shows (dev servers, external processes, running containers on the host).
async function dropAbandonedSides() {
  if (TEST) return;
  for (const name of side.abandoned(claude.all())) { await actions.stop(name); claude.forget(name); }
}
async function probeHealth() {
  const ports = [];
  for (const s of snapshot.sessions) for (const p of s.ports) if (!p.ephemeral) ports.push({ port: p.port, addr: p.addr });
  for (const e of snapshot.external) for (const p of e.ports) if (!p.ephemeral) ports.push({ port: p.port, addr: p.addr });
  for (const c of snapshot.containers) if (c.state === 'running') for (const p of c.ports) if (p.host) ports.push({ port: p.host, addr: p.hostIp });
  try { await health.refresh(ports); } catch (e) { console.error('health', e); }
}

// Installed Claude Code version (the sessions report theirs from the transcript): a mismatch = "restart to update".
// The native installer updates itself; a mise install (Omarchy) only prints "Run: mise upgrade claude", so there
// CLAUDE_UPDATE = the newer release mise sees, and /api/claude-upgrade installs it.
let CLAUDE_VERSION = null, CLAUDE_UPDATE = null, versionAt = 0, miseChecking = false, miseUpgrade = null;
const claudeUpdater = claudeupdate.create({
  current: () => claudever.status().current,
  autoOn: () => settings.get().claudeAutoUpdate !== false,
  onInstalled: async () => { claudever.refresh(); await claudeVersion(true); },
  onChange: () => pushState(false),
});
if (!TEST) claudeUpdater.start();
async function claudeVersion(force) {
  if (!force && Date.now() - versionAt < 10 * 60e3) return; versionAt = Date.now();
  try { const link = fs.readlinkSync(path.join(process.env.HOME, '.local', 'bin', 'claude')); const m = link.match(/(\d+\.\d+\.\d+)$/); if (m) { CLAUDE_VERSION = m[1]; CLAUDE_UPDATE = null; return; } } catch {}
  const r = await run('claude', ['--version'], { timeout: 8000 }); const m = r.stdout.match(/(\d+\.\d+\.\d+)/); if (m) CLAUDE_VERSION = m[1];
  miseOutdated();   // not awaited: it may go to the network
}
// mise lists claude only when a newer release is out; its "current" has to be the claude found above, or mise's isn't the one in use
async function miseOutdated() {
  if (miseChecking) return; miseChecking = true;
  try {
    const r = await run('mise', ['outdated', 'claude', '--json'], { timeout: 30000, cwd: process.env.HOME });
    const c = r.ok ? JSON.parse(r.stdout || '{}').claude : null;
    CLAUDE_UPDATE = c && c.latest && c.latest !== c.current && c.current === CLAUDE_VERSION ? { version: c.latest, via: 'mise' } : null;
  } catch {} finally { miseChecking = false; }
}
async function runSchedule() {
  // busy = hooks + pane merged (so "waiting on background agents" counts as busy); exists = ask tmux directly
  const busy = name => { const { state, ask } = claude.info(name); return state === 'working' || state === 'background' || (state === 'permission' && !ask?.async); };
  const exists = name => actions.sessionExists(name);
  const allow = j => !j.resume || autoresume.shouldFire({ enabled: !!settings.get().autoResume, job: j, rec: resumeRec(j.session), jobs: schedule.all() });
  const limited = name => schedule.atLimit(claude.info(name), limits.all());
  autoClear();
  const done = await schedule.run(busy, (name, text, msgId) => sessionSend(name, text, false, msgId), exists, allow, limited);
  for (const j of done) {
    if ((j.whenFree || j.resume) && j.state === 'done') continue;   // the session's own "done" push already covers it
    if (j.key?.startsWith(chatnotify.KEY) && j.error === 'session gone') continue;
    const ok = j.state === 'done'; const who = j.session.replace(/^claude-/, '').replace(nameSuffix(), ''); const at = Date.now(); const opened = j.session;
    if (pushAllowed('done', j.session)) pushOrHold('sched-' + j.id, { who, session: j.session, kind: 'done', push: { title: `${who} · scheduled ${ok ? 'done' : 'failed'}`, body: oneLine(ok ? j.prompts[0] : (j.error || ''), 80), url: `/?term=${encodeURIComponent(opened)}`, tag: 'sched-' + j.id }, check: { type: 'seen', session: opened, at } }); }
  if (done.length) setTimeout(tick, 200);
}
function planVerdict(a) {
  const d = planStore.detail(a.id);
  const rec = claude.get(a.session), live = headless.live(a.session);
  const busy = !live || live.stale || !!(live.lastResult && live.lastResult.interrupted) || holds(waitsFor(rec, live));
  return planAuto.check({ auto: a, rec, info: claude.info(a.session), busy, plan: d.error ? null : d, mode: (settings.get().prefs || {}).clearAfter || 'step', jobs: schedule.all() });
}
function planGoesOn(name) {
  const a = planAuto.all()[name];
  if (!a || a.stopping || !settings.get().plans) return false;
  const v = planVerdict(a);
  return v.act !== 'off' && !v.stuck;
}
function autoClear() {
  if (!settings.get().plans) return;
  const acted = Object.values(planAuto.all()).map(a => {
    const v = planVerdict(a);
    if (v.act === 'off') planAuto.remove(a.session);
    if (v.act === 'answer') headless.answer(a.session, v.rid, 'deny', null, v.message).catch(e => console.error('plan auto', e));
    if (v.act === 'clear' || v.act === 'go') { planAuto.fired(a.session, v.progressed); schedule.add(a.session, Date.now(), [...(v.act === 'clear' ? ['/clear'] : []), planAuto.continueMsg(a.topic)], { whenFree: true, auto: true }); }
    return v.act;
  });
  if (acted.some(act => act !== 'wait')) pushState(true);
}
const windowStarter = windowstart.create({ file: path.join(STATE, 'windowstart.json'), send: account => windowstart.ping(account, { bin: claudever.chatBin(), cwd: path.join(STATE, 'windowstart') }) });
const lastActivityOf = account => Object.values(usage.files()).reduce((m, r) => r.account === account && (r.last || 0) > m ? r.last : m, 0);
function startWindows() {
  const sends = windowStarter.tick({ settings: settings.get().windowStart, accounts: accounts(), limits: limits.all(), lastActivity: lastActivityOf });
  for (const p of sends) p.then(r => { pushState(false); if (r.ok) limits.refresh().then(() => pushState(false)); });
  if (sends.length) pushState(false);
}
const resumeRec = name => { const r = claude.get(name); if (!r) return null; const i = claude.info(name); return { ...r, state: i.state, model: i.model }; };
function planResume(name) {
  const p = autoresume.plan({ enabled: !!settings.get().autoResume, name, rec: resumeRec(name), limits: limits.all(), jobs: schedule.all(), now: Date.now() });
  if (!p) return;
  const r = schedule.add(p.session, p.at, [autoresume.PROMPT], { key: p.key, resume: { limitAt: p.limitAt, resetsAt: p.resetsAt } });
  if (r.ok && !r.existed) pushState(true);
}
// Weekly digest (Monday 09:00 local): sessions, cost per account, commits by you across all repos in the last 7 days.
async function myCommits(start, end) {
  const me = await git.author(); let commits = 0, projectsTouched = 0;
  for (const p of projects.filter(x => x.isGit)) { const r = await gitRead(p.path, ['log', `--since=${new Date(start).toISOString()}`, `--until=${new Date(end).toISOString()}`, '--author=' + me, '--no-merges', '--oneline'], { timeout: 8000 }); const n = r.stdout.split('\n').filter(Boolean).length; if (n) { commits += n; projectsTouched++; } }
  return { commits, projectsTouched };
}
let lastDigestDay = settings.get().lastDigestDay || '';
async function weeklyDigest() {
  const d = new Date(); if (d.getDay() !== 1 || d.getHours() < 9) return;
  const day = dayWindow(0).key; if (lastDigestDay === day) return; lastDigestDay = day; settings.update({ lastDigestDay: day });
  if (!(settings.get().notify || {}).digest) return;
  const u = usage.summary(); const { commits, projectsTouched } = await myCommits(dayWindow(7).start, Date.now());
  const sessions = Object.values(claude.all()).filter(r => Date.now() - (r.lastEventAt || 0) < 7 * 86400e3).length;
  push.notify({ title: '📊 Beast Code weekly', body: `${sessions} Claude sessions · $${u.total.week.toFixed(0)} API-equiv (${accounts().map(a => `${a} $${u[a].week.toFixed(0)}`).join(', ')}) · ${commits} commits in ${projectsTouched} repos`, url: '/', tag: 'digest' }).catch(() => {});
}
// Morning summary (08:00 local): what waits for you — sessions that need you, yesterday's spend + commits.
let lastDailyDay = settings.get().lastDailyDay || '';
async function dailySummary() {
  const d = new Date(); if (d.getHours() < 8) return;
  const day = dayWindow(0).key; if (lastDailyDay === day) return; lastDailyDay = day; settings.update({ lastDailyDay: day });
  const n = settings.get().notify || {}; if (n.daily === false) return;
  const need = snapshot.sessions.filter(s => s.claude && s.claude.needsYou).length;
  const y = dayWindow(1); const u = usage.summary(); const { commits } = await myCommits(y.start, y.end);
  const parts = []; if (need) parts.push(`${need} session${need > 1 ? 's' : ''} need you`); parts.push(`yesterday $${u.total.yesterday.toFixed(0)} · ${commits} commits`);
  push.notify({ title: '☀️ Good morning', body: parts.join(' · ').slice(0, 120), url: '/', tag: 'daily' }).catch(() => {});
}
// Nightly backup of the dashboard's own state (sessions, labels, push subscriptions, settings, schedule): state-backups/, keep 7, and 3 of those made before an update.
let lastBackupDay = '';
function backupState() {
  const day = dayWindow(0).key; if (lastBackupDay === day) return; lastBackupDay = day;
  const dir = path.join(__dirname, 'state-backups'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const out = path.join(dir, `state-${day}.tar.gz`); if (fs.existsSync(out)) return;
  run('tar', ['-czf', out, '-C', path.join(__dirname, 'state'), '--exclude=usage-cache.json', '--exclude=claude-lkg', '--exclude=app-updates.gz', '--exclude=thumbs', '--exclude=./recall', '--exclude=*apns.env*', '--exclude=push-ios.json*', '--exclude=push.json*', '--exclude=pairing.json*', '--exclude=local-token', '.'], { timeout: 60000 }).then(r => {
    if (!r.ok && r.code !== 1) return console.error('backup failed', r.stderr);
    fs.chmodSync(out, 0o600);
    pruneBackups(dir);
  }).catch(e => console.error('backup:', e.message));
}
// Auto-restore after a reboot, or when every session vanished at once while the dashboard runs (lib/autorestore.js).
const restoreDue = autorestore.create({ restorable: claude.restorable });
async function autoRestore(sessions) {
  if (TEST) return;   // a test copy / design preview never starts sessions in the real tmux
  const { list, wait } = restoreDue(sessions);
  if (!settings.get().autoRestore) return;
  if (wait) setTimeout(tick, wait);
  if (!list.length) return;
  console.log('auto-restore:', list.map(r => r.tmux).join(', '));
  for (const r of list) {
    try {
      const rec = claude.get(r.tmux), cut = autorestore.cutOff(rec, Date.now());
      const res = await actions.restoreClaude(rec); console.log('  ', r.tmux, res.ok ? 'ok' : res.error);
      if (!cut || !res.ok || res.existed) continue;
      let sent = await headless.send(r.tmux, autorestore.PROMPT);
      for (let i = 0; i < 15 && sent.error === 'chat runner is not reachable'; i++) { await new Promise(done => setTimeout(done, 1000)); sent = await headless.send(r.tmux, autorestore.PROMPT); }
      console.log('  ', r.tmux, sent.ok ? 'goes on with its last turn' : sent.error);
    } catch (e) { console.error('auto-restore', r.tmux, e); }
  }
  setTimeout(tick, 1500); setTimeout(tick, 4000);
}

function ctxOf(s) {
  const cl = s.claude; const lv = cl.mode === 'chat' ? headless.live(s.name) : null; const lc = lv && !lv.stale && lv.ctx;
  if (lc && lc.window) usage.learnWindow(lv.model || cl.model, lc.window);
  const used = lc && Number.isFinite(lc.used) ? lc.used : cl.usage && Number.isFinite(cl.usage.ctx) ? cl.usage.ctx : null;
  return used == null ? null : { used, ...usage.ctxLimits((lc && lc.window) || usage.ctxWindow(cl.model || (cl.usage && cl.usage.model)), cl.account, cl.model || (cl.usage && cl.usage.model)) };
}
function liveModel(s) {
  const lv = s.claude.mode === 'chat' ? headless.live(s.name) : null;
  if (!lv || lv.stale) return;
  if (lv.lastResult && lv.lastResult.interrupted) s.claude.interrupted = true;
  if (lv.model) s.claude.model = lv.model;
  const v = headless.liveVersion(lv, pathVersion()); if (v) s.claude.version = v;
  s.claude.wantVersion = claudever.status().using || CLAUDE_VERSION;
  if (lv.effort) s.claude.effort = lv.effort;
  s.claude.inbox = Array.isArray(lv.inbox) ? lv.inbox.length : 0;
}
// Claude sessions: peek at every claude-* pane, merge with hook state, keep the restore list current, scan usage.
let lastUsageScan = 0;
async function decorateClaude(snap, now) {
  const names = snap.sessions.map(s => s.name);
  // a Claude session is anything named claude-* (dashboard / `cs` helper) or whose foreground process is `claude` (started by hand)
  const isClaude = s => s.name.startsWith('claude-') || s.current === 'claude' || !!claude.get(s.name);
  const cl = snap.sessions.filter(isClaude).map(s => s.name);
  headless.watch(cl.filter(isChat));
  for (const n of cl) if (isChat(n)) { const L = headless.live(n); if (L && !L.stale && L.v >= 2) claude.followChat(n, L.sessionId); claude.noteTurn(n, L); }
  claude.reconcile(names, now);
  forgetDoneState();
  claude.refreshTitles();
  for (const s of snap.sessions) if (isClaude(s)) { const from = watching.watchedSince(s.name); if (from != null) claude.autoSeen(s.name, Date.now(), from); s.claude = claude.info(s.name); s.claude.usage = usage.bySession(s.claude.sessionId); s.claude.ctx = ctxOf(s); liveModel(s); s.claude.cache = usage.cacheOf(s.claude); Object.assign(s.claude, await whereIs(s)); if (s.claudeVersion) s.claude.version = s.claudeVersion; s.claude.waitingOn = waitsFor(claude.get(s.name), s.claude.mode === 'chat' ? headless.live(s.name) : terminalRoster(claude.get(s.name))); s.claude.status = statusOf(s.claude, s.claude.mode === 'chat' ? headless.live(s.name) : null, s.claude.waitingOn, { heardAt: headless.heardAt(s.name), ...cardWaits(s.name), cores: chatload.coresOf(s.name) }); if (s.claude.mode !== 'chat') rosterChanged(s.name); if (s.claude.state === 'needs-you' && holds(s.claude.waitingOn)) s.claude.needsYou = false; const long = longchat.of(s.name, s.claude, analytics.compactsOf(s.claude.sessionId), isBotSession(s.name)); if (long) s.claude.long = long; const st = settle.of(s.name); if (st && !settle.wake(s.name, s.claude.state, s.claude.doneAt || s.claude.since || 0)) { s.claude.settled = st; s.claude.needsYou = false; } }
  if (Date.now() - lastUsageScan > 30000) { lastUsageScan = Date.now(); usage.scan(Object.values(claude.all()).map(r => r.transcriptPath)).then(() => pushState(false)); }
}
// Where a Claude session actually works: its branch, and whether that is a git worktree apart from the project
// checkout (claude --worktree <name>, or a manual `git worktree add`). Branch lookups are cached per directory.
const whereCache = new Map();   // dir -> { branch, at }
function gitHead(dir) {
  try {
    let top = fs.realpathSync(dir), gd = null;
    for (;;) {
      const g = path.join(top, '.git'); let st = null; try { st = fs.statSync(g); } catch {}
      if (st) { gd = st.isDirectory() ? g : path.resolve(top, readSmall(g).match(/^gitdir:\s*(.+)$/m)[1].trim()); break; }
      const up = path.dirname(top); if (up === top) return { branch: null, top: null };
      top = up;
    }
    const m = readSmall(path.join(gd, 'HEAD')).match(/^ref:\s*refs\/heads\/(.+)$/m);
    return { branch: m ? m[1].trim() : null, top };
  } catch { return { branch: null, top: null }; }
}
async function whereIs(s) {
  const dir = s.claude.cwd || s.cwd; if (!dir) return {};
  const pr = projects.find(p => p.id === s.project);
  let c = whereCache.get(dir);
  if (!c || Date.now() - c.at > 20000) { c = { ...gitHead(dir), at: Date.now() }; whereCache.set(dir, c); }
  // a worktree = the session's git toplevel is not the project's checkout (claude --worktree lives in <repo>/.claude/worktrees/<name>)
  const wt = !!(pr && c.top && path.resolve(c.top) !== path.resolve(pr.path));
  return { branch: c.branch, worktree: wt ? { path: c.top, name: path.basename(c.top) } : null };
}
// first sentence-ish of a reply, markdown stripped, clipped
function oneLine(t, n = 80) {
  t = String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>|]+/g, '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.{20,}?[.!?])\s/); if (m && m[1].length <= n) t = m[1];
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}
// State transitions worth a phone buzz: Claude finished / needs permission / hit an error. At most one per session per 30 s.
const pushGate = require('./lib/pushgate').createPushGate();
// A chat that finishes while you read it isn't waiting for you: no done buzz, and it is marked seen right away.
const { createWatching, LONG_TTL, LINGER } = require('./lib/watching');
const watching = createWatching(undefined, undefined, LINGER);
const { createDonePush, createRosterWatch, fromNotification, waitingOn, liveRoster, marksAwaited, liveVerdict, holds, SETTLE, QUICK_TURN, MAX_WAIT, GUESS_WAIT } = require('./lib/donepush');
const { createDeliver, createHeldPush, createStillDue } = require('./lib/heldpush');
const bgroster = require('./lib/bgroster');
const bgProcs = require('./lib/bgprocs').createBgProcs();
const waitsFor = (r, live) => waitingOn(r, live, Date.now(), MAX_WAIT, bgProcs.kindOf);
function lookAtCommands(snap) {
  const names = snap.sessions.map(s => s.name);
  const tasks = names.flatMap(name => (terminalRoster(claude.get(name)) || headless.live(name) || {}).tasks || []);
  bgProcs.refresh(tasks.filter(t => t && t.kind === 'shell' && (!t.awaited || t.moved)).map(t => t.id), snap.ports);
}
const terminalRoster = r => { if (!r || r.mode === 'chat' || !r.transcriptPath) return null; const tasks = bgroster.forSession(r); return tasks ? { source: 'transcript', tasks } : null; };
// Should this event buzz? Respects the per-event toggles, quiet hours and muted sessions from settings.
function pushBlock(kind, tmux) {
  const n = settings.get().notify || {}; if (n[kind] === false) return 'turned off in settings';
  if (tmux && (settings.get().muted || []).includes(tmux)) return 'chat muted';
  if (tmux && claude.get(tmux)?.side) return 'side chat';
  if (tmux && kind === 'done' && settle.quiet(tmux)) return 'chat set aside';
  if (n.quietFrom && n.quietTo) { const d = new Date(); const cur = d.getHours() * 60 + d.getMinutes(); const [f, t] = [n.quietFrom, n.quietTo].map(x => { const [hh, mm] = x.split(':').map(Number); return hh * 60 + (mm || 0); });
    const quiet = f <= t ? (cur >= f && cur < t) : (cur >= f || cur < t); if (quiet) return 'quiet hours'; }
  return null;
}
const pushAllowed = (kind, tmux) => !pushBlock(kind, tmux);
function pushClear(kind, tmux, gate = kind) {
  const why = gate && pushGate.blocked(tmux, gate, Date.now()) ? 'one went out a moment ago' : pushBlock(kind, tmux);
  if (why) pushLog(tmux, kind, 'dropped', why);
  return !why;
}
const pushLogged = new Map();
function pushLog(session, event, decision, why = null, sent = undefined) {
  const row = `${decision}|${why}`, key = `${session}|${event}`;
  if (decision === 'waits' && pushLogged.get(key) === row) return;
  if (session) pushLogged.set(key, row);
  eventlog.log('push', { tmux: session, event, decision, why, sent });
}
const projOf = tmux => tmux.replace(/^claude-/, '').replace(nameSuffix(), '').replace(/-wt-.*$/, '').replace(/-\d+$/, '');
const chatTitle = r => r.label || r.title || (r.firstPrompt ? (r.firstPrompt.length > 40 ? r.firstPrompt.slice(0, 39) + '…' : r.firstPrompt) : 'New chat');
function whoOf(r) {
  if (/^claude-chat-\d{6}-\d{4}/.test(r.tmux)) return chatTitle(r);
  const proj = r.label || projOf(r.tmux);
  const both = Object.values(claude.all()).some(x => !x.gone && x.tmux !== r.tmux && x.account !== r.account && projOf(x.tmux) === proj);
  return proj + (both && r.account ? ` (${r.account})` : '');
}
function chatAskPush(name, req) {
  if (!req || !isChat(name)) return;
  const r = { ...(claude.get(name) || {}), tmux: name }; const who = whoOf(r);
  const question = req.kind === 'question';
  if (question && planGoesOn(name)) return;
  const title = question ? `Question · ${who}` : `Needs permission · ${who}`;
  const shown = question ? { body: oneLine(req.questions?.[0]?.question || req.what || 'Claude asks you something', 80), kind: 'question' } : push.permissionOf(req);
  if (pushClear('permission', name)) pushOrHold(name, { who, session: name, kind: 'permission', gate: 'permission', push: { title, ...shown, url: `/?term=${encodeURIComponent(name)}`, tag: name, session: name, since: req.at, ...push.askOf(req) }, check: { type: 'ask', session: name, rid: req.rid, at: req.at } });
  broadcast('ding', { tmux: name, state: 'permission', title });
}
const CARD_KINDS = { sudo: 'sudo', secret: 'secret', mac: 'delete' };
function cardWaits(name) {
  const card = secrets.pending().find(c => c.session === name);
  const needsKind = card ? CARD_KINDS[card.kind] || null : problems.unseen().some(p => p.session === name && (p.login || p.access)) ? 'login' : null;
  return { needs: !!card || !!needsKind, needsKind };
}
function secretAsked(card) {
  const who = whoOf({ ...(claude.get(card.session) || {}), tmux: card.session });
  const title = `${{ sudo: 'Needs your sudo password', mac: 'Wants to delete on your Mac' }[card.kind] || 'Needs a secret'} · ${who}`;
  const body = oneLine(card.kind === 'mac' ? [card.note, card.paths.join(', ')].filter(Boolean).join(' · ') : card.kind === 'sudo' ? card.command : `${card.name} for ${path.basename(card.file)}`, 80);
  if (pushClear('permission', card.session, null)) deliverPush({ title, body, url: `/?term=${encodeURIComponent(card.session)}`, tag: 'secret-' + card.id, session: card.session, kind: 'secret' }, [{ session: card.session, kind: 'secret', check: { type: 'secret', session: card.session, id: card.id, at: card.at } }]);
  broadcast('ding', { tmux: card.session, state: 'permission', title });
}
function problemReported(p) {
  if (!p.login && !p.access) return;
  const who = whoOf({ ...(claude.get(p.session) || {}), tmux: p.session });
  if (pushClear('problem', p.session)) pushOrHold('problem-' + p.id, { who, session: p.session, kind: 'problem', gate: 'problem', push: { title: `${p.login ? 'Needs a login' : 'Needs a key'} · ${who}`, body: oneLine(p.text.split('\n')[0], 80), url: `/?term=${encodeURIComponent(p.session)}`, tag: 'problem-' + p.id, session: p.session, kind: 'problem' }, check: { type: 'seen', session: p.session, at: p.at } });
}
headless.onEvent((name, o) => { if (o.ev === 'pending') chatAskPush(name, o.req); });
headless.onEvent((name, o) => claude.onRunner(name, o));
claude.onChange((ev, r, prev) => { if (!codexChat(r.tmux)) checkpoints.onChange(ev, r, prev); });
claude.onChange(statelog.onSessionChange);
claude.onNote((kind, r, fields) => eventlog.log(kind, { tmux: r.tmux, ...fields }));
headless.onEvent(eventlog.runnerEvents(headless.live));
claude.onChange((ev, r) => { if (settle.onChange(ev, r)) pushState(true); });
const rosterWatch = createRosterWatch();
const updatedWake = new Map();
const chatNotify = chatnotify.createChatNotify({
  sessionOf: claude.get, info: claude.info, live: headless.status, exists: actions.sessionExists, isBot: isBotSession, waitsFor, planGoesOn, jobs: schedule.all,
  updatedWake: name => updatedWake.get(name),
  turns: file => transcript.tail(file, 12).turns,
  refused: (name, text) => !!credentialRefusal(name, [text]),
  add: (session, text, key) => { schedule.add(session, Date.now(), [text], { whenFree: true, key }); pushState(true); },
});
const LONG_TURN = 120000;
function doneVerdict(name, since, owed) {
  const r = claude.get(name);
  if (!r || r.gone || r.state !== 'needs-you' || r.since !== since) return [false, 'the chat moved on'];
  if ((r.seenAt || 0) >= claude.doneAtOf(r, r.state, r.since) || watching.watched(name)) return [false, 'already seen'];
  const L = headless.live(name);
  const w = waitsFor(r, terminalRoster(r) || L);
  if (w.queued || w.busy) return [false, w.queued ? 'messages queued' : 'still working'];
  if (w.agents.length && w.source === 'hook') return [false, 'agents running'];
  const verdict = liveVerdict(L, updatedWake.get(name), Date.now(), owed);
  if (!verdict) return [false, 'stopped, or only a progress note'];
  if (w.agents.length || (w.shells.some(t => !t.guessed) && (w.source === 'transcript' || (w.source === 'live' && marksAwaited(L))))) return ['hold', w.agents.length ? 'agents running' : 'command running'];
  if (planGoesOn(name) || schedule.all().some(j => j.session === name && j.whenFree && j.state !== 'done' && j.state !== 'failed')) return ['hold', 'a plan or a scheduled task goes on'];
  if (watching.active()) return ['present', 'you are at the computer'];
  return w.shells.length ? ['wait', 'command running'] : [verdict, verdict === 'soon' ? 'a wake just came in' : null];
}
function doneSettled(name, since, owed = false) {
  const [verdict, why] = doneVerdict(name, since, owed);
  if (verdict !== true) pushLog(name, 'done', verdict ? 'waits' : 'dropped', why);
  return verdict;
}
function dingDone(name, since, title, tries = 3) {
  const r = claude.get(name);
  if (!r || r.state !== 'needs-you' || r.since !== since) return;
  const w = waitsFor(r, terminalRoster(r) || headless.live(name));
  if (w.agents.length || w.queued || w.shells.some(t => !t.guessed) || planGoesOn(name)) return;
  if (!w.shells.length) broadcast('ding', { tmux: name, state: 'needs-you', title });
  else if (tries) setTimeout(dingDone, 10000, name, since, title, tries - 1).unref();
}
function rosterChanged(name) {
  const r = claude.get(name); const L = headless.live(name);
  const src = terminalRoster(r) || (liveRoster(L) ? L : null);
  if (!r || !src) return;
  const w = waitsFor(r, src);
  const held = [...w.agents, ...w.shells].map(t => t.id);
  if (rosterWatch.check(name, held, src.tasks.map(t => t && t.id), r.askedAt)) donePush.soon(name);
}
function forgetDoneState() {
  for (const name of new Set([...updatedWake.keys(), ...rosterWatch.names(), ...donePush.names()])) {
    const r = claude.get(name);
    if (r && !r.gone) continue;
    updatedWake.delete(name); rosterWatch.forget(name); donePush.forget(name);
  }
}
function doneItem(name) {
  const r = { ...(claude.get(name) || {}), tmux: name };
  if (!pushClear('done', name)) return null;
  // One glance: "<project> · done" and ONE short line saying what the task was. No markdown dumps.
  const who = whoOf(r);
  const title = `${who} · done`;
  const body = oneLine(r.title || (fromNotification(r.lastPrompt) ? '' : r.lastPrompt) || r.lastMessage || 'finished', 80);
  return { who, session: name, kind: 'done', gate: 'done', push: { title, body, url: `/?term=${encodeURIComponent(name)}`, tag: name, session: name, kind: 'done', since: r.since }, check: { type: 'state', session: name, state: 'needs-you', since: r.since } };
}
function sendDone(name) {
  const item = doneItem(name);
  if (!item) return false;
  deliverPush(item.push, [item]);
}
function openCommands(name) {
  const r = claude.get(name) || {};
  const tasks = (terminalRoster(r) || headless.live(name) || {}).tasks || [];
  return tasks.filter(t => t && (t.kind === 'shell' || t.kind === 'monitor') && Number(t.startedAt) >= (r.askedAt || 0)).map(t => t.id);
}
const donePush = createDonePush({ openWork: openCommands, maxWait: GUESS_WAIT + SETTLE, ready: doneSettled, send: sendDone, onPark: () => saveHeld() });
function deliverPush(payload, items) {
  const now = Date.now();
  for (const x of items) if (x.gate) pushGate.sent(x.session, x.gate, now);
  sendPush(payload, items).catch(e => console.error('push', e));
}
const still = createStillDue({ get: claude.get, live: headless.live, watched: name => watching.watched(name), secret: id => secrets.pending().some(a => a.id === id) });
const sendPush = createDeliver({
  send: payload => push.notify(payload), still: x => still(x) && pushAllowed(x.kind, x.session),
  onEnd: (payload, items, { sent, why }) => {
    if (sent) console.log(`push: ${payload.title} -> ${sent}`);
    else if (why) console.error(`push: not delivered: ${why}`);
    for (const x of items) pushLog(x.session, x.kind, sent ? 'sent' : 'not delivered', sent ? null : why, sent);
  },
});
const heldPush = createHeldPush({ still, allowed: x => !(x.gate && pushGate.blocked(x.session, x.gate, Date.now())) && pushAllowed(x.kind, x.session), deliver: deliverPush, onDrop: x => pushLog(x.session, x.kind, 'dropped', 'no longer needed after the wait') });
function pushOrHold(key, item) { if (!watching.active()) return deliverPush(item.push, [item]); heldPush.hold(key, item); pushLog(item.session, item.kind, 'waits', 'you are at the computer'); saveHeld(); }
async function releaseHeld() {
  const done = [];
  await donePush.release(name => { const item = doneItem(name); if (!item) return false; done.push(item); });
  heldPush.release(done);
  saveHeld();
}
const HELD_FILE = path.join(STATE, 'held-push.json');
const heldSaved = { json: null };
function saveHeld() {
  const data = { held: heldPush.list(), parked: donePush.parked(), pending: donePush.pending(), sent: donePush.sent() };
  const json = JSON.stringify(data);
  if (json === heldSaved.json) return;
  try { writeJson(HELD_FILE, data); heldSaved.json = json; } catch (e) { console.error('held push save', e); }
}
function restoreHeld() {
  const data = readJson(HELD_FILE, {}) || {};
  heldPush.load(data.held); donePush.restore(data.parked); donePush.restore(data.pending, false); donePush.restoreSent(data.sent);
  if (heldPush.list().length || donePush.parked().length) setTimeout(() => { if (!watching.active()) releaseHeld().catch(e => console.error('held push', e)); }, LONG_TTL).unref();
}
restoreHeld();
watching.onChange(on => { if (!on) releaseHeld().catch(e => console.error('held push', e)); });
setInterval(() => { try { watching.check(); saveHeld(); } catch (e) { console.error('watching', e); } }, 5000).unref();
headless.onEvent((name, o) => {
  const wake = o.ev === 'wake' || o.ev === 'result' ? o.wake : null;
  if (wake && wake.outcome === 'updated') updatedWake.set(name, wake.at || Date.now());
  if (wake && wake.taskId && (wake.outcome === 'completed' || wake.outcome === 'failed')) donePush.ended(name, wake.taskId);
  if (o.ev === 'result' && o.end !== 'wake' && o.interrupted) donePush.forgo(name, (claude.get(name) || {}).askedAt || null);
  if (['tasks', 'wake', 'result', 'snapshot'].includes(o.ev)) rosterChanged(name);
});
claude.onChange((ev, r, prev) => {
  if (r.state !== 'needs-you' && donePush.cancel(r.tmux)) pushLog(r.tmux, 'done', 'dropped', 'the chat went on');
  const spent = r.since - prev.since;
  if (['working', 'background', 'permission'].includes(prev.state)) donePush.worked(r.tmux, spent);
  if (r.side) return;
  if (r.state === 'limit') limits.refresh().then(() => { if (isChat(r.tmux)) planResume(r.tmux); pushState(false); });   // the plan numbers just changed: show the fresh reset time right away
  if (!['needs-you', 'permission', 'error', 'limit'].includes(r.state)) return;
  if (r.state === 'needs-you' && prev.state !== 'working' && prev.state !== 'background' && !(prev.state === 'permission' && ev === 'Stop')) return;
  const now = Date.now();
  const who = whoOf(r);
  const title = r.state === 'permission' ? `Needs permission · ${who}` : r.state === 'error' ? `${who} · error` : r.state === 'limit' ? `${who} · usage limit` : `${who} · done`;
  const watched = r.state === 'needs-you' && watching.watched(r.tmux, now);
  if (watched) setTimeout(() => { claude.seen(r.tmux); pushState(true); }, 0);   // after the other listeners saw needs-you
  if (r.state === 'needs-you') {
    // Quick turns (under 20 s) don't buzz the phone — the ding in the open dashboard is enough for those.
    const started = r.askedAt || r.promptAt;
    const quick = started && r.stopAt && r.stopAt - started < QUICK_TURN;
    const left = terminalRoster(r);
    if (left) donePush.stillOpen(r.tmux, left.tasks.map(t => t.id));
    if (quick || watched || isBotSession(r.tmux)) pushLog(r.tmux, 'done', 'dropped', watched ? 'open on a screen' : quick ? 'a short turn' : 'a bot');
    else if (donePush.schedule(r.tmux, r.since, r.askedAt || null, !fromNotification(r.lastPrompt) || spent >= LONG_TURN)) { rosterChanged(r.tmux); saveHeld(); }
    else pushLog(r.tmux, 'done', 'dropped', 'already sent for this message');
    if (snapshotReady) lookAtCommands(snapshot);
    dingDone(r.tmux, r.since, title);
  } else {
    const kind = r.state;
    const body = r.state === 'permission' ? oneLine(r.lastTool || 'wants to run a tool', 80)
      : r.state === 'limit' ? oneLine((r.lastMessage || '').replace(/^.*?(resets?[^.]*).*$/i, '$1') || `${r.account || ''} account`, 80)
      : oneLine(r.lastMessage || 'API error', 80);
    const since = r.since;
    const elsewhere = (kind === 'permission' && isChat(r.tmux)) || (kind === 'error' && planGoesOn(r.tmux));
    if (!elsewhere && pushClear(kind, r.tmux)) pushOrHold(r.tmux, { who, session: r.tmux, kind, gate: kind, push: { title, body, url: `/?term=${encodeURIComponent(r.tmux)}`, tag: r.tmux, session: r.tmux, kind, since }, check: { type: 'state', session: r.tmux, state: kind, since } });
  }
  if (r.state !== 'needs-you') broadcast('ding', { tmux: r.tmux, state: r.state, title });
  setTimeout(tick, 150);
});

async function statsTick() { try { const s = await sys.sample(); let table = null; try { table = await probe.procs(); s.hogs = hogs.sample(Date.now(), table, sys.gpuProcs()); } catch (e) { s.hogs = []; } loadOfChats(s, table); sys.tempsSample(s); systemAlerts(s); broadcast('stats', s); } catch (e) { console.error('stats failed', e); } }
function loadOfChats(s, table) {
  try {
    const sessions = snapshot.sessions.filter(x => x.name.startsWith('claude-') || claude.get(x.name)).map(({ name }) => ({ name, title: whoOf({ ...claude.get(name), tmux: name }), panes: rt.panesOf(n => n === name) }));
    chatload.sample(Date.now(), { sessions, table, ncpu: s.cpu.count });
    s.cpuBy = chatload.cpuBy(s.cpu.pct);
  } catch (e) { console.error('chat load', e); }
}
// Phone buzz when the machine itself is in trouble: CPU too hot, memory nearly gone, a process pinning many cores for
// a long time, the battery running low. Each alert at most once per 30 min (per process: once per its life; battery:
// at 25 % and 10 % once per discharge, lib/batalert.js), under the 'system' toggle and its quiet hours.
const sysAlertAt = new Map(); let hotSince = null;
const batAlert = require('./lib/batalert').createBatteryAlert();
function systemAlerts(s) {
  const now = Date.now(); const once = (key, gap, fn) => { if (now - (sysAlertAt.get(key) || 0) < gap) return; sysAlertAt.set(key, now); if (pushAllowed('system')) fn(); };
  const t = s.cpu.temp; hotSince = t >= 90 ? (hotSince || now) : null;
  const host = settings.get().serverName || require('os').hostname();
  if (hotSince && now - hotSince > 60000) once('temp', 30 * 60e3, () => push.notify({ title: `🔥 ${host} CPU ${t.toFixed(0)}°C`, body: chatload.alertBody(s.cpuBy), url: '/?view=home', tag: 'sys-temp' }).catch(() => {}));
  const availPct = s.mem.total ? (s.mem.total - s.mem.used) / s.mem.total * 100 : 100;
  if (availPct < 6) once('mem', 30 * 60e3, () => push.notify({ title: `🧠 ${host} memory ${Math.round(100 - availPct)}% used`, body: oneLine(s.hogs.slice().sort((a, b) => b.rss - a.rss).slice(0, 2).map(x => x.name + ' ' + (x.rss / 2 ** 30).toFixed(1) + ' GB').join(' · ') || 'check Home', 80), url: '/?view=home', tag: 'sys-mem' }).catch(() => {}));
  const b = s.battery, left = b?.minsLeft ? (b.minsLeft < 60 ? b.minsLeft + ' min' : Math.floor(b.minsLeft / 60) + ' h' + (b.minsLeft % 60 ? ' ' + b.minsLeft % 60 + ' min' : '')) + ' left · ' : '';
  if (batAlert.check(b) && pushAllowed('system')) push.notify({ title: `🪫 ${host} battery ${b.pct}%`, body: left + (b.ac ? 'the charger can\'t keep up' : 'plug it in'), url: '/?view=home', tag: 'sys-battery' }).catch(() => {});   // in quiet hours the push is skipped, not saved for later
  for (const hg of s.hogs) if (hg.cpu >= 300 && hg.heavyFor > 10 * 60e3) once('hog-' + hg.pid, 24 * 3600e3, () => push.notify({ title: `🐷 ${hg.name} · ${hg.cpu}% CPU`, body: oneLine(chatload.hogBody(hg), 160), url: '/?view=home', tag: 'hog-' + hg.pid }).catch(() => {}));
}

// ---- pace: full speed only while someone is watching ----
/*
 One `tick` walks the whole process table (a few hundred pids, ~30 ms synchronous, blocks the
 event loop) plus one `ss` spawn — no reason to do that 20 times a minute all night for nobody.

 The server already knows who is listening: the SSE clients in `clients`. With none connected the
 pace drops to 30 s.

 Why 30 s and not a minute: `tick` treats a gap larger than 45 s as the machine waking from
 suspend. A slower idle pace would trigger that every cycle.

 `statsTick` is not stopped entirely but slowed to 30 s: it is cheap (three files from /proc),
 and the chart history would otherwise have a hole exactly over the night — you could not tell
 whether the server was doing anything while you were away.
*/
const PACE = { live: { tick: 3000, stats: 2000 }, idle: { tick: 30000, stats: 30000 } };
let tickTimer = null, statsTimer = null, wasWatched = null;

function setPace() {
  const watched = clients.size > 0;
  if (wasWatched === watched) return;
  wasWatched = watched;
  const t = watched ? PACE.live : PACE.idle;
  clearInterval(tickTimer); clearInterval(statsTimer);
  tickTimer = setInterval(tick, t.tick);
  statsTimer = setInterval(statsTick, t.stats);
  console.log(`pace: ${watched ? 'live' : 'idle'} (tick ${t.tick}ms, stats ${t.stats}ms, clients ${clients.size})`);
  // The first viewer must not wait for the interval.
  if (watched) { tick(); statsTick(); }
}

// ---- http ----
// The first access control: the request must come from this machine or from the tailnet. The second is lib/pairing.js, which
// refuses nothing until the owner turns it on; until then whoever reaches this port can run commands. `allowedPrefixes` in
// settings.json adds other private ranges (a WireGuard net, a LAN) as plain string prefixes, e.g. ["10.8.0."].
function allowed(req) {
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return true; // tailscale CGNAT 100.64.0.0/10
  if (ip.startsWith('fd7a:115c:a1e0:')) return true;
  { const ap = settings.get().allowedPrefixes; for (const p of Array.isArray(ap) ? ap : []) if (typeof p === 'string' && p && ip.startsWith(p)) return true; }
  return false;
}
// Anti cross-site / DNS-rebinding guard. The IP allow-list above only says "this request came from the tailnet" — but a
// web page open in your laptop's or phone's browser ALSO comes from the tailnet, so any site could POST to /api/shell,
// /api/claude… or read the dashboard. So: the Host must be one of our own names, and a browser request must be same-host
// (Origin host:port) and not cross-site. An IP literal is always fine (a rebinding attack sends the attacker's domain as Host);
// our own names are this machine's short name and its tailnet; any other name for the server goes in `publicHost` or `allowedHosts` in state/settings.json.
const hostName = h => { h = String(h || '').toLowerCase(); const v6 = h.match(/^\[([^\]]+)\]/); return v6 ? v6[1] : h.replace(/:\d+$/, ''); };
const hostPort = h => String(h || '').toLowerCase().replace(/:(80|443)$/, '');   // host[:port], default ports dropped
function hostOk(req) {
  const n = hostName(req.headers.host), s = settings.get();
  const own = (expose.tailscaleName() || '').toLowerCase(), short = x => x.split('.')[0];
  if (n === 'localhost' || n === short(require('os').hostname().toLowerCase()) || (own && n === short(own))) return true;
  if (n.endsWith('.ts.net') && (!own || n.endsWith(own.slice(own.indexOf('.'))))) return true;
  if (require('net').isIP(n)) return true;   // IPv4 / IPv6 literal
  const extra = Array.isArray(s.allowedHosts) ? s.allowedHosts : [];
  return [s.publicHost, ...extra].some(x => typeof x === 'string' && x && hostName(x) === n);
}
// Origin must be exactly this host:port — another port on the same host (a forwarded dev server, any app on your own
// localhost when you use an SSH tunnel) is another site.
// /api also takes only same-origin fetches (Sec-Fetch-Site): a page on another port of the same host is "same-site".
function sameOrigin(req, path) {
  const o = req.headers.origin;
  if (o !== undefined) {
    let u; try { u = new URL(o); } catch { return false; }
    if (hostPort(u.host) !== hostPort(req.headers.host)) return false;
  }
  const sfs = req.headers['sec-fetch-site'];
  if (path.startsWith('/api/') && sfs && sfs !== 'same-origin' && sfs !== 'none') return false;
  return true;
}
const GZIP_TYPE = /^(text\/|application\/(json|manifest\+json)|image\/svg)/;
function wantsGzip(req) { return !!req && /\bgzip\b/.test(req.headers['accept-encoding'] || ''); }
function wantsBrotli(req) { return /\bbr\b/.test(req.headers['accept-encoding'] || ''); }
function send(res, code, headers, body, level = 1) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  if (buf.length > 1400 && GZIP_TYPE.test(headers['content-type'] || '') && wantsGzip(res.req)) {
    const z = zlib.gzipSync(buf, { level });
    res.writeHead(code, { ...headers, 'content-encoding': 'gzip', vary: 'accept-encoding', 'content-length': z.length }); return res.end(z);
  }
  res.writeHead(code, { ...headers, vary: 'accept-encoding', 'content-length': buf.length }); res.end(buf);
}
function json(res, code, obj) { send(res, code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, JSON.stringify(obj)); }
const staticGz = new Map();
function sendStatic(req, res, fp, url) {
  const st = fs.statSync(fp); if (!st.isFile()) return json(res, 404, { error: 'not found' }); const type = MIME[path.extname(fp)] || 'application/octet-stream';
  const etag = `W/"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
  const headers = { 'content-type': type, 'cache-control': url.searchParams.has('v') ? 'private, max-age=31536000, immutable' : 'no-cache', etag };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  if (!GZIP_TYPE.test(type)) { res.writeHead(200, { ...headers, 'content-length': st.size }); return fs.createReadStream(fp).on('error', () => res.destroy()).pipe(res); }
  const raw = fs.readFileSync(fp);
  if (!wantsGzip(req) || raw.length <= 1400) return send(res, 200, headers, raw);
  let c = staticGz.get(fp);
  if (!c || c.etag !== etag) { c = { etag, gz: zlib.gzipSync(raw, { level: 9 }) }; staticGz.set(fp, c); }
  res.writeHead(200, { ...headers, 'content-encoding': 'gzip', vary: 'accept-encoding', 'content-length': c.gz.length }); res.end(c.gz);
}
const body = readBody;
const SSE_HEADERS = { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' };
function sse(res) { res.writeHead(200, SSE_HEADERS); res.write(': hi\n\n'); }
function sseGzip(res, drop) {
  res.writeHead(200, { ...SSE_HEADERS, 'content-encoding': 'gzip', vary: 'accept-encoding' });
  res.gz = zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH });
  res.gz.on('error', e => { console.error('event stream: gzip failed', e.message); drop(res); });
  res.gz.pipe(res); res.gz.write(': hi\n\n');
}
const proj = id => projects.find(p => p.id === id);

// ---- Whisper on demand ----
let whisperInfo = null;   // last /health answer: { idle, exitIn } — shown in the recording sheet
function whisperHealth() { return new Promise(res => { const r = require('http').get({ host: '127.0.0.1', port: 8790, path: '/health', timeout: 800 }, up => { let d = ''; up.on('data', x => d += x); up.on('end', () => { try { whisperInfo = JSON.parse(d); } catch { whisperInfo = null; } res(up.statusCode === 200); }); }); r.on('error', () => { whisperInfo = null; res(false); }); r.on('timeout', () => { r.destroy(); res(false); }); }); }
const whisper = createWhisper({ root: ROOT, home: require('os').homedir(), run, health: whisperHealth });
if (!process.env.BD_TEST) whisper.stopOrphan().catch(e => console.error('whisper stopOrphan:', e.message));
// UI build version = newest mtime of the files the page is made of. Open pages poll /api/version and reload
// themselves (when idle) once it changes, so a phone never runs an old index.html against a new app.js.
const bundle = createBundle(PUBLIC), bundled = new Map(), uiVersion = bundle.version;
const deviceCache = () => (readJson(path.join(STATE, 'settings.json'), {}, false) || {}).deviceCache !== false;
function bundleOf(f, v) {
  let c = bundled.get(f);
  if (c && c.v === v) return c;
  const raw = Buffer.from(bundle.read(f));
  c = { v, raw, gz: zlib.gzipSync(raw, { level: 9 }) }; bundled.set(f, c);
  zlib.brotliCompress(raw, (err, br) => { if (!err) c.br = br; });
  return c;
}
function warmBundles(files) {
  const v = uiVersion();
  for (const f of files) try { bundleOf(f, v); } catch {}
}
if (!process.env.BD_TEST) warmBundles(bundle.files);
function sendBundle(req, res, f, url) {
  const v = uiVersion(), etag = `W/"${v}"`;
  const headers = { 'content-type': MIME[path.extname(f)], 'cache-control': url.searchParams.get('v') === v ? 'private, max-age=31536000, immutable' : 'no-cache', etag };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  const c = bundleOf(f, v), br = wantsBrotli(req) && c.br;
  if (!br && !wantsGzip(req)) return send(res, 200, headers, c.raw);
  const z = br || c.gz;
  res.writeHead(200, { ...headers, 'content-encoding': br ? 'br' : 'gzip', vary: 'accept-encoding', 'content-length': z.length }); res.end(z);
}
// ~/Downloads on the server, browsed with the same file explorer as a project's Files tab (id "_downloads")
const DOWNLOADS = { id: '_downloads', name: 'downloads', path: path.join(require('os').homedir(), 'Downloads'), isGit: false, parent: null, rel: '' };
const fsRoot = async (id, rel) => {
  if (id === '~dev') { const dev = settings.get().devRoot; return roots.loosePicture(rel, dev) ? { id, name: 'dev', path: dev, isGit: false, parent: null, rel: '' } : null; }
  if (id === '_pasted') { try { fs.mkdirSync(pastedDir(), { recursive: true, mode: 0o700 }); } catch {} return { id, name: 'pasted', path: pastedDir(), isGit: false, parent: null, rel: '' }; }
  if (id !== '_downloads') return roots.rootOf(id);
  try { fs.mkdirSync(DOWNLOADS.path, { recursive: true }); } catch {}   // a fresh server may have no ~/Downloads yet
  return DOWNLOADS;
};
const locateFile = abs => {
  const under = base => abs.startsWith(base + path.sep);
  if (under(DOWNLOADS.path)) return { id: '_downloads', rel: path.relative(DOWNLOADS.path, abs) };
  if (under(pastedDir())) return { id: '_pasted', rel: path.relative(pastedDir(), abs) };
  const hit = roots.locate(abs);
  if (hit) return { id: hit.rootId, rel: hit.rel };
  const owner = projects.filter(p => under(p.path)).sort((a, b) => b.path.length - a.path.length)[0];
  if (owner) return { id: owner.id, rel: path.relative(owner.path, abs) };
  const { devRoot } = settings.get(), dev = [devRoot, roots.realp(devRoot)].find(under);
  return dev ? { id: '~dev', rel: path.relative(dev, abs) } : null;
};
const planSessions = () => Object.values(claude.all()).filter(r => r && !r.gone && r.cwd).map(r => ({ name: r.tmux, cwd: r.cwd }));
function releaseGoneClaims() {
  planStore.pruneClaims([...Object.keys(claude.all()), ...(snapshot?.sessions || []).map(x => x.name)]);
}
function planFinishedPush(r) {
  if (!pushAllowed('plan')) return false;
  push.notify({ title: `${r.title} · plan finished`, body: 'Archive it, or keep it open?', url: `/?view=home&plan=${encodeURIComponent(r.id)}`, tag: 'plan-' + r.id, kind: 'plan', plan: r.id }).catch(() => {});
  return true;
}
function planSweep() {
  try {
    if (!planOps.allowed()) return;
    releaseGoneClaims();
    planStore.sweep(planFinishedPush, { projects });
  } catch (e) { console.error('plan sweep', e); }
}
const installs = installcount.create({ version: appVersion, settings, onChange: () => pushState(false) });
const dashUpdate = dashupdate.create({
  version: appVersion, root: __dirname, port: () => settings.get().port, settings,
  startChat: b => TEST ? { status: 409, body: { error: 'a test copy never updates itself' } } : newChat(b),
  chatAlive: name => !snapshotReady || snapshot.sessions.some(s => s.name === name),
  countInstall: installs.tick,
  onChange: () => pushState(false),
  ...(TEST ? { originUrl: async () => 'https://github.com/test/test.git', fetchRelease: async () => readJson(process.env.BD_FAKE_RELEASE || '', null) } : {}),
});
if (!TEST) { dashUpdate.watch(); appUpdates.watch(); }
else if (process.env.BD_FAKE_RELEASE) dashUpdate.check().catch(e => console.error('beast code update check:', e.message));
async function saveSettings(b) {
  if (b.mac !== undefined) return { error: 'mac: use Settings → Connection → Connect a Mac' };
  if (b.idleStopHours !== undefined && !idlestop.validHours(b.idleStopHours)) return { error: 'idleStopHours: 0 (off) or 1 to 72 hours' };
  if (b.idleKeep !== undefined && !idlestop.validKeep(b.idleKeep)) return { error: 'idleKeep must be a list of up to 200 names' };
  const plansBefore = !!settings.get().plans;
  const checked = settings.checkLogins(b, b.accounts ? specialists.list().filter(x => x.name.includes('-')).map(x => x.name.split('-').pop()) : []); if (checked.error) return { error: checked.error };
  const navError = settings.checkNav(b) || settings.checkMemory(b); if (navError) return { error: navError };
  const known = (settings.get().accounts || []).map(a => a.id), added = (checked.patch.accounts || []).map(a => a.id).filter(id => !known.includes(id));
  for (const id of added) { const error = logins.addFolder(id, checked.patch); if (error) return { error }; }
  const ids = ['personal', 'company', ...(checked.patch.accounts || settings.get().accounts || []).map(a => a.id)];
  const s = settings.update(b.windowStart ? { ...checked.patch, windowStart: windowstart.clean({ ...settings.get().windowStart, ...b.windowStart }, settings.get().windowStart, ids) } : checked.patch);
  if (b.autoResume === false) schedule.cancelResume();
  if (b.accounts) { ACCTS = null; const fresh = (checked.patch.accounts || []).map(a => a.id).filter(id => !limits.all()[id]); if (fresh.length) limits.refresh(true, fresh).then(() => pushState(false)); }
  for (const id of added) authLogin.api('check', { account: id });
  if (!TEST) { try { const hooks = require('./bin/install-hooks'); if (b.accounts || b.pastedGuard !== undefined) hooks.run({ root: __dirname, plans: !!s.plans, pastedGuard: s.pastedGuard, settings: s, log: msg => console.log('hooks:', msg) }); else hooks.syncPlans(plansBefore, s.plans, { root: __dirname, settings: s, log: msg => console.log('plans hook:', msg) }); } catch (e) { console.error('plans hook:', e.message); } }
  if (b.devRoot || b.scanDepth) await rescan();
  pushState(true);
  return { settings: s };
}
const IN_DASHBOARD = 'a chat cannot do this, only you in the dashboard';
const answering = new Map();
function hangUp(self, drop) { for (const [res, device] of answering) if (res !== self && drop(device)) res.destroy(); }
async function pairApi(req, res, parts, device) {
  const route = `${req.method} ${parts.slice(1).join('/')}`;
  if (route === 'GET ') return json(res, 200, { mode: pairing.mode(), paired: !!device });
  if (route === 'GET devices') {
    const withPush = new Set(push.devices().map(d => d.device));
    return json(res, 200, { mode: pairing.mode(), me: device?.id || null, devices: pairing.devices().map(d => ({ ...d, push: withPush.has(d.id) })), callers: pairing.unpaired(), codeUntil: pairing.codeUntil(), loosePush: push.devices().filter(d => !d.device).length });
  }
  if (req.method !== 'POST') return json(res, 404, { error: 'not found' });
  const b = await body(req, 1e4);
  if (route === 'POST ') {
    const r = pairing.pair(b || {}, req); if (!r.ok) return json(res, r.status, { ok: false, error: r.error });
    eventlog.log('device-paired', { id: r.id });
    if (b.kind === 'app') await firstRun.mark('phone');
    if (b.kind === 'tool') return json(res, 200, { ok: true, id: r.id, token: r.token });
    res.setHeader('set-cookie', cookieOf(req, r.token));
    return json(res, 200, { ok: true, id: r.id });
  }
  if (!device && !(['POST code', 'POST remove'].includes(route) && pairing.mode() !== 'on')) return json(res, 403, { error: 'Only a paired device, or bin/bd-pair on the machine, can do this' });
  if (route === 'POST code') return json(res, 200, { ...pairing.newCode(), address: await expose.httpsAddress(settings.get().port) });
  if (route === 'POST remove') {
    if (!pairing.remove(b?.id)) return json(res, 404, { error: 'unknown device' });
    eventlog.log('device-removed', { id: b.id });
    push.removeWhere(id => id === b.id);
    if (device?.id === b.id) res.setHeader('set-cookie', cookieOf(req, null));
    json(res, 200, { ok: true });
    return hangUp(res, d => d?.id === b.id);
  }
  if (route === 'POST require') {
    if (typeof b?.on !== 'boolean') return json(res, 400, { error: 'on: true or false' });
    const r = pairing.setRequire(b.on); if (!r.ok) return json(res, r.status, { ok: false, error: r.error });
    eventlog.log('pairing-required', { on: b.on });
    if (b.on) { push.removeWhere(id => !id); hangUp(res, d => !d); }
    return json(res, 200, r);
  }
  return json(res, 404, { error: 'not found' });
}
async function api(req, res, url, device) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after 'api'
  const m = req.method;
  if (await specialistApi.handle(req, res, parts, url, json)) return;
  if (await secrets.handle(req, res, parts, json)) return;
  if (await problems.handle(req, res, parts, json)) return;
  if (await setup.handle(req, res, parts, json)) return;
  if (await firstRun.handle(req, res, parts, json)) return;
  if (m === 'POST' && parts[0] === 'setup' && parts[1] === 'scan' && !parts[2]) { req.resume(); const r = setupScan.start(); return r.ok ? json(res, 200, setup.status()) : json(res, 409, { error: r.error }); }
  if (m === 'GET' && parts[0] === 'state') return json(res, 200, stateObj());
  if (m === 'GET' && parts[0] === 'whats-new' && !parts[1]) return json(res, 200, whatsNewBody());
  if (m === 'POST' && parts[0] === 'whats-new' && parts[1] === 'seen') { settings.update({ seenVersion: appVersion() }); return json(res, 200, whatsNewBody()); }
  if (m === 'GET' && parts[0] === 'events') {
    if (!base) pushNow(true);
    if (wantsGzip(req)) sseGzip(res, dropClient); else sse(res);
    const out = res.gz || res;
    clients.add(res); setPace();
    out.write(`event: state\ndata: ${JSON.stringify({ ...base, seq: baseSeq })}\n\n`);
    out.write(`event: history\ndata: ${JSON.stringify(sys.history())}\n\n`);
    if (sys.latest()) out.write(`event: stats\ndata: ${JSON.stringify(sys.latest())}\n\n`);
    res.ka = setInterval(() => { try { out.write('event: ping\ndata: 1\n\n'); } catch { dropClient(res); } }, 20000);
    req.on('close', () => dropClient(res));
    return;
  }
  if (m === 'GET' && parts[0] === 'hl-live' && parts[1]) {
    const name = decodeSeg(parts[1]); if (name === null) return json(res, 400, { error: 'bad name' }); if (!SAFE_NAME.test(name) || !isChat(name)) return json(res, 404, { error: 'not a chat session' });
    if (wantsGzip(req)) sseGzip(res, r => r.destroy()); else sse(res);
    const to = res.gz || res;
    const out = groupDeltas(o => { try { if (backlog(res) > MAX_CLIENT_BACKLOG) return res.destroy(); to.write(`event: ${o.ev}\ndata: ${JSON.stringify(o)}\n\n`); if (o.forgotten) to.end(); } catch {} });
    const snap = headless.live(name); if (snap) out.send(snap);
    const off = headless.subscribe(name, out.send);
    const ka = setInterval(() => { try { to.write('event: ping\ndata: 1\n\n'); } catch {} }, 15000);
    req.on('close', () => { off(); out.stop(); clearInterval(ka); if (res.gz) res.gz.destroy(); });
    return;
  }
  if (m === 'GET' && parts[0] === 'pane' && parts[1]) {
    const name = decodeSeg(parts[1]); if (name === null || !SAFE_NAME.test(name)) return json(res, 400, { error: 'bad name' });
    const text = await actions.paneText(name); if (text === null) return json(res, 404, { error: 'no such session' });
    return json(res, 200, { text });
  }
  if (m === 'GET' && parts[0] === 'glance' && parts[1]) {
    const name = decodeSeg(parts[1]); if (name === null || !SAFE_NAME.test(name)) return json(res, 400, { error: 'bad name' });
    const s = snapshot.sessions.find(x => x.name === name && x.claude); if (!s) return json(res, 404, { error: 'no such chat' });
    return json(res, 200, glance.read(name, { info: s.claude, live: isChat(name) ? headless.live(name) : null, ports: [...new Set(s.ports.filter(p => !p.ephemeral).map(p => p.port))] }));
  }
  if (m === 'POST' && parts[0] === 'git' && parts[1] && parts[2] === 'op' && parts.length === 3) {
    const b = await body(req, 1e6);
    const r = await gitops.op(parts[1], b);
    if (r.status === 200) { await refreshGitOne(parts[1]).catch(() => {}); pushState(true); }
    return json(res, r.status, r.body);
  }
  if (m === 'GET' && parts[0] === 'git' && parts[1] && parts[2] === 'log') {
    const dir = await gitops.rootDir(parts[1]); if (!dir) return json(res, 404, { error: 'no project' });
    return json(res, 200, await gitops.log(dir, { skip: url.searchParams.get('skip'), limit: url.searchParams.get('limit') }));
  }
  if (m === 'GET' && parts[0] === 'git' && parts[1] && parts[2] === 'branches') {
    const p = await roots.rootOf(parts[1]); if (!p) return json(res, 404, { error: 'no project' });
    const dir = await gitops.rootDir(parts[1]);
    return json(res, 200, dir ? await gitops.branches(dir) : {});
  }
  if (m === 'GET' && parts[0] === 'git' && parts[1] && parts[2] === 'diff') {
    const p = await roots.rootOf(parts[1]); if (!p) return json(res, 404, { error: 'no project' });
    const file = gitops.safeFile(p.path, url.searchParams.get('file')); const kind = url.searchParams.get('kind') || 'unstaged';
    if (file === null) return json(res, 400, { error: 'bad path' });
    return json(res, 200, await git.fileDiff(p.path, file, kind, url.searchParams.get('ws') === '1'));
  }
  if (m === 'GET' && parts[0] === 'git' && parts[1] && parts[2] === 'commit' && parts[3]) { // one commit: message + files
    const p = await roots.rootOf(parts[1]); if (!p) return json(res, 404, { error: 'no project' });
    const raw = url.searchParams.get('file'); const file = raw ? gitops.cleanRel(raw) : null;
    if (raw && file === null) return json(res, 400, { error: 'bad path' });
    return json(res, 200, file ? await git.commitFileDiff(p.path, parts[3], file, url.searchParams.get('ws') === '1') : await git.commit(p.path, parts[3]));
  }
  if (m === 'GET' && parts[0] === 'git' && parts[1] && parts[2] === 'headdiff') { // working tree vs HEAD for one file
    const p = await roots.rootOf(parts[1]); if (!p) return json(res, 404, { error: 'no project' });
    const file = gitops.safeFile(p.path, url.searchParams.get('file')); if (file === null) return json(res, 400, { error: 'bad path' });
    return json(res, 200, await git.headDiff(p.path, file, url.searchParams.get('untracked') === '1', url.searchParams.get('ws') === '1'));
  }
  if (m === 'GET' && parts[0] === 'tree' && parts[1]) { // Files tab: one directory level, with git change marks
    const p = await fsRoot(parts[1]); if (!p) return json(res, 404, { error: 'no project' });
    const gitRoot = p.isGit ? p : (p.parent && proj(p.parent)) || null;
    let changed = {};
    if (gitRoot) { const all = await git.changedPaths(gitRoot.path); const sub = path.relative(gitRoot.path, p.path); const pre = sub ? sub + '/' : ''; for (const [k, v] of Object.entries(all)) if (k.startsWith(pre)) changed[k.slice(pre.length)] = v; }
    const r = files.list(p.path, url.searchParams.get('path') || '', changed); r.git = !!gitRoot; r.sub = gitRoot ? path.relative(gitRoot.path, p.path) : '';
    return json(res, r.error ? 400 : 200, r);
  }
  if (m === 'GET' && parts[0] === 'locate-file' && !parts[1]) {
    const raw = url.searchParams.get('p') || '';
    if (!path.isAbsolute(raw)) return json(res, 400, { error: 'bad path' });
    if (url.searchParams.get('folder') === '1') {
      const at = locateFile(path.join(path.resolve(raw), '_'));
      if (!at || at.id === '~dev') return json(res, 404, { error: 'not in a project, Downloads or uploads' });
      return json(res, 200, { id: at.id, rel: path.dirname(at.rel).replace(/^\.$/, '') });
    }
    const hit = locateFile(path.resolve(raw));
    if (!hit) return json(res, 404, { error: 'not in a project, Downloads or uploads' });
    const root = await fsRoot(hit.id, hit.rel); if (!root) return json(res, 404, { error: 'not in a project, Downloads or uploads' });
    const r = files.info(root.path, hit.rel);
    if (r.error) return json(res, 404, { error: r.error });
    if (url.searchParams.get('image') === '1') {
      if (videoposter.isVideo(r.path)) return videoposter.send(path.join(root.path, r.path), res, req.headers);
      if (!/\.(png|jpe?g|gif|webp)$/i.test(r.path)) return json(res, 400, { error: 'not an image' });
      if (url.searchParams.get('thumb') === '1') return files.thumb(root.path, r.path, res, req.headers['if-none-match']);
      return files.stream(root.path, r.path, res, true, req.headers);
    }
    return json(res, 200, { id: hit.id, rel: r.path, name: path.basename(r.path), size: r.size, mtime: r.mtime });
  }
  if (m === 'GET' && parts[0] === 'paths' && parts[1]) {
    const p = await fsRoot(parts[1]); if (!p) return json(res, 404, { error: 'no project' });
    return json(res, 200, await files.paths(p.path));
  }
  if (m === 'GET' && parts[0] === 'read' && parts[1]) { // file content for the preview / editor
    const p = await fsRoot(parts[1]); if (!p) return json(res, 404, { error: 'no project' });
    const r = files.read(p.path, url.searchParams.get('path') || ''); return json(res, r.error ? 400 : 200, r);
  }
  if (m === 'GET' && parts[0] === 'download' && parts[1]) { // raw file, as attachment (inline=1: shown in the browser — image / PDF preview)
    const p = await fsRoot(parts[1], url.searchParams.get('path')); if (!p) return json(res, 404, { error: 'no project' });
    return files.stream(p.path, url.searchParams.get('path') || '', res, url.searchParams.get('inline') === '1', req.headers);
  }
  if (m === 'GET' && parts[0] === 'zip' && parts[1]) { // several files / folders as one zip (?path=a&path=b)
    const p = await fsRoot(parts[1]); if (!p) return json(res, 404, { error: 'no project' });
    const ps = url.searchParams.getAll('path');
    return files.zip(p.path, ps, res, ps.length === 1 ? path.basename(ps[0]) + '.zip' : `${p.name || p.id}-${dayWindow(0).key}-${ps.length}-items.zip`);
  }
  if (m === 'GET' && parts[0] === 'file' && !parts[1] && url.searchParams.get('p')) { // an uploaded attachment (only from <devRoot>/.pasted)
    let base, fp; try { base = fs.realpathSync(pastedDir()); fp = fs.realpathSync(path.resolve(url.searchParams.get('p'))); } catch { return json(res, 404, { error: 'missing' }); }
    if (!fp.startsWith(base + path.sep) || !fs.statSync(fp).isFile()) return json(res, 404, { error: 'missing' });
    const ext = path.extname(fp).toLowerCase(); const type = (ext === '.js' ? 'text/plain; charset=utf-8' : MIME[ext]) || ({ '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json' })[ext] || 'application/octet-stream';
    // an uploaded .html / .svg must not run script as the dashboard's origin: sandbox it (no scripts, opaque origin)
    res.writeHead(200, { 'content-type': type, 'cache-control': 'private, max-age=3600', ...(type === 'application/octet-stream' ? { 'content-disposition': 'attachment' } : {}), ...(/html|svg/.test(type) ? { 'content-security-policy': 'sandbox' } : {}) }); return fs.createReadStream(fp).on('error', () => res.destroy()).pipe(res);
  }
  if (m === 'GET' && parts[0] === 'app-update' && !parts[1]) {
    const versions = appUpdates.versions();
    return versions ? json(res, 200, versions) : json(res, 404, { error: 'no app update is named' });
  }
  if (m === 'GET' && parts[0] === 'app-update') {
    const hit = appUpdates.find(parts.slice(1));
    return hit ? send(res, 200, { 'content-type': hit.type, 'cache-control': 'no-store' }, hit.body) : json(res, 404, { error: 'no such app update' });
  }
  if (parts[0] === 'show') {
    if (m === 'POST' && !parts[1]) return json(res, 200, await shows.add(await readBody(req, 3e6)));
    const page = m === 'GET' && parts[1] && !parts[2] ? shows.page(parts[1]) : null;
    if (page === null) return json(res, 404, { error: 'this chart is no longer kept' });
    if (req.headers['sec-fetch-dest'] === 'document') return json(res, 403, { error: 'a chart opens only inside a chat' });
    return send(res, 200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': SHOW_CSP, 'referrer-policy': 'no-referrer', 'x-dns-prefetch-control': 'off', vary: 'Sec-Fetch-Dest', 'cache-control': 'private, max-age=31536000, immutable' }, page);
  }
  // ---- v1.4 features ----
  if (m === 'GET' && parts[0] === 'plans' && !parts[1]) return json(res, 200, { plans: planStore.summaries({ projects, sessions: planSessions(), archived: url.searchParams.get('archived') === '1' }), requests: planStore.requests({ projects }) });
  if (m === 'GET' && parts[0] === 'plan' && parts[2]) {
    const segs = parts.slice(1).map(s => { try { return decodeURIComponent(s); } catch { return ''; } });
    const r = planStore.detail(segs.join('/'), { projects, sessions: planSessions() });
    return json(res, r.error ? 404 : 200, r);
  }
  if (m === 'GET' && parts[0] === 'worktrees' && !parts[1]) return json(res, 200, await worktrees.summary(projects, snapshot.sessions));
  if (m === 'GET' && parts[0] === 'worktrees' && parts[1]) {
    const p = proj(parts[1]); if (!p || !p.isGit) return json(res, 404, { error: 'no git project' });
    return json(res, 200, await worktrees.list(p.path, snapshot.sessions));
  }
  if (m === 'GET' && parts[0] === 'worktree-diff' && parts[1]) {
    const p = proj(parts[1]); if (!p || !p.isGit) return json(res, 404, { error: 'no git project' });
    const r = await worktrees.diff(p.path, url.searchParams.get('path') || ''); return json(res, r.error ? 400 : 200, r);
  }
  if (m === 'GET' && parts[0] === 'usage' && parts[1] === 'history') return json(res, 200, usage.history());
  if (m === 'GET' && parts[0] === 'usage' && parts[1] === 'models')return json(res, 200, usage.models(Math.max(1, Math.min(30, +url.searchParams.get('days') || 7))));
  if (m === 'GET' && parts[0] === 'analytics' && !parts[1]) return json(res, 200, analytics.overview());
  if (m === 'GET' && parts[0] === 'analytics' && parts[1] === 'kpi' && parts[2]) {
    const out = analytics.drill(decodeSeg(parts[2]), url.searchParams.get('days'));
    return out ? json(res, 200, out) : json(res, 404, { error: 'unknown kpi' });
  }
  if (m === 'GET' && parts[0] === 'subagents' && parts[1]) {
    const sess = decodeSeg(parts[1]); if (sess === null) return json(res, 400, { error: 'bad name' });
    const r = claude.get(sess); if (!r || !r.transcriptPath) return json(res, 404, { error: 'no transcript' });
    const agent = url.searchParams.get('agent');
    if (agent) { if (!/^[a-z0-9]+$/.test(agent)) return json(res, 400, { error: 'bad agent id' }); const d = subagents.agentDetail(r.transcriptPath, agent); return json(res, d.error ? 404 : 200, d); }
    return json(res, 200, subagents.forSession(r.transcriptPath));
  }
  if (parts[0] === 'hook') { // Claude Code hook events (bin/claude-hook.sh); payload may carry a big tool_input
    if (m !== 'POST') return json(res, 405, { error: 'POST only' });
    const b = await body(req, 8e6); const r = claude.onHook(req.headers, b); try { wip.onHook(b); } catch {} try { idleStop.onHook(req.headers, b); } catch (e) { console.error('idle-stop', e); }
    if (r.ok && !r.ignored) setTimeout(tick, 200);
    return json(res, r.ok ? 200 : 400, r);
  }
  if (m === 'GET' && parts[0] === 'push' && parts[1] === 'key') return json(res, 200, { key: push.publicKey(), subs: push.subscriptions().length });
  if (m === 'GET' && parts[0] === 'push' && parts[1] === 'devices') return json(res, 200, { devices: push.devices() });
  if (m === 'GET' && parts[0] === 'usage') return json(res, 200, usage.summary());
  if (m === 'GET' && parts[0] === 'procs') return json(res, 200, hogs.top(new Map(snapshot.containers.map(c => [c.id, c.name]))));
  if (m === 'GET' && parts[0] === 'temps') return json(res, 200, sys.tempsHistory(Number(url.searchParams.get('days')) || 1));
  if (m === 'GET' && parts[0] === 'claude' && parts[1] === 'sessions') return json(res, 200, claude.all());
  if (m === 'GET' && parts[0] === 'checkpoints' && parts[1]) { const name = decodeSeg(parts[1]); if (name === null) return json(res, 400, { error: 'bad name' }); return json(res, 200, { items: checkpoints.items(name), busy: checkpoints.IN_TURN.has(claude.get(name)?.state) }); }
  if (m === 'GET' && parts[0] === 'checkpoint-diff') {
    const q = k => url.searchParams.get(k) || '';
    const r = await checkpoints.diff(q('session'), q('id'), q('top'), q('file')); return json(res, r.error ? 404 : 200, r);
  }
  if (m === 'GET' && parts[0] === 'turn-diff') {
    const q = k => url.searchParams.get(k) || '';
    const r = await checkpoints.liveDiff(q('session'), q('top'), q('file')); return json(res, r.error ? 404 : 200, r);
  }
  if (m === 'GET' && parts[0] === 'wip' && parts[1]) {
    const d = await wip.detail(parts[1]); return d ? json(res, 200, d) : json(res, 404, { error: 'no root' });
  }
  if (m === 'GET' && parts[0] === 'workspace') {
    const file = url.searchParams.get('file') || ''; const name = url.searchParams.get('session') || '';
    if (file) {
      if (!search.isTranscript(file)) return json(res, 400, { error: 'not a transcript' });
      const sid = path.basename(file, '.jsonl');
      return json(res, 200, await wip.workspace({ sessionId: sid, live: liveOf(sid), transcripts: [path.resolve(file)] }));
    }
    const r = claude.get(name); if (!r) return json(res, 404, { error: 'no session' });
    return json(res, 200, await wip.workspace({ session: name, sessionId: r.sessionId || null, live: r.gone ? null : name, cwd: r.cwd || null, transcripts: claude.transcriptsOf(name).slice(0, 21) }));
  }
  if (m === 'GET' && parts[0] === 'wip-brief') {
    const set = url.searchParams.get('set'); const root = url.searchParams.get('root');
    if (root) { if (!await roots.rootOf(root)) return json(res, 404, { error: 'no root' }); }
    else if (!set || !wip.rootsOfSet(set).length) return json(res, 404, { error: 'no set' });
    return json(res, 200, { text: await wip.brief(root ? { root } : { set }) });
  }
  if (m === 'GET' && parts[0] === 'transcript-tool') { // one tool call in full (opened in the chat): ?session=<tmux> or ?file=<transcript>, &id=<tool_use id>
    const id = url.searchParams.get('id') || ''; if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return json(res, 400, { error: 'bad id' });
    let file = url.searchParams.get('file') || '';
    if (file) { if (!search.isTranscript(file)) return json(res, 400, { error: 'not a transcript' }); }
    else { const r = claude.get(url.searchParams.get('session') || ''); if (!r || !r.transcriptPath) return json(res, 404, { error: 'no transcript' }); file = r.transcriptPath; }
    const t = transcript.tool(file, id); return json(res, t.error ? 404 : 200, t);
  }
  if (m === 'GET' && parts[0] === 'transcript' && parts[1]) { // last N turns of a Claude session, by tmux name
    const sess = decodeSeg(parts[1]); if (sess === null) return json(res, 400, { error: 'bad name' });
    const r = claude.get(sess); if (!r) return json(res, 200, { ...transcript.tail('', 1), touched: [], cwd: null, sessionId: null, noHooks: true });
    const n = Math.min(200, +url.searchParams.get('n') || 40); let ver = null;
    try { const st = fs.statSync(r.transcriptPath); ver = [st.ino, st.size, st.mtimeMs, Date.now() - st.mtimeMs < 30 * 60e3, n, (r.touched || []).length, r.touched && r.touched[0] && r.touched[0].at, r.cwd, r.sessionId].join(':'); } catch {}
    if (ver && url.searchParams.get('v') === ver) return json(res, 200, { same: true });
    return json(res, 200, { ...transcript.tail(r.transcriptPath || '', n), touched: r.touched || [], cwd: r.cwd, sessionId: r.sessionId, file: r.transcriptPath || null, past: claude.transcriptsOf(sess).length > 1, ver });
  }
  if (m === 'GET' && parts[0] === 'transcript-past' && parts[1]) { // the turns before ?before=<turn id>&ts= of conversation ?sid=, also from before a /clear
    const sess = decodeSeg(parts[1]); if (sess === null) return json(res, 400, { error: 'bad name' });
    const q = url.searchParams;
    return json(res, 200, await transcript.older(claude.transcriptsOf(sess), { sid: q.get('sid') || '', before: q.get('before'), ts: +q.get('ts') || 0, n: Math.min(200, Math.max(1, +q.get('n') || 40)) }));
  }
  if (m === 'GET' && parts[0] === 'prompts' && parts[1]) {
    const sess = decodeSeg(parts[1]); if (sess === null) return json(res, 400, { error: 'bad name' });
    return json(res, 200, { prompts: transcript.prompts(claude.transcriptsOf(sess), Math.min(200, +url.searchParams.get('n') || 100)) });
  }
  if (m === 'GET' && parts[0] === 'prompt-marks' && parts[1]) {
    const sess = decodeSeg(parts[1]); if (sess === null) return json(res, 400, { error: 'bad name' });
    return json(res, 200, { marks: transcript.promptMarks(claude.transcriptsOf(sess)) });
  }
  if (m === 'GET' && parts[0] === 'transcript') { // any past conversation by transcript file (from search)
    const file = url.searchParams.get('file') || ''; if (!search.isTranscript(file)) return json(res, 400, { error: 'not a transcript' });
    const q = url.searchParams, n = Math.min(200, Math.max(1, Math.floor(+q.get('n')) || 40)), uuid = q.get('around'), before = q.get('before'), after = q.get('after');
    if (before || after) return json(res, 200, await transcript.around(file, { before, after, n }) || { turns: [], more: false, newer: false });
    return json(res, 200, { ...((uuid && await transcript.around(file, { uuid, n })) || transcript.tail(file, n)), touched: [], file });
  }
  if (m === 'GET' && parts[0] === 'backup') { // latest state backup as a download
    const dir = path.join(__dirname, 'state-backups'); let files = []; try { files = fs.readdirSync(dir).filter(f => f.startsWith('state-')).sort(); } catch {}
    if (!files.length) return json(res, 404, { error: 'no backup yet (made nightly)' });
    const f = path.join(dir, files[files.length - 1]); const st = fs.statSync(f);
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': st.size, 'content-disposition': `attachment; filename="beast-dash-${files[files.length - 1]}"` }); return fs.createReadStream(f).pipe(res);
  }
  if (m === 'GET' && parts[0] === 'diagnostics') {
    const s = settings.get(), names = new Set(snapshot.sessions.map(x => x.name));
    const out = diagnostics.build({
      version: appVersion(), startedAt: STARTED_AT, claude: { ...claudever.status(), onPath: pathVersion() },
      logins: logins.list(s).map(a => ({ id: a.id, provider: logins.providerOf(a.id, s) })),
      records: claude.all(), liveOf: headless.live, inTmux: n => names.has(n),
    });
    res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': `attachment; filename="beast-dash-diagnostics-${dayWindow(0).key}.json"` });
    return res.end(JSON.stringify(out, null, 1));
  }
  if (parts[0] === 'memory') {
    const who = await secrets.caller(req);
    if (who ? isBotSession(who.session) : await secrets.fromChat(req)) return json(res, 403, { error: 'bots cannot read old chats' });
    if (m === 'POST' && parts[1] === 'passages') { const b = await body(req), r = await memory.passages(b, who ? (claude.get(who.session) || {}).account : b.account); return json(res, r.status || 200, r); }
    return json(res, 404, { error: 'not found' });
  }
  if (m === 'GET' && parts[0] === 'search') {
    const ctl = new AbortController(); res.on('close', () => ctl.abort());
    const q = (url.searchParams.get('q') || '').trim(), found = q.length < 3 ? null : await recall.find(q);
    return json(res, 200, found ? { q, hits: found.hits, files: found.files } : await search.search(q, { signal: ctl.signal }));
  }
  if (m === 'GET' && parts[0] === 'icon' && parts[1]) {
    let id; try { id = decodeURIComponent(parts[1]); } catch { return json(res, 400, { error: 'bad id' }); }
    const f = icons.file(id); if (!f) return json(res, 404, { error: 'no icon' });
    res.writeHead(200, { 'content-type': f.type, ...icons.headers(url.searchParams) }); return fs.createReadStream(f.file).on('error', () => res.destroy()).pipe(res);
  }
  if (m === 'GET' && parts[0] === 'site-icon' && !parts[1]) {
    const r = await siteicons.get(url.searchParams.get('host') || ''); if (r.status !== 200) return json(res, r.status, { error: r.error });
    return send(res, 200, { 'content-type': r.type, ...icons.HEADERS, 'cache-control': 'private, max-age=604800' }, r.body);
  }
  if (m === 'GET' && parts[0] === 'pull' && !parts[1]) {
    const r = await pulls.get(url.searchParams.get('repo') || '', url.searchParams.get('number') || '');
    return json(res, r.status, r.pull || { error: r.error });
  }
  if (m === 'GET' && parts[0] === 'history') {
    const q = url.searchParams, text = (q.get('q') || '').trim(), account = q.get('account') || '';
    const found = text.length > 1 ? await recall.chats(text, { accounts: account ? [account] : null, limit: 100 }) : null;
    return json(res, 200, { ...await history.query({ q: text, account, project: q.get('project') || '', limit: q.get('limit'), inside: found && found.chats }), inside: !!found, loading: text.length > 1 && !found && recall.status().mode === 'rust' });
  }
  if (m === 'GET' && parts[0] === 'history-places') {
    const found = await recall.places(url.searchParams.get('file') || '', url.searchParams.get('q') || '');
    return json(res, 200, { uuids: found ? found.uuids : [] });
  }
  if (m === 'GET' && parts[0] === 'history-last') {
    const p = proj(url.searchParams.get('id') || ''); if (!p) return json(res, 404, { error: 'no project' });
    const pick = e => e ? { id: e.id, title: e.label || e.title || e.firstPrompt || null, lastAt: e.lastAt, live: e.live } : null;
    return json(res, 200, Object.fromEntries(await Promise.all(accounts().map(async a => [a, pick(await history.latestFor(p.path, a))]))));
  }
  if (m === 'GET' && parts[0] === 'badge') { // tiny summary for the Mac menubar (xbar / SwiftBar plugin in mac/)
    const cl = snapshot.sessions.filter(x => x.claude); const need = cl.filter(x => x.claude.needsYou); const u = usage.summary();
    return json(res, 200, { need: need.length, working: cl.filter(x => x.claude.state === 'working' || x.claude.state === 'background' || (x.claude.state === 'needs-you' && holds(x.claude.waitingOn))).length, sessions: cl.length, today: u.total.today, needList: need.map(x => ({ name: x.name, label: x.claude.label, state: x.claude.state, msg: (x.claude.lastMessage || '').slice(0, 100) })) });
  }
  if (parts[0] === 'paste-image') {
    if (m !== 'POST') return json(res, 405, { error: 'POST only' });
    // Any file type. `name=` keeps the original file name (csv, json, log, zip … — Claude sees what it is); a bare
    // clipboard image (no name) gets paste-<timestamp>.<ext>. Up to UPLOAD_MAX; older than 7 days is swept.
    const base = pastedDir();
    const folder = pasted.projectFolder(await uploadCwd(url.searchParams), settings.get().devRoot);
    if (req.destroyed) return;
    const dir = pasted.uploadDir(base, folder, !!url.searchParams.get('keep'));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    pasted.sweep(base);
    const extRaw = (url.searchParams.get('ext') || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'png';
    let name = path.basename(url.searchParams.get('name') || '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 120);
    if (!name || name.startsWith('.')) name = `paste-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${Math.random().toString(36).slice(2, 6)}.${extRaw}`;
    else if (fs.existsSync(path.join(dir, name))) { const e = path.extname(name); const b = name.slice(0, name.length - e.length); let n = 2; while (fs.existsSync(path.join(dir, `${b}-${n}${e}`))) n++; name = `${b}-${n}${e}`; }
    const fp = path.join(dir, name);
    const declared = +req.headers['content-length'] || 0;
    if (declared > UPLOAD_MAX) { res.writeHead(413, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: false, error: `too big — max ${Math.round(UPLOAD_MAX / 1e6)} MB` })); }
    const ws = fs.createWriteStream(fp, { mode: 0o600 });
    let size = 0;
    req.on('data', c => { size += c.length; if (size > UPLOAD_MAX) { req.destroy(); ws.destroy(); try { fs.unlinkSync(fp); } catch {} } });
    req.on('error', () => { try { ws.destroy(); fs.unlinkSync(fp); } catch {} });
    req.pipe(ws);
    ws.on('finish', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, path: fp, size })); });
    ws.on('error', () => { try { json(res, 500, { error: 'write failed' }); } catch {} });
    return;
  }
  if (m === 'GET' && parts[0] === 'version') { warmBundles(bundled.keys()); return json(res, 200, { v: uiVersion(), deviceCache: deviceCache(), api: API, apiMin: API_MIN }); }
  if (parts[0] === 'pair') return pairApi(req, res, parts, device);
  if (m === 'GET' && parts[0] === 'mac' && !parts[1]) return json(res, 200, macSetup.info());
  if (m === 'POST' && parts[0] === 'mac' && ['connect', 'disconnect', 'ask'].includes(parts[1])) {
    const b = await readBody(req);
    const asked = parts[1] === 'connect' && macSetup.mayConnect((await secrets.caller(req))?.session);
    if (!asked && await secrets.fromChat(req)) return json(res, 403, { error: parts[1] === 'connect' ? 'only the chat that the user starts with Settings → Connection → Connect a Mac can do this' : IN_DASHBOARD });
    if (parts[1] === 'ask') { const r = await macSetup.ask(b?.account); setTimeout(tick, 300); setTimeout(tick, 2500); return json(res, r.ok ? 200 : 500, r); }
    return json(res, 200, parts[1] === 'connect' ? await macSetup.connect(b?.host) : macSetup.disconnect());
  }
  // speech-to-text: the recorded audio goes straight through to the local Whisper service (beast-whisper, GPU).
  // It runs on demand: POST /warm (sent when the mic is pressed) starts it, it loads in ~2 s while you talk, and
  // it exits by itself 1 min after the last use so the GPU isn't held at ~9 W all day.
  if (parts[0] === 'transcribe') {
    const warm = m === 'POST' && parts[1] === 'warm';
    if (m === 'GET' || warm) {
      req.resume();
      const current = await whisper.status(warm);
      return json(res, 200, current.loaded ? { ...current, exitIn: whisperInfo?.exitIn ?? null } : current);
    }
    if (m !== 'POST') return json(res, 405, { error: 'POST audio' });
    const ready = await whisper.ready(url.searchParams.get('retry') === '1');
    if (!ready.ok) { req.resume(); return json(res, 503, ready); }
    const up = http.request({ host: '127.0.0.1', port: 8790, method: 'POST', path: '/transcribe' + (url.search || ''), headers: { 'content-type': 'application/octet-stream', 'content-length': req.headers['content-length'] || 0 }, timeout: 120000 }, r2 => { res.writeHead(r2.statusCode, { 'content-type': 'application/json', 'cache-control': 'no-store' }); r2.pipe(res); });
    up.on('error', e => { if (!res.headersSent) json(res, 503, { error: 'whisper: ' + e.message }); });
    up.on('timeout', () => up.destroy(new Error('timeout')));
    req.pipe(up); return;
  }
  if (m !== 'POST') return json(res, 404, { error: 'not found' });
  const b = await body(req, parts[0] === 'savefile' ? 8e6 : 1e6);
  switch (parts[0]) {
    case 'proc-kill': { // stop (TERM) / kill (KILL) one of the heavy processes shown on Home
      const r = hogs.kill(b.pid, b.sig, sys.latest()?.hogs); if (r.ok) setTimeout(statsTick, 1500); return json(res, r.ok ? 200 : 400, r);
    }
    case 'rmpaths': { // delete selected files / folders — only in ~/Downloads (the Files tab of projects is read/edit, not delete)
      if (b.id !== '_downloads' || !Array.isArray(b.paths)) return json(res, 400, { error: 'only ~/Downloads' });
      const r = files.remove(DOWNLOADS.path, b.paths.map(String)); return json(res, r.ok ? 200 : 207, r);
    }
    case 'stop': { const r = await actions.stop(b.session, !!b.force); if (!r.ok) { setTimeout(tick, 300); return json(res, 500, r); } if (String(b.session).startsWith('claude-')) { claude.forget(b.session); releaseGoneClaims(); } else rt.setLabel(String(b.session), null); setTimeout(tick, 300); return json(res, 200, r); }
    case 'claude': {
      const p = proj(b.id); if (!p) return json(res, 404, { error: 'no project' });
      if (botFolder(p.path)) return json(res, 409, { ok: false, error: BOT_STAYS });
      const account = logins.pick(b.account, p.path, settings.get());
      let r;
      if (b.worktree) {
        const w = await worktrees.create(p.path, b.worktree); if (w.error) return json(res, 400, { ok: false, error: w.error });
        r = await headless.start(p, account, { cwd: w.path, base: `${p.dirName}-wt-${path.basename(w.path)}` });
      } else if (b.resume) r = await resumeLastChat(p.path, account);
      else r = await headless.start(p, account);
      setTimeout(tick, 800); setTimeout(tick, 2500); return json(res, r.ok ? 200 : 500, r);
    }
    case 'claude-restore': { // relaunch sessions whose tmux session vanished (reboot): all of them, or one by tmux name
      const list = claude.restorable().filter(r => !b.tmux || r.tmux === b.tmux); const out = [];
      for (const r of list) { const rec = claude.get(r.tmux); if (!rec) continue; out.push({ tmux: r.tmux, ...(await actions.restoreClaude(rec)) }); }
      setTimeout(tick, 1000); setTimeout(tick, 3000); return json(res, 200, { ok: true, restored: out });
    }
    case 'claude-forget': { if (typeof b.tmux !== 'string') return json(res, 400, { error: 'tmux?' }); const r = claude.forget(b.tmux); releaseGoneClaims(); setTimeout(tick, 100); return json(res, 200, r); }
    case 'claude-resume': {
      const { sessionId, cwd, account } = b;
      if (!/^[0-9a-f-]{36}$/.test(sessionId || '') && sessionId || typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.existsSync(cwd)) return json(res, 400, { error: 'bad session / folder gone' });
      if (botFolder(cwd)) return json(res, 409, { ok: false, error: BOT_STAYS });
      const r = await resumeChat(cwd, account, sessionId || null);
      setTimeout(tick, 1000); setTimeout(tick, 3000); return json(res, r.ok ? 200 : r.status || 500, r);
    }
    case 'claude-version': {
      if (b.op === 'recheck') { const st = await claudever.recheck(); pushState(false); return json(res, 200, { ok: true, ...st }); }
      if (b.op === 'pin') { const r = claudever.pin(b.version == null ? null : String(b.version)); pushState(false); return json(res, r.ok ? 200 : 400, r); }
      return json(res, 400, { error: 'op?' });
    }
    case 'claude-upgrade': { // mise install: Claude Code can't update itself there. Install the newer release; sessions then get "restart"
      if (claudeUpdater.status()) { const r = await claudeUpdater.install(); return json(res, r.ok ? 200 : 500, r.ok ? r : { error: r.error }); }
      if (CLAUDE_UPDATE?.via !== 'mise') return json(res, 400, { error: 'no Claude Code update to install' });
      if (!miseUpgrade) miseUpgrade = run('mise', ['upgrade', 'claude'], { timeout: 5 * 60e3, cwd: process.env.HOME }).finally(() => { miseUpgrade = null; });
      const r = await miseUpgrade; if (r.ok) CLAUDE_UPDATE = null;
      await claudeVersion(true); pushState(true);
      return json(res, r.ok ? 200 : 500, r.ok ? { ok: true, installed: CLAUDE_VERSION } : { error: (r.stderr || r.stdout).trim().split('\n').slice(-3).join('\n') || 'mise upgrade failed' });
    }
    case 'dash-update': {
      const r = b.op === 'start' ? await dashUpdate.start(b.account) : b.op === 'later' ? dashUpdate.later(b.version) : { status: 400, body: { error: 'op?' } };
      return json(res, r.status, r.body);
    }
    case 'claude-restart': {
      if (SWITCHING.has(String(b.session || ''))) return json(res, 409, { error: 'busy' });
      const name = String(b.session || '');
      if (!isChat(name)) return json(res, 400, { error: 'only chat sessions can be restarted — start a new chat instead' });
      if (codexChat(name)) return json(res, 400, { error: NOT_IN_CODEX('Restart on a new version') });
      if (b.ifIdle) {
        const inf = claude.info(name);
        if (!['idle', 'needs-you'].includes(inf.state)) return json(res, 409, { error: 'busy' });
      }
      const r = await restartChat(name); return json(res, r.ok ? 200 : 500, r);
    }
    case 'chat-move': {
      const name = String(b.session || ''); const rec = claude.get(name);
      if (!rec || rec.mode !== 'chat' || !(await actions.sessionExists(name))) return json(res, 404, { error: 'no such chat session' });
      if (rec.specialist || specialists.specialistOfTmux(name)) return json(res, 409, { error: 'a specialist session stays in its profile folder' });
      const cwd = targetCwd(b.target); if (!cwd || !fs.existsSync(cwd)) return json(res, 400, { error: 'unknown target' });
      if (botFolder(cwd)) return json(res, 409, { error: BOT_STAYS });
      if (path.resolve(cwd) === path.resolve(rec.cwd || '')) return json(res, 409, { error: 'already there' });
      if (SWITCHING.has(name)) return json(res, 409, { error: 'busy' });
      const sid = rec.sessionId; const account = headless.recordAccount(rec) || 'personal';
      const folder = logins.folderLogins(cwd, settings.get());
      if (folder && !folder.accounts.includes(account)) return json(res, 409, { error: folder.accounts.length === 1 ? `that folder always uses the ${folder.account} login` : `that folder only allows the ${folder.accounts.join(', ')} logins` });
      const codex = codexChat(name);
      const from = codex ? providers.transcriptFile(rec.cwd, sid) : null, to = codex ? providers.transcriptFile(cwd, sid) : null;
      const tr = codex ? (fs.existsSync(from) ? { file: to } : null) : headless.findTranscript(rec.cwd, account, sid, rec.transcriptPath); if (!tr) return json(res, 409, { error: rec.firstPrompt ? 'conversation file not found' : 'send the first message before moving this chat' });
      if (codex && fs.existsSync(to)) return json(res, 409, { error: 'that folder already has a conversation file with this id' });
      SWITCHING.add(name);
      let copied = false;
      try {
        const L = await headless.status(name);
        if (L ? (L.state !== 'idle' || L.turn || (L.pending || []).length || hookBusy(name)) : !['idle', 'needs-you', 'error', 'ended'].includes(claude.info(name).state)) return json(res, 409, { error: 'busy' });
        if (codex) { providers.projectConversations(cwd); fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL); copied = true; }
        const r = await headless.respawn(name, cwd, account, sid);
        if (!r.ok) { if (copied) fs.rmSync(to, { force: true }); copied = false; return json(res, 500, r); }
        if (codex) fs.rmSync(from, { force: true });
        copied = false;
        claude.markChat(name, { cwd, account, sessionId: sid, transcriptPath: tr.file });
        setTimeout(tick, 1000); setTimeout(tick, 3000);
        return json(res, 200, { ok: true, name, cwd });
      } finally { if (copied) fs.rmSync(to, { force: true }); SWITCHING.delete(name); }
    }
    case 'claude-mute': { const name = String(b.session || ''); const set = new Set(settings.get().muted || []); if (b.muted) set.add(name); else set.delete(name); settings.update({ muted: [...set] }); pushState(true); return json(res, 200, { ok: true, muted: [...set] }); }
    case 'unit': { const u = String(b.unit || ''); if (!/^[A-Za-z0-9@._-]+\.service$/.test(u) || !['restart', 'stop', 'start'].includes(b.action)) return json(res, 400, { error: 'bad unit/action' }); const r = await run('systemctl', ['--user', b.action, u], { timeout: 20000 }); setTimeout(tick, 1500); return json(res, r.ok ? 200 : 500, r.ok ? { ok: true } : { error: r.stderr.trim() || 'failed' }); }
    case 'clientlog': { console.log('client:', String(b.ua || '').slice(0, 60), '|', String(b.msg || '').slice(0, 300), '|', String(b.where || '').slice(0, 200)); eventlog.log('browser-error', { text: String(b.msg || ''), where: String(b.where || ''), browser: String(b.ua || '') }); return json(res, 200, { ok: true }); }
    // ---- v1.4 features ----
    case 'worktree-merge': case 'worktree-remove': case 'worktree-prune': {
      const p = proj(String(b.id || '')); if (!p || !p.isGit) return json(res, 404, { error: 'no git project' });
      const r = parts[0] === 'worktree-prune' ? await worktrees.prune(p.path)
        : parts[0] === 'worktree-merge' ? await worktrees.merge(p.path, String(b.path || ''))
        : await worktrees.remove(p.path, String(b.path || ''), { force: !!b.force, deleteBranch: !!b.deleteBranch }, snapshot.sessions);
      lastGit = 0; setTimeout(tick, 300); return json(res, r.error ? 400 : 200, r);
    }
    case 'schedule': { if ([].concat(b.prompts || b.prompt).some(p => codexCompact(String(b.session || ''), String(p)))) return json(res, 400, { ok: false, error: NOT_IN_CODEX('Compact') }); const held = credentialRefusal(String(b.session || ''), [].concat(b.prompts || b.prompt)); if (held) return json(res, held.status, { ok: false, error: held.error }); const r = schedule.add(b.session, Date.now(), b.prompts || b.prompt, { whenFree: true, msgId: b.msgId }); pushState(true); setTimeout(() => runSchedule().catch(() => {}), 300); return json(res, r.ok ? 200 : 400, r); }
    case 'schedule-now': { // "send now" on a queued message: drop it from the queue and type it in
      const t = schedule.take(String(b.id || '')); if (!t.ok) return json(res, t.status, { error: t.error });
      const j = t.job; const rest = j.prompts.slice(j.idx), text = rest.join('\n\n');
      const r = await sessionSend(j.session, text, undefined, schedule.sendId(j));
      if (!r.ok && !r.refused) schedule.putBack(j, t.at, msgid.MAYBE_TAKEN.includes(r.error) && text);
      pushState(true); return json(res, r.ok ? 200 : r.status || 500, r);
    }
    case 'schedule-remove': { const r = schedule.remove(String(b.id || '')); pushState(true); return json(res, r.ok ? 200 : 409, r); }
    case 'schedule-move': { const r = schedule.move(String(b.id || ''), b.dir); if (r.ok) pushState(true); return json(res, r.ok ? 200 : r.status, r); }
    case 'chat-clear': {
      const name = String(b.session || ''), note = String(b.text || '').trim();
      const rec = claude.get(name); if (!rec || rec.gone || rec.mode !== 'chat') return json(res, 404, { ok: false, error: 'no live chat' });
      if (isBotSession(name)) return json(res, 409, { ok: false, error: 'a bot cannot clear its own context' });
      if (!note) return json(res, 400, { ok: false, error: 'the note is empty' });
      const held = credentialRefusal(name, [note]); if (held) return json(res, held.status, { ok: false, error: held.error });
      const r = schedule.add(name, Date.now(), ['/clear', note], { whenFree: true, own: true }); pushState(true); setTimeout(() => runSchedule().catch(() => {}), 300); return json(res, r.ok ? 200 : 400, r);
    }
    case 'plan-auto': {
      const name = String(b.session || '');
      if (!b.on) {
        const was = planAuto.all()[name];
        if (!was || was.stopping) return json(res, 200, { ok: true, auto: was || null });
        const auto = planAuto.stop(name, claude.info(name).state);
        schedule.stopRun(name); pushState(true);
        const told = auto ? await sessionSend(name, planAuto.stopMsg(auto.topic)) : null;
        return json(res, 200, { ok: true, auto, told: !told || told.ok });
      }
      const r = claude.get(name); if (!r || r.gone || r.mode !== 'chat') return json(res, 404, { error: 'no live chat' });
      const p = planStore.summaries({ projects, sessions: planSessions() }).find(x => !x.archived && x.topic === b.topic && x.sessions.includes(name));
      if (!p) return json(res, 404, { error: 'this chat has no such plan' });
      const prompts = ['/clear', planAuto.continueMsg(p.topic)];
      const held = credentialRefusal(name, prompts); if (held) return json(res, held.status, { ok: false, error: held.error });
      const out = planAuto.set(name, p); schedule.dropAuto(name); schedule.add(name, Date.now(), prompts, { whenFree: true, auto: true }); pushState(true); setTimeout(() => runSchedule().catch(() => {}), 300); return json(res, 200, out);
    }
    case 'handoff': { // usage limit on one account: start the other account in the same folder with a summary of where this one stopped
      const from = claude.get(String(b.session || '')); if (!from || !from.cwd) return json(res, 404, { error: 'unknown session' });
      if (isBotSession(String(b.session))) return json(res, 409, { error: BOT_STAYS });
      if (codexChat(String(b.session))) return json(res, 400, { error: NOT_IN_CODEX('Hand off') });
      const { to, lock, error } = headless.handoffTarget(from, b.account, accounts()); if (error) return json(res, 409, { error });
      const t = from.transcriptPath ? transcript.tail(from.transcriptPath, 12) : { turns: [] };
      const users = t.turns.filter(x => x.role === 'user').slice(-4).map(x => '- ' + x.text.replace(/\s+/g, ' ').slice(0, 300));
      const lastA = [...t.turns].reverse().find(x => x.role === 'assistant' && transcript.turnText(x)); const last = lastA && { text: transcript.turnText(lastA) }; const files = (from.touched || []).slice(0, 15).map(x => '- ' + x.path);
      const prompt = [`Handoff from another Claude Code session in this same folder (${lock ? 'this folder now uses this login' : 'it hit its usage limit'}). Continue its work.`, ``, `What I asked it recently:`, ...users, ``, last ? `Its last reply (may be incomplete):\n${last.text.slice(0, 1500)}` : '', files.length ? `\nFiles it edited in that session:\n${files.join('\n')}` : '', ``, `Start by running git status and git diff --stat here to see the uncommitted state, then continue from where it stopped. Ask me if the goal is unclear.`].filter(x => x !== null).join('\n');
      const r = await headless.startChat(from.cwd, to, prompt); if (r.ok && schedule.cancelResume(String(b.session))) pushState(true); setTimeout(tick, 1500); setTimeout(tick, 4000); return json(res, r.ok ? 200 : r.status || 500, { ...r, to });
    }
    case 'guess-project': return json(res, 200, guess.guess(String(b.text || '').slice(0, 20000), { projects, history: history.entries(), context: typeof b.context === 'string' ? b.context : null, devRoot: settings.get().devRoot }));
    case 'chat-new': { const r = await chatNotify.start(b, () => secrets.caller(req), () => newChat(b)); return json(res, r.status, r.body); }
    case 'claude-settle': {
      const name = String(b.session || '');
      if (!claude.get(name) && !snapshot?.sessions?.some(s => s.name === name)) return json(res, 404, { ok: false, error: 'unknown session' });
      const r = settle.set(name, b.until);
      if (r.ok) { setTimeout(tick, 100); pushState(true); }
      return json(res, r.ok ? 200 : 400, r);
    }
    case 'claude-long-dismiss': {
      const name = String(b.session || '');
      const r = longchat.dismiss(name, claude.get(name)?.sessionId);
      if (r.ok) { setTimeout(tick, 100); pushState(true); }
      return json(res, r.ok ? 200 : 404, r);
    }
    case 'chat-fork': {
      const name = String(b.session || ''); const src = claude.get(name);
      if (!src) return json(res, 404, { ok: false, error: 'unknown session' });
      if (isBotSession(name)) return json(res, 409, { ok: false, error: BOT_STAYS });
      if (codexChat(name)) return json(res, 400, { ok: false, error: NOT_IN_CODEX('Fork chat') });
      if (checkpoints.IN_TURN.has(src.state)) return json(res, 409, { ok: false, error: 'Claude is working in this session — fork it when it is done' });
      const r = await headless.forkChat(src);
      if (r.ok) {
        const base = String(src.label || src.title || src.firstPrompt || name).replace(/\s+/g, ' ').trim();
        const label = (base.length > 52 ? base.slice(0, 51) + '…' : base) + ' (fork)';
        claude.setLabel(r.name, label); history.setLabel(r.sessionId, label); r.label = label;
      }
      setTimeout(tick, 300);
      return json(res, r.ok ? 200 : 400, r);
    }
    case 'side-open': {
      const name = String(b.session || ''); const src = claude.get(name);
      if (!src || src.side) return json(res, 404, { ok: false, error: 'unknown session' });
      if (isBotSession(name)) return json(res, 409, { ok: false, error: BOT_STAYS });
      if (codexChat(name)) return json(res, 400, { ok: false, error: NOT_IN_CODEX('Side chat') });
      const open = Object.values(claude.all()).find(r => r.side === name && !r.gone);
      if (open) return json(res, 200, { ok: true, name: open.tmux, existed: true });
      const r = await headless.forkChat(src, { side: name, runner: { permissionMode: src.runner?.permissionMode || 'bypassPermissions' } });
      if (r.ok) { claude.setLabel(r.name, 'Side chat'); history.hide(r.sessionId); }
      setTimeout(tick, 300);
      return json(res, r.ok ? 200 : 400, r);
    }
    case 'checkpoint-restore': {
      const name = String(b.session || ''); const id = String(b.id || '');
      if (codexChat(name)) return json(res, 400, { ok: false, error: NOT_IN_CODEX('Changes by turn') });
      if (!b.dry && checkpoints.IN_TURN.has(claude.get(name)?.state)) return json(res, 409, { ok: false, error: 'Claude is working in this session — wait until it is done' });
      const r = await checkpoints.restore(name, id, { dry: !!b.dry, top: typeof b.top === 'string' ? b.top : null });
      if (!r) return json(res, 500, { ok: false, error: 'undo failed' });
      if (!b.dry) refreshGit(true).then(() => pushState(false)).catch(e => console.error('checkpoint-restore:', e.message));
      return json(res, r.ok || r.undo ? 200 : 409, r);
    }
    case 'session-label': {   // a non-Claude session's display name (Claude sessions: claude-label)
      const name = String(b.session || '');
      if (!snapshot.sessions.some(x => x.name === name)) return json(res, 404, { ok: false, error: 'no such session' });
      if (claude.get(name)) return json(res, 400, { ok: false, error: 'a Claude session: use claude-label' });
      const r = rt.setLabel(name, b.label); setTimeout(tick, 100); return json(res, 200, r);
    }
    case 'claude-label': {
      const r = claude.setLabel(String(b.session || ''), b.label);
      const sid = claude.all()[String(b.session || '')]?.sessionId;
      if (sid) history.setLabel(sid, r.label);
      setTimeout(tick, 100); return json(res, 200, r);
    }
    case 'claude-seen': { const r = claude.seen(String(b.session || '')); setTimeout(tick, 100); return json(res, 200, r); }
    case 'claude-unread': { const r = claude.markUnread(String(b.session || '')); if (r.ok) setTimeout(tick, 100); return json(res, r.ok ? 200 : 409, r); }
    case 'claude-handled': { const r = claude.handled(String(b.session || '')); if (r.ok) setTimeout(tick, 100); return json(res, r.ok ? 200 : 409, r); }
    case 'watching': { const r = watching.report(b.id, b.session, Date.now(), b.active === true, b.detector === true); const from = r.ok && b.session ? watching.watchedSince(b.session) : null; if (from != null && claude.autoSeen(b.session, Date.now(), from)) pushState(true); return json(res, r.ok ? 200 : 400, r); }   // the chat this tab is reading, or null
    case 'savefile': { // editor save; refuses if the file changed since it was loaded
      const p = await roots.rootOf(b.id); if (!p) return json(res, 404, { error: 'no project' });
      if (typeof b.path !== 'string' || typeof b.text !== 'string') return json(res, 400, { error: 'path + text' });
      const r = files.save(p.path, b.path, b.text, +(b.baseMtime ?? b.mtime) || 0, { create: b.create === true, force: b.force === true }); if (r.ok) refreshGitOne(p.isGit ? p.id : p.parent).then(() => pushState(false)).catch(e => console.error('savefile:', e.message)); return json(res, r.ok ? 200 : r.conflict ? 409 : 400, r);
    }
    case 'send': { // type into a tmux session (quick reply from the card / phone)
      if (typeof b.session !== 'string' || typeof b.text !== 'string') return json(res, 400, { error: 'session + text' });
      if (b.msgId !== undefined && !msgid.valid(b.msgId)) return json(res, 400, { ok: false, error: 'bad message id' });
      if (SWITCHING.has(b.session)) return json(res, 409, { error: 'busy' });
      const held = credentialRefusal(b.session, [b.text]); if (held) return json(res, held.status, { ok: false, error: held.error });
      if (isChat(b.session)) { if (b.enter === false) return json(res, 400, { error: 'chat sessions take whole messages' }); if (codexCompact(b.session, b.text)) return json(res, 400, { error: NOT_IN_CODEX('Compact') }); const r = await chatSend(b.session, b.text, undefined, b.msgId); setTimeout(tick, 300); return json(res, r.ok ? 200 : 400, r); }
      return json(res, 400, { error: 'not a chat session' });
    }
    case 'plan-answer': { const r = await planOps.answer(b); return json(res, r.status, r.body); }
    case 'plan-finish': { const r = await planOps.finish(b); return json(res, r.status, r.body); }
    case 'plan-archive': { const r = await planOps.archive(b); return json(res, r.status, r.body); }
    case 'plan-keep': { const r = await planOps.keep(b); return json(res, r.status, r.body); }
    case 'plan-continue': { const r = await planOps.resume(b); return json(res, r.status, r.body); }
    case 'plan-restore': { const r = await planOps.restore(b); return json(res, r.status, r.body); }
    case 'plan-step': { const r = await planOps.step(b); return json(res, r.status, r.body); }
    case 'plan-complete': { const r = await planOps.complete(b); return json(res, r.status, r.body); }
    case 'claude-model': {
      const codex = codexChat(b.session);
      if (typeof b.session !== 'string' || (b.model == null && b.effort == null)) return json(res, 400, { error: 'session + model and/or effort' });
      const bad = modelProblem(codex, b.model, b.effort);
      if (bad) return json(res, 400, { error: bad });
      if (SWITCHING.has(b.session)) return json(res, 409, { error: 'busy' });
      if (isChat(b.session)) {
        for (const [k, fn] of [['model', headless.setModel], ['effort', headless.setEffort]]) {
          if (b[k] == null) continue;
          const r = await fn(b.session, b[k]);
          if (!r.ok) return json(res, 409, r.error === 'unknown op' ? { ok: false, error: 'this chat was started before model switching existed; it works in chats started from now on' } : r);
        }
        setTimeout(tick, 300); return json(res, 200, { ok: true });
      }
      return json(res, 400, { error: 'only chat sessions can switch model' });
    }
    case 'codex-models': {
      if (typeof b.account !== 'string' || logins.providerOf(b.account, settings.get()) !== 'codex' || !accounts().includes(b.account)) return json(res, 400, { error: 'not a Codex login' });
      try { return json(res, 200, { models: await codexcall.models(b.account, logins.configDir(b.account, process.env, settings.get())) }); } catch (e) { return json(res, 502, { error: e.message }); }
    }
    case 'hl-answer': {
      if (!isChat(b.session)) return json(res, 404, { error: 'not a chat session' });
      const answerHeld = credentialRefusal(b.session, [b.message, ...(b.answers && typeof b.answers === 'object' ? Object.entries(b.answers).flat().map(String) : [])]);
      if (answerHeld) return json(res, answerHeld.status, { ok: false, error: answerHeld.error });
      if (await secrets.fromChat(req)) return json(res, 403, { ok: false, error: IN_DASHBOARD });
      const r = await headless.answer(b.session, b.rid, b.decision, b.answers, b.message, b.scope); setTimeout(tick, 300); return json(res, r.ok ? 200 : 409, r);
    }
    case 'hl-shell': case 'hl-shell-stop': case 'hl-shell-drop': {
      const isCmd = parts[0] === 'hl-shell', cmd = typeof b.cmd === 'string' ? b.cmd.trim() : '';
      if (isCmd ? !cmd || cmd.length > 10000 : typeof b.id !== 'string' || !/^s-\d+$/.test(b.id)) return json(res, 400, { error: isCmd ? 'cmd must be 1..10000 chars' : 'bad command id' });
      if (!isChat(b.session)) return json(res, 400, { error: 'shell commands run in the terminal for terminal sessions' });
      const shellHeld = isCmd ? credentialRefusal(b.session, [cmd]) : null;
      if (shellHeld) return json(res, shellHeld.status, { ok: false, error: shellHeld.error });
      if (isCmd && await secrets.fromChat(req)) return json(res, 403, { ok: false, error: IN_DASHBOARD });
      const r = isCmd ? await headless.shell(b.session, cmd) : parts[0] === 'hl-shell-stop' ? await headless.shellStop(b.session, b.id) : await headless.shellDrop(b.session, b.id);
      return json(res, r.ok ? 200 : 409, r);
    }
    case 'hl-task-stop': {
      if (typeof b.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(b.id)) return json(res, 400, { error: 'bad task id' });
      if (!isChat(b.session)) return json(res, 404, { error: 'not a chat session' });
      const { status, ...r } = await headless.stopTask(b.session, b.id);
      if (r.ok) setTimeout(tick, 300);
      return json(res, status, r);
    }
    case 'hl-shell-input': {
      if (typeof b.id !== 'string' || !/^s-\d+$/.test(b.id)) return json(res, 400, { error: 'bad command id' });
      if (b.text !== undefined && typeof b.text !== 'string') return json(res, 400, { error: 'text must be a string' });
      const eof = b.eof === true, text = b.text || '';
      if (!eof && (text.length > 4096 || /[\x00-\x1f\x7f]/.test(text))) return json(res, 400, { error: 'text must be at most 4096 chars without control characters' });
      if (!isChat(b.session)) return json(res, 400, { error: 'shell commands run in the terminal for terminal sessions' });
      const inputHeld = text ? credentialRefusal(b.session, [text]) : null;
      if (inputHeld) return json(res, inputHeld.status, { ok: false, error: inputHeld.error });
      if (await secrets.fromChat(req)) return json(res, 403, { ok: false, error: IN_DASHBOARD });
      const r = await headless.shellInput(b.session, b.id, text, eof);
      return json(res, r.ok ? 200 : 409, r);
    }
    case 'answer': {
      if (isChat(b.session)) {
        const q = claude.info(b.session).ask;
        if (!q || q.kind !== 'permission' || (Number.isFinite(b.since) && b.since !== q.at) || (b.choice !== 'allow' && b.choice !== 'deny')) return json(res, 409, { ok: false, error: 'that question is no longer open — open the app' });
        if (await secrets.fromChat(req)) return json(res, 403, { ok: false, error: IN_DASHBOARD });
        const r = await headless.answer(b.session, q.rid, b.choice); setTimeout(tick, 300); return json(res, r.ok ? 200 : 409, r);
      }
      return json(res, 400, { error: 'not a chat session' }); }
    case 'key': {
      if (isChat(b.session)) { if (b.key !== 'esc') return json(res, 400, { error: 'chat sessions only take esc (stop)' }); schedule.dropOwn(b.session); const r = await headless.interrupt(b.session); setTimeout(tick, 300); return json(res, r.ok ? 200 : 400, r); }
      return json(res, 400, { error: 'not a chat session' }); }
    case 'push-subscribe': { const r = push.subscribe(b.subscription, b.label, device?.id); pushState(true); return json(res, r.ok ? 200 : 400, r); }
    case 'push-unsubscribe': { const r = push.unsubscribe(b.endpoint); pushState(true); return json(res, 200, r); }
    case 'push-ios-subscribe': { const r = apns.subscribe(b || {}, device?.id); return json(res, r.ok ? 200 : r.status, r); }
    case 'push-ios-unsubscribe': return json(res, 200, apns.unsubscribe(b?.token));
    case 'push-remove': { if (!push.remove(b?.id)) return json(res, 404, { error: 'unknown device' }); pushState(true); return json(res, 200, { ok: true }); }
    case 'push-test': {
      if (b?.id !== undefined && !push.devices().some(d => d.id === b.id)) return json(res, 404, { error: 'unknown device' });
      const r = await push.notify({ title: 'Beast Code', body: 'Push works. Claude sessions will buzz you here when they need you.', url: '/', tag: 'test' }, b?.id);
      return json(res, 200, r);
    }
    case 'kill': { if (!snapshot.external.some(x => String(x.pid) === String(b.pid))) return json(res, 403, { error: 'not a process the dashboard lists' }); const r = await actions.kill(+b.pid, !!b.force); setTimeout(tick, 300); return json(res, 200, r); }
    case 'docker': { const r = await actions.docker(b.id, b.action); rt.dockerChanged(); if (r.ok && ['start', 'restart', 'unpause'].includes(b.action)) idleStop.used(b.id); setTimeout(tick, 500); return json(res, r.ok ? 200 : 500, r); }
    case 'expose': { const r = await expose.expose(+b.port, b.addr || null, snapshot); if (r.ok) settings.update({ exposeDeny: (settings.get().exposeDeny || []).filter(x => x !== +b.port) }); setTimeout(tick, 400); setTimeout(tick, 1500); return json(res, r.ok ? 200 : 400, r); }
    case 'unexpose': { if (b.pid != null && !snapshot.exposures.some(e => e.pid === +b.pid)) return json(res, 403, { error: 'not a forward the dashboard lists' }); const r = await expose.unexpose(b.pid != null ? +b.pid : null, b.port ? +b.port : null); if (Number.isInteger(b.deny) && b.deny > 0 && b.deny < 65536) settings.update({ exposeDeny: [...new Set([...(settings.get().exposeDeny || []), b.deny])] }); setTimeout(tick, 400); return json(res, 200, r); }
    case 'expose-rebuild': {
      for (const e of snapshot.exposures.filter(e => expose.ours(e, null))) await expose.unexpose(e.pid);
      await new Promise(r => setTimeout(r, 700)); snapshot = await rt.snapshot(projects);
      await expose.reconcile(snapshot, settings.get().autoExpose, settings.get().exposeDeny); setTimeout(tick, 600); return json(res, 200, { ok: true, count: snapshot.exposures.length });
    }
    case 'suspend': { // header "Sleep": RTC alarm for the next weekday 07:00, then suspend to RAM (needs { confirm: true })
      if (!settings.get().sleepButton) return json(res, 404, { error: 'sleep is off (settings.sleepButton)' });
      if (b.confirm !== true) return json(res, 400, { error: 'confirm required' });
      const r = await sleepMod.suspend(); console.log('suspend ->', JSON.stringify(r)); return json(res, r.ok ? 200 : 500, r);
    }
    case 'poweroff': { // Settings → Power → Shut down: systemctl poweroff a few seconds after this answer (needs { confirm: true })
      if (!settings.get().shutdownButton) return json(res, 404, { error: 'shut down is off (settings.shutdownButton)' });
      if (b.confirm !== true) return json(res, 400, { error: 'confirm required' });
      if (TEST) return json(res, 409, { error: 'a test copy never shuts the machine down' });
      const r = await poweroff.powerOff(); console.log('poweroff ->', JSON.stringify(r));
      if (r.ok) {
        POWER_OFF = { at: r.at, error: null };
        setTimeout(async () => {   // still running this long after the poweroff time: it did not happen; say why, on the phone too
          const error = await poweroff.failure(r); POWER_OFF = { at: r.at, error }; console.log('poweroff did not happen:', error);
          push.notify({ title: `⏻ ${settings.get().serverName || require('os').hostname()} did not shut down`, body: oneLine(error, 120), url: '/', tag: 'sys-poweroff' }).catch(() => {});
          pushState(true);
        }, (r.delay + poweroff.CHECK_AFTER) * 1000).unref();
      }
      return json(res, r.ok ? 200 : 500, r);
    }
    case 'settings': { const r = await saveSettings(b); return r.error ? json(res, 400, { error: r.error }) : json(res, 200, r.settings); }
    case 'project-new': {
      const s = settings.get(); const c = newproject.check(b, s);
      if (!c.ok) return json(res, c.status, { ok: false, error: c.error });
      const r = await newproject.create(c);
      if (!r.ok) return json(res, r.status, { ok: false, error: r.error });
      const oa = settings.get().orgAccounts || {}; const account = logins.pick(b.account, c.target, s);
      if (c.newOrg && !Object.hasOwn(oa, c.org)) settings.update({ orgAccounts: { ...oa, [c.org]: account } });
      for (let i = 0; scanning && i < 100; i++) await new Promise(ok => setTimeout(ok, 100));
      await rescan(); pushState(true);
      const p = projects.find(x => x.path === c.target);
      return json(res, 200, { ok: true, id: p ? p.id : null, path: c.target, rel: c.rel.split(path.sep).join('/'), account });
    }
    case 'auth': { const r = await authLogin.api(parts[1], b); return json(res, r.status, r.body); }
    case 'browser-view': {
      const r = await run('bd-browser', ['view', '30'], { timeout: 60000 });
      if (r.err && r.err.code === 'ENOENT') return json(res, 404, { error: 'bd-browser is not installed on this machine' });
      const url = /^\s*Open on the Mac or phone:\s+(\S+)/m.exec(r.stdout), pw = /^\s*Password:\s+(\S+)/m.exec(r.stdout);
      if (!r.ok || !url || !pw) return json(res, 500, { error: (r.stderr || r.stdout || 'bd-browser view failed').trim().split('\n').pop() });
      return json(res, 200, { ok: true, url: `${url[1]}#password=${encodeURIComponent(pw[1])}`, minutes: 30 });
    }
    case 'rescan': { await rescan(); await tick(); pushState(true); return json(res, 200, { ok: true, count: projects.length }); }
    default: return json(res, 404, { error: 'not found' });
  }
}

function pageCsp(req) {
  const hosts = new Set([hostName(req.headers.host), settings.get().publicHost || TS_IP]);
  const previews = [...hosts].filter(h => /^[\w.-]+$/.test(h || '')).map(h => ` http://${h}:*`).join('');
  return ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:", `connect-src 'self'${previews}`, `frame-src 'self'${previews}`, "form-action 'self'", "object-src 'none'", "base-uri 'self'"];
}
async function handle(req, res) {
  res.setHeader('x-content-type-options', 'nosniff');
  if (!allowed(req)) { res.writeHead(403); return res.end('forbidden (not localhost / tailnet)'); }
  if (req.headers['tailscale-funnel-request']) { res.writeHead(403); return res.end('forbidden (the dashboard does not answer to the public internet: turn Tailscale Funnel off)'); }
  if (!hostOk(req)) { res.writeHead(403); return res.end('forbidden (unknown Host — reach it by IP, localhost or its own tailnet name, or add this name to allowedHosts in state/settings.json and restart)'); }
  let url; try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end('bad request'); }
  if (!sameOrigin(req, url.pathname)) { res.writeHead(403); return res.end('forbidden (cross-site request)'); }
  try {
    const { ok, device } = pairing.check(req, url.pathname);
    if (url.pathname.startsWith('/api/')) {
      res.setHeader('cross-origin-resource-policy', 'same-origin');
      if (!ok) return json(res, 401, { error: 'This device is not paired', pair: true });
      answering.set(res, device); res.on('close', () => answering.delete(res));
      return await api(req, res, url, device);
    }
    // nobody frames the dashboard: a hidden iframe on another site would turn clicks into taps on the emulator, merges … (clickjacking).
    // Test copies (BD_TEST) stay frameable — the screenshot kit wraps them in an iframe.
    const csp = pageCsp(req);
    if (!TEST || process.env.BD_BIND) { res.setHeader('x-frame-options', 'DENY'); csp.push("frame-ancestors 'none'"); }
    res.setHeader('content-security-policy', csp.join('; '));
    let f = url.pathname === '/' ? '/index.html' : url.pathname;
    f = path.normalize(f).replace(/^(\.\.[\/\\])+/, '');
    if (bundle.has(f)) return sendBundle(req, res, f, url);
    const fp = path.join(PUBLIC, f);
    if (!fp.startsWith(PUBLIC) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('404'); }
    if (f === '/index.html' && device?.token) res.setHeader('set-cookie', cookieOf(req, device.token));
    if (f === '/index.html') { // stamp the build: the page knows which version it is, and its scripts and styles can't come from an older cache
      return send(res, 200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache, no-store', ...(deviceCache() ? {} : { 'x-bd-shell': 'off' }) }, bundle.html(uiVersion()), 6);
    }
    return sendStatic(req, res, fp, url);
  } catch (e) { console.error(e); if (!res.headersSent) json(res, e.status || 500, { error: String(e.message || e) }); else try { res.end(); } catch {} }
}
const server = http.createServer({ requestTimeout: UPLOAD_TIMEOUT }, handle);
const tailnetServers = new Map();
async function bindTailnet(port) {
  const r = await run('tailscale', ['ip'], { timeout: 3000 });
  const ips = r.ok ? r.stdout.split('\n').map(x => x.trim()).filter(Boolean) : [];
  if (!ips.length) return;
  for (const [ip, srv] of tailnetServers) if (!ips.includes(ip)) { srv.close(); tailnetServers.delete(ip); console.log(`beast-dash: stopped listening on ${ip}`); }
  for (const ip of ips) {
    if (tailnetServers.has(ip)) continue;
    const srv = http.createServer({ requestTimeout: UPLOAD_TIMEOUT }, handle); tailnetServers.set(ip, srv);
    srv.on('error', e => { console.error(`beast-dash: cannot listen on ${ip}:${port} (${e.code || e.message}), retrying`); tailnetServers.delete(ip); });
    srv.listen(port, ip, () => console.log(`beast-dash on http://${ip.includes(':') ? '[' + ip + ']' : ip}:${port}`));
  }
}

(async () => {
  const s = settings.get();
  sweepState();
  lockDir(STATE); lockDir(path.join(__dirname, 'state-backups'));
  pairing.boot();
  await rescan();
  await sys.sample();
  await tick();
  history.refresh(true).catch(e => console.error('history', e));
  specialistRuns.boot().then(() => training.boot()).then(() => specialistSkills.boot()).catch(e => console.error('specialists', e));
  setPace();   // starts at the calm pace; the first client speeds it up
  recall.begin();
  planStore.watch(ev => { broadcast('plan', ev); planSweep(); });
  eventlog.log('dashboard-started', { version: appVersion(), pid: process.pid });
  planSweep();
  setInterval(planSweep, 60000);
  for (const id of accounts()) if (logins.providerOf(id, s) === 'codex') authLogin.api('check', { account: id });
  if (!TEST) {
    limits.start(() => pushState(false));   // plan limits (5 h / 7 d / Fable) per account, every minute
    analytics.start();
    setInterval(() => runSchedule().catch(e => console.error('schedule', e)), 5000);
    setInterval(() => chatNotify.sweep().catch(e => console.error('chat notify', e)), 5000);
    setInterval(() => dailySummary().catch(e => console.error('daily', e)), 60000);   // scheduled prompts: own clock, not tied to the (slow when unwatched) tick
    setInterval(() => idleStop.sweep(snapshot).then(stopped => { if (stopped.length) setTimeout(tick, 500); }).catch(e => console.error('idle-stop', e)), idlestop.EVERY);
  }
  server.on('error', e => { console.error(`beast-dash: cannot listen on port ${s.port} (${e.code || e.message})`); process.exit(1); });
  server.listen(s.port, (TEST && process.env.BD_BIND) || '127.0.0.1',   // BD_BIND: a test copy may listen on the tailnet IP (design preview)
   () => console.log(`beast-dash on http://127.0.0.1:${s.port}  (${projects.length} projects)`));
  if (!TEST) { await bindTailnet(s.port); setInterval(() => bindTailnet(s.port).catch(e => console.error('bind', e)), 15000); }
})().catch(e => { console.error('beast-dash: boot failed', e); process.exit(1); });

const lastLogged = new Map();
function logStray(kind, e) {
  try {
    const text = String(e && e.message || e), key = kind + text, now = Date.now();
    if (now - (lastLogged.get(key) || 0) < 5 * 60e3) return;
    if (lastLogged.size > 200) lastLogged.clear();
    lastLogged.set(key, now);
    console.error(`beast-dash: ${kind}, still running`, e);
    eventlog.log('server-error', { what: kind, text, stack: String(e && e.stack || '') });
    if (now - (sysAlertAt.get('stray') || 0) < 3600e3 || !pushAllowed('system')) return;
    sysAlertAt.set('stray', now);
    push.notify({ title: '⚠️ Dashboard error, still running', body: oneLine(text, 80), url: '/?view=home', tag: 'sys-stray' }).catch(() => {});
  } catch {}
}
if (TEST) for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(sig, headless.dropSockDir);
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(sig, () => { try { claude.flush(); } catch (e) { console.error('claude store save failed', e); } flushCaches(); process.kill(process.pid, sig); });
process.on('uncaughtException', e => logStray('uncaught exception', e));
process.on('unhandledRejection', e => logStray('unhandled rejection', e));
