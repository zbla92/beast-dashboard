'use strict';
// F: Memory, ask your old chats. Registers FEAT.memory { open, ask, shown, paint, paletteItems }.
FEAT.memory = (() => {
  const POLL_MS = 1200, INDEX_MS = 3000, ACCOUNT = 'bd.memory.account';
  const V = { status: null, error: null, cur: null, sending: false, ticking: false, loading: null, timer: 0, els: null };

  const running = a => !!a && (a.state === 'searching' || a.state === 'writing');
  const onPage = () => UI.view === 'memory' && !document.hidden;
  const isOff = () => V.status?.search.mode === 'off';
  const logins = () => V.status?.accounts || [];
  const picking = () => V.status?.scope === 'own' && logins().length > 1;
  const picked = () => { const a = localStorage.getItem(ACCOUNT); return logins().includes(a) ? a : logins()[0]; };
  const wanted = () => !V.status || !!V.error || running(V.cur) || V.status.asks.some(running) || (!isOff() && !V.status.search.ready);

  const day = ts => ts ? new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const badge = a => a && logins().length > 1 ? h('span', { class: 'badge tag acc ' + a }, acct(a)) : null;
  const askNote = a => running(a) ? 'working…' : a.state === 'failed' ? 'failed' : a.found ? '' : 'not found';

  function load() {
    V.loading ||= (async () => {
      try {
        V.status = await api('memory/status');
        V.error = null;
        if (V.cur && !V.status.asks.some(a => a.id === V.cur.id)) V.cur = null;
        const busy = !V.cur && V.status.asks.find(running);
        if (busy) V.cur = { ...busy, sources: [] };
      } catch (e) { V.error = e.message; }
    })().finally(() => { V.loading = null; });
    return V.loading;
  }

  async function tick() {
    clearTimeout(V.timer);
    if (!onPage() || V.ticking) return;
    V.ticking = true;
    try {
      if (running(V.cur)) {
        const id = V.cur.id;
        try {
          const a = await api('memory/ask/' + encodeURIComponent(id));
          if (V.cur?.id === id) V.cur = a;
          if (!running(a)) await load();
        } catch (e) {
          if (e.status === 404 && V.cur?.id === id) V.cur = null;
        }
      } else if (wanted()) await load();
    } finally { V.ticking = false; }
    draw();
    clearTimeout(V.timer);
    if (onPage() && wanted()) V.timer = setTimeout(tick, running(V.cur) ? POLL_MS : INDEX_MS);
  }

  async function shown() {
    mount();
    draw();
    await load();
    draw();
    tick();
  }

  function paint() {
    mount();
    if (!V.status && !V.loading) shown();
    else draw();
  }

  function open() {
    if (TERM.open) closeTermPanel(false);
    if (UI.drawer) closeDrawer();
    goView('memory');
  }

  async function send(q, account) {
    q = q.trim();
    if (q.length < 3 || V.sending) return;
    V.sending = true;
    draw();
    try {
      const { id } = await api('memory/ask', { q, ...(account ? { account } : {}) });
      V.cur = { id, q, account, at: Date.now(), state: 'searching', sources: [] };
      if (V.els.input.value.trim() === q) V.els.input.value = '';
      await load();
    } catch (e) { toast(e.message, 'err'); }
    V.sending = false;
    draw();
    tick();
  }

  async function ask(q) {
    open();
    mount();
    await load();
    if (isOff() || q.trim().length < 3) { V.els.input.value = q; draw(); return; }
    send(q, picking() ? picked() : null);
  }

  async function show(id) {
    try { V.cur = await api('memory/ask/' + encodeURIComponent(id)); } catch (e) { toast(e.message, 'err'); return; }
    draw();
    V.els.result.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    tick();
  }

  async function forget(id) {
    try { await api('memory/forget', { id }); } catch (e) { if (e.status !== 404) return toast(e.message, 'err'); }
    if (V.cur?.id === id) V.cur = null;
    await load();
    draw();
  }

  const openSource = s => openTranscriptFile({ sessionId: s.sessionId, cwd: s.cwd, account: s.account, file: s.file, title: s.title, mtime: s.ts, uuid: s.uuid });

  function point(n) {
    const card = V.els.result.querySelector(`.mem-src[data-n="${n}"]`);
    card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    card.classList.add('mem-hit');
    setTimeout(() => card.classList.remove('mem-hit'), 2000);
  }

  function answerEl(a) {
    const el = h('div', { class: 'ttext mem-answer', html: mdLite(a.answer) });
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [];
    while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('a, code, pre, button')) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const parts = node.data.split(/\[(\d+)\]/);
      if (parts.length < 2) continue;
      node.replaceWith(...parts.map((p, i) => !(i % 2) ? p : a.sources.some(s => s.n === +p) ? h('button', { class: 'mem-ref', type: 'button', title: 'source ' + p, onclick: () => point(p) }, p) : `[${p}]`));
    }
    return el;
  }

  const source = s => h('button', { class: 'mem-src', type: 'button', 'data-n': s.n, title: 'open this conversation at that message', onclick: () => openSource(s) },
    h('span', { class: 'mem-src-h' }, h('span', { class: 'mem-n' }, String(s.n)), h('b', null, (s.cwd || '').split('/').filter(Boolean).pop() || 'unknown'), badge(s.account), h('span', { class: 'mem-date' }, day(s.ts))),
    h('span', { class: 'mem-title' }, s.title || s.sessionId.slice(0, 8)),
    h('span', { class: 'mem-quote' }, s.quote));

  function resultKids() {
    const a = V.cur;
    if (!a) return [];
    const head = h('div', { class: 'mem-q' }, h('b', null, a.q), h('span', { class: 'mem-meta' }, badge(a.account), h('span', null, day(a.at))));
    const step = (label, on, past) => h('div', { class: 'mem-step' + (on ? ' on' : past ? ' past' : '') }, on ? h('span', { class: 'spin' }) : past ? ico('check', 13) : h('span', { class: 'mem-dot' }), label);
    const body = running(a) ? [step('Searching your chats', a.state === 'searching', a.state === 'writing'), step('Writing the answer', a.state === 'writing', false)]
      : a.state === 'failed' ? [h('div', { class: 'mem-fail' }, ico('alert', 14), h('span', null, a.error || 'It did not work')), h('button', { class: 'btn sm mem-retry', type: 'button', disabled: V.sending, onclick: () => send(a.q, a.account) }, ico('refresh', 13), 'Try again')]
      : !a.answer ? [h('div', { class: 'mem-none' }, 'Not found in your chats.'), h('div', { class: 'mem-meta' }, 'Try other words, or the name of a file or a tool.')]
      : [answerEl(a)];
    return [h('div', { class: 'mem-card' }, head, ...body), ...(!running(a) && a.sources?.length ? [h('h4', { class: 'mem-h' }, 'Sources'), ...a.sources.map(source)] : [])];
  }

  function noteKids() {
    const s = V.status?.search;
    if (V.error) return [h('div', { class: 'mem-card mem-note' }, 'Could not reach the dashboard. Trying again.', h('span', { class: 'mem-meta' }, V.error))];
    if (!s) return [];
    if (s.mode === 'off') return [h('div', { class: 'mem-card mem-note' }, h('b', null, 'Memory needs the search program'), h('span', null, 'Build it with ', h('code', null, 'bin/recall-build.sh'), ', then restart the dashboard.'), h('span', { class: 'mem-meta' }, s.reason))];
    if (!s.ready) return [h('div', { class: 'mem-card mem-note' }, h('span', { class: 'spin' }), h('span', null, 'Search is not ready yet: the index of your chats is being built.'), s.lastError ? h('span', { class: 'mem-meta' }, s.lastError) : null)];
    return [];
  }

  function historyKids() {
    const list = (V.status?.asks || []).filter(a => a.id !== V.cur?.id);
    if (!list.length) return [];
    return [h('h4', { class: 'mem-h' }, 'Earlier questions'), ...list.map(a => h('div', { class: 'mem-old' },
      h('button', { class: 'mem-old-go', type: 'button', onclick: () => show(a.id) }, h('span', { class: 'mem-old-q' }, a.q), h('span', { class: 'mem-meta' }, badge(a.account), h('span', null, [day(a.at), askNote(a)].filter(Boolean).join(' · ')))),
      h('button', { class: 'btn ghost icon mem-forget', type: 'button', title: 'forget this question and its answer', 'aria-label': 'Forget', onclick: () => forget(a.id) }, ico('x', 15))))];
  }

  function pickerKids() {
    if (!picking()) return [];
    return [h('label', { class: 'mem-pick' }, h('span', null, 'Login'), h('select', { class: 'txt sm', onchange: e => localStorage.setItem(ACCOUNT, e.target.value) }, logins().map(a => h('option', { value: a, selected: a === picked() }, acct(a)))))];
  }

  function put(el, key, kids) {
    const k = JSON.stringify(key);
    if (el._key === k) return;
    el._key = k;
    el.replaceChildren(...kids());
  }

  function draw() {
    if (!V.els) return;
    const { note, pick, go, result, history } = V.els, s = V.status?.search, names = logins().map(acct);
    put(note, [V.error, s?.mode, s?.ready, s?.reason, s?.lastError], noteKids);
    put(pick, [V.status?.scope, names], pickerKids);
    put(result, [V.cur, V.sending, names], resultKids);
    put(history, [V.status?.asks, V.cur?.id, names], historyKids);
    go.disabled = V.sending || isOff();
  }

  function mount() {
    const root = $('#memory');
    if (V.els || !root) return;
    const submit = () => send(V.els.input.value, picking() ? picked() : null);
    const input = h('textarea', { class: 'txt mem-in', rows: 2, maxlength: 1000, placeholder: 'What do you want to find in your old chats?', 'aria-label': 'Question' });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!go.disabled) submit(); } });
    const go = h('button', { class: 'btn primary mem-go', type: 'button', onclick: submit }, 'Ask');
    const note = h('div'), pick = h('div'), result = h('div', { class: 'mem-list' }), history = h('div', { class: 'mem-list' });
    root.replaceChildren(h('h2', { class: 'mem-head' }, 'Memory'), note, h('div', { class: 'mem-card mem-ask' }, input, h('div', { class: 'mem-row' }, pick, go)), result, history);
    V.els = { input, go, note, pick, result, history };
  }

  document.addEventListener('visibilitychange', () => { if (onPage()) shown(); });
  window.addEventListener('online', () => { if (onPage()) tick(); });

  const paletteItems = () => [{ kind: 'action', label: 'Memory', sub: 'ask your old chats', icon: 'brain', hay: 'memory ask old chats recall history question', run: open, rank: 30 }];

  return { open, ask, shown, paint, paletteItems };
})();
