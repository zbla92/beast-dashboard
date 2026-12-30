'use strict';
FEAT.gestures = (() => {
  const EDGE = 24, SLOP = 10, SWITCH = 60, FOLLOW = 36, HOLD_MS = 500, BACK_MS = 220, KEYS_DOWN = 40;
  const HOLD_ON = '.gs-msg.user, .gs-msg > .ttext', HOLD_OFF = 'pre, .mcode, a, button, input, textarea, select, summary, .mpath, .gs-pick';
  const on = IS_PHONE && TOUCH, NARROW = window.matchMedia('(max-width: 900px)');
  const ui = { stop: null, row: null, pick: null };

  const inEdge = x => x < EDGE;
  const axisOf = (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy)) < SLOP ? '' : Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
  const neighbour = (names, name, dx) => { const i = names.indexOf(name); return i < 0 || !dx ? null : names[i + (dx < 0 ? 1 : -1)] || null; };
  const switches = dx => Math.abs(dx) >= SWITCH;
  const follow = (dx, free) => Math.max(-FOLLOW, Math.min(FOLLOW, dx * (free ? .4 : .15)));
  const rowOffset = (from, dx, width) => Math.max(-width, Math.min(0, from + dx));
  const hidesKeys = (dx, dy) => dy >= KEYS_DOWN && dy > Math.abs(dx);
  const staysOpen = (offset, width) => -offset > width / 2;

  const haptic = () => { try { window.webkit?.messageHandlers?.haptic?.postMessage(null); } catch {} };
  const place = (el, x, spring) => { el.classList.toggle('gs-back', spring); el.style.transform = x ? `translateX(${x}px)` : ''; };

  const chats = () => FEAT.railflat.sections(termSessions()).filter(s => s.kind === 'claude').flatMap(s => s.items.map(it => it.name));
  const title = () => $('#term-bar > .msess');
  const titleSwipe = () => ({
    move(dx) {
      const free = !!neighbour(chats(), TERM.active, dx), el = title();
      place(el, follow(dx, free), false);
      el.classList.toggle('gs-go', free && switches(dx));
    },
    end(dx, landed) {
      const to = landed && switches(dx) ? neighbour(chats(), TERM.active, dx) : null;
      if (to) { openTerm(to); haptic(); place(title(), dx < 0 ? FOLLOW : -FOLLOW, false); title().getBoundingClientRect(); }
      title().classList.remove('gs-go');
      place(title(), 0, true);
    },
  });

  const rowOf = name => [...document.querySelectorAll('#term-list .titem')].find(el => el.dataset.session === name);
  const buttons = el => {
    const found = el.querySelector(':scope > .gs-acts');
    if (found) return found;
    const acts = h('div', { class: 'gs-acts', role: 'group', 'aria-label': 'Session actions', onclick: ev => ev.stopPropagation() }, el._acts(el).map(it =>
      h('button', { type: 'button', 'aria-label': it.label, onclick: ev => { ev.stopPropagation(); shut(false); it.onclick(); } }, ico(it.icon, 18), h('span', null, it.short || it.label))));
    el.classList.add('gs-row');
    el.append(acts);
    return acts;
  };
  const clear = el => { el.classList.remove('gs-row', 'gs-back'); el.querySelector(':scope > .gs-acts')?.remove(); };
  function shut(spring) {
    const el = ui.row && rowOf(ui.row.name);
    ui.row = null;
    if (!el) return;
    place(el, 0, spring);
    if (spring) setTimeout(() => { if (!el.style.transform) clear(el); }, BACK_MS); else clear(el);
  }
  const rowSwipe = name => {
    const from = ui.row ? ui.row.offset : 0;
    return {
      still() { if (from) shut(true); },
      move(dx) {
        const el = rowOf(name);
        if (!el || (!ui.row && dx > 0)) return;
        ui.row = { name, offset: rowOffset(from, dx, buttons(el).offsetWidth) };
        place(el, ui.row.offset, false);
      },
      end(dx, landed) {
        const el = ui.row && rowOf(name);
        if (!el) return;
        const width = buttons(el).offsetWidth;
        if (!(landed ? staysOpen(ui.row.offset, width) : from)) { shut(true); return; }
        ui.row.offset = -width;
        place(el, -width, true);
        if (!from) haptic();
      },
    };
  };

  const turnOf = (name, el) => el.isConnected ? el : [...document.querySelectorAll('[data-chat] .gs-msg')].find(t => t.dataset.h === el.dataset.h && t.closest('[data-chat]').dataset.chat === name);
  const unpick = () => { ui.pick?.classList.remove('gs-pick'); ui.pick = null; };
  const pick = (name, el, block) => {
    const turn = turnOf(name, el);
    if (!turn) { toast('This message has changed, hold it again', 'err'); return; }
    unpick();
    ui.pick = turn;
    turn.classList.add('gs-pick');
    getSelection().selectAllChildren(turn.querySelectorAll(':scope > .ttext')[block] || turn.lastElementChild);
  };
  const messageMenu = (name, at, target) => {
    const el = target.closest('.gs-msg'), text = FEAT.specAsk.messageText(el._turn);
    const block = Math.max(0, [...el.querySelectorAll(':scope > .ttext')].indexOf(target.closest('.ttext')));
    openMenu({ type: 'contextmenu', clientX: at.clientX, clientY: at.clientY }, [
      { label: 'Copy', icon: 'copy', onclick: async () => { if (await FEAT.preview.copyText(text)) toast('copied'); else toast('copy failed', 'err'); } },
      ...feat('messageMenu', name, el, text),
      { label: 'Select text', icon: 'fileText', onclick: () => pick(name, el, block) },
    ]);
  };

  function track(ev, swipe, hold) {
    const el = ev.target, at = ev.touches[0], g = { axis: '', dx: 0, held: false };
    const timer = hold && setTimeout(() => { g.held = true; hold(at, el); }, HOLD_MS);
    const move = e => {
      const t = e.touches[0];
      g.dx = t.clientX - at.clientX;
      if (!g.axis) { g.axis = axisOf(g.dx, t.clientY - at.clientY); if (g.axis) clearTimeout(timer); }
      if (g.axis === 'y') cancel();
      else if (g.axis && swipe) { if (e.cancelable) e.preventDefault(); swipe.move?.(g.dx); }
    };
    const finish = landed => {
      clearTimeout(timer);
      el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', cancel);
      ui.stop = null;
      if (g.axis === 'x') swipe?.end?.(g.dx, landed); else swipe?.still?.();
    };
    const end = e => { if (e.cancelable && (g.held || swipe?.eat || (swipe && g.axis === 'x'))) e.preventDefault(); finish(true); };
    const cancel = () => finish(false);
    el.addEventListener('touchmove', move, { passive: !swipe }); el.addEventListener('touchend', end); el.addEventListener('touchcancel', cancel);
    ui.stop = cancel;
  }

  function dragKeys(ev) {
    const el = ev.target, at = ev.touches[0];
    const move = e => {
      const t = e.touches[0];
      if (hidesKeys(t.clientX - at.clientX, t.clientY - at.clientY)) { document.activeElement.blur(); done(); }
    };
    const done = () => { el.removeEventListener('touchmove', move); el.removeEventListener('touchend', done); el.removeEventListener('touchcancel', done); };
    el.addEventListener('touchmove', move, { passive: true }); el.addEventListener('touchend', done); el.addEventListener('touchcancel', done);
  }

  function start(ev) {
    ui.stop?.();
    const el = ev.target;
    if (UI.menuOpen) { if (!el.closest('#menu') && !UI.menuAnchor?.contains(el)) closeMenu(); return; }
    if (ev.touches.length > 1 || el.closest('.gs-acts') || !NARROW.matches || document.body.classList.contains('recording')) return;
    if (FEAT.native?.inApp && el.closest('.cscroll') && document.activeElement.matches('textarea')) dragKeys(ev);
    if (ui.pick && el.closest('.cscroll') && !ui.pick.contains(el)) unpick();
    const row = el.closest('#term-list .titem'), edge = inEdge(ev.touches[0].clientX);
    if (ui.row) {
      if (!edge && row?.dataset.session === ui.row.name) { track(ev, { ...rowSwipe(ui.row.name), eat: true }); return; }
      shut(true);
      if (el.closest('#term-list')) track(ev, { eat: true });
      return;
    }
    const link = el.closest('a.mlink');
    if (link) { track(ev, null, at => FEAT.preview.linkMenu(link, at)); return; }
    const picture = el.closest('.cpic, .timg');
    if (picture) { track(ev, null, at => FEAT.pictures.tileMenu(picture, at)); return; }
    if (edge) return;
    if (row) track(ev, rowSwipe(row.dataset.session));
    else if (el.closest('#term-bar > .msess')) track(ev, titleSwipe());
    else if (el.closest(HOLD_ON) && !el.closest(HOLD_OFF)) { const name = el.closest('[data-chat]').dataset.chat; track(ev, null, (at, target) => messageMenu(name, at, target)); }
  }
  if (on) document.addEventListener('touchstart', start, { passive: true });

  return {
    inEdge, axisOf, neighbour, switches, follow, rowOffset, hidesKeys, staysOpen, haptic,
    termRows() {
      const el = ui.row && rowOf(ui.row.name);
      if (!el) { ui.row = null; return; }
      buttons(el);
      place(el, ui.row.offset, false);
    },
    conversation(name, conv) {
      if (!on) return;
      for (const el of conv.children) if (el._turn && el.matches('.turn.user:not(.shell), .turn.assistant') && !el.classList.contains('gs-msg') && FEAT.specAsk.messageText(el._turn)) el.classList.add('gs-msg');
    },
  };
})();
