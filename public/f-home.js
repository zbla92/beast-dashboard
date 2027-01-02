'use strict';
FEAT.home = (() => {
  const accCls = a => a === 'personal' || a === 'company' ? a : 'other';
  const dayTotals = u => u.days.map((_, i) => acctIds().reduce((n, a) => n + (u[a]?.series[i] || 0), 0));
  const usualDay = u => { const past = dayTotals(u).slice(0, -1).slice(-7).filter(v => v > 1); return past.length ? past.reduce((a, b) => a + b, 0) / past.length : null; };
  const jump = id => () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  function cell(k, cls, label, v, sub, title, onclick, bar) {
    return h(onclick ? 'button' : 'div', { class: 'hm-nw ' + cls, 'data-k': k, type: onclick ? 'button' : null, title, onclick },
      h('span', { class: 'hm-nk' }, label), h('b', { class: 'hm-nv' }, v), h('span', { class: 'hm-ns' }, sub), bar != null ? h('i', { class: 'hm-bar' }, h('b', { style: `width:${Math.min(100, bar)}%` })) : null);
  }
  const chats = () => S.runtime.sessions.filter(x => !isSpecRun(x) && x.claude);
  function openWaiting() { const x = S.runtime.sessions.find(c => needsYou(c.claude)); if (x) openTerm(x.name); }
  function stoppingSoon(now) {
    const hours = S.settings?.idleStopHours; const idle = S.runtime.idle || {}; if (!hours) return null;
    const limit = hours * 3600e3; const keep = S.settings.idleKeep || []; const groups = new Map();
    for (const [key, at] of Object.entries(idle)) {
      const [kind, id] = key.split(':'); const x = kind === 'pid' ? S.runtime.external.find(e => String(e.pid) === id) : S.runtime.containers.find(c => c.id === id);
      const group = x?.group || key; const ms = now - Math.max(at, x?.startedAt || 0);
      if (ms > limit * .75 && !keep.includes(group)) groups.set(group, { name: (kind === 'pid' ? x?.label : x?.group) || key, idle: Math.max(ms, groups.get(group)?.idle || 0) });
    }
    const rows = [...groups.values()].sort((a, b) => b.idle - a.idle);
    return rows.length ? { rows, hours } : null;
  }
  const NOW = { el: null, cpu: null, sig: '' };
  function chatLines() {
    const { signalOf, rollupOf } = SHARED_CHAT;
    const list = chats().map(x => ({ x, sig: signalOf(x.claude), kind: Object.entries(rollupOf([x.claude])).find(([, n]) => n)?.[0] }));
    const of = kind => list.filter(c => c.kind === kind);
    const names = cs => cs.map(c => sessTitle(c.x)).join(', ');
    const line = (cs, sig, word, detail = names(cs)) => ({ n: cs.length, name: cs[0].x.name, sig, word, detail });
    const you = of('you'), fresh = of('fresh'), open = of('open');
    const [head, ...more] = [['working', 'working'], ['quiet', 'quiet'], ['background', 'in background']]
      .map(([id, word]) => ({ word, cs: of('machine').filter(c => c.sig.id === id) })).filter(p => p.cs.length);
    return [
      you.length ? line(you, signalOf({ status: { key: 'permission' } }), you.length === 1 ? 'needs you' : 'need you') : null,
      fresh.length ? line(fresh, signalOf({ status: { key: 'done' } }), 'new') : null,
      head ? line(head.cs, head.cs[0].sig, head.word, more.length ? more.map(p => `${p.cs.length} ${p.word}`).join(' · ') : names(head.cs)) : null,
      open.length ? line(open, open[0].sig, 'unanswered') : null,
    ].filter(Boolean);
  }
  function chatsNow(s) {
    const lines = chatLines(); const sig = JSON.stringify(lines.map(l => [l.n, l.name, l.sig.shape, l.sig.fill, l.word, l.detail]));
    NOW.el ||= h('div', { class: 'hm-chats', 'data-k': 'chats-now' });
    NOW.cpu ||= h('div', { class: 'hm-ccpu' });
    if (sig !== NOW.sig) {
      NOW.sig = sig;
      NOW.el.replaceChildren(h('span', { class: 'hm-nk' }, 'Chats now'),
        ...(lines.length ? lines.map(l => h('button', { class: 'hm-cq', type: 'button', title: l.detail, onclick: () => openTerm(l.name) },
          h('i', { class: 'hm-cg', style: `--st:var(--st-${l.sig.tone});color:var(--st)`, 'aria-hidden': 'true' }, FEAT.signal?.glyph(l.sig)),
          h('b', null, l.n), h('span', null, l.word), h('em', null, l.detail))) : [h('div', { class: 'hm-cq' }, 'All quiet')]),
        NOW.cpu);
    }
    NOW.cpu.textContent = NOW.cpu.title = s.cpuBy?.chats.length ? SHARED_CHAT.cpuLine(s.cpuBy) : '';
    return NOW.el;
  }
  function homeNow(s) {
    const now = Date.now(); const sess = chats();
    const working = sess.filter(x => statusKey(x.claude) === 'working'); const need = needCount();
    const agents = sess.flatMap(x => (x.claude.bgTasks || []).filter(t => t.status === 'running').map(t => `${t.description || t.type} · ${sessTitle(x)}`));
    const u = S.claude?.usage; const today = u ? dayTotals(u).at(-1) : null; const usual = u ? usualDay(u) : null;
    const soon = stoppingSoon(now); const wip = FEAT.wip?.total(); const closing = FEAT.plan2?.closing();
    const cells = [
      need ? cell('chats', 'warn', 'Chats working', working.length, `${need} need${need === 1 ? 's' : ''} you`, 'open the first chat that waits for you', openWaiting)
        : cell('chats', working.length ? 'live' : '', 'Chats working', working.length, `${sess.length} open`, working.map(x => sessTitle(x)).join('\n') || 'no chat is working'),
      agents.length ? cell('agents', 'live', 'Agents running', agents.length, 'in the background', agents.join('\n')) : null,
      today != null ? cell('spent', usual && today > usual ? 'warn' : '', 'Spent today', usd(today), usual ? `usual ${usd(usual)}` : 'at API prices', `Spent today ${usd(today)} (API-equivalent)` + (usual ? ` · a usual day is ${usd(usual)}, the average of the last days you used Claude` : ''), null, usual ? today / usual * 100 : null) : null,
      wip ? cell('wip', '', wip.files ? 'Uncommitted' : 'Unpushed', wip.files || wip.ahead, plural(wip.repos, 'repo') + (wip.files && wip.ahead ? ` · ↑${wip.ahead} unpushed` : ''), 'every repo with pending changes or unpushed commits, open in Code', () => FEAT.code.open({ overview: true })) : null,
      closing ? cell('plans', 'warn', closing.n === 1 ? 'Plan to close' : 'Plans to close', closing.n, closing.finished ? `${closing.finished} finished` : 'left behind', 'Finished plans waiting to be archived and plans nobody works on', () => FEAT.plan2.openAll(null, true)) : null,
      soon ? cell('soon', 'warn', 'Stopping soon', soon.rows.length, `unused for ${soon.hours} h`, soon.rows.map(r => `${r.name} · idle ${fmtDur(r.idle)}`).join('\n'), jump('running')) : null,
    ].filter(Boolean);
    return [h('div', { class: 'hm-now' }, cells), chatsNow(s)];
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
  function login(g, LM, cols) {
    const a = shownLogin(g), L = LM[a];
    const tag = h('span', { class: 'badge tag acc ' + a, title: (L.plan || '') + (L.tier ? ' · ' + L.tier : '') + (L.fetchedAt ? ' · fetched ' + ago(L.fetchedAt) + ' ago' : '') + (L.error ? ' · last fetch failed: ' + L.error : '') }, g[1] ? acct(g[0]) : acctName(a), L.plan ? ' · ' + L.plan : '');
    const badge = g[1] ? h('div', { class: 'hm-who' }, tag, toolSwitch(g)) : tag;
    if (L.error && !L.session) return h('div', { class: 'hm-lg' }, badge, h('span', { class: 'hm-err' }, L.error));
    const all = [L.session, L.weekly, ...(L.scoped || [])].map(limCls); const cls = all.includes('hot') ? 'hot' : all.includes('warn') ? 'warn' : '';
    return h('div', { class: 'hm-lg ' + cls + (L.stale ? ' stale' : ''), title: L.stale && L.fetchedAt ? `as of ${whenStr(Math.max(L.fetchedAt, L.session?.observedAt || 0, L.weekly?.observedAt || 0))}` + (L.error ? ' · ' + L.error : ' · not refreshed since') : null },
      badge, h('div', { class: 'hm-mets', style: `--cols:${cols}` }, ...loginMeters(L), L.session ? null : h('span', { class: 'hm-err' }, 'no 5h session window')));
  }
  const SP = { el: null, sig: '', shown: '', range: localStorage.getItem('bd.home.range') === 'day' ? 'day' : 'week', hist: null, histAt: 0, loading: false, hov: null };
  const RANGES = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']];
  const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const daysBack = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return isoDay(d); };
  const dateL = (d, o) => new Date(d + 'T12:00').toLocaleDateString([], o);
  const hh = i => String(i).padStart(2, '0');
  const sum = xs => xs.reduce((a, b) => a + b, 0);
  const ranges = u => RANGES.filter(([k]) => k === 'day' || k === 'week' || (u.since && u.since <= daysBack(k === 'month' ? 7 : 31)));
  const nice = v => { const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(s => m <= s) * p; };
  function curve(xs, ys) {
    const n = xs.length; const f = v => v.toFixed(1); if (n < 2) return n ? `M${f(xs[0])},${f(ys[0])}` : '';
    const s = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i]));
    const m = xs.map((_, i) => i === 0 ? s[0] : i === n - 1 ? s[n - 2] : s[i - 1] * s[i] <= 0 ? 0 : 2 / (1 / s[i - 1] + 1 / s[i]));
    return `M${f(xs[0])},${f(ys[0])}` + xs.slice(1).map((x, k) => { const dx = (x - xs[k]) / 3; return `C${f(xs[k] + dx)},${f(ys[k] + m[k] * dx)} ${f(x - dx)},${f(ys[k + 1] - m[k + 1] * dx)} ${f(x)},${f(ys[k + 1])}`; }).join('');
  }
  function points(u, range) {
    const ids = acctIds().filter(a => u[a]);
    if (range === 'day') {
      const now = new Date().getHours();
      return { ids, n: 24, label: 'today', ticks: [0, 6, 12, 18].map(i => [i, hh(i) + ':00']), tip: i => `${hh(i)}:00 – ${hh(i + 1)}:00`,
        pts: Array.from({ length: now + 1 }, (_, i) => ids.map(a => u[a].hours?.[24 + i] || 0)), ghost: Array.from({ length: 24 }, (_, i) => sum(ids.map(a => u[a].hours?.[i] || 0))) };
    }
    if (range === 'week') {
      const days = u.days.slice(-7);
      return { ids, n: 7, label: '7 days', perDay: 7, ticks: days.map((d, i) => [i, dateL(d, { weekday: 'short' })]), tip: i => dateL(days[i], { weekday: 'long', day: 'numeric', month: 'short' }),
        pts: days.map((_, i) => ids.map(a => u[a].series.slice(-7)[i] || 0)) };
    }
    const H = SP.hist; const all = H.days; const val = (a, i) => H.series[a]?.[i] || 0;
    if (range === 'month') {
      const from = Math.max(0, all.length - 30); const days = all.slice(from);
      return { ids, n: days.length, label: `${days.length} days`, perDay: days.length, ticks: days.map((d, i) => [i, dateL(d, { day: 'numeric', month: 'short' })]).filter(([i]) => (days.length - 1 - i) % 7 === 0), tip: i => dateL(days[i], { weekday: 'long', day: 'numeric', month: 'short' }),
        pts: days.map((_, i) => ids.map(a => val(a, from + i))) };
    }
    const nw = Math.ceil(all.length / 7); const weeks = Array.from({ length: nw }, (_, k) => { const end = all.length - (nw - 1 - k) * 7; return [Math.max(0, end - 7), end]; });
    const ym = w => all[w[1] - 1].slice(0, 7);
    return { ids, n: weeks.length, label: all.length > 360 ? '12 months' : 'since ' + dateL(all[0], { day: 'numeric', month: 'short' }), perDay: all.length,
      ticks: weeks.map((w, i) => [i, dateL(all[w[1] - 1], { month: 'short' })]).filter(([i]) => i > 0 && ym(weeks[i]) !== ym(weeks[i - 1])),
      tip: i => `${dateL(all[weeks[i][0]], { day: 'numeric', month: 'short' })} – ${dateL(all[weeks[i][1] - 1], { day: 'numeric', month: 'short' })}`,
      pts: weeks.map(([s, e]) => ids.map(a => sum(Array.from({ length: e - s }, (_, k) => val(a, s + k))))) };
  }
  function plot(D) {
    const tot = D.pts.map(sum); const max = nice(Math.max(.01, ...tot, ...(D.ghost || [])));
    const X = i => D.n > 1 ? i / (D.n - 1) * 1000 : 500; const Y = v => 100 - v / max * 94;
    const xs = D.pts.map((_, i) => X(i)); const live = D.ids.map((a, k) => D.pts.some(p => p[k] > 0));
    const layers = D.ids.map((a, k) => ({ a, k, ys: D.pts.map(p => Y(p[k])) })).filter(l => live[l.k]);
    const lines = [...(layers.length > 1 ? [{ cls: 'sum', ys: tot.map(Y) }] : []), ...layers.map(l => ({ cls: accCls(l.a), ys: l.ys }))];
    const svg = `<svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><defs>${layers.map(l => `<linearGradient id="hmg-${l.k}" class="${accCls(l.a)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s0"/><stop offset="1" class="s1"/></linearGradient>`).join('')}</defs>`
      + (D.ghost ? `<path class="hm-ghost" d="${curve(D.ghost.map((_, i) => X(i)), D.ghost.map(Y))}"/>` : '')
      + layers.map(l => `<path class="hm-area" fill="url(#hmg-${l.k})" d="${curve(xs, l.ys)}L${xs.at(-1).toFixed(1)},100L${xs[0].toFixed(1)},100Z"/>`).join('')
      + lines.map(l => `<path class="hm-ln ${l.cls}" d="${curve(xs, l.ys)}"/>`).join('') + '</svg>';
    const last = D.pts.length - 1;
    const cross = h('i', { class: 'hm-x' }); const dots = h('span', { class: 'hm-dots' }); const tip = h('div', { class: 'hm-tip' });
    const box = h('div', { class: 'hm-plot', html: svg },
      ...[max, max / 2].map(v => h('span', { class: 'hm-gl', style: `top:${Y(v)}%` }, h('em', null, usd(v)))),
      lines.length && last >= 0 ? h('i', { class: 'hm-end ' + lines[0].cls, style: `left:${X(last) / 10}%;top:${Y(tot[last])}%` }) : null,
      cross, dots, tip);
    let hideAt = 0;
    const show = i => {
      const p = D.pts[i]; const g = D.ghost?.[i]; clearTimeout(hideAt); box.classList.add('hov'); SP.hov = i;
      cross.style.left = dots.style.left = tip.style.left = X(i) / 10 + '%'; tip.classList.toggle('flip', X(i) > 560);
      dots.replaceChildren(...(p ? lines.map(l => h('i', { class: l.cls, style: `top:${l.ys[i]}%` })) : []));
      tip.replaceChildren(h('span', { class: 'hm-tt' }, D.tip(i)), h('b', { class: 'hm-tv' }, p ? usd(sum(p)) : '–'),
        ...(p && layers.length > 1 ? layers.filter(l => p[l.k] > 0).sort((x, y) => p[y.k] - p[x.k]).map(l => h('span', { class: 'hm-tr ' + accCls(l.a) }, h('i'), h('b', null, usd(p[l.k])), acctL(l.a))) : []),
        ...(g != null ? [h('span', { class: 'hm-tr ghost' }, h('i'), h('b', null, usd(g)), 'yesterday')] : []));
    };
    const at = e => { const r = box.getBoundingClientRect(); return Math.min(D.n - 1, Math.max(0, Math.round((e.clientX - r.left) / r.width * (D.n - 1)))); };
    box.addEventListener('pointermove', e => show(at(e)));
    box.addEventListener('pointerdown', e => show(at(e)));
    box.addEventListener('pointerleave', e => { hideAt = setTimeout(() => { box.classList.remove('hov'); SP.hov = null; }, e.pointerType === 'touch' ? 2200 : 0); });
    if (SP.hov != null && SP.hov < D.n) show(SP.hov);
    const ax = h('div', { class: 'hm-ax' }, D.ticks.map(([i, t]) => h('span', { class: (i === 0 ? 'first' : i === D.n - 1 ? 'last' : '') + (i === last && D.n > 1 ? ' on' : ''), style: `left:${X(i) / 10}%` }, t)));
    return [box, ax];
  }
  function loadHistory() {
    SP.loading = true;
    api('usage/history').then(j => { SP.hist = j; }).catch(() => {}).finally(() => { SP.loading = false; SP.histAt = Date.now(); renderStats(); });
  }
  function pick(k) {
    SP.range = k; SP.hov = null; if (k === 'day' || k === 'week') localStorage.setItem('bd.home.range', k);
    renderStats();
  }
  function spend(u) {
    if (!SP.el) SP.el = h('div', { class: 'hm-spend' });
    const avail = ranges(u); if (!avail.some(([k]) => k === SP.range)) SP.range = 'week';
    const old = SP.range === 'month' || SP.range === 'year';
    if (old && !SP.loading && Date.now() - SP.histAt > 300e3) loadHistory();
    const D = old && !SP.hist ? null : points(u, SP.range);
    SP.el.classList.toggle('busy', SP.loading || !D);
    const sig = JSON.stringify([SP.range, avail.length, D && [D.ids, D.pts, D.ghost]]);
    if (!D || sig === SP.sig) return SP.el; SP.sig = sig;
    const total = sum(D.pts.map(sum)); const usual = SP.range === 'day' ? usualDay(u) : null;
    const per = D.ids.map((a, k) => [a, sum(D.pts.map(p => p[k]))]).filter(x => x[1] > 0);
    const enter = SP.shown !== SP.range; SP.shown = SP.range;
    SP.el.replaceChildren(
      h('div', { class: 'hm-sh', title: 'What these tokens would cost at API list price. On a subscription nothing is billed per token; this measures how much work the sessions did.' },
        h('b', { class: 'hm-sv' + (usual && total > usual ? ' warn' : '') }, usd(total)),
        h('span', { class: 'hm-nt' }, h('span', { class: 'hm-nl' }, D.label), h('span', { class: 'hm-ns' }, usual ? `usual ${usd(usual)}` : D.perDay ? `${usd(total / D.perDay)} a day` : '')),
        h('span', { class: 'sp' }),
        h('div', { class: 'seg hm-rng' }, avail.map(([k, l]) => h('button', { class: 'segb' + (k === SP.range ? ' on' : ''), type: 'button', onclick: () => pick(k) }, l)))),
      h('div', { class: 'hm-chart' + (enter ? ' enter' : ''), onanimationend: e => e.currentTarget.classList.remove('enter') }, plot(D)),
      h('div', { class: 'hm-sf' }, ...(per.length > 1 ? per.map(([a, v]) => h('span', { class: 'hm-lk ' + accCls(a), title: `${acct(a)} ${usd(v)}` }, h('i'), acctL(a), h('b', null, usd(v)))) : []),
        h('span', { class: 'sp' }), FEAT.subagents ? h('button', { class: 'hm-mdl', type: 'button', title: 'Cost by model and subagent', onclick: () => FEAT.subagents.models() }, 'Models', ico('chevronRight', 12)) : null));
    return SP.el;
  }
  function homeClaude() {
    const LM = S.claude?.limits || {}; const u = S.claude?.usage; const accts = acctIds().filter(a => LM[a]); if (!accts.length && !u) return null;
    const groups = loginGroups(accts); const cols = Math.max(2, ...accts.map(a => meterCount(LM[a])));
    return h('div', { class: 'hm-cl' },
      accts.length ? h('div', { class: 'hm-lims' + (groups.length === 1 ? ' one' : '') }, groups.map(g => login(g, LM, cols))) : null,
      u ? spend(u) : null);
  }
  return { homeNow, homeClaude, curve };
})();
