'use strict';
FEAT.longchat = (() => {
  const { longChat, signInCard, CONTINUE_FRESH } = SHARED_CHAT;
  const taken = new Set();

  async function dismiss(name) {
    try { await api('claude-long-dismiss', { session: name }); } catch (e) { toast(e.message, 'err'); }
  }

  async function fresh(name) {
    const key = name + '|' + claudeOf(name)?.sessionId;
    if (taken.has(key) || (PENDING[name] || []).some(pm => pm.text === CONTINUE_FRESH)) return;
    taken.add(key);
    const pm = FEAT.outbox.add(name, { text: CONTINUE_FRESH, typed: CONTINUE_FRESH, chips: [] });
    repaintChat(name);
    const { state, error } = await FEAT.outbox.deliver(name, pm);
    if (state === 'refused') toast('Not sent: ' + error, 'err');
    if (state === 'sent') await dismiss(name); else taken.delete(key);
    repaintChat(name);
  }

  function bannerFor(name) {
    const chat = claudeOf(name), card = longChat(chat);
    if (!card || signInCard(S.claude && S.claude.auth, name, chat)) return null;
    return { key: card.text, el: () => h('div', { class: 'lc-ban', role: 'status' }, h('div', { class: 'ccold-card' },
      h('span', { class: 'ccold-ring', style: '--p:100' }, ico('layers', 16)),
      h('div', { class: 'ccold-t' }, h('b', null, card.title), h('span', null, card.text)),
      h('div', { class: 'ccold-acts' },
        h('button', { type: 'button', class: 'btn sm ghost lc-ban-x', onclick: () => dismiss(name) }, 'Dismiss'),
        h('button', { type: 'button', class: 'btn sm primary lc-ban-go', onclick: () => fresh(name) }, 'Continue fresh')))) };
  }

  function paintBox(box) {
    const want = bannerFor(box.dataset.chat), found = box.querySelector(':scope > .lc-ban');
    if (found && want && found.dataset.k === want.key) return;
    if (!found && !want) return;
    const sc = box.querySelector(':scope > .cscroll');
    if (found) found.remove();
    if (want && sc) { const el = want.el(); el.dataset.k = want.key; sc.after(el); }
  }

  return { onState() { for (const box of document.querySelectorAll('[data-chat]')) paintBox(box); }, composerShown: paintBox };
})();
