'use strict';
// Actions: stop, kill, restart and restore sessions, docker.
const fs = require('fs');
const { run, sleep } = require('./util');

async function sessionExists(name) { return (await run('tmux', ['has-session', '-t', '=' + name])).ok; }

async function stop(name, force = false) {
  if (!(await sessionExists(name))) return { ok: true, note: 'not running' };
  const chat = (await run('tmux', ['list-panes', '-t', '=' + name, '-F', '#{pane_pid} #{pane_start_command}'])).stdout.split('\n').find(l => /(headless|codex|api)-runner\.js/.test(l));
  if (!force && chat) {
    const pid = chat.split(' ')[0];
    if (/^\d+$/.test(pid)) await run('kill', ['-TERM', pid]);
    for (let i = 0; i < 20; i++) { await sleep(400); if (!(await sessionExists(name))) return { ok: true }; }
  } else if (!force) {
    await run('tmux', ['send-keys', '-t', name, 'C-c', '']);
    for (let i = 0; i < 12; i++) { await sleep(400); if (!(await sessionExists(name))) return { ok: true }; if (i === 4) await run('tmux', ['send-keys', '-t', name, 'C-c', '']); }
  }
  // Kill the whole pane process tree, then the session
  const panes = await run('tmux', ['list-panes', '-t', name, '-F', '#{pane_pid}']);
  for (const pid of panes.stdout.split('\n').filter(Boolean)) await run('pkill', ['-KILL', '-P', pid]).catch(() => {});
  await run('tmux', ['kill-session', '-t', '=' + name + ':']);
  if (await sessionExists(name)) return { ok: false, error: 'the session is still running' };
  return { ok: true, forced: true };
}

async function kill(pid, force = false) {
  try { process.kill(pid, force ? 'SIGKILL' : 'SIGTERM'); } catch (e) { return { ok: false, error: e.message }; }
  await sleep(600);
  let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
  return { ok: true, alive };
}

const SAFE_CONTAINER = /^[A-Za-z0-9][\w.-]*$/;
async function docker(id, action) {
  const allowed = ['start', 'stop', 'restart', 'rm', 'pause', 'unpause'];
  if (!allowed.includes(action)) return { ok: false, error: 'bad action' };
  if (!SAFE_CONTAINER.test(String(id))) return { ok: false, error: 'bad container id' };
  const args = action === 'rm' ? ['rm', '-f', id] : [action, id];
  const r = await run('docker', args, { timeout: 60000 });
  return { ok: r.ok, out: (r.stdout + r.stderr).trim() };
}
async function dockerStop(ids, { grace } = {}) {
  if (!ids.length || !ids.every(id => SAFE_CONTAINER.test(String(id)))) return { ok: false, error: 'bad container id' };
  const r = await run('docker', ['stop', ...(grace ? ['-t', String(grace)] : []), ...ids], { timeout: 600000 });
  return { ok: r.ok, out: (r.stdout + r.stderr).trim() };
}

// Restart Claude inside its tmux session (picks up an installed update) and resume the same conversation.
// A second request for the same session while one runs joins it: two at once typed "/exit/exit" as one prompt.
const restarting = new Map();
function restartClaude(name, rec, bin) {
  if (!restarting.has(name)) restarting.set(name, doRestartClaude(name, rec, bin).finally(() => restarting.delete(name)));
  return restarting.get(name);
}
async function doRestartClaude(name, rec, bin) {
  if (!/^[A-Za-z0-9_.-]+$/.test(name) || !(await sessionExists(name))) return { ok: false, error: 'no such session' };
  if (rec?.mode !== 'chat') return { ok: false, error: 'only chat sessions can be restarted — start a new chat instead' };
  return require('./headless').restartChat(name, rec, bin);
}
// Bring back a session whose tmux session is gone (reboot): same name, same dir, `--resume <id>` (or --continue).
async function restoreClaude(rec) {
  if (!rec || !rec.cwd || !/^[A-Za-z0-9_.-]+$/.test(rec.tmux || '')) return { ok: false, error: 'bad record' };
  if (!fs.existsSync(rec.cwd)) return { ok: false, error: `directory gone: ${rec.cwd}` };
  if (await sessionExists(rec.tmux)) return { ok: true, name: rec.tmux, existed: true };
  const headless = require('./headless'); const claude = require('./claude');
  const sid = claude.conversationOf(rec);
  if (rec.mode === 'chat' && rec.forkFrom && sid === rec.sessionId) return headless.launch(rec.tmux, rec.cwd, rec.account, { sessionId: rec.sessionId, transcriptPath: rec.transcriptPath, start: 'fork', forkFrom: rec.forkFrom });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(sid || '')) { claude.forget(rec.tmux); return { ok: false, error: 'no conversation id to resume' }; }
  const live = Object.values(claude.all()).find(x => !x.gone && x.sessionId === sid && x.tmux !== rec.tmux);
  if (live) { claude.forgetGone(sid, live.tmux); return { ok: true, name: live.tmux, existed: true }; }
  const tr = headless.locateTranscript(rec.cwd, headless.recordAccount(rec), sid);
  if (!tr && rec.mode !== 'chat') return { ok: false, error: 'the conversation file was not found in this folder or any parent folder' };
  const r = await headless.launch(rec.tmux, tr ? tr.dir : rec.cwd, tr ? tr.account : rec.account, { start: 'resume', sessionId: sid, transcriptPath: tr ? tr.file : rec.transcriptPath, ...(rec.specialist ? { specialist: rec.specialist, runner: rec.runner || null } : {}) });
  if (r.ok && !r.existed) claude.forgetGone(sid, rec.tmux);
  return r;
}

const PANE_LINES = 500;
async function paneText(name) {
  if (!/^[A-Za-z0-9_.-]+$/.test(name) || !(await sessionExists(name))) return null;
  const r = await run('tmux', ['capture-pane', '-p', '-J', '-S', '-' + PANE_LINES, '-t', '=' + name + ':']);
  return r.ok ? r.stdout.replace(/\n+$/, '') : null;
}

module.exports = { paneText, restoreClaude, restartClaude, stop, kill, docker, dockerStop, sessionExists };
