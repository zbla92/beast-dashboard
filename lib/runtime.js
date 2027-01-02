'use strict';
// Runtime snapshot: processes, listening ports, tmux sessions, docker containers — attributed to projects.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { run, readJson, writeJson, readText, inside, STATE } = require('./util');
const settings = require('./settings');
const probe = require('./probe');
const chatload = require('./chatload');
const mac = process.platform === 'darwin' ? require('./mac/procs') : null;
const macPaths = mac ? require('./mac/paths') : null;

const PAGE = 4096;
const HZ = 100;
// /proc/<pid>/stat start time is in clock ticks since boot; boot time from /proc/stat makes it a real timestamp
let BOOT_MS = 0; { const m = (readText('/proc/stat') || '').match(/^btime (\d+)/m); BOOT_MS = m ? +m[1] * 1000 : Date.now() - os_uptime_ms(); }
function os_uptime_ms() { try { return Math.round(parseFloat(readText('/proc/uptime')) * 1000); } catch { return 0; } }
if (mac) BOOT_MS = mac.bootMs;
const startOf = pr => pr && pr.start != null ? BOOT_MS + Math.round(pr.start / HZ * 1000) : null;
let prevProcCpu = new Map(); let prevTs = 0;

function readProcs() {
  const procs = new Map();
  let pids;
  try { pids = fs.readdirSync('/proc').filter(x => /^\d+$/.test(x)); } catch { return procs; }
  for (const pid of pids) {
    const stat = readText(`/proc/${pid}/stat`); if (!stat) continue;
    const close = stat.lastIndexOf(')');
    const comm = stat.slice(stat.indexOf('(') + 1, close);
    const f = stat.slice(close + 2).split(' ');
    procs.set(+pid, { pid: +pid, comm, ppid: +f[1], cpuTicks: +f[11] + +f[12], rss: +f[21] * PAGE, start: +f[19] });
  }
  return procs;
}
function cmdline(pid) { if (mac) return mac.args(pid); const c = readText(`/proc/${pid}/cmdline`); return c ? c.split('\0').filter(Boolean).join(' ') : ''; }
const TOOLS = 'vite|next|tsx|ts-node|nodemon|nest|expo|webpack|turbo|storybook|uvicorn|gunicorn|celery|flask|pnpm|yarn|npm|bun|deno|java|dotnet|gradle|cargo|go';
const TOOL_RE = new RegExp('(?:node_modules/(?:\\.bin/)?|/bin/|^|\\s)(' + TOOLS + ')(?=[/\\s]|$)');
function labelFromCmd(cmd, comm) {
  const tool = cmd.match(TOOL_RE)?.[1];
  const scripts = [...cmd.matchAll(/(?:^|\s)((?!--)[^\s]+\.(?:[cm]?[jt]sx?|py))(?=\s|$)/g)].map(m => m[1]).filter(x => !/node_modules|preflight|loader/.test(x));
  const script = scripts.length ? scripts[scripts.length - 1].split('/').pop() : null;
  if (tool && script) return `${tool} ${script}`;
  if (tool) return tool;
  if (script) return script;
  return comm === 'MainThread' ? 'node' : comm;
}
function cwd(pid) { if (mac) return mac.cwd(pid); try { return fs.readlinkSync(`/proc/${pid}/cwd`); } catch { return null; } }
const TOOL_SHELL = /\/shell-snapshots\/snapshot-/, SHELL_COMM = /^(ba|z|da|k)?sh$/;
function childrenMap(procs) { const m = new Map(); for (const p of procs.values()) { if (!m.has(p.ppid)) m.set(p.ppid, []); m.get(p.ppid).push(p.pid); } return m; }
function subtree(root, ch) { const out = [root]; const stack = [root]; while (stack.length) { const x = stack.pop(); for (const c of ch.get(x) || []) { out.push(c); stack.push(c); } } return out; }

