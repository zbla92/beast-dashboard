'use strict';
FEAT.problems = (() => {
  const HEAD = /^\[unattended run\] started \d{4}-\d{2}-\d{2} \d{2}:\d{2}, budget (\d+) min, finish by \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(local time\)(?=\s|$)/;
  const TAIL = 'carry on with what you can.';
  const KINDS = { 'missing-file': 'missing file', credential: 'credential', tool: 'tool', task: 'task', other: 'other' };

  const unseen = () => S.problems || [];
  const noteLabel = minutes => `Unattended run · ${minutes} min budget`;

  function split(text) {
    const m = HEAD.exec(text);
    if (!m) return null;
    const blank = text.indexOf('\n\n');
    const tail = text.indexOf(TAIL);
    const end = blank >= 0 ? blank + 2 : tail >= 0 ? tail + TAIL.length : text.length;
    return { minutes: +m[1], note: text.slice(0, end).trim(), rest: text.slice(end) };
  }

  const bodyOf = text => split(text)?.rest ?? text;

  function previewOf(text) {
    const n = split(text);
    return n ? n.rest.trim() || noteLabel(n.minutes) : text;
  }

  function userBody(text) {
    const n = split(text);
    if (!n) return null;
    return h('div', { class: 'unwrap' },
      h('details', { class: 'unnote' }, h('summary', null, noteLabel(n.minutes)), h('div', { class: 'unnote-t' }, n.note)),
      n.rest.trim() ? h('div', { class: 'ttext', html: mdLite(n.rest) }) : null);
  }

  function build(r, done, inChat) {
    const seen = h('button', { class: 'btn ghost ibx-btn', type: 'button', title: 'mark as seen', onclick: async () => {
      seen.disabled = true;
      try { await api(`problem/${r.id}/seen`, {}); if (done) done(); } catch (e) { toast(e.message, 'err'); seen.disabled = false; }
    } }, 'Seen');
    const open = h('button', { class: 'btn primary ibx-btn', type: 'button', title: 'open the chat', onclick: () => { $('#modal').classList.add('hidden'); openTerm(r.session); } }, ico('chat', 15), 'Open chat');
    const view = h('a', { class: 'btn primary ibx-btn', target: '_blank', rel: 'noopener noreferrer', hidden: true, title: 'the bot browser, open for 30 min' }, ico('ext', 15), 'Open browser');
    const login = r.kind === 'login' ? h('button', { class: 'btn primary ibx-btn', type: 'button', title: 'open the bot browser here to log in', onclick: async () => {
      login.disabled = true;
      try { const v = await api('browser-view', {}); view.href = v.url; view.hidden = false; login.hidden = true; } catch (e) { toast(e.message, 'err'); login.disabled = false; }
    } }, ico('link', 15), r.login ? 'Open its browser' : 'Log in') : null;
    return h('div', { class: 'ibx-row prcard rq rq-prob', 'data-id': r.id },
      h('div', { class: 'ibx-head rq-h' }, ico('alert', 14), h('span', { class: 'rq-t' }, claudeOf(r.session)?.label || r.session), h('span', { class: 'badge tag' }, KINDS[r.kind] || r.kind), h('span', { class: 'sp' }), h('span', { class: 'rq-age' }, ago(r.at))),
      h('div', { class: 'prtext' }, r.text),
      r.login ? credsForm(r, done) : null,
      h('div', { class: 'ibx-acts' }, h('span', { class: 'sp' }), seen, login, login ? view : null, inChat ? null : open));
  }

  function credsForm(r, done) {
    const { bot, site, user, password } = r.login;
    const who = h('input', { class: 'txt', placeholder: 'email or username', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const pass = h('input', { class: 'txt', type: 'password', placeholder: 'password', autocomplete: 'new-password', autocapitalize: 'off', spellcheck: 'false' });
    const save = h('button', { class: 'btn primary', type: 'button' }, 'Save and retry');
    const submit = async () => {
      if (!who.value.trim() || !pass.value) { toast('Type the username and the password.', 'err'); return; }
      save.disabled = true;
      const path = 'specialist/' + encodeURIComponent(bot) + '/accesses';
      try {
        await api(path, { name: user, value: who.value.trim(), note: site + ' login' });
        await api(path, { name: password, value: pass.value, note: site + ' password' });
      } catch (e) { toast(e.message, 'err'); save.disabled = false; return; }
      who.value = ''; pass.value = '';
      await api(`problem/${r.id}/seen`, {}).catch(() => {});
      try { await api('send', { session: r.session, text: `The ${site} login is saved in the ${bot} bot's credentials as ${user} and ${password}. Call the bot again with the same task.` }); toast('Saved. The chat calls the bot again.', 'ok'); }
      catch (e) { toast('Saved, but the chat did not get the message: ' + e.message, 'err'); }
      if (done) done();
    };
    save.onclick = submit;
    for (const el of [who, pass]) el.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } };
    return h('div', { class: 'prlogin' }, h('div', { class: 'dim prsite' }, site), who, pass, save);
  }

  function requests(name) {
    return unseen().filter(r => r.session === name).map(r => ({
      id: 'p:' + r.id,
      at: r.at,
      card: () => build(r, () => { S.problems = unseen().filter(x => x.id !== r.id); paintRequests(name); }, true),
    }));
  }

  function openDialog(name) {
    const m = $('#modal');
    const list = h('div', { class: 'ibx-list' });
    const close = () => m.classList.add('hidden');
    const drop = el => { el.remove(); if (!list.children.length) close(); };
    for (const r of unseen().filter(x => x.session === name)) { const el = build(r, () => drop(el)); list.append(el); }
    const box = h('div', { class: 'box settings prdialog' },
      h('div', { class: 'sh' }, h('h3', null, 'Reported problems'), typeof helpTip === 'function' ? helpTip('problems') : null, h('span', { class: 'sp' }), h('button', { class: 'btn sm ghost icon', onclick: close }, ico('x', 15))),
      h('div', { class: 'sbody' }, list));
    m.replaceChildren(box); m.onclick = e => { if (e.target === m) close(); };
    m.classList.remove('hidden');
  }

  function chatBar(name) {
    const mine = unseen().filter(r => r.session === name);
    if (!mine.length) return null;
    return h('button', { class: 'btn sm prmark', type: 'button', title: 'This chat reported a problem', onclick: () => openDialog(name) }, ico('alert', 13), mine.length > 1 ? mine.length + ' problems' : 'Problem');
  }

  return { chatBar, requests, card: build, count: () => unseen().length, split, bodyOf, previewOf, userBody };
})();
