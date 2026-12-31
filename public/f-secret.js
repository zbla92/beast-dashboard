'use strict';
FEAT.secret = (() => {
  const done = new Map();
  const KEEP_MS = 6000, ELSEWHERE_MS = 2000;
  const ELSEWHERE = 'Answered on another device';

  const pending = () => S.secrets || [];
  const titleOf = c => c.kind === 'mac' ? 'Claude wants to delete files on your Mac' : c.kind === 'sudo' ? 'Claude needs your sudo password' : 'Claude needs ' + c.name;
  const frame = (c, ...body) => h('div', { class: 'turn assistant cmenu scard rq rq-perm' + (done.has(c.id) ? ' rq-settled' : ''), 'data-id': c.id }, requestHead(c.kind === 'mac' ? 'trash' : 'lock', titleOf(c), c.at), ...body);
  const answeredElsewhere = e => e.status === 404 || e.status === 409;

  function settle(c, text, ms) {
    const d = { card: c, text, left: false };
    done.set(c.id, d);
    paintRequests(c.session);
    setTimeout(() => { d.left = true; paintRequests(c.session); }, ms);
  }

  function field(label, hint, shown) {
    const input = h('input', { class: 'txt scinput', type: shown ? 'text' : 'password', autocomplete: shown ? 'off' : 'new-password', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'aria-label': label, placeholder: hint });
    const toggle = shown ? null : h('button', { class: 'btn sm ghost scshow', type: 'button', onclick: () => { const hidden = input.type === 'password'; input.type = hidden ? 'text' : 'password'; toggle.textContent = hidden ? 'Hide' : 'Show'; } }, 'Show');
    const clear = () => { input.value = ''; if (toggle) { input.type = 'password'; toggle.textContent = 'Show'; } };
    return { input, toggle, clear, el: h('div', { class: 'scfield' }, input, toggle) };
  }

  function build(c) {
    const sudo = c.kind === 'sudo';
    let busy = false;
    const { input, toggle, clear, el } = field(sudo ? 'sudo password' : c.name, sudo ? 'sudo password' : 'Value');
    const saveBtn = h('button', { class: 'btn sm primary scbtn', type: 'button', onclick: () => send() }, sudo ? 'Send' : 'Save');
    const declineBtn = h('button', { class: 'btn sm scbtn', type: 'button', onclick: () => decline() }, 'Decline');
    const everywhere = c.keep ? h('input', { type: 'checkbox', checked: !!c.all }) : null;
    const useBtns = (c.others || []).map(x => h('button', { class: 'btn sm scbtn', type: 'button', onclick: () => send(x.project) }, 'Use the one from ' + x.name));
    const lock = on => { busy = on; for (const b of [input, toggle, saveBtn, declineBtn, ...useBtns, ...(everywhere ? [everywhere] : [])]) b.disabled = on; };
    const send = async use => {
      if (busy || !(use || input.value)) return;
      lock(true);
      const sending = api(`secret/${c.id}/answer`, { ...(use ? { use } : { value: input.value }), ...(everywhere?.checked ? { all: true } : {}) });
      clear();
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
      h('div', { class: 'scwhere dim' }, sudo ? 'Runs in ' + c.cwd : 'Saved to ' + c.file + (c.keep ? ', and kept so you are not asked again' : '')),
      useBtns.length ? h('div', { class: 'scuse' }, useBtns) : null,
      h('div', { class: 'scform' }, el, everywhere ? h('label', { class: 'scall' }, everywhere, 'Use in all my projects') : null, h('div', { class: 'scacts' }, saveBtn, declineBtn)));
  }

  function buildMac(c) {
    const answer = async (op, text) => {
      if (allow.disabled) return;
      allow.disabled = decline.disabled = true;
      try { await api(`secret/${c.id}/${op}`, {}); settle(c, text, KEEP_MS); } catch (e) {
        if (answeredElsewhere(e)) return settle(c, ELSEWHERE, ELSEWHERE_MS);
        toast(e.message, 'err'); allow.disabled = decline.disabled = false;
      }
    };
    const allow = h('button', { class: 'btn sm danger scbtn', type: 'button', onclick: () => answer('answer', 'allowed') }, 'Allow');
    const decline = h('button', { class: 'btn sm scbtn', type: 'button', onclick: () => answer('decline', 'declined') }, 'Decline');
    return frame(c,
      h('div', { class: 'scpaths mono' }, c.paths.map(p => h('div', null, p))),
      c.note ? h('div', { class: 'scnote' }, c.note) : null,
      h('div', { class: 'cmenu-q mono sccmd' }, c.command),
      c.cwd ? h('div', { class: 'scwhere dim' }, 'Runs in ' + c.cwd) : null,
      h('div', { class: 'scacts' }, allow, decline));
  }

  function cardFor(c) {
    const d = done.get(c.id);
    if (d) return frame(c, h('div', { class: 'scstatus' + (d.text === ELSEWHERE ? ' elsewhere' : '') }, d.text));
    return c.kind === 'mac' ? buildMac(c) : build(c);
  }

  function requests(name) {
    const open = pending();
    for (const [id, d] of done) if (d.left && !open.some(c => c.id === id)) done.delete(id);
    const shown = [...open.filter(c => !done.has(c.id)), ...[...done.values()].filter(d => !d.left).map(d => d.card)];
    return shown.filter(c => c.session === name).map(c => ({ id: 's:' + c.id, at: c.at, sig: done.get(c.id)?.text || [c.keep && 'keep', c.all && 'all', ...(c.others || []).map(x => x.project)].filter(Boolean).join(), settled: done.has(c.id), card: () => cardFor(c) }));
  }

  return { requests, field };
})();
