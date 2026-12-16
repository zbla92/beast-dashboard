'use strict';
FEAT.secret = (() => {
  const done = new Map();
  const KEEP_MS = 6000, ELSEWHERE_MS = 2000;
  const ELSEWHERE = 'Answered on another device';

  const pending = () => S.secrets || [];
  const titleOf = c => c.kind === 'sudo' ? 'Claude needs your sudo password' : 'Claude needs ' + c.name;
  const frame = (c, ...body) => h('div', { class: 'turn assistant cmenu scard rq rq-perm' + (done.has(c.id) ? ' rq-settled' : ''), 'data-id': c.id }, requestHead('lock', titleOf(c), c.at), ...body);
  const answeredElsewhere = e => e.status === 404 || e.status === 409;

  function settle(c, text, ms) {
    const d = { card: c, text, left: false };
    done.set(c.id, d);
    paintRequests(c.session);
    setTimeout(() => { d.left = true; paintRequests(c.session); }, ms);
  }

  function build(c) {
    const sudo = c.kind === 'sudo';
    let busy = false;
    const input = h('input', { class: 'txt scinput', type: 'password', autocomplete: 'new-password', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'aria-label': sudo ? 'sudo password' : c.name, placeholder: sudo ? 'sudo password' : 'Value' });
    const toggle = h('button', { class: 'btn sm ghost scshow', type: 'button', onclick: () => { const hidden = input.type === 'password'; input.type = hidden ? 'text' : 'password'; toggle.textContent = hidden ? 'Hide' : 'Show'; } }, 'Show');
    const saveBtn = h('button', { class: 'btn sm primary scbtn', type: 'button', onclick: () => send() }, sudo ? 'Send' : 'Save');
    const declineBtn = h('button', { class: 'btn sm scbtn', type: 'button', onclick: () => decline() }, 'Decline');
    const lock = on => { busy = on; for (const el of [input, toggle, saveBtn, declineBtn]) el.disabled = on; };
    const send = async () => {
      if (busy || !input.value) return;
      lock(true);
      const sending = api(`secret/${c.id}/answer`, { value: input.value });
      input.value = ''; input.type = 'password'; toggle.textContent = 'Show';
      try { await sending; settle(c, sudo ? 'sent' : 'saved', KEEP_MS); } catch (e) {
        if (answeredElsewhere(e)) return settle(c, ELSEWHERE, ELSEWHERE_MS);
        toast(e.message, 'err'); lock(false); input.focus();
      }
    };
    const decline = async () => {
      if (busy) return;
      lock(true);
      try { await api(`secret/${c.id}/decline`, {}); settle(c, 'declined', KEEP_MS); } catch (e) {
        if (answeredElsewhere(e)) return settle(c, ELSEWHERE, ELSEWHERE_MS);
        toast(e.message, 'err'); lock(false);
      }
    };
    input.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); send(); } });
    return frame(c,
      sudo ? h('div', { class: 'cmenu-q mono sccmd' }, c.command) : null,
      c.note ? h('div', { class: 'scnote' }, c.note) : null,
      h('div', { class: 'scwhere dim' }, sudo ? 'Runs in ' + c.cwd : 'Saved to ' + c.file),
      h('div', { class: 'scform' }, h('div', { class: 'scfield' }, input, toggle), h('div', { class: 'scacts' }, saveBtn, declineBtn)));
  }

  const row = c => frame(c, h('div', { class: 'scrow' }, h('span', { class: 'dim' }, 'Waiting for you in the chat'),
    h('button', { class: 'btn sm', type: 'button', onclick: () => { closeDrawer(); openTerm(c.session); } }, 'Open chat')));

  function cardFor(c, box) {
    const d = done.get(c.id);
    if (d) return frame(c, h('div', { class: 'scstatus' + (d.text === ELSEWHERE ? ' elsewhere' : '') }, d.text));
    return box.closest('#drawer') ? row(c) : build(c);
  }

  function requests(name) {
    const open = pending();
    for (const [id, d] of done) if (d.left && !open.some(c => c.id === id)) done.delete(id);
    const shown = [...open.filter(c => !done.has(c.id)), ...[...done.values()].filter(d => !d.left).map(d => d.card)];
    return shown.filter(c => c.session === name).map(c => ({ id: 's:' + c.id, at: c.at, sig: done.get(c.id)?.text || '', settled: done.has(c.id), card: box => cardFor(c, box) }));
  }

  return { requests };
})();
