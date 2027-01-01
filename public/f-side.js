'use strict';
FEAT.side = (() => {
  const SHOWN_KEY = 'bd.side.shown';
  const WIDTH_KEY = 'bd.side.w';
  const POP_ROOM = 48;
  const MIN_W = 320;
  const MIN_CHAT = 360;
  const STEP = 40;
  const readShown = () => {
    try {
      const v = JSON.parse(localStorage.getItem(SHOWN_KEY) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  };
  const SHOWN = readShown();
  const readWidth = () => { try { return Number(localStorage.getItem(WIDTH_KEY)) || null; } catch { return null; } };
  const SIZE = { w: readWidth() };
  const blank = () => ({ state: 'idle', since: 0, pending: [], turn: null });
  const ST = { parent: null, name: null, es: null, turns: [], snap: blank(), asked: {}, put: new Set(), ui: null };

  const UNSENT = {}, SAME_MS = 120000, LOST_MS = 60000;

  const isPhone = () => matchMedia('(max-width: 900px)').matches;
  const sideOf = parent => ((S.runtime && S.runtime.sides) || {})[parent] || null;
  const persist = () => { try { localStorage.setItem(SHOWN_KEY, JSON.stringify(SHOWN)); } catch {} };
  const answerText = turn => (turn.steps || []).filter(st => st.k === 'text').map(st => st.text).join('\n\n');
  const now = () => Date.now() + (api.ahead || 0);
  const waiting = q => !!q && q.step !== 'over';
  const working = () => ST.snap.state === 'working' || waiting(ST.asked[ST.parent]);
  const panelEl = () => $('#side-panel:not(.leaving)');
  const maxWidth = room => Math.max(MIN_W, room - MIN_CHAT);
  const clampWidth = (w, room) => Math.max(MIN_W, Math.min(w, maxWidth(room)));

  function fit() {
    const main = $('.termmain'), panel = panelEl();
    if (!main || !panel || isPhone()) return;
    if (SIZE.w) main.style.setProperty('--side-w', clampWidth(SIZE.w, main.clientWidth) + 'px'); else main.style.removeProperty('--side-w');
    const grip = panel.querySelector('.side-grip');
    if (!grip) return;
    grip.setAttribute('aria-valuemin', MIN_W);
    grip.setAttribute('aria-valuemax', maxWidth(main.clientWidth));
    grip.setAttribute('aria-valuenow', panel.offsetWidth);
  }

  function setWidth(w) {
    SIZE.w = w && clampWidth(w, $('.termmain').clientWidth);
    fit();
  }

  function saveWidth() {
    try { if (SIZE.w) localStorage.setItem(WIDTH_KEY, SIZE.w); else localStorage.removeItem(WIDTH_KEY); } catch {}
    window.dispatchEvent(new Event('resize'));
  }

  function drag(ev) {
    if (ev.button) return;
    ev.preventDefault();
    const grip = ev.currentTarget, x0 = ev.clientX, w0 = grip.parentElement.offsetWidth;
    grip.setPointerCapture(ev.pointerId);
    grip.classList.add('on');
    const move = e => { if (e.clientX !== x0 || SIZE.w) setWidth(w0 + x0 - e.clientX); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', () => { grip.removeEventListener('pointermove', move); grip.classList.remove('on'); saveWidth(); }, { once: true });
  }

  function gripKey(ev) {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    setWidth(panelEl().offsetWidth + (ev.key === 'ArrowLeft' ? STEP : -STEP));
    saveWidth();
  }

  const gripEl = () => h('div', { class: 'side-grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize the side chat', tabindex: '0', title: 'Drag to resize, double-click to reset', onpointerdown: drag, onkeydown: gripKey, ondblclick: () => { setWidth(null); saveWidth(); } });

  function closeStream() {
    if (ST.es) ST.es.close();
    Object.assign(ST, { es: null, name: null, turns: [], snap: blank() });
    ST.put.clear();
    if (ST.ui) ST.ui.confirm.classList.add('hidden');
  }

  async function refresh(tries = 0) {
    const { name, parent, turns } = ST, at = sideOf(parent)?.at || 0;
    if (!name) return;
    const t = await api(`transcript/${encodeURIComponent(name)}?n=40`).catch(() => null);
    if (ST.name !== name) return;
    if (ST.turns !== turns) return refresh(tries);
    if (t) ST.turns = t.turns.filter(x => (x.ts || 0) >= at);
    const done = !!t && settle(tries >= LIVE_BACKOFF.length);
    patch();
    if (!done) setTimeout(() => { if (ST.name === name) refresh(tries + 1); }, LIVE_BACKOFF[Math.min(tries, LIVE_BACKOFF.length - 1)]);
  }

  function settle(last) {
    const { snap, asked, parent } = ST, q = asked[parent], turn = snap.turn;
    const since = at => ST.turns.filter(x => (x.ts || 0) >= at);
    if (q && since(q.at - (api.ahead == null ? 60000 : 5000)).some(x => x.role !== 'assistant' && x.role !== 'event' && !q.seen.includes(x.id))) delete asked[parent];
    if (turn?.over) {
      const said = turn.text.trim().split('\n\n').pop(), got = since(turn.startedAt).filter(x => x.role !== 'user');
      if (got.some(x => x.status === 'interrupted' || answerText(x).includes(said)) || (last && got.length)) snap.turn = null;
    }
    return last || !(snap.turn?.over || asked[parent]?.step === 'over');
  }

  function stream(name, tries = 0) {
    if (ST.name !== name) closeStream();
    if (ST.es) ST.es.close();
    ST.name = name;
    let quiet = 0;
    const es = ST.es = new EventSource('/api/hl-live/' + encodeURIComponent(name));
    const again = () => { if (ST.es === es) stream(name, tries + 1); };
    const heard = () => { clearTimeout(quiet); quiet = setTimeout(again, HL_QUIET); };
    const on = (ev, fn) => es.addEventListener(ev, e => { if (ST.es !== es) return; heard(); let o; try { o = JSON.parse(e.data); } catch { return; } fn(o); });
    const live = () => { const { snap } = ST; if (!snap.turn || snap.turn.over) snap.turn = { startedAt: snap.since || now(), text: '' }; return snap.turn; };
    const end = state => {
      const { snap } = ST, q = ST.asked[ST.parent];
      Object.assign(snap, { state, pending: [], turn: snap.turn && { ...snap.turn, over: true } });
      if (q?.step === 'sent') q.step = 'over';
      refresh(); patch();
    };
    const dropped = o => { const q = ST.asked[ST.parent]; if (q && q.step !== 'sending' && (o.dropped || []).some(d => d.msgId === q.id)) giveBack(ST.parent, q, new Error('Claude did not take in the question')); };
    heard();
    on('ping', () => {});
    on('snapshot', o => {
      tries = 0;
      const old = ST.snap.turn;
      ST.snap = { state: o.state, since: o.since, pending: o.pending || [], turn: o.turn || (old && { ...old, over: true }) };
      dropped(o);
      if (o.state === 'working') refresh(); else end(o.state);
    });
    on('inbox', dropped);
    on('delta', o => { live().text += o.text; patch(); });
    on('block', () => { const { turn } = ST.snap; if (turn && turn.text) turn.text += '\n\n'; });
    on('state', o => {
      if (o.state !== 'working') { if (ST.snap.state === 'working') end(o.state); return; }
      Object.assign(ST.snap, { state: o.state, since: o.since });
      const q = ST.asked[ST.parent];
      if (q) q.step = 'sent';
      patch();
    });
    on('result', () => end('idle'));
    on('gone', () => end('gone'));
    on('pending', o => { ST.snap.pending = [...ST.snap.pending.filter(x => x.rid !== o.req.rid), o.req]; patch(); });
    on('resolved', o => { ST.snap.pending = ST.snap.pending.filter(x => x.rid !== o.rid); patch(); });
    es.addEventListener('error', () => { if (es.readyState === EventSource.CLOSED) setTimeout(again, LIVE_BACKOFF[Math.min(tries, LIVE_BACKOFF.length - 1)]); });
  }

  async function ask(text) {
    const parent = ST.parent, last = UNSENT[parent], id = last?.text === text && Date.now() - last.at < SAME_MS ? last.id : FEAT.outbox.newId();
    delete UNSENT[parent];
    const q = ST.asked[parent] = { text, id, at: now(), seen: ST.turns.map(t => t.id), step: 'sending' };
    patch();
    try {
      const { name } = sideOf(parent) || await api('side-open', { session: parent });
      await api('send', { session: name, text, msgId: id });
      if (q.step !== 'sending') return;
      q.step = 'sent';
      if (ST.parent === parent) refresh();
    } catch (e) { if (q.step === 'sending' && ST.asked[parent] === q) giveBack(parent, q, e); }
  }

  function giveBack(parent, { text, id }, e) {
    delete ST.asked[parent];
    UNSENT[parent] = { ...UNSENT[parent], text, id, at: Date.now() };
    toast(e.message, 'err');
    draft(parent, typed => typed.trim() ? text + '\n' + typed : text);
    if (ST.parent === parent) patch();
  }

  function draft(parent, change) {
    const ta = ST.parent === parent && ST.ui?.ta;
    if (!ta) { UNSENT[parent] = { ...UNSENT[parent], typed: change(UNSENT[parent]?.typed || '') }; return; }
    ta.value = change(ta.value);
    grow(ta);
  }

  async function discard() {
    const name = ST.name; const parent = ST.parent;
    closeStream();
    delete ST.asked[parent];
    delete SHOWN[parent];
    persist();
    try { await api('stop', { session: name }); } catch (e) { toast('Discard failed: ' + e.message, 'err'); }
    sync();
  }

  function hide() {
    SHOWN[ST.parent] = false;
    persist();
    sync();
  }

  function putInto(text, key) {
    FEAT.quotes.add(ST.parent, text);
    if (key) ST.put.add(key);
    if (isPhone()) hide(); else patch();
  }

  const copy = async text => { const ok = await FEAT.preview.copyText(text); toast(ok ? 'Copied' : 'copy failed', ok ? 'ok' : 'err'); };

  function answerBlock(turn) {
    const text = answerText(turn);
    const done = ST.put.has(turn.ts);
    return h('div', { class: 'side-ans' }, convTurn(turn, ST.name),
      h('div', { class: 'side-acts' },
        done ? h('button', { class: 'btn sm done', disabled: true }, ico('check', 15), 'Added to message')
          : h('button', { class: 'btn sm primary', onclick: () => putInto(text, turn.ts) }, ico('plus', 15), 'Put into chat'),
        h('button', { class: 'btn sm', onclick: () => copy(text) }, ico('copy', 15), 'Copy'),
        h('span', { class: 'dim side-hint' }, 'whole answer · select text to put a part')));
  }

  const keyed = (key, make) => [...ST.ui.body.children].find(el => el._key === key) || Object.assign(make(), { _key: key });

  const turnEl = turn => keyed(JSON.stringify([turn.h || turn.id, ST.put.has(turn.ts)]), () => turn.role === 'assistant' ? answerBlock(turn) : convTurn(turn, ST.name));

  function askEl(req) {
    return keyed(JSON.stringify([req.rid, req.at, planOf(req), askWaits(req)]), () => askCard(ST.name, req, refresh));
  }

  function liveEl(turn) {
    const el = keyed('live', () => h('div', { class: 'turn assistant' }, h('span', { class: 'lmark hidden' }), h('div', { class: 'ltools hidden' }), h('div', { class: 'ttext ltext' })));
    fillLive(el, { text: turn.text, tools: [] });
    return el;
  }

  function workingRow(q) {
    const since = String(waiting(q) ? q.at : ST.turns.findLast(t => t.role === 'user')?.ts || ST.snap.since);
    const el = keyed('work', () => h('div', { class: 'side-meta' }, h('span', { class: 'lmark claude', role: 'img', 'aria-label': 'Claude' }, FEAT.dots.mark()), h('span', null, 'Working for ', h('span', { class: 'wtimer' }))));
    const timer = el.querySelector('.wtimer');
    if (timer.dataset.since !== since) { timer.dataset.since = since; timer.textContent = elapsedTxt(+since); }
    return el;
  }

  function bodyItems() {
    const { turn, pending } = ST.snap, q = ST.asked[ST.parent];
    const items = ST.turns.filter(t => !(turn && t.role === 'assistant' && (t.ts || 0) >= turn.startedAt)).map(turnEl);
    const asked = q ? [keyed('asked ' + q.id, () => h('div', { class: 'turn user' }, h('div', { class: 'ttext', html: mdLite(q.text) })))] : [];
    const live = turn && turn.text.trim() ? [liveEl(turn)] : [];
    items.push(...(turn?.over && waiting(q) ? [...live, ...asked] : [...asked, ...live]));
    if (pending[0]) items.push(askEl(pending[0]));
    else if (working()) items.push(workingRow(q));
    if (!items.length) items.push(keyed('empty', () => h('div', { class: 'dim side-empty' }, 'Ask a quick question. It runs in a copy of this chat and nothing is written back to it.')));
    return items;
  }

  function confirmCard() {
    const el = h('div', { class: 'side-confirm hidden' }, h('div', { class: 'side-card' },
      h('h4', null, 'Discard this side chat?'),
      h('p', null, 'The question and the answer are deleted. Nothing from it was added to the main chat.'),
      h('div', { class: 'side-row' },
        h('button', { class: 'btn sm', onclick: () => el.classList.add('hidden') }, 'Keep'),
        h('button', { class: 'btn sm red', onclick: discard }, ico('trash', 14), 'Discard'))));
    return el;
  }

  function follow(body, change) {
    const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 60;
    change();
    if (atBottom) body.scrollTop = body.scrollHeight;
  }

  function patch() {
    const { ui } = ST; if (!ui) return;
    ui.discard.classList.toggle('hidden', !ST.name);
    ui.busy.classList.toggle('hidden', !isBusy(claudeOf(ST.parent)));
    ui.button.classList.toggle('stop', ST.snap.state === 'working');
    ui.held = !!ST.name && chatSelected(ui.body);
    if (!ui.held) follow(ui.body, () => syncChildren(ui.body, bodyItems()));
  }

  const grow = ta => { ta.style.height = '0px'; ta.style.height = ta.scrollHeight + 2 + 'px'; };

  async function attachFiles(files) {
    const { parent } = ST;
    for (const f of [...files].filter(Boolean)) {
      try { const p = await uploadFile(f, { session: parent }); draft(parent, typed => (typed ? typed.replace(/\s*$/, ' ') : '') + p + ' '); } catch (e) { toast('upload failed: ' + e.message, 'err'); }
    }
    if (ST.parent === parent) ST.ui?.ta.focus();
  }

  function composer() {
    const { parent } = ST;
    const ta = h('textarea', { class: 'side-ta', rows: 1, placeholder: 'Ask a side question…', enterkeyhint: 'send' });
    if (UNSENT[parent]?.typed) { ta.value = UNSENT[parent].typed; requestAnimationFrame(() => grow(ta)); }
    const keys = FEAT.keys.guard('side:' + parent, parent, {
      place: card => el.before(card),
      change: fn => draft(parent, fn),
      insert: text => { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); grow(ta); ta.focus(); },
      focus: () => ta.focus(),
      again: () => send(),
    });
    const send = () => {
      const text = ta.value.trim();
      if (!text || working() || keys.stops(text, 'send')) return;
      ta.value = '';
      grow(ta);
      ask(text);
    };
    ta.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); send(); } });
    ta.addEventListener('input', () => grow(ta));
    ta.addEventListener('paste', ev => { const dt = ev.clipboardData; if (!dt) return; const text = dt.getData('text/plain'); if (keys.paste(text)) { ev.preventDefault(); return; } if (text) return; const files = [...(dt.files || [])]; if (files.length) { ev.preventDefault(); attachFiles(files); } });
    const fileIn = h('input', { type: 'file', multiple: true, style: 'display:none' });
    fileIn.addEventListener('change', () => { const files = [...fileIn.files]; fileIn.value = ''; attachFiles(files); });
    const clip = h('button', { class: 'side-clip', 'aria-label': 'attach files', title: 'Attach files (or drop / paste them here)', onclick: () => fileIn.click() }, ico('clip', 16));
    const button = h('button', { class: 'csend primary side-send', 'aria-label': 'send', onclick: () => { if (ST.snap.state === 'working') api('key', { session: ST.name, key: 'esc' }).catch(e => toast(e.message, 'err')); else send(); } }, ico('send', 16), h('i'));
    const el = h('div', { class: 'side-comp' }, clip, ta, button, fileIn);
    return { el, ta, button, keys };
  }

  function selectionText() {
    const sel = getSelection();
    const body = ST.ui && ST.ui.body;
    if (!sel || sel.isCollapsed || !body || !body.contains(sel.anchorNode) || !body.contains(sel.focusNode)) return null;
    return sel;
  }

  function onSelect() {
    const panel = panelEl();
    if (!ST.ui || !panel) return;
    if (ST.ui.held) patch();
    const { pop } = ST.ui, sel = selectionText();
    if (!sel || !sel.toString().trim()) { pop.classList.add('hidden'); return; }
    const r = sel.getRangeAt(0).getBoundingClientRect(); const pr = panel.getBoundingClientRect();
    pop.classList.remove('hidden');
    const above = r.top - pr.top - POP_ROOM;
    pop.style.top = (above >= 0 ? above : r.bottom - pr.top + 8) + 'px';
    pop.style.left = Math.max(8, Math.min(r.left - pr.left, pr.width - pop.offsetWidth - 8)) + 'px';
  }

  function popover() {
    const keep = ev => ev.preventDefault();
    const take = fn => () => { const sel = selectionText(), { pop } = ST.ui; if (sel) fn(sel.toString().trim()); getSelection().removeAllRanges(); pop.classList.add('hidden'); };
    return h('div', { class: 'side-pop hidden' },
      h('button', { class: 'pri', onmousedown: keep, onclick: take(text => putInto(text)) }, ico('plus', 14), 'Put selection into chat'),
      h('button', { onmousedown: keep, onclick: take(copy) }, ico('copy', 14), 'Copy'));
  }

  function build() {
    const phone = isPhone(), { el: comp, ta, button, keys } = composer(), confirm = confirmCard(), pop = popover();
    const discard = h('button', { class: 'side-tx danger', title: 'Delete this side chat', onclick: () => confirm.classList.remove('hidden') }, ico('trash', 15), h('span', { class: 'side-lbl' }, 'Discard'));
    const busy = phone ? h('div', { class: 'side-main' }, h('i'), 'Main chat is working') : h('span', { class: 'side-live' }, h('i'), 'Main chat still working');
    const body = h('div', { class: 'side-body' });
    const view = h('div', { class: 'side-view' },
      h('div', { class: 'side-head' }, ico('sideChat', 16), h('b', null, 'Side chat'), h('span', { class: 'side-badge' }, 'not saved to chat'), h('span', { style: 'flex:1' }), discard,
        h('button', { class: 'side-x', 'aria-label': 'hide side chat', title: 'Hide, keeps the side chat', onclick: hide }, ico('x', 16))),
      phone ? busy : h('div', { class: 'side-sub' }, h('span', null, 'Fork of this chat · writes nothing back'), h('span', { style: 'flex:1' }), busy),
      body, confirm);
    ST.ui = { body, discard, busy, confirm, pop, ta, button, held: false };
    const panel = h('div', { id: 'side-panel', class: 'side-panel' + (phone ? ' sheet' : '') }, phone ? null : gripEl(), view, comp, pop);
    keys.shown();
    panel.addEventListener('dragover', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; });
    panel.addEventListener('drop', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); attachFiles(ev.dataTransfer.files); });
    return panel;
  }

  function keepTyped() {
    if (ST.ui) UNSENT[ST.parent] = { ...UNSENT[ST.parent], typed: ST.ui.ta.value };
    ST.ui = null;
  }

  function teardown(slide) {
    const el = panelEl();
    keepTyped();
    if (el && slide) { el.classList.add('leaving'); setTimeout(() => el.remove(), 240); } else if (el) el.remove();
    const main = $('.termmain');
    if (main && main.classList.contains('side-open')) FEAT.pane.glide(() => main.classList.remove('side-open'));
    closeStream();
    ST.parent = null;
  }

  function sync() {
    const main = $('.termmain');
    const parent = TERM.active;
    const wanted = !!(main && TERM.open && parent && chatMode(parent) && SHOWN[parent]);
    if (!wanted) { if (ST.parent) teardown(TERM.open && ST.parent === parent); return; }
    if (ST.parent !== parent) { teardown(); ST.parent = parent; }
    const side = sideOf(parent), q = ST.asked[parent];
    if (side && ST.name !== side.name) stream(side.name);
    if (!side && ST.name) closeStream();
    if (!side && q && q.step !== 'sending' && now() - q.at > LOST_MS) giveBack(parent, q, new Error('The side chat did not open'));
    const phone = isPhone(), old = panelEl();
    if (!old || old.classList.contains('sheet') !== phone) {
      const typing = !!ST.ui && document.activeElement === ST.ui.ta;
      keepTyped();
      if (old) old.remove();
      const el = build();
      if (phone) { document.body.append(el); main.classList.remove('side-open'); } else FEAT.pane.glide(() => { main.append(el); main.classList.add('side-open'); });
      if (typing) ST.ui.ta.focus({ preventScroll: true });
      window.dispatchEvent(new Event('resize'));
    }
    fit();
    patch();
  }

  function open(parent = TERM.active) {
    if (!parent) return;
    if (!TERM.open || TERM.active !== parent) openTerm(parent);
    SHOWN[parent] = true;
    persist();
    if (!isPhone()) feat('rightOpen', 'side');
    sync();
    if (!isPhone()) panelEl()?.querySelector('.side-ta')?.focus({ preventScroll: true });
  }

  function toggle() {
    const parent = TERM.active; if (!parent) return;
    if (SHOWN[parent]) { SHOWN[parent] = false; persist(); sync(); } else open();
  }

  function railMenu(name, sess, cl) {
    if (!cl || !cl.sessionId || cl.mode !== 'chat' || isCodexChat(cl)) return null;
    return [{ label: sideOf(name) ? 'Show side chat' : 'Side chat', sub: 'ask a quick question in a copy of this chat', icon: ico('sideChat', 15), onclick: () => open(name) }];
  }

  function termBar(name) {
    const cl = claudeOf(name);
    if (!cl || cl.mode !== 'chat' || !cl.sessionId || isCodexChat(cl)) return null;
    const side = sideOf(name); const on = !!SHOWN[name];
    return h('button', { class: 'btn sm ghost side-btn' + (on ? ' on' : ''), title: 'Side chat — ask a quick question in a copy of this chat', 'aria-pressed': on ? 'true' : 'false', onclick: toggle },
      ico('sideChat', 15), side ? h('i', { class: 'side-dot' + (isBusy(claudeOf(side.name)) ? ' work' : '') }) : null);
  }

  const termBarKey = () => { const name = TERM.active; return [name && !!SHOWN[name], name && sideOf(name)?.name || '']; };
  const rightOpen = which => { if (which !== 'side' && ST.parent && !isPhone() && SHOWN[ST.parent]) { SHOWN[ST.parent] = false; persist(); sync(); } };
  const wake = () => { if (!document.hidden && ST.es) stream(ST.name); };

  document.addEventListener('selectionchange', onSelect);
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);
  window.addEventListener('resize', fit);
  document.addEventListener('keydown', ev => {
    if (ev.key.toLowerCase() !== 'l' || !ev.shiftKey || !(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.isComposing) return;
    if (!TERM.open || !TERM.active || !chatMode(TERM.active)) return;
    ev.preventDefault();
    toggle();
  }, true);

  return { railMenu, termBar, termBarKey, termShown: sync, onState: sync, rightOpen, open, toggle };
})();
