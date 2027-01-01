'use strict';
// F: a chat opens where you start reading: at your last message, at what came since you read it, or where you left it. Registers FEAT.openat { arrive, arrived, place }.
FEAT.openat = (() => {
  const HOLD_MS = 4000, REST_MS = 150;
  const places = new Map();

  const scrollerOf = box => box.querySelector(':scope > .cscroll');
  const rows = sc => [...sc.querySelectorAll(':scope > .conv > .cpast > *, :scope > .conv > *')].filter(el => el._turn && el.getClientRects().length);
  const find = (sc, id) => rows(sc).find(el => el._turn.id === id);
  const offsetOf = (sc, el) => el.getBoundingClientRect().top - sc.getBoundingClientRect().top;

  function note(box) {
    const sc = scrollerOf(box);
    if (!sc || !sc.clientHeight || (box._opened && sc._scroll.held === box._opened) || box._arriving || document.hidden) return;
    if (sc._scroll.following) { places.set(box.dataset.chat, { seen: SHARED_CHAT.lastAnswer(box._past.t.turns) }); return; }
    const inset = insetOf(sc), el = rows(sc).find(x => offsetOf(sc, x) + x.offsetHeight > inset);
    if (el) places.set(box.dataset.chat, { id: el._turn.id, off: offsetOf(sc, el) });
  }

  function watch(box, sc) {
    if (!box._openHands) {
      box._openHands = () => { scrollerOf(box)?._scroll.drop(); box._arriving = false; };
      for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) box.addEventListener(ev, box._openHands, { capture: true, passive: true });
    }
    if (sc._openWatch) return;
    let rest = 0;
    sc._openWatch = new ResizeObserver(() => { if (!sc.clientHeight) sc._gone = true; });
    sc._openWatch.observe(sc);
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
    if (!box._arriving) { note(box); return false; }
    const was = places.get(name), at = was?.id && find(sc, was.id) ? was : { id: busy ? null : SHARED_CHAT.opensAt(turns, was?.seen) };
    if (!at.id || !find(sc, at.id)) sc._scroll.follow();
    else box._opened = sc._scroll.hold(() => find(sc, at.id), HOLD_MS, at.off);
    return true;
  }

  return { arrive, arrived, place };
})();
