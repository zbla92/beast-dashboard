'use strict';
const crypto = require('crypto');
const { run } = require('./util');

const FIRST_MS = 20e3;
const POLL_MS = 60e3;
const MAX_POLL_MS = 5 * 60e3;
const SLOWER_MS = 10 * 60e3;
const WATCH_MS = 60 * 60e3;
const NO_RUNS_MS = 3 * 60e3;
const KEEP_MS = 60 * 60e3;
const GH_MS = 30e3;
const MAX_RUNS = 20;
const MAX_ERRORS = 3;
const LOG_LINES = 40;
const LOG_COLS = 400;
const MODES = new Set(['notify', 'session']);
const COMMAND = /^(\/[\w@%+=:,./~-]{0,199}|[\w@%+=:,.~-]{1,200})$/;
const SHA = /^[0-9a-f]{40}$/;
const PUSHED_SHA = /^\s*[+*]?\s*[0-9a-f]{7,40}\.\.\.?([0-9a-f]{7,40})\s.*->\s/m;
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

function createCiWatch(opts) {
  const o = { exec: run, now: Date.now, mode: () => 'off', command: () => 'gh', send: () => ({ ok: false, error: 'no session' }), onChange: () => {}, onFail: () => {}, ...opts };
  const runs = new Map();
  let timer = null;
  let polling = false;

  const changed = () => { try { o.onChange(); } catch {} };
  const usable = () => MODES.has(o.mode()) && COMMAND.test(o.command() || '');
  const pub = r => ({ id: r.id, session: r.session, sha: r.sha.slice(0, 7), state: r.state, workflow: r.workflow, job: r.job, url: r.url, startedAt: r.startedAt, finishedAt: r.finishedAt, sent: r.sent });
  const list = () => [...runs.values()].sort((a, b) => b.startedAt - a.startedAt).map(pub);
  const gh = (args, dir) => o.exec(o.command(), args, { cwd: dir, timeout: GH_MS });

  function arm() {
    clearTimeout(timer); timer = null;
    const due = [...runs.values()].filter(r => r.state === 'running').map(r => r.nextAt);
    if (!due.length) return;
    timer = setTimeout(() => poll().catch(() => {}), Math.max(0, Math.min(...due) - o.now()));
    timer.unref();
  }

  function prune(now) {
    for (const [k, r] of runs) if (r.finishedAt && now - r.finishedAt >= KEEP_MS) runs.delete(k);
    const done = [...runs].filter(([, r]) => r.finishedAt).sort((a, b) => a[1].finishedAt - b[1].finishedAt);
    while (runs.size > MAX_RUNS && done.length) runs.delete(done.shift()[0]);
  }

  async function watch({ session, dir, out }) {
    if (!usable() || !dir) return false;
    const pushedSha = typeof out === 'string' && PUSHED_SHA.exec(out);
    const head = await o.exec('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', pushedSha ? `${pushedSha[1]}^{commit}` : 'HEAD'], { timeout: GH_MS });
    const sha = head.ok ? head.stdout.trim() : '';
    if (!SHA.test(sha)) return false;
    const key = `${dir}@${sha}`;
    if (runs.has(key)) return false;
    const now = o.now();
    runs.set(key, { key, id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 12), session: session || null, dir, sha, state: 'running', startedAt: now, nextAt: now + FIRST_MS, errors: 0, seen: false, workflow: null, job: null, jobId: null, runId: null, url: null, finishedAt: null, sent: false });
    prune(now); arm(); changed();
    return true;
  }

  async function failedJob(r, runId) {
    const res = await gh(['run', 'view', String(runId), '--json', 'jobs'], r.dir);
    if (!res.ok) return null;
    try { return (JSON.parse(res.stdout).jobs || []).find(j => FAILED.has(j.conclusion)) || null; } catch { return null; }
  }

  async function check(r) {
    const now = o.now();
    if (!usable() || now - r.startedAt >= WATCH_MS) return runs.delete(r.key);
    const res = await gh(['run', 'list', '--commit', r.sha, '--json', 'databaseId,status,conclusion,workflowName,url', '--limit', '30'], r.dir);
    const found = (() => { try { const v = JSON.parse(res.stdout); return res.ok && Array.isArray(v) ? v : null; } catch { return null; } })();
    if (!found) {
      r.errors++;
      if (res.code === 'ENOENT' || (!r.seen && r.errors >= MAX_ERRORS)) return runs.delete(r.key);
    } else r.errors = 0;
    if (found && !found.length && now - r.startedAt >= NO_RUNS_MS) return runs.delete(r.key);
    const pending = !found || !found.length || found.some(x => x.status !== 'completed');
    if (found && found.length) r.seen = true;
    if (pending) {
      const slower = 1 + Math.floor((now - r.startedAt) / SLOWER_MS);
      r.nextAt = now + Math.min(MAX_POLL_MS, POLL_MS * slower * 2 ** r.errors);
      return;
    }
    const bad = found.find(x => FAILED.has(x.conclusion));
    r.finishedAt = o.now();
    if (!bad) { r.state = 'passed'; r.workflow = found[0].workflowName; r.url = found[0].url; return; }
    const job = await failedJob(r, bad.databaseId);
    Object.assign(r, { state: 'failed', runId: bad.databaseId, workflow: bad.workflowName, job: job ? job.name : null, jobId: job ? job.databaseId : null, url: job && job.url ? job.url : bad.url });
    try { o.onFail(pub(r)); } catch {}
    if (o.mode() === 'session' && r.session) await send(r.id);
  }

  async function poll() {
    if (polling) return;
    polling = true;
    clearTimeout(timer); timer = null;
    const now = o.now();
    const due = [...runs.values()].filter(r => r.state === 'running' && r.nextAt <= now);
    try { await Promise.all(due.map(check)); } finally { polling = false; }
    prune(o.now()); arm();
    if (due.length) changed();
  }

  async function logOf(r) {
    const res = await gh(['run', 'view', String(r.runId), '--log-failed', ...(r.jobId ? ['--job', String(r.jobId)] : [])], r.dir);
    if (!res.ok) return '';
    return res.stdout.replace(ANSI, '').split('\n').filter(l => l.trim()).slice(-LOG_LINES).map(l => l.slice(0, LOG_COLS)).join('\n');
  }

  async function send(id) {
    const r = [...runs.values()].find(x => x.id === id);
    if (!r || r.state !== 'failed') return { ok: false, status: 404, error: 'no failed run' };
    if (!r.session) return { ok: false, status: 409, error: 'no chat for this run' };
    if (r.sent) return { ok: false, status: 409, error: 'already sent' };
    r.sent = true;
    const log = await logOf(r);
    const text = [`CI failed for ${r.sha.slice(0, 7)}: ${r.job ? `job ${r.job} in ` : ''}${r.workflow}`, r.url, log && `Last lines of the failed log:\n${log}`].filter(Boolean).join('\n\n');
    const res = await o.send(r.session, text);
    if (res.ok) changed(); else r.sent = false;
    return res;
  }

  return { watch, poll, send, list, armed: () => !!timer };
}

module.exports = { createCiWatch };
