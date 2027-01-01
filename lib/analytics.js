'use strict';
const fs = require('fs');
const path = require('path');
const { costOf, family, models, loadHist } = require('./usage');
const { readJson, readText, writeJson, mapLimit, STATE, HOME } = require('./util');
const accounts = require('./accounts');
const settings = require('./settings');
const planfile = require('./planfile');
const specialists = require('./specialists');
const claude = require('./claude');

const MIN = 60e3;
const HOUR = 3600e3;
const DAY = 86400e3;

const FILES = { cache: 'analytics.json', limitsLog: 'limits-log.jsonl', sessionLog: 'session-log.jsonl' };

const WINDOW = { days: 7, weeks: 8, baselineWeeks: 4 };
const KEEP = { days: 84, sessionDays: 28, recentMs: 48 * HOUR };
const SCAN = { backfillDays: 28, refreshMs: 5 * MIN, parallel: 8, settingsMs: 5 * MIN };
const LOGS = { days: 90, limitsMaxBytes: 2 * 1024 * 1024, sessionMaxBytes: 5 * 1024 * 1024 };
const DRILL = { days: 28, maxDays: 84, top: 10 };

const PREFILTER = ['"type":"assistant"', '"type":"user"', '"type":"system"'];
const PROMPT_ORIGINS = ['human', 'sdk'];
const INTERRUPT_PREFIX = '[Request interrupted by user';
const USER_REJECTED = 'user-rejected';
const GUARD_BLOCK = /^PreToolUse:(\S+) hook error: \[([^\]]*)\]/;
const COLD = { gapMs: HOUR, cacheWrite: 20000 };
const COMPACTS = 3;

const STATUSES = ['good', 'watch', 'bad', 'nodata'];
const UNITS = ['usd', 'pct', 'per100', 'per1000', 'count'];
const KPIS = [
  { id: 'K1', label: 'Cost per task', unit: 'usd', decimals: 2 },
  { id: 'K2', label: 'Rework', unit: 'pct', decimals: 1 },
  { id: 'K3', label: 'Interrupts', unit: 'per100', decimals: 1 },
  { id: 'K4', label: 'Guard blocks', unit: 'per1000', decimals: 1 },
  { id: 'K5', label: '3+ compacts', unit: 'pct', decimals: 1 },
  { id: 'K6', label: 'Cold cache', unit: 'pct', decimals: 1 },
  { id: 'K7', label: 'Opus subs', unit: 'pct', decimals: 1 },
  { id: 'K8', label: 'Limits', unit: 'count', decimals: 0 },
];

const THRESHOLDS = {
  K1: { good: 15, watch: 40 },
  K2: { good: 3, watch: 5 },
  K3: { good: 3, watch: 5 },
  K4: { good: 3, watch: 6 },
  K5: { good: 5, watch: 10 },
  K6: { good: 20, watch: 35 },
  K7: { good: 15, watch: 25 },
  K8: { good: 0, watch: 2, hours: 2 },
};

const LEVELS = ['bad', 'watch'];
const REF_KINDS = ['account', 'guard', 'bot', 'site', 'chat', 'agent', 'hour'];
const TOP_KINDS = ['session', 'plan', 'guard', 'agent', 'stall'];
const ALARMS = {
  A1: { level: 'bad', text: 'Hook script missing on {account}: {event} → {path}' },
  A2: { level: 'watch', text: '{account} is missing {key} that the other accounts have' },
  A3: { level: 'watch', text: '{guard} blocked {n} calls this week ({prev} last week)' },
  A4: { level: 'watch', text: { failed: '{bot}: {n} of the last {runs} runs failed', open: '{bot}: a run has been open for {duration}' } },
  A5: { level: 'watch', text: '{kind} problem reported {n} times for {who}' },
  A6: { level: 'watch', text: '{account}: weekly limit runs out about {duration} before reset' },
  A7: { level: 'watch', text: { error: '{account}: limits not updating ({error})', stale: '{account}: limits not updating (last update {duration} ago)' } },
  A8: { level: 'watch', text: '{session} has compacted {n} times: continue in a fresh chat' },
  A9: { level: 'bad', text: '{session} has been stuck for {duration}' },
  A10: { level: 'watch', text: { jump: 'New chats now start at {k}k tokens (was {prevK}k)', high: 'New chats now start at {k}k tokens' } },
  A11: { level: 'watch', text: { many: '{agent} ran on {model} {n} times this week', one: '{agent} ran on {model} once this week' } },
  A12: { level: 'watch', text: '{n} API errors between {from} and {to}' },
  A13: { level: 'watch', text: { many: '{n} tasks were closed without a gate result', one: '1 task was closed without a gate result' } },
};

const ALARM_LIMITS = {
  guardDay: 10,
  guardSession: 3,
  botRuns: 10,
  botFails: 2,
  botRunMs: 7 * DAY,
  botOpenMs: 30 * MIN,
  problemRepeat: 2,
  problemMs: 7 * DAY,
  paceResetMs: 24 * HOUR,
  limitsStaleMs: HOUR,
  compacts: COMPACTS,
  errorMs: 15 * MIN,
  silentMs: 30 * MIN,
  startTokens: 40000,
  startJumpPct: 25,
  startMinSessions: 3,
  apiErrorsHour: 5,
  haikuOnly: ['gate-runner', 'web-fetch'],
};

const PACE_WEEK = 7 * DAY;
const PACE_MIN_SHARE = 0.05;
const OPEN_STATES = ['done', 'error', 'stopped'];
const COUNTERS = { prompt: 'prompts', interrupt: 'interrupts', rejection: 'rejections' };
const PART_DECIMALS = {
  K1: { usd: 2 },
  K6: { coldUsd: 2 },
  K7: { opusSubUsd: 2, subUsd: 2, totalUsd: 2 },
  K8: { hours: 1 },
};

