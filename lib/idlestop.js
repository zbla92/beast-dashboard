'use strict';
const fs = require('fs');
const path = require('path');
const { readText, readJson, writeJson, readSmall, readSmallJson, inside, sleep, HOME } = require('./util');

const EVERY = 60e3;
const GAP = 5 * EVERY;
const CPU_SHARE = 0.01;
const EMULATOR_SHARE = 0.25;
const CONTAINER_SHARE = 0.5;
const NET_NOISE = 8192;
const TERM_GRACE = 5000;
const EMULATOR_GRACE = 30e3;
const DB_GRACE = 60;
const START_SLACK = 2000;
const MAX_HOOKS = 1000, MAX_TEXT = 8000;
const DASH_COMMS = new Set(['ttyd', 'beast-probe']);
const DASH_UNIT = /\/beast-[^/\n]*\.service\s*$/m;
const ALIVE = new Set(['running', 'restarting']);
const BUSY = new Set(['working', 'agents', 'command']);
const HOLDS = new Set([...BUSY, 'permission']);
const DATABASE = /postgres|postgis|pgvector|timescale|mysql|mariadb|percona|mongo|redis|valkey|keydb|dragonfly|cassandra|scylla|elasticsearch|opensearch|clickhouse|influx|neo4j|couch|cockroach|mssql|qdrant|weaviate|milvus|minio|rabbitmq|kafka|zookeeper|etcd|meilisearch|typesense|dynamo|(?:^|[-_/])nats|chroma|(?:db|database|sql)(?:[-_:./\d]|$)/i;
const SCRATCH = /^\/(?:tmp|run|var\/(?:run|tmp|cache|log)|dev\/shm)(?:\/|$)/;
const EMULATOR = /(?<![\w.-])(?:adb|emulator|emu|maestro|scrcpy|run:android)(?![\w-])/;
const SCRIPT = /\.(?:sh|py|[cm]?[jt]s)$|(?:^|\/)bin\/[\w-]+$/;
const mac = process.platform === 'darwin';

const validHours = v => v === 0 || (typeof v === 'number' && v >= 1 && v <= 72);
const validKeep = v => Array.isArray(v) && v.length <= 200 && v.every(x => typeof x === 'string' && x && x.length <= 200);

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
  const v4 = readText('/proc/net/tcp');
  return v4 && busyFrom([v4, readText('/proc/net/tcp6') || ''], ownSockets());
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
function bridgeBytes(net) {
  const [rx, tx] = ['rx', 'tx'].map(d => readText(`/sys/class/net/br-${net}/statistics/${d}_bytes`));
  return rx && tx ? +rx + +tx : null;
}
function containerCpu(id) {
  for (const [dir, prefix] of [['/sys/fs/cgroup/system.slice', 'docker-'], ['/sys/fs/cgroup/docker', '']]) {
    let names = []; try { names = fs.readdirSync(dir); } catch {}
    const name = names.find(n => n.startsWith(prefix + id));
    const m = name && (readText(`${dir}/${name}/cpu.stat`) || '').match(/^usage_usec (\d+)/m);
    if (m) return +m[1];
  }
  return null;
}
function losesData({ HostConfig, Mounts, Config }, ramVolumes = []) {
  if (HostConfig.AutoRemove) return true;
  const ram = [...Object.keys(HostConfig.Tmpfs || {}), ...(Mounts || []).filter(m => m.Type === 'tmpfs' || ramVolumes.includes(m.Name)).map(m => m.Destination)];
  const words = [...(Config.Env || []), ...(Config.Entrypoint || []), ...(Config.Cmd || [])];
  return ram.some(p => !SCRATCH.test(p)) || [...ram, '/dev/shm'].some(p => words.some(w => w.endsWith(p) || w.includes(p + '/')));
}
async function dropsData(id, database = true) {
  const { dockerApi } = require('./runtime');
  const info = await dockerApi(`/containers/${id}/json`, 4000);
  if (!database) return !!info.HostConfig.AutoRemove && (info.Mounts || []).some(m => m.Type === 'volume');
  const ramVolumes = [];
  for (const m of info.Mounts || []) if (m.Type === 'volume' && ((await dockerApi(`/volumes/${encodeURIComponent(m.Name)}`, 4000)).Options || {}).type === 'tmpfs') ramVolumes.push(m.Name);
  return losesData(info, ramVolumes);
}
async function killProcess(pid, { force = true } = {}) {
  const actions = require('./actions');
  const r = await actions.kill(pid);
  if (!r.ok || !r.alive) return r;
  await sleep(force ? TERM_GRACE : EMULATOR_GRACE);
  try { process.kill(pid, 0); } catch { return { ok: true, alive: false }; }
  return force ? actions.kill(pid, true) : { ok: false, error: 'still running after SIGTERM' };
}
const dockerStop = (ids, opts) => require('./actions').dockerStop(ids, opts);

