'use strict';
// F: a chat opens where you start reading: at your last message, at what came since you read it, or where you left it. Registers FEAT.openat { arrive, arrived, place }.
FEAT.openat = (() => {
  const GAP = 12, HOLD_MS = 4000, REST_MS = 150, END = 4;
  const places = new Map();

  const scrollerOf = box => box.querySelector(':scope > .cscroll');
  const insetOf = sc => parseFloat(getComputedStyle(sc).getPropertyValue('--chat-inset')) || 0;
  const rows = sc => [...sc.querySelectorAll(':scope > .conv > .cpast > *, :scope > .conv > *')].filter(el => el._turn && el.getClientRects().length);
  const find = (sc, id) => rows(sc).find(el => el._turn.id === id);
  const offsetOf = (sc, el) => el.getBoundingClientRect().top - sc.getBoundingClientRect().top;
  const left = sc => sc.scrollHeight - sc.scrollTop - sc.clientHeight;

  function note(box) {
    const sc = scrollerOf(box);
    if (!sc || !sc.clientHeight || sc._open || box._arriving || document.hidden) return;
    if (following(sc)) { places.set(box.dataset.chat, { seen: SHARED_CHAT.lastAnswer(box._past.t.turns) }); return; }
    const inset = insetOf(sc), el = rows(sc).find(x => offsetOf(sc, x) + x.offsetHeight > inset);
    if (el) places.set(box.dataset.chat, { id: el._turn.id, off: offsetOf(sc, el) });
  }

  function align(sc) {
    const at = sc._open;
    if (!at || Date.now() > at.until) return;
    const el = !sc._follow && find(sc, at.id);
    if (!el) { sc._open = null; return; }
    sc.scrollTop += offsetOf(sc, el) - (at.off ?? insetOf(sc) + GAP);
    if (left(sc) <= END) Object.assign(sc, { _open: null, _follow: true });
  }

  function watch(box, sc) {
    if (!box._openHands) {
      box._openHands = () => { const now = scrollerOf(box); if (now) now._open = null; box._arriving = false; };
      for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) box.addEventListener(ev, box._openHands, { capture: true, passive: true });
    }
    if (sc._openWatch) return;
    let rest = 0;
    sc._openWatch = new ResizeObserver(() => { if (!sc.clientHeight) sc._gone = true; align(sc); });
    sc._openWatch.observe(sc);
    sc._openWatch.observe(sc.querySelector(':scope > .conv'));
    sc.addEventListener('scroll', () => { clearTimeout(rest); rest = setTimeout(() => { if (sc.isConnected) note(box); }, REST_MS); }, { passive: true });
  }

  function arrive(box, opening) {
    const sc = scrollerOf(box);
    if (!opening && !sc?._gone) return false;
    if (sc) sc._gone = false;
    return box._arriving = true;
  }

  const arrived = box => { box._arriving = false; note(box); };

  function place(box, name, turns, busy) {
    const sc = scrollerOf(box);
    if (box.id !== 'term-chat') return false;
    watch(box, sc);
    if (!box._arriving) { align(sc); note(box); return false; }
    const was = places.get(name), at = was?.id && find(sc, was.id) ? was : { id: busy ? null : SHARED_CHAT.opensAt(turns, was?.seen) };
    if (!at.id || !find(sc, at.id)) {
      Object.assign(sc, { _open: null, _follow: true });
      sc.scrollTop = sc.scrollHeight;
      return true;
    }
    Object.assign(sc, { _open: { ...at, until: Date.now() + HOLD_MS }, _follow: false, _away: true, _from: null });
    align(sc);
    return true;
  }

  return { arrive, arrived, place };
})();
