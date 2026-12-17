'use strict';
FEAT.analytics = (() => {
  const STALE = 300e3, RETRY = 15e3, DAYS = 28;
  const A = { data: null, at: 0, loading: false, open: localStorage.getItem('bd.analytics') === 'open', pick: null, detail: null, sig: '' };
  const SUFFIX = { per100: '/100', per1000: '/1000' };
  const TOP = { K1: v => plural(v, 'task'), K2: v => `${v} reworked`, K3: v => plural(v, 'interrupt'), K4: v => plural(v, 'block'), K5: v => plural(v, 'compact'), K6: v => `${fmtTok(v)} cold`, K7: usd, K8: v => `${v} h` };
  const dayL = d => new Date(d + 'T12:00').toLocaleDateString([], { day: 'numeric', month: 'short' });

  function fmt(k, v) {
    const s = v.toFixed(k.decimals);
    return k.unit === 'usd' ? '$' + s : k.unit === 'pct' ? s + '%' : s;
  }
  function change(k) {
    if (k.value == null || k.prev == null || (k.unit === 'usd' && !k.prev)) return null;
    const d = k.unit === 'usd' ? Math.round((k.value - k.prev) / k.prev * 100) : +(k.value - k.prev).toFixed(k.decimals);
    return (d > 0 ? '+' : '') + d + (k.unit === 'usd' ? '%' : '');
  }
  function spark(series) {
    const v = series.filter(n => n != null); if (v.length < 2) return null;
    const lo = Math.min(...v), span = Math.max(...v) - lo || 1;
    const d = series.map((n, i) => n == null ? '' : `${series[i - 1] == null ? 'M' : 'L'}${(2 + i * 76 / (series.length - 1)).toFixed(1)},${(22 - (n - lo) / span * 20).toFixed(1)}`).join('');
    return h('span', { class: 'an-spark', html: `<svg viewBox="0 0 80 24" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>` });
  }
  function bars(k, daily) {
    const max = Math.max(0, ...daily.map(d => d.value ?? 0)) || 1;
    const rects = daily.map((d, i) => d.value == null ? '' : `<rect x="${i * 10}" y="${(58 - d.value / max * 56).toFixed(1)}" width="8" height="${Math.max(1, d.value / max * 56).toFixed(1)}"><title>${dayL(d.day)} · ${fmt(k, d.value)}</title></rect>`).join('');
    return [h('div', { class: 'an-chart', html: `<svg viewBox="0 0 ${daily.length * 10 - 2} 60" preserveAspectRatio="none" aria-hidden="true">${rects}</svg>` }),
      h('div', { class: 'an-ax' }, h('span', null, dayL(daily[0].day)), h('span', null, dayL(daily.at(-1).day)))];
  }

  async function openConversation(r, btn) {
    const live = S.runtime.sessions.find(x => x.claude?.sessionId === r.id);
    if (live) return openTerm(live.name);
    btn.disabled = true;
    try {
      const { items } = await api(`history?account=${encodeURIComponent(r.account || '')}&limit=300`);
      const it = items.find(x => x.id === r.id);
      if (!it) throw new Error('This conversation is no longer in the history');
      openTranscriptFile({ sessionId: it.id, cwd: it.cwd, account: it.account, file: it.file, title: it.title || r.label, mtime: it.lastAt });
    } catch (e) { toast(e.message, 'err'); }
    btn.disabled = false;
  }
  function row(k, r) {
    const sub = r.kind === 'stall' ? whenStr(+r.id.split('@')[1]) : r.kind === 'plan' ? r.id : null;
    const btn = r.kind === 'session' ? h('button', { class: 'btn sm ghost', type: 'button', title: 'open the conversation', onclick: () => openConversation(r, btn) }, ico('ext', 13), 'Open conversation') : null;
    return h('div', { class: 'an-row' },
      h('span', { class: 'an-rl', title: r.id }, r.label),
      sub ? h('span', { class: 'an-rs dim' }, sub) : null,
      r.account ? h('span', { class: 'badge tag acc ' + r.account }, acct(r.account)) : null,
      h('b', { class: 'an-rv' }, TOP[k.id](r.value)),
      btn);
  }
  function detail(k) {
    const d = A.detail;
    const split = Object.entries(k.byAccount).filter(([, v]) => v != null);
    const body = !d ? h('div', { class: 'an-note dim' }, 'loading…')
      : d.error ? h('div', { class: 'an-note dim' }, d.error)
      : !d.ready || !d.daily.length ? h('div', { class: 'an-note dim' }, 'collecting data')
      : [bars(k, d.daily),
        split.length ? h('div', { class: 'an-split' }, split.map(([a, v]) => h('span', { class: 'an-lk' }, h('span', { class: 'badge tag acc ' + a }, acct(a)), h('b', null, fmt(k, v))))) : null,
        d.top.length ? h('div', { class: 'an-top' }, d.top.map(r => row(k, r))) : h('div', { class: 'an-note dim' }, 'nothing to show for the last ' + DAYS + ' days')];
    return h('div', { class: 'an-detail' },
      h('div', { class: 'an-dh' }, h('b', null, k.label), h('span', { class: 'dim' }, `last ${DAYS} days`), spark(k.series), h('span', { class: 'sp' }),
        h('button', { class: 'btn sm ghost icon', type: 'button', 'aria-label': 'Close', onclick: () => pick(k.id) }, ico('x', 15))),
      body);
  }
  function tile(k) {
    const nodata = k.status === 'nodata';
    const delta = nodata ? null : change(k);
    return h('button', { class: `an-tile ${k.status}${A.pick === k.id ? ' on' : ''}`, type: 'button', 'data-k': k.id, onclick: () => pick(k.id) },
      h('span', { class: 'an-k' }, k.label),
      nodata ? h('span', { class: 'an-v dim' }, 'collecting data')
        : h('span', { class: 'an-v' }, h('b', null, fmt(k, k.value)), SUFFIX[k.unit] ? h('small', null, SUFFIX[k.unit]) : null, delta ? h('span', { class: 'an-d', title: 'against the 7 days before' }, delta) : null),
      nodata ? null : spark(k.series));
  }
  function alarm(a) {
    return h('div', { class: 'an-alarm ' + a.level }, ico('alert', 13), h('span', { class: 'an-at' }, a.text), a.since ? h('span', { class: 'dim' }, ago(a.since)) : null);
  }

  const upText = () => `7 days · updated ${ago(A.data.generatedAt)} ago`;
  function toggle() {
    A.open = !A.open;
    localStorage.setItem('bd.analytics', A.open ? 'open' : 'closed');
    paint();
  }
  function head(d) {
    const caret = h('span', { class: 'caret' }, ico(A.open ? 'chevronDown' : 'chevronRight', 12));
    if (!d.ready) return h('div', { class: 'an-head' }, h('b', { class: 'an-t' }, 'AI health'), h('span', { class: 'dim' }, `collecting data${d.progress ? ` · ${d.progress.done} of ${d.progress.total} files` : ''}`));
    const worst = d.alarms.some(a => a.level === 'bad') ? 'bad' : 'watch';
    return h('button', { class: 'an-head', type: 'button', 'aria-expanded': A.open, onclick: toggle }, caret, h('b', { class: 'an-t' }, 'AI health'),
      A.open ? null : h('span', { class: 'an-dots' }, d.kpis.map(k => h('i', { class: 'an-dot ' + k.status, title: `${k.label}: ${k.status === 'nodata' ? 'collecting data' : k.status}` }))),
      h('span', { class: 'sp' }),
      A.open ? h('span', { class: 'an-up dim' }, upText()) : d.alarms.length ? h('span', { class: 'an-count ' + worst }, plural(d.alarms.length, 'alarm')) : null);
  }

  function paint() {
    const el = $('#analytics-sec'); if (!el) return;
    const d = A.data;
    if (!d) { if (A.sig) { A.sig = ''; el.replaceChildren(); } return; }
    const sig = JSON.stringify([A.open, A.pick, d, A.detail]);
    if (sig !== A.sig) {
      A.sig = sig;
      const k = d.ready && A.open ? d.kpis.find(x => x.id === A.pick) : null;
      el.replaceChildren(h('div', { class: 'an' + (A.open && d.ready ? ' open' : '') }, head(d),
        A.open && d.ready ? [d.alarms.length ? h('div', { class: 'an-alarms' }, d.alarms.map(alarm)) : null, h('div', { class: 'an-grid' }, d.kpis.map(tile)), k ? detail(k) : null] : null));
    }
    const up = el.querySelector('.an-up'); if (up) up.textContent = upText();
  }

  function loadDetail(id) {
    api(`analytics/kpi/${id}?days=${DAYS}`)
      .then(j => { if (A.pick === id) { A.detail = j; paint(); } })
      .catch(e => { if (A.pick === id) { A.detail = { error: e.message }; paint(); } });
  }
  function pick(id) {
    A.pick = A.pick === id ? null : id;
    A.detail = null;
    paint();
    if (A.pick) loadDetail(id);
  }
  function load() {
    if (A.loading || Date.now() - A.at < (A.data?.ready === false ? RETRY : STALE)) return;
    A.loading = true; A.at = Date.now();
    api('analytics').then(j => { A.data = j; if (A.pick) loadDetail(A.pick); }).catch(() => {}).finally(() => { A.loading = false; paint(); });
  }
  function onState() {
    if (!homeShown()) return;
    load();
    paint();
  }
  return { onState };
})();
