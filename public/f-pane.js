'use strict';
FEAT.pane = (() => {
  const TIMING = { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' };
  const PARTS = '.conv > *, :scope > .cbox2 > *, :scope > .act-strip > *, :scope > .qpin';
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const isPhone = () => matchMedia('(max-width: 900px)').matches;
  const P = { shown: null, runs: [] };

  function visible(chat) {
    const box = chat.getBoundingClientRect();
    return [...chat.querySelectorAll(PARTS)].map(el => [el, el.getBoundingClientRect()]).filter(([, r]) => r.height && r.bottom > box.top && r.top < box.bottom);
  }

  function motion(el, from, to, pinned) {
    const x = el.matches('.turn.user, .qpin') ? from.right - to.right : from.left - to.left;
    const y = pinned ? from.bottom - to.bottom : from.top - to.top;
    const start = { transform: `translate(${x}px, ${y}px)` }, end = { transform: 'none' };
    if (el.parentElement.matches('.cbox2') && from.width !== to.width) {
      const parent = el.parentElement;
      const marginLeft = to.left - parent.getBoundingClientRect().left - parseFloat(getComputedStyle(parent).paddingLeft) + 'px';
      Object.assign(start, { width: from.width + 'px', marginLeft, marginRight: '0px' });
      Object.assign(end, { width: to.width + 'px', marginLeft, marginRight: '0px' });
    }
    return el.animate([start, end], TIMING);
  }

  function glide(change) {
    const main = $('.termmain'), chat = $('#term-chat');
    if (P.shown !== TERM.active) { main.classList.add('pane-still'); change(); return; }
    if (calm.matches || isPhone() || chat.classList.contains('hidden')) { change(); return; }
    const before = visible(chat), scroller = chat.querySelector('.cscroll');
    for (const run of P.runs) run.cancel();
    const pinned = !!scroller && following(scroller);
    const first = before.find(([el]) => el.parentElement.matches('.conv'))?.[0];
    const top = first?.getBoundingClientRect().top;
    change();
    if (pinned) scroller.scrollTop = scroller.scrollHeight;
    else if (first) scroller.scrollTop += first.getBoundingClientRect().top - top;
    const after = before.map(([el]) => el.getBoundingClientRect());
    P.runs = before.map(([el, from], i) => motion(el, from, after[i], pinned));
  }

  function termShown() {
    const main = $('.termmain');
    P.shown = TERM.active;
    if (!main.classList.contains('pane-still')) return;
    void main.offsetWidth;
    main.classList.remove('pane-still');
  }

  return { glide, termShown };
})();