function procUsed(it, prev, t) {
  if (it.cpuTime == null) return true;
  if (prev.cpuTime == null) return false;
  const used = it.cpuTime - prev.cpuTime, span = (t - prev.at) / 1000;
  return used < 0 || (it.emulator ? used >= EMULATOR_SHARE * span : used > CPU_SHARE * span);
}

const anyOf = list => `(?:${list.map(x => String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`;
function matcher(it) {
  if (it.emulator) return h => namesEmulator(h.text, h.cwd);
  const all = it.containers.flatMap(c => c.name.split(',')).filter(Boolean), names = all.filter(n => /[-_\d]/.test(n)), words = [it.compose, ...all.filter(n => !names.includes(n))].filter(Boolean), ids = it.containers.map(c => c.id);
  const direct = new RegExp([
    names.length && `(?<![\\w.-])${anyOf(names)}(?![\\w-])`,
    ids.length && `(?<![0-9a-f])${anyOf(ids)}`,
    it.ports.length && `:${anyOf(it.ports)}(?!\\d)`,
    it.dirs.length && `(?<![\\w.-])${anyOf(it.dirs)}(?![\\w-])`,
  ].filter(Boolean).join('|') || '(?!)');
  const word = words.length && new RegExp(`(?<![\\w.-])${anyOf(words)}(?![a-zA-Z0-9])`);
  return h => it.dirs.some(d => inside(h.cwd, d) || inside(h.path, d)) || direct.test(h.text)
    || (!!word && h.text.split(/[\n;|&]+/).some(s => /\bdocker\b/.test(s) && word.test(s)));
}
function namesEmulator(text, cwd, deep = 2) {
  if (EMULATOR.test(text)) return true;
  if (!deep || !cwd) return false;
  const words = text.split(/[\s;|&"'()]+/).filter(Boolean);
  const scripts = (readSmallJson(path.join(cwd, 'package.json')) || {}).scripts || {};
  return words.some(w => (Object.hasOwn(scripts, w) && namesEmulator(String(scripts[w]), cwd, deep - 1)) || (SCRIPT.test(w) && EMULATOR.test(readSmall(path.resolve(cwd, w), 2e5) || '')));
}

function summary(labels) {
  const n = labels.length;
  return { title: `Stopped ${n} idle service${n === 1 ? '' : 's'}`, body: labels.join(', ') };
}

function createIdleStop(opts) {
  const { hours, keep = () => [], roots = () => [], file = null, busy = busyPorts, bytes = containerBytes, netBytes = bridgeBytes, cpu = containerCpu, probed = () => 0, autoRemove = dropsData, isDashboard = dashService, stopProcess = killProcess, stopContainers = dockerStop, notify = () => {}, log = console.log } = opts;
  const seen = load();
  const restarted = new Map();
  let base = new Map(), last = 0, hooks = [], running = false;

  function load() {
    const d = file && readJson(file, null);
    const list = v => Array.isArray(v) ? v : [];
    return new Map(Object.entries((d && d.v === 1 && d.units) || {}).filter(([, u]) => u && Number.isFinite(u.lastUsed) && Number.isFinite(u.at)).map(([k, u]) => [k, { ...u, ids: list(u.ids), by: list(u.by) }]));
  }
  function save() {
    if (!file) return;
    const units = Object.fromEntries([...seen].map(([k, { lastUsed, at, startedAt, ids, by, why }]) => [k, { lastUsed, at, startedAt, ids, by, why }]));
    try { writeJson(file, { v: 1, units }); } catch (e) { log(`idle-stop: could not save the clocks: ${e.message}`); }
  }

  function folder(dir) {
    return roots().filter(r => inside(dir, r)).sort((a, b) => b.length - a.length)[0] || dir;
  }

  function candidates(snap) {
    const procs = (snap.external || []).filter(e => e.pid > 1 && !DASH_COMMS.has(e.comm) && (e.group === 'emulator' || !isDashboard(e.pid))).map(e => {
      const port = e.ports.find(p => !p.ephemeral)?.port, emulator = e.group === 'emulator';
      return { key: 'pid:' + e.pid, kind: 'proc', group: e.group, emulator, pid: e.pid, startedAt: e.startedAt, cpuTime: e.cpuTime, ports: e.ports.map(p => p.port), dirs: e.cwd && !emulator ? [folder(e.cwd)] : [], containers: [], label: e.label + (port ? ' :' + port : '') };
    });
    const units = new Map();
    for (const c of snap.containers || []) {
      if (!ALIVE.has(c.state)) continue;
      const key = c.compose ? 'compose:' + c.compose : 'docker:' + c.name;
      if (!units.has(key)) units.set(key, { key, kind: 'docker', group: c.compose || c.name, compose: c.compose, startedAt: null, containers: [] });
      units.get(key).containers.push(c);
    }
    const containers = [...units.values()].map(u => ({
      ...u,
      ports: [...new Set(u.containers.flatMap(c => c.ports.map(p => p.host)).filter(Boolean))],
      dirs: [...new Set(u.containers.map(c => c.composeDir).filter(Boolean).map(folder))],
      nets: [...new Set(u.containers.flatMap(c => (c.networks || []).filter(n => n !== 'bridge' && (n || c.state === 'running'))))],
      label: u.group + (u.containers.length > 1 ? ` (${u.containers.length} containers)` : ''),
    }));
    return [...procs, ...containers];
  }

  async function readUse(items, t) {
    const next = new Map(), used = new Map(), probes = new Map(), nets = new Map();
    const delta = (key, value) => {
      if (value == null) return Infinity;
      const prev = base.get(key); next.set(key, value);
      return prev == null ? 0 : value < prev ? value : value - prev;
    };
    const probeBytes = ports => [...new Set(ports)].reduce((n, p) => {
      if (!probes.has(p)) probes.set(p, delta('probe:' + p, probed(p)));
      return n + probes.get(p);
    }, 0);
    const all = items.flatMap(it => it.containers);
    const published = list => list.flatMap(c => c.ports.map(p => p.host)).filter(Boolean);
    for (const net of new Set(items.flatMap(it => it.nets || []))) {
      nets.set(net, delta('net:' + net, await netBytes(net)) > probeBytes(published(all.filter(c => (c.networks || []).includes(net)))) + NET_NOISE);
    }
    let answers = true;
    const stats = async id => { if (!answers) return null; try { return await bytes(id); } catch { answers = false; return null; } };
    for (const c of all) if (c.state === 'restarting') restarted.set(c.id, t);
    for (const [id, at] of restarted) if (t - at > GAP) restarted.delete(id);
    for (const it of items.filter(x => x.kind === 'docker')) {
      let traffic = it.nets.some(n => nets.get(n)), heavy = false;
      for (const c of it.containers) {
        if (restarted.has(c.id)) continue;
        if (!(c.networks || []).length) traffic = true;
        else if (c.networks.includes('bridge') && delta('stats:' + c.id, await stats(c.id)) > probeBytes(published([c]))) traffic = true;
        if (delta('cpu:' + c.id, await cpu(c.id)) >= CONTAINER_SHARE * (t - last) * 1000) heavy = true;
      }
      used.set(it.key, traffic ? 'traffic' : heavy ? 'cpu' : null);
    }
    base = next;
    return used;
  }

  function chatsOf(snap) {
    return new Map((snap.sessions || []).filter(s => s.claude).map(s => {
      const st = s.claude.status || {};
      return [s.name, { busy: BUSY.has(st.key) && !st.quietSince, holds: HOLDS.has(st.key), workedAt: s.claude.workedAt || 0, cwd: s.claude.cwd || s.cwd || '' }];
    }));
  }

  function judge(it, t, { ports, use, chats, heard, kept, known }) {
    const prev = seen.get(it.key), found = [];
    const isNamed = matcher(it), named = heard.filter(isNamed);
    const same = prev && Math.abs((prev.startedAt || 0) - (it.startedAt || 0)) <= START_SLACK;
    const by = [...new Set([...(same ? prev.by : []).filter(n => chats.get(n)?.holds), ...named.map(h => h.chat).filter(n => chats.has(n))])];
    const ids = it.containers.map(c => c.id);
    if (kept.has(it.group)) found.push(['kept', t]);
    if (named.length) found.push(['agent', t]);
    for (const [name, c] of chats) {
      const here = it.dirs.some(d => inside(c.cwd, d));
      if (c.busy && (here || by.includes(name))) found.push(['agent', t]);
      else if (here) found.push(['agent', Math.min(c.workedAt, t)]);
    }
    if (!same || t - prev.at > GAP || ids.some(id => !prev.ids.includes(id))) found.push(['new', t]);
    if (!ports || it.ports.some(p => ports.has(p))) found.push(['connection', t]);
    if (use.get(it.key)) found.push([use.get(it.key), t]);
    if (same && it.kind === 'proc' && procUsed(it, prev, t)) found.push(['cpu', t]);
    let lastUsed = same ? prev.lastUsed : 0, why = same ? prev.why : 'new';
    for (const [reason, at] of found) if (at > lastUsed) { lastUsed = at; why = reason; }
    seen.set(it.key, { lastUsed, at: t, startedAt: it.startedAt, ids: [...new Set([...ids, ...(same ? prev.ids : []).filter(id => known.has(id) && restarted.has(id))])], by, why, cpuTime: it.cpuTime, rows: it.kind === 'proc' ? [it.key] : ids.map(id => 'docker:' + id) });
  }

  function shareUse(items) {
    const shared = [...new Set(items.flatMap(it => it.nets || []))].map(n => items.filter(it => it.nets?.includes(n)).map(it => seen.get(it.key))).filter(l => l.length > 1);
    for (let again = true; again;) {
      again = false;
      for (const list of shared) {
        const top = list.reduce((a, b) => b.lastUsed > a.lastUsed ? b : a);
        for (const st of list) if (st.lastUsed < top.lastUsed) { st.lastUsed = top.lastUsed; st.why = top.why; again = true; }
      }
    }
  }

  async function stop(due) {
    const results = new Map(due.map(it => [it, { done: false, left: [], error: null }]));
    const attempt = async (it, fn) => {
      const res = results.get(it);
      if (hooks.some(matcher(it))) { res.error = 'a chat just used it'; return; }
      const r = await fn().catch(e => ({ ok: false, error: e.message }));
      if (r.ok) res.done = true; else res.error = r.error || r.out || 'failed';
    };
    const loses = async (c, database) => { try { return await autoRemove(c.id, database); } catch { return true; } };
    const isDatabase = c => [c.image, c.name, c.service].some(x => DATABASE.test(x || ''));
    for (const it of due) {
      const ids = it.containers.filter(c => !isDatabase(c)).map(c => c.id);
      for (const c of it.containers) if (ids.includes(c.id) && await loses(c, false)) results.get(it).left.push(c.name);
      if (results.get(it).left.length) continue;
      if (it.kind === 'proc') await attempt(it, async () => stopProcess(it.pid, { force: !it.emulator }));
      else if (ids.length) await attempt(it, async () => stopContainers(ids));
    }
    for (const it of due) {
      const res = results.get(it), ids = [];
      if (res.error || res.left.length) continue;
      for (const c of it.containers.filter(isDatabase)) {
        if (await loses(c, true)) res.left.push(c.name); else ids.push(c.id);
      }
      if (ids.length) await attempt(it, async () => stopContainers(ids, { grace: DB_GRACE }));
    }
    return results;
  }

  async function pass(snap) {
    const h = hours();
    if (!h || !validHours(h)) {
      hooks = []; base = new Map();
      if (seen.size) { seen.clear(); save(); }
      return [];
    }
    const t = snap.ts, limit = h * 3600e3;
    if (t === last) return [];
    const items = candidates(snap);
    const keys = new Set(items.map(it => it.key));
    for (const k of seen.keys()) if (!keys.has(k) && (k.startsWith('pid:') || !snap.dockerError)) seen.delete(k);
    const ports = busy();
    const use = ports ? await readUse(items, t) : new Map();
    last = t;
    const heard = hooks.filter(x => x.at <= t);
    hooks = hooks.filter(x => x.at > t);
    const ctx = { ports, use, heard, chats: chatsOf(snap), kept: new Set(keep()), known: new Set((snap.containers || []).map(c => c.id)) };
    for (const it of items) judge(it, t, ctx);
    shareUse(items);
    const due = items.filter(it => t - seen.get(it.key).lastUsed >= limit && !(it.startedAt && t - it.startedAt < limit));
    const stopped = [];
    for (const [it, { done, left, error }] of await stop(due)) {
      const st = seen.get(it.key);
      if (error) log(`idle-stop: could not stop ${it.label}: ${error}`);
      else if (done) { stopped.push(it.label); log(`idle-stop: stopped ${it.label} (unused for ${Math.round((t - st.lastUsed) / 60e3)} min, last use: ${st.why})`); }
      if (left.length) log(`idle-stop: left ${left.join(', ')} running, stopping it would lose its data`);
      if (error || left.length) st.lastUsed = t; else seen.delete(it.key);
    }
    save();
    if (stopped.length) notify(summary(stopped));
    return stopped;
  }

  async function sweep(snap) {
    if (running || !snap?.ts) return [];
    running = true;
    try { return await pass(snap); } finally { running = false; }
  }

  function onHook(headers, body) {
    if (!hours() || body?.hook_event_name !== 'PreToolUse') return;
    const input = body.tool_input || {}, cwd = typeof body.cwd === 'string' ? body.cwd : '';
    const named = [input.file_path, input.notebook_path, input.path].find(x => typeof x === 'string');
    const text = [input.command, input.url].filter(x => typeof x === 'string').join('\n').slice(0, MAX_TEXT)
      .replace(/\\\n/g, ' ').replace(/(^|[\s"'=])(?:~|\$HOME)(?=\/)/g, (_, before) => before + HOME);
    hooks.push({ chat: (headers['x-tmux-session'] || '').trim(), at: Math.min(+headers['x-ts'] || Date.now(), Date.now()), cwd, path: named ? path.resolve(cwd || '/', named) : '', text });
    if (hooks.length > MAX_HOOKS) hooks.shift();
  }

  function used(id) {
    hooks.push({ chat: '', at: Date.now(), cwd: '', path: '', text: `docker ${id}` });
  }

  return {
    sweep,
    onHook,
    used,
    idle: () => Object.fromEntries([...seen].flatMap(([k, v]) => (v.rows || (k.startsWith('pid:') ? [k] : v.ids.map(id => 'docker:' + id))).map(row => [row, v.lastUsed]))),
  };
}

module.exports = { createIdleStop, busyFrom, validHours, validKeep, losesData, summary, EVERY, CPU_SHARE };
