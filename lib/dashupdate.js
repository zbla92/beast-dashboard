'use strict';
const { run } = require('./util');
const { newer } = require('./claudeupdate');

const TAG = /^v?(\d{1,6}\.\d{1,6}\.\d{1,6})$/;
const ORIGIN = /^(?:https:\/\/(?:[^/@]+@)?|ssh:\/\/git@|git@)github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/;
const FIRST_CHECK = 60e3, CHECK_EVERY = 3600e3, FETCH_TIMEOUT = 10e3;
const STARTING_MS = 15e3;
const NOTES_MAX = 6000;

const repoOf = url => (ORIGIN.exec(String(url || '').trim()) || [])[1] || null;

const fetchLatest = async repo => {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { signal: AbortSignal.timeout(FETCH_TIMEOUT), headers: { accept: 'application/vnd.github+json', 'user-agent': 'beast-dash' } });
  return res.ok ? res.json() : null;
};

const notesOf = body => String(body || '').replace(/\r/g, '').split(/\n\*\*Upgrading/)[0].trim().slice(0, NOTES_MAX);

const promptOf = ({ from, to, script, port }) => `Update this Beast Code install from ${from} to ${to}. I pressed "Update now" in the dashboard, so start right away.

1. Read "Updating an existing install" in AGENT-SETUP.md and follow its rules.
2. Run ./${script} --update in this folder. It backs up state/, pulls the new version and restarts the dashboard; this chat keeps running through the restart.
3. Check the result: in the answer of curl -s -K <(bin/local-key.sh ${port}) http://127.0.0.1:${port}/api/state (run in bash, in this folder), host.version is ${to} or newer and my projects and sessions are still there. Print only those fields, not the whole answer, and never the token. That is the whole check: the release is already tested, so do not run the tests, bin/check.sh or bin/gate.sh.
4. If the installer stops or something doesn't work afterwards, find the cause, tell me in plain words what is wrong and how you would fix it, and fix it once I say yes. Never throw away local changes, local commits or anything in state/ to get the update through.
5. At the end tell me in a few short lines what is new for me and what I still have to do myself, if anything.`;

function create(opts) {
  const { version, root, port, settings, startChat, chatAlive, countInstall, onChange = () => {}, platform = process.platform } = opts;
  const fetchRelease = opts.fetchRelease || fetchLatest;
  const originUrl = opts.originUrl || (async () => (await run('git', ['remote', 'get-url', 'origin'], { cwd: root, timeout: 5000 })).stdout);
  const script = platform === 'darwin' ? 'install-mac.sh' : 'install.sh';
  const state = { latest: null, notes: '', starting: null };

  function openChat() {
    const c = settings.get().dashUpdateChat;
    return c && c.version === state.latest && (Date.now() - c.at < STARTING_MS || chatAlive(c.name)) ? c.name : null;
  }

  function status() {
    if (!state.latest || !newer(state.latest, version()) || settings.get().dashUpdate === false) return null;
    return { version: state.latest, notes: state.notes, later: settings.get().dashUpdateLater === state.latest, chat: openChat() };
  }

  async function check() {
    if (settings.get().dashUpdate === false) return;
    const repo = repoOf(await originUrl());
    const release = repo && await fetchRelease(repo);
    const tag = TAG.exec(release?.tag_name || '');
    if (!tag) return;
    const notes = notesOf(release.body);
    if (tag[1] === state.latest && notes === state.notes) return;
    state.latest = tag[1];
    state.notes = notes;
    onChange();
  }

  async function launch(to, account) {
    const r = await startChat({ cwd: root, account, text: promptOf({ from: version(), to, script, port: port() }) });
    if (r.body.ok && r.body.sent !== false) settings.update({ dashUpdateLater: to, dashUpdateChat: { name: r.body.name, version: to, at: Date.now() } });
    return r;
  }

  async function start(account) {
    const s = status();
    if (!s) return { status: 409, body: { error: 'Beast Code is up to date' } };
    if (s.chat) return { status: 200, body: { ok: true, name: s.chat, sent: true } };
    if (!state.starting) state.starting = launch(s.version, account).finally(() => { state.starting = null; onChange(); });
    return state.starting;
  }

  function later(shown) {
    const s = status();
    if (s && s.version === shown) settings.update({ dashUpdateLater: s.version });
    onChange();
    return { status: 200, body: { ok: true } };
  }

  function watch() {
    const tick = () => {
      check().catch(e => console.error('beast code update check:', e.message));
      countInstall().catch(e => console.error('install count:', e.message));
    };
    [setTimeout(tick, FIRST_CHECK), setInterval(tick, CHECK_EVERY)].forEach(t => t.unref());
  }

  return { status, check, start, later, watch };
}

module.exports = { create, repoOf, notesOf };
