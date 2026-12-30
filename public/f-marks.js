'use strict';
// F: a rail of ticks left of the chat, one for each of your messages: hover reads it, a click goes to it. Registers FEAT.marks { conversation }.
FEAT.marks = (() => {
  const STEP = 7, STEP_MIN = 3, SIDE = 20, HIT = 30, MARGIN = 56, GAP = 12, PAGE = 60, REACH = 4, HOLD_MS = 500;
  const FILES = [[/\.(png|jpe?g|gif|webp|heic|svg)$/i, 'Picture'], [/\.(mov|mp4|webm|m4v)$/i, 'Video']];
  const attached = path => (FILES.find(([re]) => re.test(path)) || [, 'File'])[1];
  const brief = text => trim1(FEAT.problems.bodyOf(text).replace(/📎\s*(\S+)/g, (_, path) => attached(path) + ' · ').replace(/\s+/g, ' ').trim().replace(/ ·$/, ''), 240);

  function merge(marks, shown) {
    if (!shown.length) return marks;
    const at = marks.findIndex(m => m.id === shown[0].id);
    return [...(at >= 0 ? marks.slice(0, at) : marks.filter(m => m.ts < shown[0].ts)), ...shown];
  }
  const fit = (count, height) => {
    const step = Math.max(STEP_MIN, Math.min(STEP, Math.floor(height / count)));
    return { step, max: Math.max(0, Math.floor(height / step)) };
  };
  function lit(tops, from, to) {
    return tops.map((top, i) => top < to && (tops[i + 1] ?? Infinity) > from);
  }

  const rows = conv => [...conv.querySelectorAll(':scope > .cpast > .turn.user, :scope > .turn.user')].filter(el => el._turn?.role === 'user');
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function attach(name, conv, box) {
    const scroller = conv.parentElement;
    let marks = [], list = [], key = '', step = STEP, raf = 0, at = -1, asked = null, jumping = 0;
    const ticks = h('div', { class: 'marks-t' }), when = h('div', { class: 'marks-w' }), words = h('div', { class: 'marks-x' });
    const card = h('div', { class: 'marks-c hidden' }, when, words);
    const rail = h('div', { class: 'marks hidden', style: 'position:absolute', role: 'slider', tabindex: '0', 'aria-label': 'Your messages', 'aria-orientation': 'vertical', 'aria-valuemin': '1' }, ticks, card);
    const insetOf = () => parseFloat(getComputedStyle(scroller).getPropertyValue('--chat-inset')) || 0;

    async function ask(oldest) {
      asked = oldest;
      try { marks = (await api(`prompt-marks/${encodeURIComponent(name)}`)).marks; schedule(); } catch { asked = null; }
    }

    function point(i) {
      at = i < 0 ? -1 : Math.min(list.length - 1, i);
      [...ticks.children].forEach((el, k) => {
        const near = at < 0 ? 0 : Math.max(0, 1 - Math.abs(k - at) / REACH);
        el.style.setProperty('--near', near.toFixed(2));
        el.classList.toggle('on', k === at);
      });
      const m = list[at];
      card.classList.toggle('hidden', !m);
      if (!m) return;
      when.textContent = m.ts ? new Date(m.ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      words.textContent = brief(m.text) || 'your message';
      rail.setAttribute('aria-valuenow', at + 1); rail.setAttribute('aria-valuetext', words.textContent);
      const top = rail.offsetTop, y = (at + .5) * step, half = card.offsetHeight / 2, foot = scroller._foot || 0;
      card.style.top = Math.max(insetOf() + 8 + half - top, Math.min(scroller.offsetTop + scroller.clientHeight - foot - 8 - half - top, y)) + 'px';
    }

    function update() {
      raf = 0;
      if (!scroller.isConnected) { st.stop(); return; }
      const view = scroller.getBoundingClientRect(); if (!view.height) return;
      const shown = rows(conv), inset = insetOf(), foot = scroller._foot || 0;
      const oldest = shown[0]?._turn.id || '';
      if (asked !== oldest && !marks.some(m => m.id === oldest)) ask(oldest);
      const all = merge(marks, shown.map(el => el._turn)), room = view.height - inset - foot - MARGIN * 2;
      const side = conv.getBoundingClientRect().left - view.left, size = fit(all.length || 1, room);
      const hide = all.length < 2 || side < SIDE || size.max < 2;
      rail.classList.toggle('hidden', hide);
      if (hide) return;
      list = all.slice(-size.max); step = size.step;
      const now = [list.length, step, list[0].id, list.at(-1).id].join();
      if (now !== key) {
        key = now;
        ticks.replaceChildren(...list.map(() => h('i')));
        rail.style.height = list.length * step + 'px';
        rail.setAttribute('aria-valuemax', list.length);
        if (at >= 0) point(at);
      }
      rail.style.width = Math.min(HIT, side) + 'px';
      rail.style.top = scroller.offsetTop + inset + MARGIN + Math.round(Math.max(0, (room - list.length * step) / 2)) + 'px';
      const on = lit(shown.map(el => el.getBoundingClientRect().top), view.top + inset + GAP * 2, view.bottom - foot);
      const skip = list.length - shown.length;
      [...ticks.children].forEach((el, i) => el.classList.toggle('lit', !!on[i - skip]));
      if (at < 0) { const first = on.indexOf(true); rail.setAttribute('aria-valuenow', Math.max(1, first + skip + 1)); }
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(update); };

    function settleOn(el, turn) {
      const until = Date.now() + HOLD_MS;
      const place = () => {
        if (jumping !== turn || !el.isConnected) return;
        const off = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - insetOf() - GAP;
        if (Math.abs(off) >= 1) scroller.scrollTop += off;
        if (Date.now() < until) requestAnimationFrame(place);
        else if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 4) scroller._follow = true;
      };
      place();
      if (!calm()) el.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' });
    }

    async function go(m) {
      if (!m) return;
      const turn = ++jumping, followed = scroller._follow, find = () => rows(conv).find(el => el._turn.id === m.id), here = () => jumping === turn && box._marks === st && scroller.isConnected;
      Object.assign(scroller, { _follow: false, _away: false, _from: null });
      let el = find();
      if (!el) rail.classList.add('busy');
      while (!el && here() && box._past?.more) {
        const past = box._past;
        if (past.loading) { await new Promise(r => setTimeout(r, 60)); el = find(); continue; }
        if (rows(conv)[0]?._turn.ts < m.ts) break;
        await FEAT.past.load(box, PAGE);
        if (past.retryAt > Date.now()) break;
        el = find();
      }
      if (jumping === turn) rail.classList.remove('busy');
      if (!here()) return;
      el ||= rows(conv).find(x => m.ts && x._turn.ts >= m.ts && rows(conv)[0]._turn.ts <= m.ts);
      if (el) settleOn(el, turn);
      else { scroller._follow = followed; toast('Could not load that message', 'err'); }
    }

    const indexAt = e => Math.max(0, Math.min(list.length - 1, Math.floor((e.clientY - rail.getBoundingClientRect().top) / step)));
    const halt = () => { jumping++; rail.classList.remove('busy'); };
    rail.addEventListener('pointermove', e => point(indexAt(e)));
    rail.addEventListener('pointerleave', () => point(-1));
    rail.addEventListener('blur', () => point(-1));
    rail.addEventListener('click', e => go(list[indexAt(e)]));
    rail.addEventListener('wheel', e => { halt(); if (e.deltaY < 0) Object.assign(scroller, { _follow: false, _away: false }); scroller.scrollTop += e.deltaY; }, { passive: true });
    rail.addEventListener('keydown', e => {
      const from = at >= 0 ? at : +rail.getAttribute('aria-valuenow') - 1;
      const to = { ArrowUp: from - 1, ArrowDown: from + 1, Home: 0, End: list.length - 1 }[e.key];
      if (to != null) { e.preventDefault(); point(Math.max(0, to)); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(list[from]); }
      else if (e.key === 'Escape' && at >= 0) { e.stopPropagation(); point(-1); }
    });

    const ro = new ResizeObserver(schedule);
    const st = { conv, schedule, stop() { halt(); cancelAnimationFrame(raf); ro.disconnect(); scroller.removeEventListener('scroll', schedule); for (const ev of ['wheel', 'touchstart', 'pointerdown']) scroller.removeEventListener(ev, halt); rail.remove(); if (box._marks === st) box._marks = null; } };
    scroller.before(rail);
    scroller.addEventListener('scroll', schedule, { passive: true });
    for (const ev of ['wheel', 'touchstart', 'pointerdown']) scroller.addEventListener(ev, halt, { passive: true });
    ro.observe(conv); ro.observe(scroller);
    return st;
  }

  return {
    merge, fit, lit, brief,
    conversation(name, conv, box) {
      const st = box._marks;
      if (st && st.conv === conv) { st.schedule(); return; }
      if (st) st.stop();
      queueMicrotask(() => { if (conv.parentElement?.parentElement === box) box._marks = attach(name, conv, box); });
    },
  };
})();
