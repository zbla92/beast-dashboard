'use strict';
FEAT.cache = (() => {
  const BIG = 100000, SOON = 5, COMMAND = /^(!|\/[\w:-]+(\s|$))/;
  const dismissed = new Map();
  const compacts = (name, cl) => view(cl).offer && !FEAT.specialists?.callOf(name) && dismissed.get(name) !== (cl.usage && cl.usage.cacheAt);

  const pending = name => (S.claude?.schedule || []).some(j => j.session === name && j.state === 'waiting' && j.prompts[0] === '/compact' && j.prompts.length > 1);

  function ahead(name, typed, busy) {
    if (COMMAND.test(typed)) return null;
    if (pending(name)) return [];
    const cl = claudeOf(name);
    return !busy && !isBusy(cl) && compacts(name, cl) ? ['/compact'] : null;
  }

  function view(cl) {
    const c = cl && cl.cache; if (!c) return { text: '', cls: 'ccache', title: '', offer: false };
    if (!c.cold) return { text: c.min + 'm', cls: 'ccache' + (c.min <= SOON ? ' ccache-warn' : ''), title: `Cache warm for ${c.min} more min`, offer: false };
    const big = !!cl.ctx && cl.ctx.used >= BIG;
    return { text: 'cold', cls: 'ccache' + (big ? ' ccache-warn' : ''), title: 'Cache cold: the next message re-reads the context uncached', offer: big && cl.mode === 'chat' && !isCodexChat(cl) };
  }

  function paint(el, cl) {
    const v = view(cl);
    if (el.textContent !== v.text) el.textContent = v.text;
    if (el.className !== v.cls) el.className = v.cls;
    if (el.title !== v.title) el.title = v.title;
  }

  function ctxChip(cl) { const el = h('span', { class: 'ccache' }); paint(el, cl); return el; }

  function notice(name, cl) {
    const el = h('div', { class: 'ccold' }, h('div', { class: 'ccold-card' },
      h('span', { class: 'ccold-ring', style: `--p:${ctxPct(cl.ctx) || 0}` }, ico('shrink', 16)),
      h('div', { class: 'ccold-t' },
        h('b', null, 'Your next message compacts this chat first'),
        h('span', null, `The cache expired with ${fmtTok(cl.ctx.used)} tokens in the chat`)),
      h('div', { class: 'ccold-acts' },
        h('button', { class: 'btn sm ghost', title: 'send your next message without compacting, until this chat runs again', onclick: () => { dismissed.set(name, cl.usage && cl.usage.cacheAt); reshape(el.parentElement, () => el.remove()); } }, 'Send as is'),
        h('button', { class: 'btn sm ghost', title: 're-reads nothing: starts with an empty context, this conversation stays as it is', onclick: () => newChatHere(name) }, 'New chat'),
        h('button', { class: 'btn sm primary', title: 'also re-reads the context once, but every turn after it starts small', onclick: () => compactSession(name) }, 'Compact now'))));
    return el;
  }

  function reshape(box, change) {
    const sc = box && box.querySelector(':scope > .cscroll'), pinned = sc && following(sc);
    change(sc);
    if (pinned) sc.scrollTop = sc.scrollHeight;
  }

  function paintBox(box) {
    const name = box.dataset.chat, cl = claudeOf(name), found = box.querySelector(':scope > .ccold');
    const on = compacts(name, cl) && !pending(name);
    if (on && !found) reshape(box, sc => { if (sc) sc.after(notice(name, cl)); });
    else if (!on && found) reshape(box, () => found.remove());
  }

  function onState() {
    for (const el of document.querySelectorAll('.ctxm[data-s] > .ccache')) paint(el, claudeOf(el.parentElement.dataset.s));
    for (const box of document.querySelectorAll('[data-chat]')) paintBox(box);
  }

  return { view, ahead, ctxChip, onState, composerShown: paintBox };
})();
