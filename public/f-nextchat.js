'use strict';
FEAT.nextchat = (() => {
  const TAP_GAP = 600, PRESS_MS = 1000;
  const ui = { active: null, offer: null, key: '', tapped: 0, press: 0 };

  function pick(all, active, keep) {
    const at = all.findIndex(x => x.name === active);
    const next = [...all.slice(at + 1), ...all.slice(0, at + 1)].filter(x => x.waits && x.name !== active);
    return (next.find(x => x.name === keep) || next[0])?.name || null;
  }

  const name = h('span', { class: 'nx-n' }), word = h('span', { class: 'rst' });
  const btn = h('button', { type: 'button', class: 'nx none', onpointerdown: press, onclick: go }, h('span', { class: 'nx-w' }, 'Next'), name, word, ico('chevronRight', 16));
  const row = h('div', { class: 'nxrow' }, btn);

  function release() { clearTimeout(ui.press); ui.press = 0; }

  function press() {
    release();
    ui.press = setTimeout(() => { release(); update(); }, PRESS_MS);
  }

  function go() {
    release();
    if (Date.now() - ui.tapped < TAP_GAP) return;
    ui.tapped = Date.now();
    if (!S.runtime.sessions.some(s => s.name === ui.offer)) { update(); return; }
    openTerm(ui.offer);
    FEAT.gestures.haptic();
  }

  function update() {
    if (ui.active !== TERM.active) { release(); ui.active = TERM.active; ui.offer = null; ui.tapped = Date.now(); }
    if (ui.press) return;
    const waits = new Set(FEAT.phonelist.waiting().filter(it => statusKey(it.claude) !== 'limit').map(it => it.name));
    ui.offer = pick(termSessions().claude.map(it => ({ name: it.name, waits: waits.has(it.name) })), ui.active, ui.offer);
    const s = S.runtime.sessions.find(x => x.name === ui.offer);
    const title = s ? sessTitle(s) : '', state = s ? statusWord(s.claude) : '', css = s ? 'nx st-' + stCss(s.claude) : 'nx none';
    const key = JSON.stringify([title, state, css]);
    if (key === ui.key) return;
    ui.key = key;
    btn.className = css;
    name.textContent = title;
    word.textContent = state;
    btn.setAttribute('aria-label', `Next chat that waits: ${title}, ${state.toLowerCase()}`);
  }

  return {
    pick,
    conversation(_, conv, box) {
      if (box.id !== 'term-chat') return;
      update();
      queueMicrotask(() => {
        if (!conv.parentElement || conv.nextElementSibling === row) return;
        conv.after(row);
        conv.parentElement._scroll.pin();
      });
    },
    onState() { if (row.isConnected) update(); },
  };
})();
