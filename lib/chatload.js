'use strict';
const fs = require('fs');
const hogs = require('./hogs');

const TAU = 20000, MIN_DT = 500;
const SHOW_ON = 5, SHOW_OFF = 3;
const ON = 10, OFF = 6;
const HOT_ON = 40, HOT_OFF = 30;
const STEP = 5, SLACK = 4, MIN_CHAT = 5;
const MIN_CPU = 1;
const CHAT_SCOPE = /\/run-beast-chat-(\d+)\.scope$/, CONTAINER = /docker[-/][0-9a-f]{12}/;

const readFile = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

function mix(avg, value, dt) {
  const keep = Math.exp(-dt / TAU);
  avg.sum = avg.sum * keep + value * (1 - keep);
  avg.weight = avg.weight * keep + 1 - keep;
}
const mean = avg => avg.weight ? avg.sum / avg.weight : null;

function shortName({ name, kind }, comm) {
  if (kind === 'emulator' || kind === 'docker') return kind;
  if (comm === 'MainThread' && name === comm) return 'node';
  const title = name.match(/^node \(([\w-]+)/);
  return title ? title[1] : name.split(' · ')[0].replace(/ \([^)]*\)$/, '').trim();
}

function create({ read = readFile, argv = hogs.cmdline } = {}) {
  let chats = new Map(), owners = new Map(), lastAt = 0, step = 0, cores = 1;
  const names = new Map(), machine = { sum: 0, weight: 0 };

  function cgroupOf(pid) { return (read(`/proc/${pid}/cgroup`) || '').match(/^0::(.*)$/m)?.[1] || null; }
  function usageOf(panes) {
    if (!panes.length) return null;
    let key = '', usage = 0; const pids = [];
    for (const pane of panes) {
      const cgroup = cgroupOf(pane); if (cgroup?.match(CHAT_SCOPE)?.[1] !== String(pane)) return null;
      const used = (read(`/sys/fs/cgroup${cgroup}/cpu.stat`) || '').match(/^usage_usec (\d+)/m); if (!used) return null;
      key += cgroup; usage += +used[1];
      pids.push(...(read(`/sys/fs/cgroup${cgroup}/cgroup.procs`) || '').split('\n').filter(Boolean).map(Number));
    }
    return { key, usage, pids };
  }
  function treeOf(panes, procs, children) {
    const pids = [];
    for (const pane of panes) {
      const home = [cgroupOf(pane), cgroupOf(procs.get(pane)?.ppid)], stack = [pane];
      while (stack.length) { const pid = stack.pop(); if (home.includes(cgroupOf(pid))) pids.push(pid); stack.push(...children().get(pid) || []); }
    }
    return { key: 'tree ' + panes.join(' '), usage: null, pids };
  }

  function nameOf(pid, s, own) {
    const was = names.get(pid); if (was && was.start === s.start && was.comm === s.comm) return was.name;
    const name = !own && CONTAINER.test(read(`/proc/${pid}/cgroup`) || '') ? 'docker' : shortName(hogs.describe(pid, s.comm, argv(pid), null), s.comm);
    names.set(pid, { start: s.start, comm: s.comm, name });
    return name;
  }
  function groupsOf(pids, own) {
    const groups = new Map();
    for (const pid of pids) {
      const s = hogs.seen.get(pid); if (!s || s.cpu < MIN_CPU) continue;
      const name = nameOf(pid, s, own), g = groups.get(name) || { name, cpu: 0, n: 0 };
      g.cpu += s.cpu; g.n++; groups.set(name, g);
    }
    return [...groups.values()].sort((a, b) => b.cpu - a.cpu);
  }

  function publish(chat) {
    const raw = chat.pct, was = chat.load;
    if (raw == null || raw < (was ? SHOW_OFF : SHOW_ON)) return null;
    const pct = was && Math.abs(raw - was.pct) < SLACK ? was.pct : Math.round(raw / STEP) * STEP;
    const groups = groupsOf(chat.pids, true), same = groups.find(g => g.name === was?.top);
    const lead = same && same.cpu * 1.25 >= groups[0].cpu ? same : groups[0];
    const top = lead ? lead.name : null, count = lead ? lead.n : 0;
    const n = was && was.pct === pct && was.top === top && Math.abs(count - was.n) * 4 <= was.n ? was.n : count;
    return { pct, top, n, chip: raw >= (was?.chip ? OFF : ON), hot: raw >= (was?.hot ? HOT_OFF : HOT_ON) };
  }

  function sample(now, { sessions, table, ncpu }) {
    if (now - lastAt < MIN_DT) return;
    step = lastAt ? now - lastAt : 0; lastAt = now; cores = ncpu;
    const procs = table || hogs.seen; let tree = null;
    const children = () => {
      if (tree) return tree;
      tree = new Map();
      for (const [pid, p] of procs) { if (!tree.has(p.ppid)) tree.set(p.ppid, []); tree.get(p.ppid).push(pid); }
      return tree;
    };
    const next = new Map(); owners = new Map();
    for (const { name, title, panes } of sessions) {
      const from = usageOf(panes) || treeOf(panes, procs, children), was = chats.get(name);
      const goesOn = was && was.key === from.key && (from.usage == null || from.usage >= was.usage);
      const chat = { title, key: from.key, usage: from.usage, pids: from.pids, at: now, avg: goesOn ? was.avg : { sum: 0, weight: 0 }, cores: null, pct: null, load: goesOn ? was.load : null };
      if (goesOn) {
        if (from.usage == null) chat.cores = from.pids.reduce((sum, pid) => sum + (hogs.seen.get(pid)?.cpu || 0), 0) / 100;
        else { mix(chat.avg, (from.usage - was.usage) / 1000 / (now - was.at), now - was.at); chat.cores = mean(chat.avg); }
        chat.pct = chat.cores / ncpu * 100;
      }
      for (const pid of from.pids) owners.set(pid, name);
      chat.load = publish(chat);
      next.set(name, chat);
    }
    chats = next;
    for (const pid of names.keys()) if (!hogs.seen.has(pid)) names.delete(pid);
  }

  const coresOf = name => chats.get(name)?.cores ?? null;
  const loadOf = name => chats.get(name)?.load ?? null;
  const chatOf = pid => chats.get(owners.get(pid))?.title ?? null;

  function cpuBy(used) {
    if (step) { mix(machine, used, step); step = 0; }
    const total = mean(machine) ?? used, all = [...chats];
    const busy = all.filter(([, c]) => c.load && c.load.pct >= MIN_CHAT).sort(([, a], [, b]) => b.load.pct - a.load.pct || b.pct - a.pct);
    const big = groupsOf([...hogs.seen.keys()].filter(pid => !owners.has(pid)), false).map(g => ({ name: g.name, pct: Math.round(g.cpu / cores) })).filter(g => g.pct >= MIN_CHAT);
    return {
      used: Math.round(total),
      chats: busy.slice(0, 3).map(([name, { title, load }]) => ({ name, title, pct: Math.min(load.pct, Math.round(total)), top: load.top, n: load.n })),
      other: { pct: Math.max(0, Math.round(total - all.reduce((sum, [, c]) => sum + (c.pct || 0), 0))), top: big.slice(0, 2).map(g => `${g.name} ${g.pct}%`).join(', ') || null },
    };
  }

  function hogBody(hog) {
    const chat = chatOf(hog.pid);
    return `busy for ${Math.round(hog.heavyFor / 60e3)} min` + (chat ? ` · chat ${chat}` : '') + (hog.tip ? ' — ' + hog.tip : '');
  }

  return { sample, coresOf, loadOf, chatOf, cpuBy, hogBody };
}

const alertBody = by => require('../public/shared-chat').cpuLine(by);

module.exports = { ...create(), create, alertBody };
