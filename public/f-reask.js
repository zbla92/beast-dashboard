'use strict';
FEAT.reask = (() => {
  const { REASKS, reask } = SHARED_CHAT;
  const TWICE_MS = 1000, ICONS = { shorter: 'compact', simpler: 'sparkle' };
  const tapped = new Map(), refreshers = new Map();

  const isLast = el => {
    const after = [...(el.parentNode?.children || [])];
    return !after.slice(after.indexOf(el) + 1).some(c => c.classList.contains('assistant') && !c.classList.contains('sax-card'));
  };

  async function send(name, id, el) {
    const text = reask(id, FEAT.specAsk.messageText(el._turn), isLast(el));
    const key = name + '|' + text;
    if (Date.now() - (tapped.get(key) || 0) < TWICE_MS || (PENDING[name] || []).some(pm => pm.text === text)) return;
    tapped.set(key, Date.now());
    const pm = FEAT.outbox.add(name, { text, typed: text, chips: [] });
    repaintChat(name);
    const { state, error } = await FEAT.outbox.deliver(name, pm);
    if (state === 'refused') toast('Not sent: ' + error, 'err');
    repaintChat(name);
    const refresh = refreshers.get(name);
    if (refresh) for (const ms of [400, 1200, 2500, 5000]) setTimeout(refresh, ms);
  }

  const decorate = (name, el) => {
    const cl = el.classList;
    if (el._reask || !cl || !cl.contains('turn') || !cl.contains('assistant') || cl.contains('sax-card') || cl.contains('live') || cl.contains('cmenu')) return;
    const who = el.querySelector(':scope > .who');
    if (!who || !FEAT.specAsk.messageText(el._turn)) return;
    el._reask = true;
    who.append(h('div', { class: 'ra-acts' }, REASKS.map(r => h('button', { class: 'ra-btn', type: 'button', onclick: ev => { ev.stopPropagation(); send(name, r.id, el); } }, r.label))));
  };

  return {
    conversation(name, conv, box, o) { refreshers.set(name, o.refresh); for (const el of conv.children) decorate(name, el); },
    messageMenu: (name, el) => el.classList.contains('assistant') ? REASKS.map(r => ({ label: r.label, icon: ICONS[r.id], onclick: () => send(name, r.id, el) })) : null,
  };
})();
