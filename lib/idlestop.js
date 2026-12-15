'use strict';
const fs = require('fs');
const { readText, sleep } = require('./util');

const EVERY = 60e3;
const GAP = 5 * EVERY;
const CPU_SHARE = 0.01;
const PROBE_BYTES = 2048;
const TERM_GRACE = 5000;
const DASH_COMMS = new Set(['ttyd', 'beast-probe']);
const DASH_UNIT = /\/beast-[^/\n]*\.service\s*$/m;
const mac = process.platform === 'darwin';

const validHours = v => v === 0 || (typeof v === 'number' && v >= 1 && v <= 72);

const portOf = addr => parseInt(addr.slice(addr.lastIndexOf(':') + 1), 16);
function busyFrom(tables, own) {
  const rows = tables.flatMap(t => t.split('\n').slice(1)).map(l => l.trim().split(/\s+/)).filter(f => f[3] === '01');
  const ours = new Set(rows.filter(f => own.has(f[9])).map(f => portOf(f[1])));
  return new Set(rows.filter(f => !own.has(f[9]) && !ours.has(portOf(f[2]))).map(f => portOf(f[1])));
}
function ownSockets() {
  try { return new Set(fs.readdirSync('/proc/self/fd').map(fd => { try { return (fs.readlinkSync('/proc/self/fd/' + fd).match(/^socket:\[(\d+)\]$/) || [])[1]; } catch { return null; } }).filter(Boolean)); }
  catch { return new Set(); }
}
function busyPorts() {
  if (mac) return null;
  return busyFrom(['/proc/net/tcp', '/proc/net/tcp6'].map(f => readText(f) || ''), ownSockets());
}
function dashService(pid) {
  if (mac) return false;
  return DASH_UNIT.test(readText(`/proc/${pid}/cgroup`) || '');
}
async function containerBytes(id) {
  if (process.env.BD_PROBE === 'node') throw new Error('docker socket off');
  const nets = Object.values((await require('./runtime').dockerApi(`/containers/${id}/stats?stream=false&one-shot=true`, 4000)).networks || {});
  return nets.length ? nets.reduce((n, x) => n + x.rx_bytes + x.tx_bytes, 0) : null;
}
async function killProcess(pid) {
  const actions = require('./actions');
  const r = await actions.kill(pid);
  if (!r.ok || !r.alive) return r;
  await sleep(TERM_GRACE);
  try { process.kill(pid, 0); } catch { return { ok: true, alive: false }; }
  return actions.kill(pid, true);
}
const dockerStop = id => require('./actions').docker(id, 'stop');

const procUsed = (it, prev, t) => it.cpuTime == null || prev.cpuTime == null || it.cpuTime < prev.cpuTime || it.cpuTime - prev.cpuTime > CPU_SHARE * (t - prev.at) / 1000;
const dockerUsed = (cur, prev) => cur.bytes == null || prev.bytes == null || cur.bytes < prev.bytes || cur.bytes - prev.bytes > PROBE_BYTES * (cur.probes - prev.probes);

function summary(labels) {
  const n = labels.length;
  return { title: `Stopped ${n} idle service${n === 1 ? '' : 's'}`, body: labels.join(', ') };
}

function createIdleStop(opts) {
  const { hours, busy = busyPorts, bytes = containerBytes, probed = () => 0, isDashboard = dashService, stopProcess = killProcess, stopContainer = dockerStop, notify = () => {}, log = console.log } = opts;
  const seen = new Map();
  let running = false;

  function candidates(snap) {
    const procs = (snap.external || []).filter(e => e.pid > 1 && !DASH_COMMS.has(e.comm) && !isDashboard(e.pid)).map(e => {
      const port = e.ports.find(p => !p.ephemeral)?.port;
      return { key: 'pid:' + e.pid, kind: 'proc', pid: e.pid, startedAt: e.startedAt, cpuTime: e.cpuTime, ports: e.ports.map(p => p.port), label: e.label + (port ? ' :' + port : '') };
    });
    const containers = (snap.containers || []).filter(c => c.state === 'running').map(c => ({ key: 'docker:' + c.id, kind: 'docker', id: c.id, startedAt: null, ports: [...new Set(c.ports.map(p => p.host).filter(Boolean))], label: c.name }));
    return [...procs, ...containers];
  }

  async function readBytes(ids) {
    const out = new Map();
    for (const id of ids) { try { out.set(id, await bytes(id)); } catch { break; } }
    return out;
  }

  function sample(items, t, ports, traffic) {
    for (const it of items) {
      const prev = seen.get(it.key);
      const next = it.kind === 'proc' ? { cpuTime: it.cpuTime } : { bytes: traffic.get(it.id) ?? null, probes: it.ports.reduce((n, p) => n + probed(p), 0) };
      const used = !ports || !prev || prev.startedAt !== it.startedAt || t - prev.at > GAP || it.ports.some(p => ports.has(p)) || (it.kind === 'proc' ? procUsed(it, prev, t) : dockerUsed(next, prev));
      seen.set(it.key, { ...next, startedAt: it.startedAt, at: t, lastUsed: used ? t : prev.lastUsed });
    }
  }

  async function pass(snap) {
    const h = hours();
    if (!h || !validHours(h)) { seen.clear(); return []; }
    const t = snap.ts, limit = h * 3600e3;
    const items = candidates(snap);
    const keys = new Set(items.map(it => it.key));
    for (const k of seen.keys()) if (!keys.has(k)) seen.delete(k);
    sample(items, t, busy(), await readBytes(items.filter(it => it.kind === 'docker').map(it => it.id)));
    const stopped = [];
    for (const it of items) {
      const st = seen.get(it.key);
      if (t - st.lastUsed < limit || (it.startedAt && t - it.startedAt < limit)) continue;
      const r = await (it.kind === 'proc' ? stopProcess(it.pid) : stopContainer(it.id)).catch(e => ({ ok: false, error: e.message }));
      const idle = Math.round((t - st.lastUsed) / 60e3);
      if (r.ok) { seen.delete(it.key); stopped.push(it.label); log(`idle-stop: stopped ${it.label} (unused for ${idle} min)`); }
      else { st.lastUsed = t; log(`idle-stop: could not stop ${it.label}: ${r.error || r.out || 'failed'}`); }
    }
    if (stopped.length) notify(summary(stopped));
    return stopped;
  }

  async function sweep(snap) {
    if (running || !snap?.ts) return [];
    running = true;
    try { return await pass(snap); } finally { running = false; }
  }

  return {
    sweep,
    idle: () => Object.fromEntries([...seen].map(([k, v]) => [k, v.lastUsed])),
  };
}

module.exports = { createIdleStop, busyFrom, validHours, summary, EVERY, CPU_SHARE, PROBE_BYTES };
