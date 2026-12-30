'use strict';
FEAT.pulls = (() => {
  const FRESH = 120000, AT_ONCE = 2, DELAY = 250;
  const known = new Map(), waiting = [];
  let running = 0, shown = null, timer = null;

  const describe = card => `${card.label} pull request: ${card.title}`;
  const attrs = key => {
    const pull = known.get(key)?.pull;
    return `data-pull="${esc(key)}"` + (pull ? ` data-state="${pull.state}" aria-description="${esc(describe(SHARED_CHAT.pullCard(pull)))}"` : '');
  };

  function paint(key) {
    const { pull } = known.get(key), card = SHARED_CHAT.pullCard(pull);
    for (const link of document.querySelectorAll(`a.mlink[data-pull="${key}"]`)) {
      if (!card) { delete link.dataset.state; link.removeAttribute('aria-description'); continue; }
      link.dataset.state = pull.state;
      link.setAttribute('aria-description', describe(card));
    }
    if (shown?.dataset.pull === key) show(shown);
  }

  async function load(key) {
    const at = known.get(key), [repo, number] = key.split('#');
    try {
      const pull = await api(`pull?repo=${encodeURIComponent(repo)}&number=${number}`);
      at.pull = SHARED_CHAT.pullCard(pull) ? pull : null;
    } catch (e) { if (e.status === 404) at.pull = null; }
    paint(key);
  }

  function pump() {
    while (running < AT_ONCE && waiting.length) {
      running++;
      load(waiting.pop()).finally(() => { running--; pump(); });
    }
  }

  function want(key) {
    const at = known.get(key);
    if (at && Date.now() - at.asked < FRESH) return;
    known.set(key, { pull: at?.pull || null, asked: Date.now() });
    waiting.push(key);
    pump();
  }

  function link({ kind, repo, number }, ask) {
    if (kind !== 'pull') return '';
    const key = `${repo}#${number}`;
    if (ask) want(key);
    return ' ' + attrs(key);
  }

  function card(key) {
    const pull = known.get(key)?.pull, c = SHARED_CHAT.pullCard(pull);
    return c && h('div', { class: 'pullc', 'data-state': pull.state },
      h('div', { class: 'pullc-top' }, h('span', { class: 'pullc-where' }, c.where), h('span', { class: 'pullc-state' }, c.label)),
      h('div', { class: 'pullc-title' }, c.title),
      c.by ? h('div', { class: 'pullc-by' }, c.by) : null);
  }

  function hide() {
    clearTimeout(timer);
    if (shown?.dataset.tip) { shown.title = shown.dataset.tip; delete shown.dataset.tip; }
    shown = null;
    document.querySelector('.pullc-pop')?.remove();
  }

  function show(link) {
    const inside = card(link.dataset.pull);
    hide();
    if (!link.isConnected) return;
    shown = link;
    if (!inside) return;
    if (link.title) { link.dataset.tip = link.title; link.removeAttribute('title'); }
    const pop = h('div', { class: 'pullc-pop', 'aria-hidden': 'true' }, inside), at = link.getClientRects()[0], pad = 8;
    document.body.append(pop);
    const { offsetWidth: w, offsetHeight: tall } = pop, above = at.top - tall - 6;
    pop.style.left = Math.max(pad, Math.min(at.left, innerWidth - w - pad)) + 'px';
    pop.style.top = (above >= pad ? above : at.bottom + 6) + 'px';
  }

  const hit = ev => ev.target.closest?.('a.mlink[data-pull]');
  const soon = link => { hide(); want(link.dataset.pull); shown = link; timer = setTimeout(() => show(link), DELAY); };
  document.addEventListener('pointerover', ev => { const link = hit(ev); if (link && link !== shown && ev.pointerType === 'mouse') soon(link); });
  document.addEventListener('pointerout', ev => { if (shown && !shown.contains(ev.relatedTarget)) hide(); });
  document.addEventListener('focusin', ev => { const link = hit(ev); if (link?.matches(':focus-visible')) soon(link); });
  document.addEventListener('focusout', hide);
  for (const name of ['pointerdown', 'scroll', 'keydown']) document.addEventListener(name, () => { if (shown) hide(); }, { capture: true, passive: true });

  return { link, card };
})();