const pad = n => String(n).padStart(2, '0');
const dayOf = ts => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const hourOf = ts => `${dayOf(ts)}T${pad(new Date(ts).getHours())}`;
const dayStart = day => new Date(`${day}T00:00:00`).getTime();
const addDays = (day, n) => {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + n);
  return dayOf(d.getTime());
};
const daysEnding = (day, n) => Array.from({ length: n }, (_, i) => addDays(day, i + 1 - n));
const weeksOf = now => Array.from({ length: WINDOW.weeks }, (_, k) => daysEnding(addDays(dayOf(now), -WINDOW.days * (WINDOW.weeks - 1 - k)), WINDOW.days));

const round = (v, d) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const ratio = (a, b, scale) => (b ? (a / b) * scale : null);
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);
const addTo = (map, key, n) => {
  map[key] = (map[key] || 0) + n;
};
const median = list => {
  const s = [...list].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const parseLine = line => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

const emptyCache = () => ({ v: 1, backfilled: false, scannedAt: null, files: {}, days: {}, sessions: {}, subs: {} });
const newFile = (account, sessionId) => ({ size: 0, mtime: 0, offset: 0, account, sessionId, lastReq: null, lastReqTs: null, rejected: false });
const blankDay = () => ({
  prompts: 0, interrupts: 0, rejections: 0, toolUses: 0, blocks: 0, guards: {}, autoCompacts: 0,
  cw: 0, coldCw: 0, coldUsd: 0, colds: 0, sessions: {}, agents: {},
});
const blankSession = account => ({
  account, cwd: null, first: null, last: null, startTokens: null, prompts: 0, interrupts: 0, rejections: 0, toolUses: 0,
  blocks: 0, guards: {}, autoCompacts: 0, cw: 0, coldCw: 0, recentBlocks: [], recentErrors: [],
});
const bucket = (cache, day, account) => {
  const d = cache.days[day] || (cache.days[day] = {});
  return d[account] || (d[account] = blankDay());
};

const textOf = content => {
  if (typeof content === 'string') return content;
  const block = Array.isArray(content) ? content.find(b => b && b.type === 'text') : null;
  return block && typeof block.text === 'string' ? block.text : '';
};

const guardName = command => {
  const last = command.trim().split(/\s+/).pop() || '';
  return path.basename(last.replace(/^["']+|["']+$/g, '')).replace(/\.[A-Za-z0-9]+$/, '') || 'unknown';
};

const classify = (o, file) => {
  const ts = Date.parse(o.timestamp);
  const message = o.message || {};
  const out = [];
  if (o.type === 'assistant') {
    const tools = Array.isArray(message.content) ? message.content.filter(b => b && b.type === 'tool_use').length : 0;
    if (tools) out.push({ kind: 'toolUses', n: tools });
    const u = message.usage;
    const key = o.requestId || message.id || null;
    if (!u || (key && key === file.lastReq)) return out;
    file.lastReq = key;
    const cw = u.cache_creation_input_tokens || 0;
    if (message.model === '<synthetic>' || !(u.input_tokens || u.output_tokens || u.cache_read_input_tokens || cw)) return out;
    const first = file.lastReqTs == null;
    const cold = !first && ts - file.lastReqTs >= COLD.gapMs && cw >= COLD.cacheWrite;
    out.push({
      kind: 'request',
      cw,
      first,
      startTokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + cw,
      cold,
      coldUsd: cold ? costOf({ cache_creation_input_tokens: cw, cache_creation: u.cache_creation }, message.model) : 0,
    });
    file.lastReqTs = ts;
    return out;
  }
  if (o.type === 'user') {
    const wasRejected = file.rejected;
    file.rejected = false;
    const results = Array.isArray(message.content) ? message.content.filter(b => b && b.type === 'tool_result') : [];
    if (results.length) {
      if (o.toolDenialKind === USER_REJECTED) {
        out.push({ kind: 'rejection' });
        file.rejected = true;
      }
      for (const r of results) {
        const m = r.is_error ? GUARD_BLOCK.exec(textOf(r.content)) : null;
        if (m) out.push({ kind: 'block', guard: guardName(m[2]) });
      }
      return out;
    }
    if (textOf(message.content).startsWith(INTERRUPT_PREFIX)) {
      if (!wasRejected) out.push({ kind: 'interrupt' });
      return out;
    }
    if (!o.isMeta && !o.isCompactSummary && PROMPT_ORIGINS.includes(o.turnOrigin)) out.push({ kind: 'prompt' });
    return out;
  }
  if (o.type !== 'system') return out;
  if (o.subtype === 'compact_boundary' && o.compactMetadata && o.compactMetadata.trigger === 'auto') out.push({ kind: 'autoCompact' });
  if (o.subtype === 'api_error') out.push({ kind: 'apiError' });
  return out;
};

const fold = (cache, file, ts, events) => {
  if (!events.length) return;
  const day = bucket(cache, dayOf(ts), file.account);
  const s = cache.sessions[file.sessionId];
  const id = file.sessionId;
  for (const e of events) {
    if (e.kind === 'toolUses') {
      day.toolUses += e.n;
      s.toolUses += e.n;
    } else if (e.kind === 'request') {
      day.cw += e.cw;
      s.cw += e.cw;
      addTo(day.sessions, id, 0);
      if (e.cold) {
        day.colds += 1;
        day.coldCw += e.cw;
        day.coldUsd += e.coldUsd;
        s.coldCw += e.cw;
      }
      if (e.first && s.first == null) {
        s.first = ts;
        s.startTokens = e.startTokens;
      }
      s.last = ts;
    } else if (e.kind === 'block') {
      day.blocks += 1;
      s.blocks += 1;
      addTo(day.guards, e.guard, 1);
      addTo(s.guards, e.guard, 1);
      s.recentBlocks.push([ts, e.guard]);
    } else if (e.kind === 'autoCompact') {
      day.autoCompacts += 1;
      s.autoCompacts += 1;
      addTo(day.sessions, id, 1);
    } else if (e.kind === 'apiError') {
      s.recentErrors.push(ts);
    } else {
      day[COUNTERS[e.kind]] += 1;
      s[COUNTERS[e.kind]] += 1;
    }
  }
};

const readLine = (cache, file, text) => {
  if (!PREFILTER.some(k => text.includes(k))) return [];
  const o = parseLine(text);
  if (!o || typeof o !== 'object' || o.isSidechain) return [];
  const ts = Date.parse(o.timestamp);
  if (!Number.isFinite(ts)) return [];
  const s = cache.sessions[file.sessionId] || (cache.sessions[file.sessionId] = blankSession(file.account));
  if (s.cwd == null && typeof o.cwd === 'string') s.cwd = o.cwd;
  const events = classify(o, file);
  fold(cache, file, ts, events);
  return events;
};

const addAgent = (cache, metaPath, account, meta, startTs) => {
  cache.files[metaPath] = { counted: true };
  if (!meta || !meta.model || !Number.isFinite(startTs)) return;
  addTo(bucket(cache, dayOf(startTs), account).agents, `${meta.agentType}|${family(meta.model)}`, 1);
};

const opusSubs = models => models.agents.filter(a => a.family === 'opus' && a.type !== 'reviewer').reduce((t, a) => t + a.cost, 0);
const setSubs = (cache, models, shorter) => {
  const d = models.days[0];
  const row = { opusSubUsd: opusSubs(models) - (shorter ? opusSubs(shorter) : 0), subUsd: d.sub, totalUsd: d.main + d.sub };
  const old = cache.subs[d.day];
  if (!old || row.totalUsd >= old.totalUsd) cache.subs[d.day] = row;
};

const prune = (cache, now) => {
  const oldest = addDays(dayOf(now), 1 - KEEP.days);
  for (const map of [cache.days, cache.subs]) for (const day of Object.keys(map)) if (day < oldest) delete map[day];
  const cutoff = now - KEEP.sessionDays * DAY;
  const sessionOf = (fp, f) => f.sessionId || path.basename(path.dirname(path.dirname(fp)));
  const fresh = new Set(Object.values(cache.files).filter(f => f.sessionId && f.mtime >= cutoff).map(f => f.sessionId));
  const dropped = new Set(Object.keys(cache.sessions).filter(id => cache.sessions[id].last != null && cache.sessions[id].last < cutoff && !fresh.has(id)));
  for (const id of dropped) delete cache.sessions[id];
  for (const [fp, f] of Object.entries(cache.files)) {
    if (dropped.has(sessionOf(fp, f))) delete cache.files[fp];
  }
  for (const s of Object.values(cache.sessions)) {
    s.recentBlocks = s.recentBlocks.filter(([t]) => t > now - KEEP.recentMs);
    s.recentErrors = s.recentErrors.filter(t => t > now - KEEP.recentMs);
  }
};

const replay = plans => {
  const out = [];
  for (const plan of plans) {
    const done = new Set();
    for (const e of plan.events || []) {
      const ts = e && e.task ? Date.parse(e.ts) : NaN;
      if (!Number.isFinite(ts)) continue;
      const add = kind => out.push({ plan: plan.id, topic: plan.topic, kind, ts, day: dayOf(ts) });
      const was = done.has(e.task);
      if (e.type === 'done') {
        if (e.gate == null) add('ungated');
        if (!was) add('finished');
        done.add(e.task);
      } else if (e.type === 'undo' && was) {
        add('undone');
        add('reverted');
        done.delete(e.task);
      } else if (e.type === 'fail') {
        add('failed');
        if (was) add('reverted');
        done.delete(e.task);
      }
    }
  }
  return out;
};

const resetAfter = (limits, account, at) => {
  const row = limits.filter(r => r.account === account && r.at <= at).reduce((last, r) => (!last || r.at >= last.at ? r : last), null);
  if (!row) return null;
  if (row.s >= 100 && row.sr > at) return row.sr;
  if (row.w >= 100 && row.wr > at) return row.wr;
  const next = [row.sr, row.wr].filter(t => t != null && t > at);
  return next.length ? Math.min(...next) : null;
};

const stallsOf = (rows, limits, now) => {
  const out = [];
  const open = new Map();
  for (const r of rows) {
    const prev = open.get(r.tmux);
    if (prev) prev.end = r.at;
    open.delete(r.tmux);
    if (r.to !== 'limit' || r.from === 'limit') continue;
    const stall = { tmux: r.tmux, account: r.account, at: r.at, end: null };
    out.push(stall);
    open.set(r.tmux, stall);
  }
  return out.map(s => {
    const end = Math.min(...[s.end, resetAfter(limits, s.account, s.at), now].filter(t => t != null));
    return { ...s, day: dayOf(s.at), hours: (end - s.at) / HOUR };
  });
};

const context = input => {
  const weeks = weeksOf(input.now);
  const log = input.sessionLog || [];
  return {
    ...input,
    weeks,
    current: weeks[weeks.length - 1],
    previous: weeks[weeks.length - 2],
    tasks: replay(input.plans || []),
    stalls: stallsOf(log, input.limitsLog || [], input.now),
    logStart: log.length ? log[0].at : null,
  };
};

const bucketsOf = (ctx, days, account) => days.flatMap(d => Object.entries(ctx.cache.days[d] || {}).filter(([a]) => !account || a === account).map(([, b]) => b));
const total = (list, key) => list.reduce((t, b) => t + (b[key] || 0), 0);
const merged = (list, key) => list.reduce((out, b) => {
  for (const [k, n] of Object.entries(b[key] || {})) addTo(out, k, n);
  return out;
}, {});
const taskCount = (ctx, days, kind) => ctx.tasks.filter(t => t.kind === kind && days.includes(t.day)).length;
const spend = (ctx, days, account) => days.reduce((t, d) => {
  const row = ((ctx.history && ctx.history.days) || {})[d] || {};
  return t + Object.entries(row).reduce((s, [a, usd]) => s + (!account || a === account ? usd : 0), 0);
}, 0);

const PARTS = {
  K1: (ctx, days, account) => {
    const finished = taskCount(ctx, days, 'finished');
    const reverted = taskCount(ctx, days, 'reverted');
    return { usd: spend(ctx, days, account), finished, reverted, tasks: Math.max(0, finished - reverted) };
  },
  K2: (ctx, days) => {
    const undone = taskCount(ctx, days, 'undone');
    const failed = taskCount(ctx, days, 'failed');
    return { finished: taskCount(ctx, days, 'finished'), undone, failed, rework: undone + failed };
  },
  K3: (ctx, days, account) => {
    const b = bucketsOf(ctx, days, account);
    return { prompts: total(b, 'prompts'), interrupts: total(b, 'interrupts'), rejections: total(b, 'rejections') };
  },
  K4: (ctx, days, account) => {
    const b = bucketsOf(ctx, days, account);
    return { toolUses: total(b, 'toolUses'), blocks: total(b, 'blocks'), guards: merged(b, 'guards') };
  },
  K5: (ctx, days, account) => {
    const b = bucketsOf(ctx, days, account);
    const per = Object.values(merged(b, 'sessions'));
    return { sessions: per.length, over: per.filter(n => n >= COMPACTS).length, autoCompacts: total(b, 'autoCompacts') };
  },
  K6: (ctx, days, account) => {
    const b = bucketsOf(ctx, days, account);
    return { cw: total(b, 'cw'), coldCw: total(b, 'coldCw'), coldUsd: total(b, 'coldUsd'), colds: total(b, 'colds') };
  },
  K7: (ctx, days) => {
    const rows = days.map(d => (ctx.cache.subs || {})[d]).filter(Boolean);
    return { opusSubUsd: total(rows, 'opusSubUsd'), subUsd: total(rows, 'subUsd'), totalUsd: total(rows, 'totalUsd') };
  },
  K8: (ctx, days, account) => {
    const stalls = ctx.stalls.filter(s => days.includes(s.day) && (!account || s.account === account));
    const peaks = {};
    for (const r of ctx.limitsLog || []) {
      if (r.w != null && days.includes(dayOf(r.at)) && (!account || r.account === account)) peaks[r.account] = Math.max(peaks[r.account] || 0, r.w);
    }
    return { stalls: stalls.length, hours: stalls.reduce((t, s) => t + s.hours, 0), peaks };
  },
};

const VALUE = {
  K1: p => ratio(p.usd, p.tasks, 1),
  K2: p => ratio(p.rework, p.finished, 100),
  K3: p => ratio(p.interrupts + p.rejections, p.prompts, 100),
  K4: p => ratio(p.blocks, p.toolUses, 1000),
  K5: p => ratio(p.over, p.sessions, 100),
  K6: p => ratio(p.coldCw, p.cw, 100),
  K7: p => ratio(p.opusSubUsd, p.totalUsd, 100),
  K8: p => p.stalls,
};

const decimalsOf = id => KPIS.find(k => k.id === id).decimals;
const rawValue = (ctx, id, days, account) => round(VALUE[id](PARTS[id](ctx, days, account)), decimalsOf(id));
const covered = (ctx, days) => ctx.logStart != null && ctx.logStart <= dayStart(days[0]);
const seriesValue = (ctx, id, days) => (id === 'K8' && !covered(ctx, days) ? null : rawValue(ctx, id, days));
const accountValues = (ctx, id, days) => (id === 'K2' || id === 'K7' ? {} : Object.fromEntries(ctx.accounts.map(a => [a, rawValue(ctx, id, days, a)])));
const shownParts = (id, parts) => ({
  ...parts,
  ...Object.fromEntries(Object.entries(PART_DECIMALS[id] || {}).map(([k, d]) => [k, round(parts[k], d)])),
});

const statusOf = (ctx, id, value, baseline, parts) => {
  const t = THRESHOLDS[id];
  if (value == null || (id === 'K1' && !baseline) || (id === 'K8' && !covered(ctx, ctx.current))) return 'nodata';
  if (id === 'K8') return round(parts.hours, 1) > t.hours || value > t.watch ? 'bad' : value > t.good ? 'watch' : 'good';
  const x = id === 'K1' ? (value / baseline - 1) * 100 : value;
  return x <= t.good ? 'good' : x <= t.watch ? 'watch' : 'bad';
};

const kpi = (ctx, def) => {
  const series = ctx.weeks.map(days => seriesValue(ctx, def.id, days));
  const parts = PARTS[def.id](ctx, ctx.current);
  const value = round(VALUE[def.id](parts), def.decimals);
  const base = def.id === 'K1' ? series.slice(-1 - WINDOW.baselineWeeks, -1).filter(v => v != null) : [];
  const baseline = base.length ? round(median(base), 2) : null;
  return {
    ...def,
    value,
    prev: series[series.length - 2],
    baseline,
    status: statusOf(ctx, def.id, value, baseline, parts),
    series,
    parts: shownParts(def.id, parts),
    byAccount: accountValues(ctx, def.id, ctx.current),
  };
};

const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
const alarm = (id, variant, vars, count, since, ref) => {
  const t = ALARMS[id].text;
  return { id, level: ALARMS[id].level, text: fill(typeof t === 'string' ? t : t[variant], vars), count, since, ref };
};
const refOf = (kind, id) => ({ kind, id });
const duration = ms => (ms < HOUR ? `${Math.round(ms / MIN)} min` : ms < 48 * HOUR ? `${Math.round(ms / HOUR)} h` : `${Math.round(ms / DAY)} days`);

const unquote = t => t.replace(/^(["'])(.*)\1$/, '$2');
const expandHome = (file, home) => file.replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, () => home);
const hooksOf = settings => {
  const out = [];
  for (const [event, groups] of Object.entries((settings && settings.hooks) || {})) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const h of group && Array.isArray(group.hooks) ? group.hooks : []) {
        if (!h || h.type !== 'command' || typeof h.command !== 'string') continue;
        const [first = '', second = ''] = h.command.trim().split(/\s+/).map(unquote);
        const file = first.includes('/') ? first : second.includes('/') ? second : null;
        const mode = file === first ? fs.constants.X_OK : fs.constants.R_OK;
        out.push({ event, file, mode, key: `hook ${event} ${file ? path.basename(file) : first}` });
      }
    }
  }
  return out;
};
const keysOf = settings => new Set([
  ...Object.keys((settings && settings.env) || {}).map(k => `env ${k}`),
  ...hooksOf(settings).map(h => h.key),
]);

const hookAlarms = ctx => {
  const settings = ctx.settings || {};
  const out = ctx.accounts.flatMap(account => hooksOf(settings[account])
    .filter(h => h.file && !ctx.access(expandHome(h.file, ctx.home), h.mode))
    .map(h => alarm('A1', null, { account, event: h.event, path: h.file }, 1, null, refOf('account', account))));
  const compared = ctx.accounts.filter(a => settings[a]);
  if (compared.length < 2) return out;
  const keys = Object.fromEntries(compared.map(a => [a, keysOf(settings[a])]));
  for (const account of compared) {
    const others = compared.filter(a => a !== account);
    for (const key of keys[others[0]]) {
      if (!keys[account].has(key) && others.every(a => keys[a].has(key))) out.push(alarm('A2', null, { account, key }, 1, null, refOf('account', account)));
    }
  }
  return out;
};

const guardAlarms = ctx => {
  const from = ctx.now - DAY;
  const start = dayStart(ctx.current[0]);
  const recent = Object.values(ctx.cache.sessions).map(s => (s.recentBlocks || []).filter(([t]) => t > from && t <= ctx.now));
  const perDay = {};
  const perSession = {};
  for (const list of recent) {
    const mine = {};
    for (const [, g] of list) addTo(mine, g, 1);
    for (const [g, n] of Object.entries(mine)) {
      addTo(perDay, g, n);
      perSession[g] = Math.max(perSession[g] || 0, n);
    }
  }
  const now = merged(bucketsOf(ctx, ctx.current), 'guards');
  const prev = merged(bucketsOf(ctx, ctx.previous), 'guards');
  return Object.keys(perDay)
    .filter(g => perDay[g] >= ALARM_LIMITS.guardDay || perSession[g] >= ALARM_LIMITS.guardSession)
    .map(g => {
      const since = Math.min(...recent.flat().filter(([t, name]) => name === g && t >= start).map(([t]) => t));
      return alarm('A3', null, { guard: g, n: now[g] || 0, prev: prev[g] || 0 }, now[g] || 0, since, refOf('guard', g));
    });
};

const botAlarms = ctx => Object.entries(ctx.bots || {}).flatMap(([bot, runs]) => {
  const out = [];
  const recent = runs
    .filter(r => r.startedAt >= ctx.now - ALARM_LIMITS.botRunMs)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, ALARM_LIMITS.botRuns);
  const failed = recent.filter(r => r.state === 'error');
  if (failed.length >= ALARM_LIMITS.botFails) {
    out.push(alarm('A4', 'failed', { bot, n: failed.length, runs: recent.length }, failed.length, Math.min(...failed.map(r => r.startedAt)), refOf('bot', bot)));
  }
  const open = runs.filter(r => !r.endedAt && !OPEN_STATES.includes(r.state) && ctx.now - r.startedAt >= ALARM_LIMITS.botOpenMs);
  if (open.length) {
    const oldest = Math.min(...open.map(r => r.startedAt));
    out.push(alarm('A4', 'open', { bot, duration: duration(ctx.now - oldest) }, open.length, oldest, refOf('bot', bot)));
  }
  return out;
});

const problemAlarms = ctx => {
  const groups = new Map();
  for (const p of ctx.problems || []) {
    if (!p || !p.kind || !Number.isFinite(p.at) || p.at < ctx.now - ALARM_LIMITS.problemMs) continue;
    const login = p.login || {};
    const [kind, who] = login.bot ? ['bot', login.bot] : login.site ? ['site', login.site] : ['chat', p.session];
    if (!who) continue;
    const key = `${p.kind}|${kind}|${who}`;
    const g = groups.get(key) || { problem: p.kind, kind, who, times: [] };
    g.times.push(...[p.at, ...(p.earlier || [])].filter(at => at >= ctx.now - ALARM_LIMITS.problemMs));
    groups.set(key, g);
  }
  return [...groups.values()]
    .filter(g => g.times.length >= ALARM_LIMITS.problemRepeat)
    .map(g => alarm('A5', null, { kind: capital(g.problem), n: g.times.length, who: g.who }, g.times.length, Math.min(...g.times), refOf(g.kind, g.who)));
};

const emptyAt = (w, asOf, now) => {
  if (!w || w.reset || !w.resetsAt || w.pct == null) return null;
  const at = Math.min(asOf || now, now);
  const gone = at - (w.resetsAt - PACE_WEEK);
  if (w.pct <= 0 || w.pct >= 100 || gone < PACE_WEEK * PACE_MIN_SHARE || at >= w.resetsAt) return null;
  return at + (100 - w.pct) / (w.pct / gone);
};

const limitAlarms = ctx => ctx.accounts.flatMap(account => {
  const rec = ((ctx.limits && ctx.limits.accounts) || {})[account];
  const ref = refOf('account', account);
  const out = [];
  const empty = rec ? emptyAt(rec.weekly, rec.fetchedAt, ctx.now) : null;
  if (empty != null && empty < rec.weekly.resetsAt && rec.weekly.resetsAt - ctx.now > ALARM_LIMITS.paceResetMs) {
    out.push(alarm('A6', null, { account, duration: duration(rec.weekly.resetsAt - empty) }, 1, null, ref));
  }
  if (rec && rec.error) out.push(alarm('A7', 'error', { account, error: rec.error }, 1, rec.fetchedAt || null, ref));
  else if (!rec || !rec.fetchedAt) out.push(alarm('A7', 'error', { account, error: 'no data' }, 1, null, ref));
  else if (ctx.now - rec.fetchedAt > ALARM_LIMITS.limitsStaleMs) out.push(alarm('A7', 'stale', { account, duration: duration(ctx.now - rec.fetchedAt) }, 1, rec.fetchedAt, ref));
  return out;
});

const chatAlarms = ctx => Object.entries(ctx.chats || {}).flatMap(([name, c]) => {
  if (!c || c.gone || c.state === 'ended') return [];
  const tmux = c.tmux || name;
  const out = [];
  const s = c.sessionId ? ctx.cache.sessions[c.sessionId] : null;
  if (s && s.autoCompacts >= ALARM_LIMITS.compacts) out.push(alarm('A8', null, { session: tmux, n: s.autoCompacts }, s.autoCompacts, null, refOf('chat', tmux)));
  const quiet = Math.max(c.lastEventAt || 0, c.toolAt || 0);
  const since = c.state === 'error' && c.since && ctx.now - c.since > ALARM_LIMITS.errorMs ? c.since
    : c.state === 'working' && quiet && ctx.now - quiet >= ALARM_LIMITS.silentMs ? quiet : null;
  if (since) out.push(alarm('A9', null, { session: tmux, duration: duration(ctx.now - since) }, 1, since, refOf('chat', tmux)));
  return out;
});

const startAlarms = ctx => {
  const started = days => {
    const from = dayStart(days[0]);
    const to = dayStart(addDays(days[days.length - 1], 1));
    return Object.values(ctx.cache.sessions).filter(s => s.first != null && s.startTokens != null && s.first >= from && s.first < to);
  };
  const cur = started(ctx.current);
  const prev = started(ctx.previous);
  if (cur.length < ALARM_LIMITS.startMinSessions) return [];
  const m = median(cur.map(s => s.startTokens));
  const pm = prev.length >= ALARM_LIMITS.startMinSessions ? median(prev.map(s => s.startTokens)) : null;
  if (m < ALARM_LIMITS.startTokens && !(pm != null && m >= pm * (1 + ALARM_LIMITS.startJumpPct / 100))) return [];
  const vars = { k: Math.round(m / 1000), prevK: pm == null ? null : Math.round(pm / 1000) };
  return [alarm('A10', pm == null ? 'high' : 'jump', vars, cur.length, Math.min(...cur.map(s => s.first)), null)];
};

const agentAlarms = ctx => {
  const counts = {};
  const firstDay = {};
  for (const day of ctx.current) {
    for (const b of Object.values(ctx.cache.days[day] || {})) {
      for (const [key, n] of Object.entries(b.agents || {})) {
        const [type, fam] = key.split('|');
        if (!n || fam === 'haiku' || !ALARM_LIMITS.haikuOnly.includes(type)) continue;
        addTo(counts, key, n);
        if (!firstDay[key]) firstDay[key] = day;
      }
    }
  }
  return Object.entries(counts).map(([key, n]) => {
    const [type, fam] = key.split('|');
    return alarm('A11', n === 1 ? 'one' : 'many', { agent: type, model: capital(fam), n }, n, dayStart(firstDay[key]), refOf('agent', type));
  });
};

const errorAlarms = ctx => {
  const hour = new Date(ctx.now);
  hour.setMinutes(0, 0, 0);
  const from = hour.getTime() - 23 * HOUR;
  const hours = {};
  for (const s of Object.values(ctx.cache.sessions)) {
    for (const t of s.recentErrors || []) if (t >= from && t <= ctx.now) (hours[hourOf(t)] = hours[hourOf(t)] || []).push(t);
  }
  return Object.entries(hours)
    .filter(([, list]) => list.length >= ALARM_LIMITS.apiErrorsHour)
    .map(([h, list]) => {
      const first = Math.min(...list);
      const hh = new Date(first).getHours();
      return alarm('A12', null, { n: list.length, from: `${pad(hh)}:00`, to: `${pad((hh + 1) % 24)}:00` }, list.length, first, refOf('hour', h));
    });
};

const gateAlarms = ctx => {
  const start = dayStart(ctx.current[0]);
  const times = ctx.tasks.filter(t => t.kind === 'ungated' && t.ts >= start && t.ts <= ctx.now).map(t => t.ts);
  if (!times.length) return [];
  return [alarm('A13', times.length === 1 ? 'one' : 'many', { n: times.length }, times.length, Math.min(...times), null)];
};

const RULES = [hookAlarms, guardAlarms, botAlarms, problemAlarms, limitAlarms, chatAlarms, startAlarms, agentAlarms, errorAlarms, gateAlarms];
const refId = a => (a.ref ? a.ref.id : '');
const alarms = ctx => {
  const seen = new Set();
  return RULES.flatMap(rule => rule(ctx))
    .sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || Number(a.id.slice(1)) - Number(b.id.slice(1)) || cmp(refId(a), refId(b)) || cmp(a.text, b.text))
    .filter(a => {
      if (seen.has(a.text)) return false;
      seen.add(a.text);
      return true;
    });
};

const overview = input => {
  const ctx = context(input);
  const window = { days: WINDOW.days, from: ctx.current[0], to: ctx.current[ctx.current.length - 1] };
  if (!input.cache || !input.cache.backfilled) {
    return { ready: false, generatedAt: input.now, since: null, window, kpis: [], alarms: [], progress: input.progress || { done: 0, total: 0 } };
  }
  const days = Object.keys(input.cache.days).sort();
  return { ready: true, generatedAt: input.now, since: days[0] || null, window, kpis: KPIS.map(def => kpi(ctx, def)), alarms: alarms(ctx) };
};

const chatLabel = (ctx, id, s) => {
  const chat = Object.values(ctx.chats || {}).find(c => c && c.sessionId === id);
  const row = chat ? null : [...(ctx.sessionLog || [])].reverse().find(r => r.sessionId === id);
  return (chat && chat.tmux) || (row && row.tmux) || path.basename(s.cwd || '') || id;
};

const top = (ctx, id, range) => {
  const from = dayStart(range[0]);
  const byValue = rows => rows.filter(r => r.value > 0).sort((a, b) => b.value - a.value || cmp(a.id, b.id));
  const planRows = kinds => {
    const per = new Map();
    for (const t of ctx.tasks) {
      if (!kinds.includes(t.kind) || !range.includes(t.day)) continue;
      const row = per.get(t.plan) || { kind: 'plan', id: t.plan, label: t.topic, value: 0, account: null };
      row.value += 1;
      per.set(t.plan, row);
    }
    return byValue([...per.values()]);
  };
  const sessionRows = valueOf => byValue(Object.entries(ctx.cache.sessions)
    .filter(([, s]) => s.last != null && s.last >= from && s.last <= ctx.now)
    .map(([sid, s]) => ({ kind: 'session', id: sid, label: chatLabel(ctx, sid, s), value: valueOf(s), account: s.account || null })));
  if (id === 'K1') return planRows(['finished']);
  if (id === 'K2') return planRows(['undone', 'failed']);
  if (id === 'K3') return sessionRows(s => s.interrupts + s.rejections);
  if (id === 'K5') return sessionRows(s => s.autoCompacts);
  if (id === 'K6') return sessionRows(s => s.coldCw);
  if (id === 'K4') {
    const guards = Object.entries(merged(bucketsOf(ctx, range), 'guards')).map(([g, n]) => ({ kind: 'guard', id: g, label: g, value: n, account: null }));
    return [...byValue(guards), ...sessionRows(s => s.blocks)];
  }
  if (id === 'K7') {
    return byValue((ctx.agents || [])
      .filter(a => a.family === 'opus' && a.type && a.type !== 'reviewer')
      .map(a => ({ kind: 'agent', id: a.type, label: a.type, value: round(a.cost, 2), account: null })));
  }
  return byValue(ctx.stalls
    .filter(s => range.includes(s.day))
    .map(s => ({ kind: 'stall', id: `${s.tmux}@${s.at}`, label: s.tmux, value: round(s.hours, 1), account: s.account || null })));
};

const drillDays = days => {
  const n = Math.trunc(Number(days));
  if (days == null || days === '' || !Number.isFinite(n)) return DRILL.days;
  return Math.min(DRILL.maxDays, Math.max(1, n));
};

const drill = (input, id, days) => {
  if (!KPIS.some(k => k.id === id)) return null;
  const n = drillDays(days);
  if (!input.cache || !input.cache.backfilled) return { id, ready: false, days: n, daily: [], top: [] };
  const ctx = context(input);
  const range = daysEnding(dayOf(input.now), n);
  const daily = range.map(day => ({ day, value: seriesValue(ctx, id, [day]), byAccount: accountValues(ctx, id, [day]) }));
  return { id, ready: true, days: n, daily, top: top(ctx, id, range).slice(0, DRILL.top) };
};

const CHUNK = 1024 * 1024;
const FIRST_LINE = 1024 * 1024;
const NEWLINE = 10;

const entriesOf = dir => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};
const namesIn = dir => entriesOf(dir).map(e => e.name);
const subdirs = dir => entriesOf(dir).filter(e => e.isDirectory()).map(e => e.name).sort();
const statOf = file => {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
};
const access = (file, mode) => {
  try {
    fs.accessSync(file, mode);
    return true;
  } catch {
    return false;
  }
};
const readRows = file => (readText(file) || '').split('\n').filter(Boolean).map(parseLine).filter(Boolean);