async function listeningPorts() {
  const r = await run('ss', ['-tlnpH'], { timeout: 4000 });
  const ports = [];
  for (const line of r.stdout.split('\n')) {
    if (!line.trim()) continue;
    const f = line.trim().split(/\s+/);
    const local = f[3]; if (!local) continue;
    const i = local.lastIndexOf(':');
    let addr = local.slice(0, i).replace(/^\[|\]$/g, ''); const port = +local.slice(i + 1);
    if (addr.includes('%')) addr = addr.split('%')[0];
    const users = [...line.matchAll(/\("([^"]+)",pid=(\d+)/g)].map(m => ({ proc: m[1], pid: +m[2] }));
    ports.push(portRow(addr, port, users[0]?.pid, users[0]?.proc));
  }
  return ports;
}
function portRow(addr, port, pid, proc) {
  if (addr === '*') addr = '::';
  return { addr, port, pid: pid || null, proc: proc || null, loopback: addr === '127.0.0.1' || addr === '::1' || addr.startsWith('127.'), wildcard: addr === '0.0.0.0' || addr === '::' };
}

const NO_TMUX = /no server running|No such file or directory|Connection refused/;
let lastTmux = null;
async function tmuxSessions() {
  const r = await run('tmux', ['list-panes', '-a', '-F', '#{session_name}\t#{pane_pid}\t#{session_created}\t#{pane_current_path}\t#{pane_current_command}\t#{session_attached}\t#{window_activity}'], { timeout: 3000 });
  if (!r.ok && (r.code === 'ENOENT' || NO_TMUX.test(r.stderr))) return lastTmux = [];
  if (!r.ok) {
    if (!lastTmux) throw new Error('tmux did not answer');
    console.error('tmux did not answer, keeping the last list of sessions'); return lastTmux;
  }
  const map = new Map();
  for (const l of r.stdout.split('\n')) {
    if (!l) continue; const [name, pid, created, cwdp, cmd, attached, activity] = l.split('\t');
    if (!map.has(name)) map.set(name, { name, panes: [], created: +created * 1000, cwd: cwdp, cmd, attached: attached !== '0', activity: +activity * 1000 || null });
    map.get(name).panes.push(+pid);
  }
  return lastTmux = [...map.values()];
}

const panesOf = pick => (lastTmux || []).filter(t => pick(t.name)).flatMap(t => t.panes);

const DOCKER_SOCK = '/var/run/docker.sock';
function dockerApi(apiPath, timeout) {
  return new Promise((resolve, reject) => {
    const req = http.get({ socketPath: (macPaths && macPaths.dockerSock()) || DOCKER_SOCK, path: apiPath, timeout, agent: false }, res => {
      let body = ''; res.setEncoding('utf8');
      res.on('data', d => { body += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`docker api HTTP ${res.statusCode}`));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('docker api timeout')));
    req.on('error', reject);
  });
}
function containerFromApi(j) {
  const labels = j.Labels || {};
  const ports = (j.Ports || []).filter(p => p.Type === 'tcp' || p.Type === 'udp').map(p => p.PublicPort ? { hostIp: p.IP || '0.0.0.0', host: p.PublicPort, container: p.PrivatePort, proto: p.Type } : { hostIp: null, host: null, container: p.PrivatePort, proto: p.Type });
  const v6 = p => (p.hostIp || '').includes(':') ? 1 : 0;
  ports.sort((a, b) => ((a.host ?? -1) - (b.host ?? -1)) || (v6(a) - v6(b)) || (a.container - b.container) || a.proto.localeCompare(b.proto));
  return { id: j.Id.slice(0, 12), name: (j.Names || []).map(n => n.replace(/^\//, '')).join(','), image: j.Image, state: j.State, status: j.Status, ports, created: new Date(j.Created * 1000).toISOString(), compose: labels['com.docker.compose.project'] || null, service: labels['com.docker.compose.service'] || null, composeDir: labels['com.docker.compose.project.working_dir'] || null, composeFiles: labels['com.docker.compose.project.config_files'] || null, networks: Object.entries(j.NetworkSettings?.Networks || {}).map(([name, n]) => name === 'bridge' ? name : (n?.NetworkID || '').slice(0, 12)) };
}
const FULL_LIST_MS = 5 * 60 * 1000;
const UP_STATES = new Set(['running', 'paused', 'restarting']);
let fullList = null;
const dockerChanged = () => { fullList = null; };
async function dockerList() {
  const running = new Map((await dockerApi('/containers/json', 4000)).map(containerFromApi).map(c => [c.id, c]));
  const rows = fullList?.rows;
  if (rows && Date.now() - fullList.at < FULL_LIST_MS) {
    const up = rows.filter(c => UP_STATES.has(c.state));
    if (up.length === running.size && up.every(c => running.has(c.id))) return rows.map(c => running.get(c.id) || c);
  }
  const next = fullList = { at: Date.now() };
  next.rows = (await dockerApi('/containers/json?all=1', 4000)).map(containerFromApi);
  return next.rows;
}
let dockerSocketError = null;
async function dockerContainers() {
  if (process.env.BD_PROBE !== 'node') {
    try { const containers = await dockerList(); dockerSocketError = null; return { containers, error: null }; }
    catch (e) {
      const hung = e.message === 'docker api timeout';
      if (dockerSocketError !== e.message) console.error(`docker socket: ${e.message} — ${hung ? 'docker daemon not answering' : 'using the docker CLI'}`);
      dockerSocketError = e.message;
      if (hung) return { containers: [], error: 'docker daemon not answering' };
    }
  }
  return dockerCli();
}
async function dockerCli() {
  const r = await run('docker', ['ps', '-a', '--no-trunc', '--format', '{{json .}}'], { timeout: 8000 });
  if (!r.ok) return { containers: [], error: (r.stderr || 'docker unavailable').trim().split('\n')[0] };
  const out = [];
  for (const l of r.stdout.split('\n')) {
    if (!l.trim()) continue; let j; try { j = JSON.parse(l); } catch { continue; }
    const labels = {}; for (const kv of (j.Labels || '').split(',')) { const i = kv.indexOf('='); if (i > 0) labels[kv.slice(0, i)] = kv.slice(i + 1); }
    const ports = [];
    for (const p of (j.Ports || '').split(',').map(s => s.trim()).filter(Boolean)) {
      const m = p.match(/^(?:([\d.:a-f\[\]]+):)?(\d+)(?:-\d+)?->(\d+)(?:-\d+)?\/(tcp|udp)$/);
      if (m) ports.push({ hostIp: (m[1] || '0.0.0.0').replace(/^\[|\]$/g, ''), host: +m[2], container: +m[3], proto: m[4] });
      else { const m2 = p.match(/^(\d+)\/(tcp|udp)$/); if (m2) ports.push({ hostIp: null, host: null, container: +m2[1], proto: m2[2] }); }
    }
    out.push({ id: j.ID.slice(0, 12), name: j.Names, image: j.Image, state: j.State, status: j.Status, ports, created: j.CreatedAt, compose: labels['com.docker.compose.project'] || null, service: labels['com.docker.compose.service'] || null, composeDir: labels['com.docker.compose.project.working_dir'] || null, composeFiles: labels['com.docker.compose.project.config_files'] || null });
  }
  return { containers: out, error: null };
}

function attributeTo(projects, p) {
  if (!p) return null; let best = null, bestLen = 0;
  for (const pr of projects) for (const root of [pr.path, ...(pr.worktreePaths || [])]) if (inside(p, root) && root.length > bestLen) { best = pr; bestLen = root.length; }
  return best ? best.id : null;
}

function exposuresFrom(procs) {
  const out = [];
  for (const p of procs.values()) if (p.comm === 'socat') { const c = cmdline(p.pid); const m = c.match(/TCP4?-LISTEN:(\d+),bind=([\d.]+)/); const t = c.match(/TCP[46]?:\[?([\d.:a-f]+)\]?:(\d+)/); if (m) out.push({ pid: p.pid, port: +m[1], bind: m[2], target: t ? `${t[1]}:${t[2]}` : null, alive: true }); }
  return out;
}
const shortCmd = cmd => cmd.replace(/\/(?:home|Users)\/[^/]+\//g, '~/').replace(/\/home\/[^/]+\/\.nvm\/versions\/node\/[^/]+\/bin\//g, '').slice(0, 160);
function emulators(procs, cmdOf = cmdline) {
  return [...procs.values()].filter(p => p.comm.startsWith('qemu-system')).map(pr => ({ pr, cmd: cmdOf(pr.pid) })).filter(e => /\s-avd\s/.test(e.cmd));
}
async function exposures() { return exposuresFrom((await probe.procs()) || readProcs()); }

// Display names you give non-Claude tmux sessions (shells, dev servers, …): the tmux name stays, so attach commands,
// logs and records keep working. Claude sessions keep theirs in claude.js. A name belongs to one session: it is dropped
// when that session is killed, when a new session takes the same tmux name, and once the session is gone.
const LABELS_FILE = path.join(STATE, 'labels.json');
function setLabel(name, label) {
  const labels = readJson(LABELS_FILE, {}); const v = String(label ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (v) labels[name] = v; else if (name in labels) delete labels[name]; else return { ok: true, label: null };
  writeJson(LABELS_FILE, labels); return { ok: true, label: v || null };
}
async function snapshot(projects) {
  const s = settings.get();
  const fast = await probe.snap();
  const now = Date.now();
  const procs = fast ? fast.procs : readProcs();
  const ch = childrenMap(procs);
  const [ports, tmux, docker] = await Promise.all([fast ? fast.ports.map(p => portRow(p.addr, p.port, p.pid, p.proc)) : listeningPorts(), tmuxSessions(), dockerContainers()]);

  // CPU% per pid since last snapshot
  const dt = prevTs ? (now - prevTs) / 1000 : 0;
  const cpuOf = pid => { const p = procs.get(pid); if (!p || !dt) return 0; const prev = prevProcCpu.get(pid); return prev == null ? 0 : Math.max(0, (p.cpuTicks - prev) / HZ / dt * 100); };
  const treeStats = pids => { let cpu = 0, mem = 0; for (const pid of pids) { cpu += cpuOf(pid); mem += procs.get(pid)?.rss || 0; } return { cpu: Math.round(cpu * 10) / 10, mem }; };

  // Map pid -> tmux session (via pane subtree)
  const pidSession = new Map(); const sessionPids = new Map();
  for (const t of tmux) { const all = []; for (const pane of t.panes) for (const pid of subtree(pane, ch)) { pidSession.set(pid, t.name); all.push(pid); } sessionPids.set(t.name, all); }

  const ownPid = process.pid; const ownTree = new Set(subtree(ownPid, ch));
  const sessions = [];
  const labels = readJson(LABELS_FILE, {});
  for (const t of tmux) {
    const pids = sessionPids.get(t.name) || [];
    const myPorts = ports.filter(p => p.pid && pids.includes(p.pid));
    const projectId = attributeTo(projects, t.cwd);
    const managed = t.name.startsWith('bd_');
    // the foreground command: deepest interesting process
    const leafs = pids.filter(pid => !(ch.get(pid) || []).length).map(pid => procs.get(pid)).filter(Boolean);
    const main = leafs.find(p => p.comm !== 'bash' && p.comm !== 'sleep') || leafs[0];
    // the Claude Code binary actually running (native installer keeps versions/<x.y.z>, mise installs/claude/<x.y.z>): the truth for "needs restart"
    let claudeVersion = null; const cp = pids.map(pid => procs.get(pid)).find(p => p && (p.comm === 'claude' || /^\d+\.\d+\.\d+$/.test(p.comm)));
    if (cp) { try { const m = fs.readlinkSync(`/proc/${cp.pid}/exe`).match(/(?:versions|mise\/installs\/claude)\/(\d+\.\d+\.\d+)/); if (m) claudeVersion = m[1]; } catch {} }
    if (mac && cp && /^\d+\.\d+\.\d+$/.test(cp.comm)) claudeVersion = cp.comm;   // macOS names the process after the versions/<x.y.z> binary
    const toolShells = cp ? subtree(cp.pid, ch).filter(pid => pid !== cp.pid && SHELL_COMM.test(procs.get(pid)?.comm || '') && TOOL_SHELL.test(cmdline(pid))).length : 0;
    const codex = pids.find(pid => procs.get(pid)?.comm === 'codex');
    const codexRuns = codex ? (ch.get(codex) || []).length : null;
    sessions.push({ name: t.name, managed, project: projectId, cwd: t.cwd, created: t.created, attached: t.attached, activity: t.activity, ports: myPorts.map(p => ({ addr: p.addr, port: p.port, loopback: p.loopback, ephemeral: p.loopback && p.port >= 32768 })), ...treeStats(pids), load: chatload.loadOf(t.name), pids: pids.length, claudeVersion, toolShells, codexRuns, label: managed ? t.name.split('__')[1] : t.name, current: main ? labelFromCmd(cmdline(main.pid), main.comm) : t.cmd, startedAt: t.created, exitCode: null, running: true, rename: labels[t.name] || null });
  }
  // names of sessions that are gone: dropped, so a later sh-1 doesn't inherit one. Read fresh and written at once (no await
  // in between), so a rename saved while this snapshot ran is kept. An empty tmux list (tmux down) drops nothing.
  const gone = Object.keys(labels).filter(n => !tmux.some(t => t.name === n));
  if (tmux.length && gone.length) { const cur = readJson(LABELS_FILE, {}); for (const n of gone) delete cur[n]; writeJson(LABELS_FILE, cur); }

  // External listening processes (not in tmux, not us, not docker-proxy): attribute by cwd (self, then parents)
  const cpuTime = tree => tree.reduce((n, pid) => n + (procs.get(pid)?.cpuTicks || 0), 0) / HZ;
  const external = emulators(procs).map(({ pr, cmd }) => { const tree = subtree(pr.pid, ch), dir = cwd(pr.pid); return { pid: pr.pid, comm: pr.comm, label: 'emulator', unit: null, tty: null, outFile: null, cmd: shortCmd(cmd), project: attributeTo(projects, dir), cwd: dir, group: 'emulator', ports: [], ...treeStats(tree), cpuTime: cpuTime(tree), startedAt: startOf(pr) }; });
  const seen = new Set(external.map(e => e.pid));
  for (const p of ports) {
    if (!p.pid || pidSession.has(p.pid) || ownTree.has(p.pid) || seen.has(p.pid)) continue;
    const pr = procs.get(p.pid); if (!pr) continue;
    if (pr.comm === 'docker-proxy' || pr.comm === 'sshd' || pr.comm === 'systemd-resolve' || pr.comm === 'cupsd' || pr.comm === 'tailscaled' || pr.comm === 'socat') continue;
    let cur = p.pid, projectId = null, wd = null, hops = 0;
    while (cur > 1 && hops < 4 && !projectId) { wd = cwd(cur); projectId = attributeTo(projects, wd); cur = procs.get(cur)?.ppid || 0; hops++; }
    if (!projectId) continue;
    seen.add(p.pid);
    const tree = subtree(p.pid, ch);
    const myPorts = ports.filter(x => x.pid === p.pid).map(x => ({ addr: x.addr, port: x.port, loopback: x.loopback, ephemeral: x.loopback && x.port >= 32768 }));
    if (myPorts.every(x => x.ephemeral) && /query-engine|inspect|language-server|tsserver/.test(pr.comm + cmdline(p.pid))) continue;
    const fullCmd = cmdline(p.pid);
    // where its output goes: a systemd user unit (journal), a pty (tmux pane) or a plain file — the Logs tab can follow all three
    let unit = null, tty = null, outFile = null;
    try { const cg = fs.readFileSync(`/proc/${p.pid}/cgroup`, 'utf8'); const mu = cg.match(/\/([^/\n]+\.service)\s*$/m); if (mu && !/^(user@|session-|beast-)/.test(mu[1])) unit = mu[1]; } catch {}
    try { const o = fs.readlinkSync(`/proc/${p.pid}/fd/1`); if (o.startsWith('/dev/pts/')) tty = o; else if (o.startsWith('/') && !o.startsWith('/dev/')) outFile = o; } catch {}
    if (mac) ({ tty, outFile } = mac.stdout(p.pid));
    const label = labelFromCmd(fullCmd, pr.comm);
    external.push({ pid: p.pid, comm: pr.comm, label, unit, tty, outFile, cmd: shortCmd(fullCmd), project: projectId, cwd: cwd(p.pid), group: `${projectId}/${label}`, ports: myPorts, ...treeStats(tree), cpuTime: cpuTime(tree), startedAt: startOf(pr) });
  }

  // Docker attribution
  const containers = docker.containers.map(c => ({ ...c, group: c.compose || c.name, project: attributeTo(projects, c.composeDir) }));

  // Other listening ports (unattributed, informational)
  const attributedPids = new Set([...pidSession.keys(), ...external.map(e => e.pid)]);
  const containerPorts = new Set(containers.flatMap(c => c.ports.map(p => p.host)));
  const otherPorts = ports.filter(p => !attributedPids.has(p.pid) && !ownTree.has(p.pid) && p.proc !== 'socat' && !/^code/.test(p.proc || '') && !(p.addr === '127.0.0.53' || p.addr === '127.0.0.54') && ![22, 631].includes(p.port) && !containerPorts.has(p.port) && !(p.loopback && p.port >= 32768) && !(p.addr.startsWith('100.') || p.addr.startsWith('fd7a')) ).map(p => ({ addr: p.addr, port: p.port, proc: p.proc, pid: p.pid, loopback: p.loopback }));

  // socat exposures
  const exposures = exposuresFrom(procs);

  prevProcCpu = new Map([...procs.values()].map(p => [p.pid, p.cpuTicks])); prevTs = now;
  return { ts: now, sessions, external, containers, dockerError: docker.error, otherPorts, exposures, ports };
}

module.exports = { snapshot, exposures, setLabel, tmuxSessions, panesOf, attributeTo, dockerApi, dockerChanged, containerFromApi, emulators };
