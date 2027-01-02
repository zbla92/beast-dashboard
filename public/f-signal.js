'use strict';
FEAT.signal = (() => {
  const { HOLD_MS, signalOf, holdSignal, rollupOf, signalTitle, loadText, spanText } = SHARED_CHAT;
  const OFFLINE_MS = 2000, STALE_MS = 700, SOON_MS = 1000, LATER_MS = 15000;
  const SHAPES = {
    bang: '<rect x="1" y="1" width="12" height="12" rx="3" fill="currentColor"/><path d="M7 3.6v4.2" stroke="#1d1006" stroke-width="1.9" stroke-linecap="round"/><circle cx="7" cy="10.2" r="1.1" fill="#1d1006"/>',
    tri: '<path d="M7 1.4 13.2 12.4H.8z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M5.3 6.9l3.4 3.4M8.7 6.9l-3.4 3.4" stroke="#1d0605" stroke-width="1.4" stroke-linecap="round"/>',
    triOpen: '<path d="M7 2 12.6 12H1.4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
    bars: '<rect x="2.4" y="1.6" width="3.4" height="10.8" rx="1.2" fill="currentColor"/><rect x="8.2" y="1.6" width="3.4" height="10.8" rx="1.2" fill="currentColor"/>',
    ask: '<path d="M3.2 1h7.6A2.2 2.2 0 0 1 13 3.2v5A2.2 2.2 0 0 1 10.8 10.4H6.4L3 13.4v-3A2.2 2.2 0 0 1 1 8.2v-5A2.2 2.2 0 0 1 3.2 1z" fill="currentColor"/><path d="M5.4 4.4a1.7 1.7 0 1 1 2.4 1.5c-.5.3-.8.6-.8 1.1" fill="none" stroke="#1d1406" stroke-width="1.4" stroke-linecap="round"/><circle cx="7" cy="8.6" r=".8" fill="#1d1406"/>',
    askOpen: '<path d="M3.4 1.6h7.2a1.8 1.8 0 0 1 1.8 1.8v4.6a1.8 1.8 0 0 1-1.8 1.8H6.2l-2.6 2.4V9.8h-.2A1.8 1.8 0 0 1 1.6 8V3.4a1.8 1.8 0 0 1 1.8-1.8z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
    check: '<path d="M1.8 7.6 5.4 11 12.2 3.2" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
    dash: '<circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="2.2 3.04"/>',
    ring: '<circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="7" r="2.1" fill="currentColor"/>',
  };

  const held = new Map();
  const off = { on: false, at: 0, timer: 0 };
  let holdTimer = 0, tickTimer = 0;

  function repaint() {
    if (!S.runtime) return;
    renderRail();
    if (TERM.open) renderTermPanel();
  }

  function of(name, cl) {
    const next = signalOf(cl), was = held.get(name), now = Date.now(), at = was?.at || now;
    const sig = holdSignal(was && { sig: was.sig, at }, next, now);
    held.set(name, { sig, at: sig === next ? 0 : at });
    if (sig !== next && !holdTimer) holdTimer = setTimeout(() => { holdTimer = 0; repaint(); }, at + HOLD_MS - now);
    return sig;
  }

  const clock = () => off.on ? off.at : Date.now();
  const key = (name, cl) => { const s = of(name, cl); return [s.id, s.long, s.fill, s.since, s.dim]; };
  const css = sig => ['sig-' + sig.id, sig.tag && 'sig-tag', sig.bold && 'sig-bold', !sig.fill && 'sig-read', sig.dim && 'sig-dim'].filter(Boolean).join(' ');

  const shape = name => h('span', { class: 'sgl g-' + name, 'aria-hidden': 'true', html: `<svg viewBox="0 0 14 14">${SHAPES[name]}</svg>` });
  const dots = () => h('span', { class: 'rwk', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
  const glyph = sig => sig.shape === 'dots' ? dots() : sig.shape === 'none' ? null : shape(sig.fill ? sig.shape : sig.shape + 'Open');
  const time = (since, fmt) => since ? h('span', { class: 'sgt' + (fmt === 'going' ? '' : ' ago'), 'data-since': since, 'data-fmt': fmt }) : null;
  const word = (sig, text) => text ? h('span', { class: 'sgw' }, text) : null;

  function mark(sig) {
    if (sig.id === 'rest') return sig.since ? h('span', { class: 'mk' }, time(sig.since, 'row')) : null;
    return h('span', { class: 'mk rst' }, glyph(sig), word(sig, sig.word), sig.going && !['you', 'background'].includes(sig.id) ? time(sig.since, 'going') : null);
  }

  function chip(load, narrow) {
    if (!load?.chip) return null;
    return h('span', { class: 'sgc' + (load.hot ? ' hot' : '') }, narrow ? null : h('i', null, 'CPU '), loadText(load, true));
  }

  const resets = cl => { const at = cl?.limitText?.match(/\bresets?\s+(?:at\s+)?([^.(·]+)/i); return at ? `resets ${at[1].trim()}` : ''; };
  const handled = name => api('claude-handled', { session: name }).catch(e => toast(e.message, 'err'));
  const title = (name, cl, load) => signalTitle(of(name, cl), clock(), load);

  function pill(name, cl) {
    const sig = of(name, cl);
    if (sig.id === 'rest') return sig.since ? h('span', { class: 'sgp quiet' }, time(sig.since, 'ago')) : null;
    const phone = isPhone(), show = ev => { ev.stopPropagation(); FEAT.glance.tap(name, el); };
    const el = h('span', { class: 'sgp ' + css(sig), role: 'button', tabindex: phone ? null : '0', 'aria-label': title(name, cl), onclick: show, onkeydown: ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); show(ev); } } },
      glyph(sig), word(sig, sig.long), sig.id === 'limit' ? h('span', { class: 'sgt' }, resets(cl)) : time(sig.since, sig.going ? 'going' : 'ago'));
    if (!cl.status?.open || phone) return el;
    return h('span', { class: 'sgpw' }, el, h('button', { type: 'button', class: 'sgx', title: 'No reply needed', 'aria-label': 'No reply needed', onclick: () => handled(name) }, ico('x', 12)));
  }

  function rollup(claudes) {
    const { you, fresh } = rollupOf(claudes), busy = claudes.filter(c => signalOf(c).id === 'working').length;
    const part = (n, id, mark, what) => n ? h('span', { class: 'sig-' + id, 'aria-label': `${n} ${what}` }, mark(), n) : null;
    const parts = [part(you, 'you', () => shape('bang'), you === 1 ? 'needs you' : 'need you'), part(fresh, 'done', () => shape('check'), 'done'), part(busy, 'working', dots, 'working')].filter(Boolean);
    return parts.length ? h('span', { class: 'sgr' }, parts) : null;
  }

  function tick() {
    clearTimeout(tickTimer);
    const now = clock(), all = document.querySelectorAll('.sgt[data-since]');
    let soon = false;
    for (const el of all) {
      const ms = now - el.dataset.since, fmt = el.dataset.fmt;
      const text = fmt === 'going' ? spanText(Math.max(0, ms)) : rowAge(Date.now() - ms) + (fmt === 'ago' ? ' ago' : '');
      if (el.textContent !== text) el.textContent = text;
      soon ||= ms < 60000;
    }
    if (all.length && !document.hidden && !off.on) tickTimer = setTimeout(tick, soon ? SOON_MS : LATER_MS);
  }

  function setOffline(on) {
    clearTimeout(off.timer); off.timer = 0;
    if (!on) off.at = 0;
    if (off.on === on) return;
    off.on = on;
    document.body.classList.toggle('sg-off', on);
    repaint(); tick();
  }
  function lost(ms) {
    off.at ||= LIVE.lastMsg;
    if (!off.on && !off.timer) off.timer = setTimeout(() => { off.timer = 0; if (off.at) setOffline(true); }, ms);
  }
  const bar = () => off.on ? Object.assign(h('div', { class: 'sgoff', role: 'status' }, `Offline · showing ${hm(off.at)}`), { _key: 'offline' }) : null;

  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(tickTimer); else tick(); });

  return {
    of, key, css, glyph, shape, mark, chip, word, time, title, pill, rollup, handled, tick, clock, bar,
    offline: () => off.on,
    stale(on) { if (!on) return; off.at = LIVE.lastMsg; lost(STALE_MS); },
    liveDown() { lost(OFFLINE_MS); },
    reconnect() { lost(OFFLINE_MS); },
    onState() { if (LIVE.connected && LIVE.base) setOffline(false); },
  };
})();