const listMains = (logins, cutoff, known) => logins.flatMap(({ id, dir }) => subdirs(path.join(dir, 'projects')).flatMap(project => {
  const base = path.join(dir, 'projects', project);
  return namesIn(base).filter(name => name.endsWith('.jsonl')).flatMap(name => {
    const fp = path.join(base, name);
    const st = statOf(fp);
    const file = known[fp];
    const changed = st && st.isFile() && (file ? file.size !== st.size || file.mtime !== st.mtimeMs : st.mtimeMs >= cutoff);
    return changed ? [{ fp, account: id, sessionId: name.slice(0, -6), size: st.size, mtime: st.mtimeMs }] : [];
  });
}));

const readNew = async (fp, file, size, cache) => {
  if (size < file.offset) file.offset = 0;
  const handle = await fs.promises.open(fp, 'r');
  try {
    let rest = [];
    let restLength = 0;
    while (file.offset + restLength < size) {
      const buf = Buffer.alloc(Math.min(CHUNK, size - file.offset - restLength));
      const { bytesRead } = await handle.read(buf, 0, buf.length, file.offset + restLength);
      if (!bytesRead) break;
      const chunk = buf.subarray(0, bytesRead);
      if (chunk.indexOf(NEWLINE) < 0) {
        rest.push(chunk);
        restLength += chunk.length;
      } else {
        const data = Buffer.concat([...rest, chunk]);
        const end = data.lastIndexOf(NEWLINE) + 1;
        for (const text of data.subarray(0, end).toString('utf8').split('\n')) if (text) readLine(cache, file, text);
        file.offset += end;
        rest = [data.subarray(end)];
        restLength = data.length - end;
      }
      await new Promise(setImmediate);
    }
  } finally {
    await handle.close();
  }
};

