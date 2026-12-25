'use strict';
FEAT.dashupdate = (() => {
  const D = { shown: null, starting: false, close: null };
  const update = () => S.host?.update;

  const typing = () => { const a = document.activeElement; return !!a && (a.matches('input, textarea') ? !!a.value : a.isContentEditable && !!a.textContent.trim()); };
  const blocked = () => typing() || document.body.classList.contains('recording') || Object.values(OVERLAY_OPEN).some(isOpen => isOpen());

  async function start() {
    if (D.starting) return;
    D.starting = true; renderBanner();
    try {
      const r = await api('dash-update', { op: 'start', account: savedAcct() });
      openTerm(r.name, { chat: true });
      if (r.sent === false) toast('The update chat opened, but its first message was not sent: ' + (r.error || 'unknown error'), 'err');
    } catch (e) { toast('The update did not start: ' + e.message, 'err'); }
    D.starting = false; renderBanner();
  }

  function open() {
    const u = update(); if (!u) return;
    D.shown = u.version;
    const m = $('#modal');
    const close = () => { D.close = null; m.classList.add('hidden'); document.removeEventListener('keydown', onKey, true); };
    const later = () => { close(); if (!u.later) api('dash-update', { op: 'later', version: u.version }).catch(e => toast(e.message, 'err')); };
    const onKey = e => {
      if (!box.isConnected || m.classList.contains('hidden')) { document.removeEventListener('keydown', onKey, true); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); later(); }
    };
    const box = h('div', { class: 'box settings confirm dup', role: 'dialog', 'aria-label': 'New version' },
      h('div', { class: 'cf-body' },
        h('span', { class: 'cf-ico' }, ico('arrowUp', 20)),
        h('div', { class: 'cf-txt' }, h('h3', null, `Beast Code ${u.version} is out`),
          h('p', null, `You are on ${S.host.version}. Claude runs the update in a chat you can watch, and if something needs fixing it tells you there. Your chats, settings and logins stay.`))),
      u.notes ? h('div', { class: 'dup-notes ttext', html: mdLite(u.notes) }) : null,
      h('div', { class: 'foot' }, h('span', { class: 'sp' }), h('button', { class: 'btn ghost', onclick: later }, 'Later'),
        h('button', { class: 'btn primary', onclick: () => { close(); start(); } }, ico('arrowUp', 14), 'Update now')));
    m.replaceChildren(box); m.classList.remove('hidden'); m.onclick = e => { if (e.target === m) later(); };
    document.addEventListener('keydown', onKey, true);
    if (!u.later) D.close = () => { if (box.isConnected) close(); };
  }

  function onState() {
    const u = update();
    if (D.close && (!u || u.later || u.chat || u.version !== D.shown)) D.close();
    if (!u || u.later || u.chat || D.starting || D.shown === u.version || blocked()) return;
    open();
  }

  function banner() {
    const u = update();
    if (!u || UI.view !== 'home') return null;
    const button = u.chat ? h('button', { class: 'btn sm', onclick: () => openTerm(u.chat, { chat: true }) }, 'Open the chat')
      : D.starting ? null : h('button', { class: 'btn sm primary', onclick: open }, 'Update');
    return h('div', { class: 'ban', role: 'status' }, h('span', null, h('b', null, ico('arrowUp', 14), ` Beast Code ${u.version} is out`),
      D.starting ? ' — starting the update…' : u.chat ? ' — the update has its own chat.' : ` — you are on ${S.host.version}.`), h('span', { style: 'flex:1' }), button);
  }

  function paletteItems() {
    const u = update(); if (!u) return null;
    return { kind: 'action', label: 'Update Beast Code', sub: `${S.host.version} → ${u.version}`, icon: 'arrowUp', hay: 'update upgrade beast code dash new version release', run: () => setTimeout(open, 0), rank: 0 };
  }

  return { onState, banner, paletteItems };
})();
