'use strict';
FEAT.glance = (() => {
  const { GLANCE_OPEN_MS, GLANCE_WARM_MS, GLANCE_CLOSE_MS, GLANCE_POLL_MS, glanceOf } = SHARED_CHAT;
  const KEEP_MS = 10000, GAP = 8, SWIPE = 60;
  const POLLED = ['working', 'quiet', 'you', 'background'];
  const ROW = '#rail-list .rrow[data-session]', PILL = '#term-bar .sgp[role]';
  const ui = { name: null, anchor: null, sheet: false, chat: false, id: '', shutAt: 0, open: 0, shut: 0, poll: 0, want: null, muted: null, focused: false, ask: null, off: false, back: null };
  const answers = new Map();

  const card = h('div', { class: 'glance', id: 'glance', role: 'tooltip' });
  const inside = h('div', { class: 'glance-in' });
  const buttons = h('div', { class: 'glance-btns' });
  const sheetEl = h('div', { class: 'glance-sheet', role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }, h('div', { class: 'glance-grab' }), inside, buttons);
  const scrim = h('div', { class: 'glance-scrim', onclick: () => closeSheet() });
  document.body.append(card, scrim, sheetEl);

  const session = name => S.runtime?.sessions.find(s => s.name === name);
  const fresh = name => { const got = answers.get(name); return got && Date.now() - got.at < KEEP_MS ? got : null; };
  const busy = () => UI.menuOpen || modalOpen() || PAL.open || ui.sheet;

  function rowsOf(s) {
    const sig = FEAT.signal, got = answers.get(ui.name);
    const { rows } = glanceOf(s.claude, s.load, sig.offline() ? null : got?.data, sig.clock());
    if (sig.offline()) return [...rows, { label: '', text: `Offline · as of ${hm(sig.clock())}`, kind: 'plain' }];
    if (ui.id !== 'working' || got) return rows;
    const turn = rows.find(r => r.label === 'Turn');
    return [{ label: 'Now', text: turn ? `Working for ${turn.text}` : 'Working', kind: 'big' }, { label: 'Before', kind: 'wait' }, ...rows];
  }

  function fill(box, s) {
    const sig = SHARED_CHAT.signalOf(s.claude), F = FEAT.signal, n = instNum(s, s.name);
    const head = h('div', { class: 'glance-h ' + F.css(sig) }, h('b', null, sessTitle(s), n ? h('span', { class: 'grp' }, ' #' + n) : null),
      h('span', { class: 'mk' }, F.glyph(sig), F.word(sig, sig.long), sig.going ? F.time(sig.since, 'going') : null));
    const old = box.firstElementChild, same = old?._look === (head._look = head.outerHTML);
    const rows = rowsOf(s).map(r => h('div', { class: 'glance-r' }, h('u', null, r.label), r.kind === 'wait' ? h('span', null, h('i', { class: 'glance-sk' }), h('i', { class: 'glance-sk' })) : h('span', { class: r.kind }, r.text)));
    box.replaceChildren(same ? old : head, ...rows);
    F.tick();
  }

  function place() {
    const at = ui.anchor.getBoundingClientRect(), pill = ui.anchor.matches(PILL);
    const left = pill ? at.left : $('#rail').getBoundingClientRect().right + GAP;
    const top = pill ? at.bottom + GAP : at.top;
    card.style.left = Math.max(GAP, Math.min(left, innerWidth - GAP - card.offsetWidth)) + 'px';
    card.style.top = Math.max(GAP, Math.min(top, innerHeight - GAP - card.offsetHeight)) + 'px';
  }

  function paint() {
    const s = session(ui.name);
    if (!s?.claude) return false;
    ui.id = SHARED_CHAT.signalOf(s.claude).id;
    fill(ui.sheet ? inside : card, s);
    if (!ui.sheet) { place(); return true; }
    const open = s.claude.status?.open;
    buttons.replaceChildren(...[
      open ? h('button', { type: 'button', onclick: () => { FEAT.signal.handled(ui.name); closeSheet(); } }, 'No reply needed') : null,
      ui.chat ? h('button', { type: 'button', class: 'primary', onclick: () => { const name = ui.name; closeSheet(); openTerm(name); } }, 'Open chat') : null,
    ].filter(Boolean));
    sheetEl.setAttribute('aria-label', sessTitle(s));
    return true;
  }

  function still() { clearTimeout(ui.open); clearTimeout(ui.shut); ui.shut = 0; ui.want = null; }

  function stop() { clearTimeout(ui.poll); ui.ask?.abort(); ui.ask = null; }

  async function ask() {
    stop();
    ui.off = FEAT.signal.offline();
    if (ui.off) { paint(); return; }
    if (document.hidden) return;
    const name = ui.name, ctl = ui.ask = new AbortController();
    let data = null, missing = false;
    try {
      const r = await fetch('/api/glance/' + encodeURIComponent(name), { signal: ctl.signal });
      missing = r.status === 404;
      if (r.ok) data = await r.json();
    } catch {}
    if (ui.ask !== ctl) return;
    ui.ask = null;
    answers.set(name, { at: Date.now(), data });
    paint();
    if (!missing) again();
  }

  function again() { clearTimeout(ui.poll); if (POLLED.includes(ui.id)) ui.poll = setTimeout(ask, GLANCE_POLL_MS); }

  function start(name) {
    ui.name = name;
    if (!fresh(name)) answers.delete(name);
    if (!paint()) return false;
    if (fresh(name)) { stop(); again(); } else ask();
    return true;
  }

  function open(name, anchor) {
    if (!session(name)?.claude) return;
    still();
    if (ui.name === name && ui.anchor === anchor) return;
    const warm = !!ui.name || Date.now() - ui.shutAt < GLANCE_WARM_MS;
    ui.anchor?.removeAttribute('aria-describedby');
    ui.anchor = anchor;
    start(name);
    anchor.setAttribute('aria-describedby', 'glance');
    card.classList.toggle('now', warm);
    card.classList.add('on');
  }

  function close(hard) {
    still();
    if (!ui.name || ui.sheet) return;
    stop();
    ui.anchor.removeAttribute('aria-describedby');
    card.classList.toggle('now', !!hard);
    card.classList.remove('on');
    Object.assign(ui, { name: null, anchor: null, focused: false, shutAt: hard ? 0 : Date.now() });
  }

  const pressed = on => { for (const el of document.querySelectorAll('#term-list .sgb')) el.classList.toggle('on', on && el.parentElement.dataset.session === ui.name); };

  function sheet(name, chat = true) {
    if (ui.sheet || !session(name)?.claude) return;
    close(true);
    ui.sheet = true; ui.chat = chat; ui.back = document.activeElement;
    start(name);
    pressed(true);
    pushLayer('glance');
    sheetEl.style.transform = '';
    scrim.classList.add('on'); sheetEl.classList.add('on');
    sheetEl.focus({ preventScroll: true });
  }

  function closeSheet(pop = true) {
    if (!ui.sheet) return;
    stop();
    pressed(false);
    Object.assign(ui, { sheet: false, name: null, shutAt: 0 });
    scrim.classList.remove('on'); sheetEl.classList.remove('on');
    if (ui.back?.matches('button')) ui.back.focus({ preventScroll: true });
    if (pop) popLayer();
  }

  const tap = (name, anchor) => isPhone() ? sheet(name, false) : open(name, anchor);

  function over(ev) {
    if (ev.pointerType !== 'mouse' || PHONE_MQ.matches) return;
    const hit = ev.target.closest?.(`${ROW}, ${PILL}`) || null;
    if (hit !== ui.muted) ui.muted = null;
    if (!hit) {
      clearTimeout(ui.open); ui.want = null;
      if (ui.name && !ui.sheet && !ui.focused && !ui.shut) ui.shut = setTimeout(() => close(), GLANCE_CLOSE_MS);
      return;
    }
    if (ev.buttons || busy() || ui.muted) return;
    if (ui.shut) { clearTimeout(ui.shut); ui.shut = 0; }
    if (hit === ui.anchor || hit === ui.want) return;
    clearTimeout(ui.open);
    const pill = hit.matches(PILL), name = pill ? TERM.active : hit.dataset.session;
    if (ui.name || pill || Date.now() - ui.shutAt < GLANCE_WARM_MS) { ui.focused = false; open(name, hit); return; }
    ui.want = hit;
    ui.open = setTimeout(() => { if (hit.isConnected && !busy()) open(name, hit); }, GLANCE_OPEN_MS);
  }

  function hide(ev) {
    if (ui.sheet) return;
    ui.muted = ev?.target.closest?.(ROW) || null;
    close(true);
  }

  document.addEventListener('pointerover', over);
  document.addEventListener('pointermove', over, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { if (!ui.focused) close(); });
  for (const type of ['pointerdown', 'contextmenu', 'dragstart']) document.addEventListener(type, hide, true);
  document.addEventListener('scroll', ev => { if (ev.target.id !== 'rail-list') return; if (ui.focused && ui.anchor) place(); else close(true); }, true);
  addEventListener('resize', () => close(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else if (ui.name) ask(); });
  document.addEventListener('focusin', ev => {
    const hit = ev.target.closest?.(`${ROW}, ${PILL}`);
    if (!hit || !hit.matches(':focus-visible') || PHONE_MQ.matches || busy()) return;
    open(hit.matches(PILL) ? TERM.active : hit.dataset.session, hit);
    ui.focused = true;
  });
  document.addEventListener('focusout', ev => { if (ui.focused && ev.target === ui.anchor) close(true); });
  document.addEventListener('click', ev => { if (ev.detail === 0 && ev.target.closest?.(ROW)) close(true); });
  addEventListener('keydown', ev => {
    if (ev.key !== 'Escape' || !ui.name || PAL.open) return;
    ev.stopPropagation(); ev.preventDefault();
    if (ui.sheet) { closeSheet(); return; }
    ui.muted = ui.anchor; close(true);
  }, true);

  let drag = null;
  sheetEl.addEventListener('pointerdown', ev => { drag = { y: ev.clientY, by: 0 }; });
  addEventListener('pointermove', ev => {
    if (!drag || !ui.sheet) return;
    drag.by = Math.max(0, ev.clientY - drag.y);
    sheetEl.style.transform = drag.by > 8 ? `translateY(${drag.by}px)` : '';
  });
  const drop = () => {
    if (!drag) return;
    const far = drag.by > SWIPE;
    drag = null;
    sheetEl.style.transform = '';
    if (far) closeSheet();
  };
  addEventListener('pointerup', drop);
  addEventListener('pointercancel', drop);

  return {
    open, sheet, tap, closeSheet,
    close: () => close(true),
    sheetOpen: () => ui.sheet,
    onState() {
      if (!ui.name) return;
      if (!ui.sheet && busy()) { close(true); return; }
      if (!ui.sheet && !ui.anchor.isConnected) {
        const was = ui.anchor;
        ui.anchor = was.matches('.sgp') && TERM.open && TERM.active === ui.name ? $(PILL) : null;
        if (!ui.anchor) { ui.anchor = was; close(true); return; }
      }
      const id = ui.id;
      if (!paint()) { if (ui.sheet) closeSheet(); else close(true); return; }
      if (ui.sheet) pressed(true);
      if ((id !== ui.id || ui.off) && !ui.ask && !FEAT.signal.offline()) ask();
    },
  };
})();