const firstTimestamp = async fp => {
  try {
    const handle = await fs.promises.open(fp, 'r');
    try {
      const buf = Buffer.alloc(FIRST_LINE);
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
      const first = parseLine(buf.subarray(0, bytesRead).toString('utf8').split('\n')[0]);
      return first ? Date.parse(first.timestamp) : NaN;
    } finally {
      await handle.close();
    }
  } catch {
    return NaN;
  }
};

const countAgents = async (cache, file, dir) => {
  const subagents = path.join(dir, file.sessionId, 'subagents');
  for (const name of namesIn(subagents).filter(n => n.endsWith('.meta.json'))) {
    const metaPath = path.join(subagents, name);
    if (cache.files[metaPath]) continue;
    const start = await firstTimestamp(metaPath.replace(/\.meta\.json$/, '.jsonl'));
    if (Number.isFinite(start)) addAgent(cache, metaPath, file.account, readJson(metaPath, null), start);
  }
};

const readPlans = (root, dir = root) => subdirs(dir).flatMap(name => {
  const sub = path.join(dir, name);
  const events = readRows(planfile.planFiles(sub).events);
  return [...(events.length ? [{ id: path.relative(root, sub), topic: name, events }] : []), ...readPlans(root, sub)];
});

const readBots = now => Object.fromEntries(subdirs(specialists.root()).map(bot => {
  const runs = path.join(specialists.root(), bot, specialists.DASH_DIR, 'runs');
  const recent = namesIn(runs).filter(n => n.endsWith('.json') && (statOf(path.join(runs, n)) || { mtimeMs: 0 }).mtimeMs >= now - ALARM_LIMITS.botRunMs);
  return [bot, recent.map(n => readJson(path.join(runs, n), null)).filter(Boolean)];
}).filter(([, runs]) => runs.length));

