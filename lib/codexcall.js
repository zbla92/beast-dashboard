'use strict';
const { spawn } = require('child_process');
const { appVersion } = require('./util');

const TIMEOUT_MS = 20000;
const MODELS_TTL = 6 * 3600e3;
const modelCache = new Map();

const codexBin = () => process.env.BD_CODEX || 'codex';

function call(home, requests, opts) {
  const o = { codex: codexBin(), timeoutMs: TIMEOUT_MS, ...opts };
  return new Promise((resolve, reject) => {
    const env = { ...process.env, CODEX_HOME: home };
    for (const k of Object.keys(env)) if (k.startsWith('CLAUDE')) delete env[k];
    const p = spawn(o.codex, ['app-server'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const results = [];
    let buf = '', tail = '', step = 0, settled = false;
    const finish = (err, out) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      p.kill('SIGKILL');
      if (err) reject(err); else resolve(out);
    };
    const write = msg => p.stdin.write(JSON.stringify(msg) + '\n');
    const next = () => {
      if (step === requests.length) return finish(null, results);
      const [method, params] = requests[step];
      write({ id: step + 2, method, params });
    };
    const onLine = line => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.method || msg.id === undefined) return;
      if (msg.error) return finish(new Error(msg.error.message || 'codex app-server error'));
      if (msg.id === 1) { write({ method: 'initialized' }); return next(); }
      if (msg.id !== step + 2) return;
      results.push(msg.result); step++;
      next();
    };
    const timer = setTimeout(() => finish(new Error('timeout')), o.timeoutMs);
    timer.unref();
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) onLine(l); }
    });
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', d => { tail = (tail + d).slice(-500); });
    p.stdin.on('error', () => {});
    p.on('error', e => finish(new Error(e.code === 'ENOENT' ? 'codex is not installed' : e.message)));
    p.on('exit', code => finish(new Error(tail.trim().split('\n').pop() || 'codex exited ' + code)));
    write({ id: 1, method: 'initialize', params: { clientInfo: { name: 'beast-dash', title: 'beast-dash', version: appVersion() }, capabilities: { experimentalApi: true } } });
  });
}

async function models(account, home, opts) {
  const hit = modelCache.get(account);
  if (hit && Date.now() - hit.at < MODELS_TTL) return hit.list;
  const [r] = await call(home, [['model/list', {}]], opts);
  const list = r.data.filter(m => !m.hidden).map(m => ({ id: m.id, name: m.displayName || m.id, isDefault: !!m.isDefault, defaultEffort: m.defaultReasoningEffort || null, efforts: m.supportedReasoningEfforts.map(e => e.reasoningEffort) }));
  modelCache.set(account, { at: Date.now(), list });
  return list;
}

module.exports = { call, models };
