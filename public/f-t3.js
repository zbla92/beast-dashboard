'use strict';
(() => {
  ICONS.fork = '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7M12 12v5"/>';
  ICONS.sun = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';

  const hm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const tomorrow8 = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d.getTime(); };

  async function fork(name) {
    try {
      const r = await api('chat-fork', { session: name });
      openTerm(r.name, { chat: true });
    } catch (e) { toast('Fork failed: ' + e.message, 'err'); }
  }

  const SNOOZE = 'Dims this chat in the list and holds back its Done notification until then. It still calls you when it needs a permission, hits an error or a usage limit.';
  function snooze(name, until) {
    api('claude-settle', { session: name, until }).catch(e => toast(e.message, 'err'));
  }

  function sessMenu(name, sess, cl) {
    if (!cl) return null;
    const busy = isBusy(cl);
    const out = [];
    if (cl.sessionId && !isCodexChat(cl)) out.push({ label: 'Fork chat', sub: busy ? 'when Claude is done' : 'try another way in a copy', icon: ico('fork', 15), disabled: busy, title: 'Opens a new chat that knows everything said here so far. Try another idea there: this chat stays as it is, and what you write in one does not reach the other.' + (busy ? ' Wait until Claude is done.' : ''), onclick: () => fork(name) });
    if (cl.settled) out.push({ label: 'Unsnooze', sub: 'snoozed until ' + hm(cl.settled.until), icon: ico('sun', 15), title: SNOOZE, onclick: () => snooze(name, false) });
    else out.push({ el: h('div', { class: 'mi t3-snz', title: SNOOZE }, h('span', { class: 'ico' }, ico('moon', 15)), h('span', { class: 'k' }, 'Snooze'),
      ...[['1 hour', () => Date.now() + 3600e3], ['until 8:00', tomorrow8]].map(([label, until]) => h('button', { class: 'btn sm', onclick: () => { closeMenu(); snooze(name, until()); } }, label))) });
    return out;
  }

  const linkFor = (project, text, account) => {
    const q = new URLSearchParams({ new: 'chat' });
    if (project) q.set('project', project);
    if (account) q.set('account', account);
    if (text) q.set('text', text);
    return location.origin + '/?' + q.toString();
  };

  function currentProject() {
    const s = TERM.active && S.runtime.sessions.find(x => x.name === TERM.active);
    return s && s.project || '';
  }

  function linkDialog() {
    const m = $('#modal');
    const active = TERM.active && document.querySelector(`[data-chat="${CSS.escape(TERM.active)}"] .creply`);
    const ta = h('textarea', { class: 'txt t3-ta', rows: 6, placeholder: 'The prompt the link opens with…' });
    ta.value = active ? active.value : '';
    const sel = h('select', { class: 'txt' }, h('option', { value: '' }, 'Guess from the prompt'),
      ...S.projects.filter(p => !p.hidden).slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => h('option', { value: p.id }, p.name)));
    sel.value = currentProject();
    const out = h('input', { class: 'txt mono t3-out', readonly: true });
    const upd = () => { out.value = linkFor(sel.value, ta.value.trim()); };
    ta.addEventListener('input', upd); sel.addEventListener('change', upd); upd();
    const close = () => { m.classList.add('hidden'); document.removeEventListener('keydown', onKey, true); };
    const onKey = e => { if (!box.isConnected || m.classList.contains('hidden')) { document.removeEventListener('keydown', onKey, true); return; } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const copy = () => {
      const done = () => { toast('Prompt link copied', 'ok'); close(); };
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(out.value).then(done, () => { out.select(); toast('Select and copy the link', 'err'); });
      else { out.focus(); out.select(); try { document.execCommand('copy') ? done() : toast('Select and copy the link'); } catch { toast('Select and copy the link'); } }
    };
    const box = h('div', { class: 'box settings t3-link' },
      h('div', { class: 'sh' }, h('h3', null, 'Prompt link'), h('span', { class: 'sp' }), h('button', { class: 'btn sm ghost icon', onclick: close }, ico('x', 15))),
      h('div', { class: 'sbody' },
        h('p', { class: 'dim t3-note' }, 'Opens New chat with this prompt filled in. Nothing runs until you send it.'),
        h('div', { class: 'sg' }, h('div', { class: 'sg-t' }, 'Project'), sel),
        h('div', { class: 'sg' }, h('div', { class: 'sg-t' }, 'Prompt'), ta),
        h('div', { class: 'sg' }, h('div', { class: 'sg-t' }, 'Link'), out)),
      h('div', { class: 'foot' }, h('span', { class: 'sp' }), h('button', { class: 'btn ghost', onclick: close }, 'Close'), h('button', { class: 'btn primary', onclick: copy }, ico('link', 14), 'Copy link')));
    m.replaceChildren(box); m.classList.remove('hidden'); m.onclick = e => { if (e.target === m) close(); };
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => ta.focus(), 30);
  }

  function paletteItems() {
    return [
      { kind: 'action', label: 'Copy prompt link', sub: 'a link that opens New chat with a prompt filled in', icon: '⛓', hay: 'copy prompt link url share new chat', run: linkDialog, rank: 29 },
    ];
  }

  FEAT.t3 = { sessMenu, railMenu: sessMenu, paletteItems };
})();
