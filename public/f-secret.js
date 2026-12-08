'use strict';
FEAT.secret = (() => {
  const cards = new Map();
  const answered = new Map();
  const KEEP_MS = 6000;

  const pending = () => S.secrets || [];

  function build(c, inbox) {
    const sudo = c.kind === 'sudo';
    let busy = false;
    const input = h('input', { class: 'txt scinput', type: 'password', autocomplete: 'new-password', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'aria-label': sudo ? 'sudo password' : c.name, placeholder: sudo ? 'sudo password' : 'Value' });
    const toggle = h('button', { class: 'btn sm ghost scshow', type: 'button', onclick: () => { const hidden = input.type === 'password'; input.type = hidden ? 'text' : 'password'; toggle.textContent = hidden ? 'Hide' : 'Show'; } }, 'Show');
    const saveBtn = h('button', { class: 'btn sm primary scbtn', type: 'button', onclick: () => send() }, sudo ? 'Send' : 'Save');
    const declineBtn = h('button', { class: 'btn sm scbtn', type: 'button', onclick: () => decline() }, 'Decline');
    const status = h('div', { class: 'scstatus hidden' });
    const form = h('div', { class: 'scform' }, h('div', { class: 'scfield' }, input, toggle), h('div', { class: 'scacts' }, saveBtn, declineBtn));
    const lock = on => { busy = on; for (const el of [input, toggle, saveBtn, declineBtn]) el.disabled = on; };
    const finish = text => {
      answered.set(c.id, { card: c, inbox: !!inbox, until: Date.now() + KEEP_MS });
      status.textContent = text; status.classList.remove('hidden'); form.classList.add('hidden');
    };
    const send = async () => {
      if (busy || !input.value) return;
      lock(true);
      const sending = api(`secret/${c.id}/answer`, { value: input.value });
      input.value = ''; input.type = 'password'; toggle.textContent = 'Show';
      try { await sending; finish(sudo ? 'sent' : 'saved'); } catch (e) { toast(e.message, 'err'); lock(false); input.focus(); }
    };
    const decline = async () => {
      if (busy) return;
      lock(true);
      try { await api(`secret/${c.id}/decline`, {}); finish('declined'); } catch (e) { toast(e.message, 'err'); lock(false); }
    };
    input.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); send(); } });
    const title = sudo ? 'Claude needs your sudo password' : 'Claude needs ' + c.name;
    const head = inbox
      ? h('div', { class: 'ibx-head' }, h('div', { class: 'ibx-id' }, h('span', { class: 'ibx-proj' }, claudeOf(c.session)?.label || c.session), h('span', { class: 'badge tag' }, sudo ? 'sudo' : 'secret')))
      : h('div', { class: 'who' }, ico('lock', 14), title);
    return h('div', { class: (inbox ? 'ibx-row' : 'turn assistant cmenu') + ' scard', 'data-id': c.id },
      head,
      inbox ? h('div', { class: 'sctitle' }, title) : null,
      sudo ? h('div', { class: 'cmenu-q mono sccmd' }, c.command) : null,
      c.note ? h('div', { class: 'scnote' }, c.note) : null,
      h('div', { class: 'scwhere dim' }, sudo ? 'Runs in ' + c.cwd : 'Saved to ' + c.file),
      form, status);
  }

  function list(where, mine) {
    const now = Date.now();
    for (const [id, a] of answered) if (a.until < now) answered.delete(id);
    const open = pending();
    const live = open.filter(mine);
    for (const [id, a] of answered) if (a.inbox === (where === 'inbox') && mine(a.card) && !open.some(c => c.id === id)) live.push(a.card);
    const kept = cards.get(where) || new Map();
    for (const id of kept.keys()) if (!live.some(c => c.id === id)) kept.delete(id);
    if (!live.length) { cards.delete(where); return []; }
    cards.set(where, kept);
    return live.map(c => { if (!kept.has(c.id)) kept.set(c.id, build(c, where === 'inbox')); return kept.get(c.id); });
  }

  return {
    convTail: name => list(name, c => c.session === name),
    inboxCards: () => list('inbox', () => true),
    count: () => pending().length,
  };
})();