const createScanner = opts => {
  const o = {
    logins: () => accounts.list(settings.get()),
    state: STATE,
    now: Date.now,
    models,
    history: loadHist,
    chats: claude.all,
    limits: () => ({ accounts: {} }),
    problems: () => [],
    ...opts,
  };
  const file = path.join(o.state, FILES.cache);
  const saved = readJson(file, null);
  const cache = saved && saved.v === 1 && saved.files ? saved : emptyCache();
  let progress = { done: 0, total: 0 };
  let scanning = false;
  let settingsAt = 0;
  let settingsOf = {};

  const scanFile = async t => {
    const known = cache.files[t.fp] || (cache.files[t.fp] = newFile(t.account, t.sessionId));
    try {
      await readNew(t.fp, known, t.size, cache);
      known.size = t.size;
      known.mtime = t.mtime;
      await countAgents(cache, known, path.dirname(t.fp));
    } catch (e) {
      console.error('analytics read failed', t.fp, e.message);
    }
    progress.done += 1;
  };

  const scan = async () => {
    if (scanning) return;
    scanning = true;
    try {
      const now = o.now();
      const logins = o.logins();
      const todo = listMains(logins, now - SCAN.backfillDays * DAY, cache.files);
      progress = { done: 0, total: todo.length };
      await mapLimit(todo, SCAN.parallel, scanFile);
      for (let k = 1; k <= (cache.backfilled ? 1 : 7); k++) setSubs(cache, o.models(k), k > 1 ? o.models(k - 1) : null);
      prune(cache, now);
      cache.backfilled = true;
      cache.scannedAt = now;
      writeJson(file, cache, 0);
    } catch (e) {
      console.error('analytics scan failed', e);
    } finally {
      scanning = false;
    }
  };

  const start = () => {
    scan();
    setInterval(scan, SCAN.refreshMs).unref();
  };

  const settingsFor = (logins, now) => {
    if (now - settingsAt >= SCAN.settingsMs) {
      settingsAt = now;
      settingsOf = Object.fromEntries(logins.filter(l => accounts.providerOf(l.id, settings.get()) !== 'codex').map(({ id, dir }) => {
        const s = readJson(path.join(dir, 'settings.json'), null) || {};
        return [id, { hooks: s.hooks, env: Object.fromEntries(Object.keys(s.env || {}).map(k => [k, ''])) }];
      }));
    }
    return settingsOf;
  };

  const input = days => {
    const now = o.now();
    const logins = o.logins();
    return {
      now,
      accounts: logins.map(l => l.id),
      cache,
      history: o.history(),
      plans: readPlans(planfile.storeRoot()),
      sessionLog: readRows(path.join(o.state, FILES.sessionLog)),
      limitsLog: readRows(path.join(o.state, FILES.limitsLog)),
      limits: o.limits(),
      chats: o.chats(),
      problems: o.problems(),
      bots: readBots(now),
      settings: settingsFor(logins, now),
      home: HOME,
      access,
      progress,
      agents: days == null ? [] : o.models(Math.min(drillDays(days), 30)).agents,
    };
  };

  let answer = null;
  const current = () => {
    if (!cache.backfilled) return overview(input());
    if (!answer || answer.scannedAt !== cache.scannedAt) answer = { scannedAt: cache.scannedAt, body: overview(input()) };
    return answer.body;
  };

  const compactsOf = sessionId => cache.sessions[sessionId]?.autoCompacts || 0;

  return { start, scan, input, compactsOf, overview: current, drill: (id, days) => drill(input(days), id, days) };
};

module.exports = {
  FILES, WINDOW, KEEP, SCAN, LOGS, DRILL, PREFILTER, PROMPT_ORIGINS, INTERRUPT_PREFIX, USER_REJECTED, GUARD_BLOCK, COLD, COMPACTS,
  STATUSES, UNITS, KPIS, THRESHOLDS, LEVELS, REF_KINDS, TOP_KINDS, ALARMS, ALARM_LIMITS,
  emptyCache, newFile, classify, readLine, addAgent, setSubs, prune, replay, overview, drill, createScanner,
};
