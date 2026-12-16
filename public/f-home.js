'use strict';
FEAT.home = (() => {
  const accCls = a => a === 'personal' || a === 'company' ? a : 'other';
  const dayTotals = u => u.days.map((_, i) => acctIds().reduce((n, a) => n + (u[a]?.series[i] || 0), 0));
  const usualDay = u => { const past = dayTotals(u).slice(0, -1).slice(-7).filter(v => v > 1); return past.length ? past.reduce((a, b) => a + b, 0) / past.length : null; };
  const jump = id => () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  function cell(cls, v, label, sub, title, onclick) {
    return h(onclick ? 'button' : 'div', { class: 'hm-nw ' + cls, type: onclick ? 'button' : null, title, onclick },
      h('b', { class: 'hm-nv' }, v), h('span', { class: 'hm-nt' }, h('span', { class: 'hm-nl' }, label), sub ? h('span', { class: 'hm-ns' }, sub) : null));
  }
  function idleServices(now) {
    const hours = S.settings?.idleStopHours; const idle = S.runtime.idle || {}; if (!hours) return null;
    const label = key => { const [kind, id] = key.split(':'); const x = kind === 'pid' ? S.runtime.external.find(e => String(e.pid) === id) : S.runtime.containers.find(c => c.id === id); return x ? (x.label || x.name) : key; };
    const limit = hours * 3600e3; const rows = Object.entries(idle).map(([k, at]) => ({ name: label(k), idle: now - at })).filter(r => r.idle > limit * .5).sort((a, b) => b.idle - a.idle);
    return { rows, soon: rows.filter(r => r.idle > limit * .75), hours };
  }
  function homeNow(s) {
    const now = Date.now(); const sess = S.runtime.sessions.filter(x => !isSpecRun(x) && x.claude);
    const working = sess.filter(x => displayState(x.claude) === 'working'); const need = needCount();
    const agents = sess.flatMap(x => (x.claude.bgTasks || []).filter(t => t.status === 'running').map(t => `${t.description || t.type} · ${sessTitle(x)}`));
    const hog = (s.hogs || [])[0]; const cores = s.cpu.count || 1;
    const u = S.claude?.usage; const today = u ? dayTotals(u).at(-1) : null; const usual = u ? usualDay(u) : null;
    const idle = idleServices(now); const crashed = S.crashes || [];
    const closing = FEAT.plan2?.closing();
    const cells = [
      cell(need ? 'warn' : working.length ? 'live' : '', working.length, 'chats working', need ? `${need} need you` : null, working.map(x => sessTitle(x)).join('\n') || 'no chat is working'),
      cell(agents.length ? 'live' : '', agents.length, 'agents running', null, agents.join('\n') || 'no background agents'),
      hog ? cell(hog.level === 'hot' ? 'hot' : 'warn', hog.name, 'burning CPU', `${(hog.cpu / 100).toFixed(1)} of ${cores} cores · ${fmtB(hog.rss)}`, (s.hogs || []).map(x => `${x.name} · ${x.cpu}% · ${fmtB(x.rss)}`).join('\n'), jump('hogs'))
        : cell('', 'Quiet', 'machine', `CPU ${s.cpu.pct.toFixed(0)}%${s.gpu ? ' · GPU ' + s.gpu.util + '%' : ''}`, 'nothing keeps a core busy or holds a lot of memory'),
      today != null ? h('div', { class: 'hm-nw' + (usual && today > usual ? ' warn' : ''), title: `Spent today ${usd(today)} (API-equivalent)` + (usual ? ` · a usual day is ${usd(usual)}, the average of the last days you used Claude` : '') },
        h('b', { class: 'hm-nv' }, usd(today)), h('span', { class: 'hm-nt' }, h('span', { class: 'hm-nl' }, 'spent today'), usual ? h('span', { class: 'hm-ns' }, `usual ${usd(usual)}`) : null),
        usual ? h('i', { class: 'hm-nbar' }, h('b', { style: `width:${Math.min(100, today / usual * 100)}%` })) : null) : null,
      closing ? cell('warn', closing.n, closing.n === 1 ? 'plan to close' : 'plans to close', closing.finished ? `${closing.finished} finished` : 'left behind', 'Finished plans waiting to be archived and plans nobody works on', () => FEAT.plan2.openLoose()) : null,
      idle && idle.rows.length ? cell(idle.soon.length ? 'warn' : '', idle.soon.length || idle.rows.length, idle.soon.length ? 'stopping soon' : 'services idle', `unused ${idle.hours} h are stopped`, idle.rows.map(r => `${r.name} · idle ${fmtDur(r.idle)}`).join('\n'), jump('running')) : null,
      crashed.length ? cell('hot', crashed.length, 'crashed', crashed.map(c => c.name.split('__')[1] || c.name).join(', '), crashed.map(c => `${c.name} exited ${c.exitCode} ${ago(c.endedAt)} ago`).join('\n')) : null,
    ].filter(Boolean);
    return h('div', { class: 'hm-now' }, cells);
  }

  function meter(label, w, kind, L, what) {
    if (!w) return null;
    const note = feat('limitNote', w, kind, L)[0]; const reset = w.resetsAt ? inStr(w.resetsAt) : w.reset ? 'reset' : '';
    const when = w.resetsAt ? ' · resets ' + resetStr(w.resetsAt) : w.reset ? ' · reset at ' + whenStr(w.resetAt) + ' · ' + RESET_NOTE : '';
    return h('div', { class: 'hm-met ' + limCls(w) + (note?.early ? ' early' : ''), title: what + when + (note ? '\n' + note.text + '\n' + note.title : '') },
      h('span', { class: 'hm-mt' }, h('span', { class: 'hm-ml' }, label), h('b', { class: 'hm-mp' }, (w.pct ?? '–') + '%'), h('span', { class: 'hm-mr' }, note?.early ? note.short : reset)),
      h('i', { class: 'hm-bar' }, h('b', { style: `width:${Math.min(100, w.pct || 0)}%` }), ...feat('limitBar', w, kind, L)));
  }
  const meterCount = L => [L.session, L.weekly, L.extra?.enabled].filter(Boolean).length + (L.scoped || []).length;
  function loginMeters(L) {
    const x = L.extra;
    return [meter('5h', L.session, 'session', L, '5-hour session'), meter('Week', L.weekly, 'week', L, '7-day window, all models'), ...(L.scoped || []).map(w => meter(w.name, w, 'week', L, `7-day window, ${w.name} only`)),
      x?.enabled ? h('div', { class: 'hm-met', title: `extra usage: ${usd(x.used || 0)} of ${usd(x.limit)}` }, h('span', { class: 'hm-mt' }, h('span', { class: 'hm-ml' }, 'Extra'), h('b', { class: 'hm-mp' }, `${usd(x.used || 0)}`), h('span', { class: 'hm-mr' }, `of ${usd(x.limit)}`)), h('i', { class: 'hm-bar' }, h('b', { style: `width:${Math.min(100, x.pct || 0)}%` }))) : null].filter(Boolean);
  }
  function login(a, L, cols) {
    const badge = h('span', { class: 'badge tag acc ' + a, title: (L.plan || '') + (L.tier ? ' · ' + L.tier : '') + (L.fetchedAt ? ' · fetched ' + ago(L.fetchedAt) + ' ago' : '') + (L.error ? ' · last fetch failed: ' + L.error : '') }, acct(a), L.plan ? ' · ' + L.plan : '');
    if (L.error && !L.session) return h('div', { class: 'hm-lg' }, badge, h('span', { class: 'hm-err' }, L.error));
    const all = [L.session, L.weekly, ...(L.scoped || [])].map(limCls); const cls = all.includes('hot') ? 'hot' : all.includes('warn') ? 'warn' : '';
    return h('div', { class: 'hm-lg ' + cls + (L.stale ? ' stale' : ''), title: L.stale && L.fetchedAt ? `as of ${whenStr(L.fetchedAt)}` + (L.error ? ' · ' + L.error : ' · not refreshed since') : null },
      badge, h('div', { class: 'hm-mets', style: `--cols:${cols}` }, ...loginMeters(L), L.session ? null : h('span', { class: 'hm-err' }, 'no 5h session window')));
  }
  function bars(u) {
    const totals = dayTotals(u).slice(-7); const max = Math.max(1, ...totals); const days = u.days.slice(-7); const last = days.length - 1;
    return h('div', { class: 'hm-days' }, days.map((d, i) => {
      const at = new Date(d + 'T12:00'); const per = acctIds().map(a => [a, u[a]?.series.slice(-7)[i] || 0]).filter(x => x[1] > 0);
      return h('div', { class: 'hm-day' + (i === last ? ' on' : ''), title: `${at.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })} · ${usd(totals[i])}` + per.map(([a, v]) => `\n${acctL(a)} ${usd(v)}`).join('') },
        h('span', { class: 'hm-col', style: `height:${Math.max(per.length ? 4 : 0, totals[i] / max * 100)}%` }, per.map(([a, v]) => h('i', { class: 'hm-seg ' + accCls(a), style: `flex:${v}` }))),
        h('span', { class: 'hm-dl' }, at.toLocaleDateString([], { weekday: 'narrow' })));
    }));
  }
  function spend(u) {
    const totals = dayTotals(u); const today = totals.at(-1); const usual = usualDay(u);
    return h('div', { class: 'hm-spend' },
      h('div', { class: 'hm-sh', title: 'What these tokens would cost at API list price. On a subscription nothing is billed per token; this measures how much work the sessions did.' },
        h('b', { class: 'hm-sv' }, usd(today)), h('span', { class: 'hm-ns' }, 'today', usual ? ` · usual ${usd(usual)}` : '')),
      bars(u),
      h('div', { class: 'hm-sf', title: `yesterday ${usd(totals.at(-2))}` }, h('span', null, '7 days'), h('b', null, usd(u.total.week)), h('span', { class: 'sp' }), ...acctIds().filter(a => u[a]).map(a => h('span', { class: 'hm-lk ' + accCls(a), title: `${acct(a)} ${usd(u[a].week)} this week` }, h('i'), usd(u[a].week)))));
  }
  function homeClaude() {
    const LM = S.claude?.limits || {}; const u = S.claude?.usage; const accts = acctIds().filter(a => LM[a]); if (!accts.length && !u) return null;
    const cols = Math.max(2, ...accts.map(a => meterCount(LM[a])));
    return h('div', { class: 'hm-cl' },
      accts.length ? h('div', { class: 'hm-lims' }, accts.map(a => login(a, LM[a], cols))) : null,
      u ? spend(u) : null);
  }
  return { homeNow, homeClaude };
})();
