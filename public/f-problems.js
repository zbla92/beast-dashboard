'use strict';
FEAT.problems = (() => {
  const HEAD = /^\[unattended run\] started \d{4}-\d{2}-\d{2} \d{2}:\d{2}, budget (\d+) min, finish by \d{4}-\d{2}-\d{2} \d{2}:\d{2} \(local time\)(?=\s|$)/;
  const TAIL = 'carry on with what you can.';
  const KINDS = { 'missing-file': 'missing file', credential: 'credential', tool: 'tool', task: 'task', other: 'other' };

  const unseen = () => S.problems || [];
  const isNeed = r => r.kind === 'login' || !!r.access;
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

  function build(r, done) {
    if (isNeed(r)) return needCard(r, done);
    const seen = h('button', { class: 'btn ghost ibx-btn', type: 'button', title: 'mark as seen', onclick: () => markSeen(r, seen, done) }, 'Seen');
    return h('div', { class: 'ibx-row prcard rq rq-prob', 'data-id': r.id },
      h('div', { class: 'ibx-head rq-h' }, ico('alert', 14), h('span', { class: 'rq-t' }, claudeOf(r.session)?.label || r.session), h('span', { class: 'badge tag' }, KINDS[r.kind] || r.kind), r.count > 1 ? h('span', { class: 'badge tag' }, `${r.count} times`) : null, h('span', { class: 'sp' }), h('span', { class: 'rq-age' }, ago(r.at))),
      h('div', { class: 'prtext' }, r.text),
      h('div', { class: 'ibx-acts' }, h('span', { class: 'sp' }), seen));
  }

  async function markSeen(r, button, done) {
    button.disabled = true;
    try { await api(`problem/${r.id}/seen`, {}); if (done) done(); } catch (e) { toast(e.message, 'err'); button.disabled = false; }
  }

  async function answer(r, act, body, done) {
    try { await api(`problem/${r.id}/${act}`, body); toast(act === 'save' ? 'Saved. The chat goes on by itself.' : 'The chat goes on by itself.', 'ok'); } catch (e) {
      toast(e.message, 'err');
      if (e.status !== 404) return false;
    }
    if (done) done();
    return true;
  }

  function needCard(r, done) {
    const bot = (r.login || r.access || {}).bot;
    const title = r.access ? `${bot} needs ${r.access.name}` : bot ? `${bot} needs a login` : 'A login is needed';
    const why = r.text.startsWith(title) ? r.text.slice(title.length).replace(/^:\s*/, '') : r.text;
    const site = r.login && r.login.site;
    const asks = r.access ? [{ name: r.access.name, label: r.access.name, hint: 'Value' }]
      : site ? [{ name: r.login.user, label: 'Username for ' + site, hint: 'Username or email', shown: true }, { name: r.login.password, label: 'Password for ' + site, hint: 'Password' }] : [];
    const later = h('button', { class: 'btn ghost ibx-btn', type: 'button', title: 'close this card without answering', onclick: () => markSeen(r, later, done) }, 'Not now');
    return h('div', { class: 'ibx-row prcard prneed rq rq-perm', 'data-id': r.id },
      h('div', { class: 'ibx-head rq-h' }, ico('lock', 14), h('span', { class: 'rq-t' }, title), h('span', { class: 'sp' }), h('span', { class: 'rq-age' }, ago(r.at))),
      why ? h('div', { class: 'prtext' }, why) : null,
      asks.length ? askForm(r, asks, done) : null,
      h('div', { class: 'ibx-acts' }, h('span', { class: 'sp' }), later, r.access ? null : browserButtons(r, asks.length, done)));
  }

  function browserButtons(r, second, done) {
    const cls = 'btn ibx-btn' + (second ? '' : ' primary');
    const view = h('a', { class: cls, target: '_blank', rel: 'noopener noreferrer', hidden: true, title: 'the bot browser, open for 30 min' }, ico('ext', 15), 'Open browser');
    const finished = h('button', { class: 'btn primary ibx-btn', type: 'button', hidden: true, onclick: async () => {
      finished.disabled = true;
      if (!await answer(r, 'logged-in', {}, done)) finished.disabled = false;
    } }, "I'm logged in");
    const start = h('button', { class: cls, type: 'button', title: 'log in yourself in the bot browser', onclick: async () => {
      start.disabled = true;
      try { const v = await api('browser-view', {}); view.href = v.url; view.hidden = false; finished.hidden = !r.login; start.hidden = true; } catch (e) { toast(e.message, 'err'); start.disabled = false; }
    } }, ico('link', 15), second ? 'Log in by hand' : 'Log in');
    return [start, view, finished];
  }

  function askForm(r, asks, done) {
    const values = {};
    const box = h('div', { class: 'scform' });
    const bot = (r.login || r.access).bot;
    const step = i => {
      const { name, label, hint, shown } = asks[i];
      const { input, el, clear } = FEAT.secret.field(label, hint, shown);
      const last = i === asks.length - 1;
      const next = h('button', { class: 'btn sm primary scbtn', type: 'button', onclick: () => go() }, last ? 'Save' : 'Next');
      const go = async () => {
        const value = shown ? input.value.trim() : input.value;
        if (next.disabled || !value) return;
        values[name] = value;
        if (!last) { step(i + 1); return; }
        next.disabled = true;
        const sending = answer(r, 'save', { values: { ...values } }, done);
        clear();
        if (await sending) return;
        next.disabled = false; input.focus();
      };
      input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } });
      box.replaceChildren(h('div', { class: 'scwhere' }, label), el,
        h('div', { class: 'scacts' }, i ? h('button', { class: 'btn sm scbtn', type: 'button', onclick: () => step(i - 1) }, 'Back') : null, next),
        h('div', { class: 'scwhere dim' }, `Only the ${bot} bot gets it. It never enters a chat.`));
      if (shown && values[name]) input.value = values[name];
      if (i) input.focus();
    };
    step(0);
    return box;
  }

  function requests(name) {
    return unseen().filter(r => r.session === name).map(r => ({
      id: 'p:' + r.id,
      at: r.at,
      card: () => build(r, () => { S.problems = unseen().filter(x => x.id !== r.id); paintRequests(name); }),
    }));
  }

  function openDialog(name) {
    const m = $('#modal');
    const list = h('div', { class: 'ibx-list' });
    const close = () => m.classList.add('hidden');
    const drop = el => { el.remove(); if (!list.children.length) close(); };
    for (const r of unseen().filter(x => x.session === name)) { const el = build(r, () => drop(el)); list.append(el); }
    const needs = unseen().filter(x => x.session === name).every(isNeed);
    const box = h('div', { class: 'box settings prdialog' },
      h('div', { class: 'sh' }, h('h3', null, needs ? 'Needs access' : 'Reported problems'), typeof helpTip === 'function' ? helpTip('problems') : null, h('span', { class: 'sp' }), h('button', { class: 'btn sm ghost icon', onclick: close }, ico('x', 15))),
      h('div', { class: 'sbody' }, list));
    m.replaceChildren(box); m.onclick = e => { if (e.target === m) close(); };
    m.classList.remove('hidden');
  }

  function chatBar(name) {
    const mine = unseen().filter(r => r.session === name);
    if (!mine.length) return null;
    const needs = mine.every(isNeed);
    return h('button', { class: 'btn sm prmark', type: 'button', title: needs ? 'A bot needs a login or a key' : 'This chat reported a problem', onclick: () => openDialog(name) }, ico(needs ? 'lock' : 'alert', 13), needs ? 'Needs access' : mine.length > 1 ? mine.length + ' problems' : 'Problem');
  }

  return { chatBar, requests, card: build, count: () => unseen().length, split, bodyOf, previewOf, userBody };
})();
