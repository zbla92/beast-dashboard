'use strict';
// Pace: will a plan window last until it resets? Worked out from what the limits fetch already brings (the % and the
// reset time), so no extra request to Anthropic. The window started at resetsAt − its length; the % was read at the
// account's fetchedAt; pace = % ÷ time since the start. Hours without work lower the pace, so the outlook gets better
// overnight. Every bar in use gets a tick where an even pace would be by now (fill past the tick = spending faster than that);
// the faint part of the bar ends where this pace gets by the reset. A line says the same: "~80% at reset", or when the window
// runs out and, for the 7-day windows, how much to keep under per day.
FEAT.pace = (() => {
  const { pace: calc, PACE_LEN: LEN } = SHARED_CHAT;
  // "35h"-style, like the reset countdown next to it: 40m, 5h 20m, 1d 11h
  const dur = ms => { const m = Math.round(Math.max(0, ms) / 60000); if (m < 60) return Math.max(1, m) + 'm'; if (m < 1440) return Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : ''); return Math.floor(m / 1440) + 'd ' + Math.floor(m % 1440 / 60) + 'h'; };
  const pc = v => Math.round(v) + '%';

  const kindLen = kind => LEN[kind === 'session' ? 'session' : 'week'];
  const of = (w, kind, L, now = Date.now()) => calc(w, kindLen(kind), L && L.fetchedAt, now);

  function limitBar(w, kind, L) {
    const p = of(w, kind, L); if (!p || !w.pct) return null;   // nothing used: the tick would only be noise
    const tick = h('i', { class: 'pace-tick', style: `left:${(p.tick * 100).toFixed(1)}%`, title: `${pc(p.tick * 100)} of the window has gone by: an even pace would be here` });
    if (p.atReset == null) return tick;
    return [h('i', { class: 'pace-reach' + (p.emptyAt ? ' early' : ''), style: `width:${Math.min(100, p.atReset).toFixed(1)}%` }), tick];
  }
  function limitNote(w, kind, L) {
    const p = of(w, kind, L); if (!p || p.atReset == null) return null;
    const session = kind === 'session'; const label = session ? '5h' : 'Week';
    const head = `${w.pct}% in ${dur(p.gone)}` + (session ? '' : ` · ${pc(p.perDay)} a day so far`);
    if (!p.emptyAt) return { text: `${label}: ~${pc(p.atReset)} at reset`, title: `${head} · at that pace about ${pc(p.atReset)} by the reset` };
    if (p.emptyAt <= Date.now()) return { text: `${label}: out any minute`, short: 'out soon', early: true, title: `${head} · at that pace it runs out any minute` };
    return { text: `${label}: out ${whenStr(p.emptyAt)} · ${dur(p.early)} early`, short: `out ${session ? whenStr(p.emptyAt) : new Date(p.emptyAt).toLocaleDateString([], { weekday: 'short' })}`, early: true, title: `${head} · at that pace it runs out ${whenStr(p.emptyAt)}, ${dur(p.early)} before the reset` + (session ? '' : ` · to last: at most ${pc(p.budget)} a day`) };
  }
  function limitPace(w, kind, L) {
    const o = limitNote(w, kind, L); if (!o) return null;
    return h('div', { class: 'ru-pace' + (o.early ? ' early' : ''), title: o.title }, o.text);
  }
  return { calc, dur, limitBar, limitPace, limitNote };
})();
