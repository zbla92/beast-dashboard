'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const accounts = require('./accounts');

const DEFAULT_TIMEOUT = 600, MAX_OUT = 1024 * 1024;
const NAMES = /^[\w|, ]+$/;

function matches(matcher, tool) {
  if (!matcher || matcher === '*') return true;
  if (NAMES.test(matcher)) return matcher.split(/[|,]/).some(n => n.trim() === tool);
  return new RegExp(matcher).test(tool);
}

function guardsFor(tool, file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const settings = JSON.parse(text);
  if (settings.disableAllHooks) return [];
  return ((settings.hooks || {}).PreToolUse || []).filter(g => matches(g.matcher, tool)).flatMap(g => g.hooks || [])
    .filter(h => h.type === 'command' && !h.async && !h.command.includes('claude-hook.sh'));
}

function verdictOf(code, out, err) {
  if (code === 2) return { decision: 'deny', reason: err.trim() };
  if (code === null || code >= 126) return { decision: 'ask', reason: `a guard did not run to its end (${code ?? 'killed'}): ${err.trim()}` };
  if (code !== 0 || !out.trim().startsWith('{')) return { decision: null };
  let o; try { o = JSON.parse(out); } catch { return { decision: null }; }
  const own = o.hookSpecificOutput || {};
  if (own.permissionDecision === 'deny' || own.permissionDecision === 'ask') return { decision: own.permissionDecision, reason: String(own.permissionDecisionReason || '') };
  if (o.decision === 'block' || o.continue === false) return { decision: 'deny', reason: String(o.reason || o.stopReason || '') };
  return { decision: null };
}

function runGuard(hook, payload, cwd) {
  return new Promise(resolve => {
    const opts = { cwd: fs.existsSync(payload.cwd) ? payload.cwd : cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: cwd }, stdio: ['pipe', 'pipe', 'pipe'], detached: true };
    const p = Array.isArray(hook.args) ? spawn(hook.command, hook.args, opts) : spawn(hook.command, { ...opts, shell: true });
    const out = { stdout: '', stderr: '' };
    const timer = setTimeout(() => {
      try { process.kill(-p.pid, 'SIGKILL'); } catch {}
      resolve({ decision: 'ask', reason: `the guard ${path.basename(hook.command)} did not answer in time` });
    }, (hook.timeout || DEFAULT_TIMEOUT) * 1000);
    for (const k of ['stdout', 'stderr']) { p[k].setEncoding('utf8'); p[k].on('data', d => { if (out[k].length < MAX_OUT) out[k] += d; }); }
    p.stdin.on('error', () => {});
    p.on('error', e => { clearTimeout(timer); resolve({ decision: 'ask', reason: `the guard ${path.basename(hook.command)} did not start: ${e.message}` }); });
    p.on('close', code => { clearTimeout(timer); resolve(verdictOf(code, out.stdout, out.stderr)); });
    p.stdin.end(JSON.stringify(payload));
  });
}

async function check(payload, cwd, file = path.join(accounts.configDir('personal'), 'settings.json')) {
  let guards;
  try { guards = guardsFor(payload.tool_name, file); } catch (e) { return { decision: 'ask', reason: `the guards in ${file} could not be read: ${e.message}` }; }
  const verdicts = await Promise.all(guards.map(h => runGuard(h, payload, cwd)));
  for (const decision of ['deny', 'ask']) {
    const hits = verdicts.filter(v => v.decision === decision);
    if (hits.length) return { decision, reason: hits.map(v => v.reason).filter(Boolean).join('\n') || 'a guard stopped this command' };
  }
  return { decision: null, reason: '' };
}

module.exports = { check };
