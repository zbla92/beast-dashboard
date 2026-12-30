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
  const ST = { parent: null, name: null, es: null, turns: [], pending: [], card: null, text: '', busy: false, asked: '', askedAt: 0, queued: '', confirm: false, put: new Set(), sig: '', view: null, composer: null, pop: null, seq: 0 };

  const UNSENT = {}, SAME_MS = 120000;

  const isPhone = () => matchMedia('(max-width: 900px)').matches;
  const sideOf = parent => ((S.runtime && S.runtime.sides) || {})[parent] || null;
  const persist = () => { try { localStorage.setItem(SHOWN_KEY, JSON.stringify(SHOWN)); } catch {} };
  const answerText = turn => (turn.steps || []).filter(st => st.k === 'text').map(st => st.text).join('\n\n');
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
    Object.assign(ST, { es: null, name: null, turns: [], pending: [], card: null, text: '', busy: false, asked: '', confirm: false });
    ST.put.clear();
  }

  async function refresh() {
    const name = ST.name; const at = sideOf(ST.parent)?.at || 0;
    try {
      const t = await api(`transcript/${encodeURIComponent(name)}?n=40`);
      if (ST.name !== name) return;
      ST.turns = t.turns.filter(x => (x.ts || 0) >= at);
      if (ST.turns.some(x => x.role === 'user' && x.text.trim() === ST.asked.trim())) ST.asked = '';
      paint();
    } catch {}
  }

  function stream(name) {
    const asked = ST.asked;
    closeStream();
    Object.assign(ST, { name, asked });
    const es = ST.es = new EventSource('/api/hl-live/' + encodeURIComponent(name));
    const on = (ev, fn) => es.addEventListener(ev, e => { if (ST.es !== es) return; let o; try { o = JSON.parse(e.data); } catch { return; } fn(o); });
    const idle = () => { ST.busy = false; ST.text = ''; ST.pending = []; refresh(); };
    on('snapshot', o => { ST.busy = o.state === 'working'; ST.text = o.turn ? o.turn.text : ''; ST.pending = o.pending || []; refresh(); });
    on('delta', o => { ST.text += o.text; paint(); });
    on('block', () => { if (ST.text) ST.text += '\n\n'; });
    on('state', o => { if (o.state === 'working') { ST.busy = true; paint(); } else idle(); });
    on('result', idle);
    on('pending', o => { ST.pending = [...ST.pending.filter(x => x.rid !== o.req.rid), o.req]; paint(); });
    on('resolved', o => { ST.pending = ST.pending.filter(x => x.rid !== o.rid); paint(); });
  }

  async function ask(text) {
    const parent = ST.parent, last = UNSENT[parent], id = last?.text === text && Date.now() - last.at < SAME_MS ? last.id : FEAT.outbox.newId();
    delete UNSENT[parent];
    ST.asked = text; ST.askedAt = Date.now();
    paint();
    try {
      if (sideOf(parent)) await api('send', { session: sideOf(parent).name, text, msgId: id });
      else { await api('side-open', { session: parent }); ST.queued = { text, id }; }
    } catch (e) { giveBack(parent, text, id, e); }
  }

  function giveBack(parent, text, id, e) {
    UNSENT[parent] = { text, id, at: Date.now() };
    toast(e.message, 'err');
    if (ST.parent !== parent) return;
    ST.asked = ''; ST.queued = '';
    const ta = ST.composer?.querySelector('.side-ta');
    if (ta) { ta.value = ta.value.trim() ? text + '\n' + ta.value : text; grow(ta); }
    paint();
  }

  async function discard() {
    const name = ST.name; const parent = ST.parent;
    closeStream();
    delete SHOWN[parent];
    persist();
    try { await api('stop', { session: name }); } catch (e) { toast('Discard failed: ' + e.message, 'err'); }
    sync(true);
  }

  function hide() {
    SHOWN[ST.parent] = false;
    persist();
    sync(true);
  }

  function putInto(text, key) {
    FEAT.quotes.add(ST.parent, text);
    if (key) ST.put.add(key);
    if (isPhone()) hide(); else paint();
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

  function askEl(req) {
    const key = JSON.stringify([req.rid, req.at, planOf(req), askWaits(req)]);
    if (!ST.card || ST.card.key !== key) ST.card = { key, el: askCard(ST.name, req, refresh) };
    return ST.card.el;
  }

  function workingRow() {
    const since = ST.asked ? ST.askedAt : ST.turns.findLast(t => t.role === 'user')?.ts;
    return h('div', { class: 'side-meta' }, h('span', { class: 'lmark claude', role: 'img', 'aria-label': 'Claude' }, FEAT.dots.mark()),
      h('span', null, 'Working', since ? [' for ', h('span', { class: 'wtimer', 'data-since': since }, elapsedTxt(since))] : '…'));
  }

  function bodyItems() {
    const items = ST.turns.map((t, i) => t.role === 'assistant' && !(ST.busy && i === ST.turns.length - 1) ? answerBlock(t) : convTurn(t, ST.name));
    if (ST.asked) items.push(h('div', { class: 'turn user' }, h('div', { class: 'ttext', html: mdLite(ST.asked) })));
    if (ST.text) items.push(h('div', { class: 'turn assistant' }, h('div', { class: 'ttext', html: mdLite(ST.text, true) })));
    if (ST.pending[0]) items.push(askEl(ST.pending[0]));
    else if (ST.busy || ST.asked) items.push(workingRow());
    if (!items.length) items.push(h('div', { class: 'dim side-empty' }, 'Ask a quick question. It runs in a copy of this chat and nothing is written back to it.'));
    return items;
  }

  function confirmCard() {
    return h('div', { class: 'side-confirm' }, h('div', { class: 'side-card' },
      h('h4', null, 'Discard this side chat?'),
      h('p', null, 'The question and the answer are deleted. Nothing from it was added to the main chat.'),
      h('div', { class: 'side-row' },
        h('button', { class: 'btn sm', onclick: () => { ST.confirm = false; paint(); } }, 'Keep'),
        h('button', { class: 'btn sm red', onclick: discard }, ico('trash', 14), 'Discard'))));
  }

  function paint() {
    const view = ST.view; if (!view) return;
    const prev = view.querySelector('.side-body');
    const atBottom = !prev || prev.scrollHeight - prev.scrollTop - prev.clientHeight < 60;
    const top = prev ? prev.scrollTop : 0;
    const body = h('div', { class: 'side-body' }, ...bodyItems());
    const busy = isBusy(claudeOf(ST.parent));
    const parts = [
      h('div', { class: 'side-head' }, ico('sideChat', 16), h('b', null, 'Side chat'), h('span', { class: 'side-badge' }, 'not saved to chat'), h('span', { style: 'flex:1' }),
        ST.name ? h('button', { class: 'side-tx danger', title: 'Delete this side chat', onclick: () => { ST.confirm = true; paint(); } }, ico('trash', 15), h('span', { class: 'side-lbl' }, 'Discard')) : null,
        h('button', { class: 'side-x', 'aria-label': 'hide side chat', title: 'Hide, keeps the side chat', onclick: hide }, ico('x', 16))),
      isPhone() ? busy && h('div', { class: 'side-main' }, h('i'), 'Main chat is working')
        : h('div', { class: 'side-sub' }, h('span', null, 'Fork of this chat · writes nothing back'), h('span', { style: 'flex:1' }), busy && h('span', { class: 'side-live' }, h('i'), 'Main chat still working')),
      body,
      ST.confirm && confirmCard()];
    view.replaceChildren(...parts.filter(Boolean));
    body.scrollTop = atBottom ? body.scrollHeight : top;
    if (ST.composer) ST.composer.querySelector('.side-send').classList.toggle('stop', ST.busy);
  }

  const grow = ta => { ta.style.height = '0px'; ta.style.height = ta.scrollHeight + 2 + 'px'; };

  async function attachFiles(files) {
    const ta = ST.composer && ST.composer.querySelector('.side-ta');
    if (!ta) return;
    for (const f of [...files].filter(Boolean)) {
      try { const p = await uploadFile(f, { session: ST.parent }); ta.value = (ta.value ? ta.value.replace(/\s*$/, ' ') : '') + p + ' '; grow(ta); } catch (e) { toast('upload failed: ' + e.message, 'err'); }
    }
    ta.focus();
  }

  function composer() {
    const ta = h('textarea', { class: 'side-ta', rows: 1, placeholder: 'Ask a side question…', enterkeyhint: 'send' });
    if (UNSENT[ST.parent]) { ta.value = UNSENT[ST.parent].text; requestAnimationFrame(() => grow(ta)); }
    const keys = FEAT.keys.guard('side:' + ST.parent, ST.parent, {
      place: card => el.before(card),
      change: fn => { ta.value = fn(ta.value); grow(ta); },
      insert: text => { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); grow(ta); ta.focus(); },
      focus: () => ta.focus(),
      again: () => send(),
    });
    ST.keys = keys;
    const send = () => {
      const text = ta.value.trim();
      if (!text || ST.busy || ST.asked || keys.stops(text, 'send')) return;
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
    const button = h('button', { class: 'csend primary side-send', 'aria-label': 'send', onclick: () => { if (ST.busy) api('key', { session: ST.name, key: 'esc' }).catch(e => toast(e.message, 'err')); else send(); } }, ico('send', 16), h('i'));
    const el = h('div', { class: 'side-comp' }, clip, ta, button, fileIn);
    return el;
  }

  function selectionText() {
    const sel = getSelection();
    const body = ST.view && ST.view.querySelector('.side-body');
    if (!sel || sel.isCollapsed || !body || !body.contains(sel.anchorNode) || !body.contains(sel.focusNode)) return null;
    return sel;
  }

  function onSelect() {
    const pop = ST.pop; const panel = panelEl();
    if (!pop || !panel) return;
    const sel = selectionText();
    if (!sel || !sel.toString().trim()) { pop.classList.add('hidden'); return; }
    const r = sel.getRangeAt(0).getBoundingClientRect(); const pr = panel.getBoundingClientRect();
    pop.classList.remove('hidden');
    const above = r.top - pr.top - POP_ROOM;
    pop.style.top = (above >= 0 ? above : r.bottom - pr.top + 8) + 'px';
    pop.style.left = Math.max(8, Math.min(r.left - pr.left, pr.width - pop.offsetWidth - 8)) + 'px';
  }

  function popover() {
    const keep = ev => ev.preventDefault();
    const take = fn => () => { const sel = selectionText(); if (sel) fn(sel.toString().trim()); getSelection().removeAllRanges(); ST.pop.classList.add('hidden'); };
    return h('div', { class: 'side-pop hidden' },
      h('button', { class: 'pri', onmousedown: keep, onclick: take(text => putInto(text)) }, ico('plus', 14), 'Put selection into chat'),
      h('button', { onmousedown: keep, onclick: take(copy) }, ico('copy', 14), 'Copy'));
  }

  function build() {
    ST.view = h('div', { class: 'side-view' });
    ST.composer = composer();
    ST.pop = popover();
    const panel = h('div', { id: 'side-panel', class: 'side-panel' + (isPhone() ? ' sheet' : '') }, isPhone() ? null : gripEl(), ST.view, ST.composer, ST.pop);
    ST.keys.shown();
    panel.addEventListener('dragover', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; });
    panel.addEventListener('drop', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); attachFiles(ev.dataTransfer.files); });
    return panel;
  }

  function teardown(slide) {
    const el = panelEl();
    if (el && slide) { el.classList.add('leaving'); setTimeout(() => el.remove(), 240); } else if (el) el.remove();
    const main = $('.termmain');
    if (main && main.classList.contains('side-open')) FEAT.pane.glide(() => main.classList.remove('side-open'));
    closeStream();
    Object.assign(ST, { parent: null, view: null, composer: null, pop: null, sig: '' });
  }

  function sync(force) {
    const main = $('.termmain');
    const parent = TERM.active;
    const wanted = !!(main && TERM.open && parent && chatMode(parent) && SHOWN[parent]);
    if (!wanted) { if (panelEl()) teardown(TERM.open && ST.parent === parent); return; }
    fit();
    const side = sideOf(parent);
    if (ST.queued && side) { const { text, id } = ST.queued; ST.queued = ''; api('send', { session: side.name, text, msgId: id }).catch(e => giveBack(parent, text, id, e)); }
    const phone = isPhone();
    const sig = JSON.stringify([parent, side && side.name, phone, isBusy(claudeOf(parent))]);
    if (sig === ST.sig && !force && panelEl()) return;
    ST.sig = sig;
    if (ST.parent !== parent) { teardown(); ST.parent = parent; }
    if (side && ST.name !== side.name) stream(side.name);
    if (!side && ST.name) closeStream();
    const old = panelEl();
    if (!old || old.classList.contains('sheet') !== phone) {
      if (old) old.remove();
      const el = build();
      if (phone) document.body.append(el); else FEAT.pane.glide(() => { main.append(el); main.classList.add('side-open'); });
    }
    if (phone) main.classList.remove('side-open');
    fit();
    paint();
    window.dispatchEvent(new Event('resize'));
  }

  function open(parent = TERM.active) {
    if (!parent) return;
    if (!TERM.open || TERM.active !== parent) openTerm(parent);
    SHOWN[parent] = true;
    persist();
    if (!isPhone()) feat('rightOpen', 'side');
    sync(true);
    if (!isPhone()) ST.composer?.querySelector('.side-ta')?.focus({ preventScroll: true });
  }

  function toggle() {
    const parent = TERM.active; if (!parent) return;
    if (SHOWN[parent]) { SHOWN[parent] = false; persist(); sync(true); } else open();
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
  const rightOpen = which => { if (which !== 'side' && ST.parent && !isPhone() && SHOWN[ST.parent]) { SHOWN[ST.parent] = false; persist(); sync(true); } };

  document.addEventListener('selectionchange', onSelect);
  window.addEventListener('resize', fit);
  document.addEventListener('keydown', ev => {
    if (ev.key.toLowerCase() !== 'l' || !ev.shiftKey || !(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.isComposing) return;
    if (!TERM.open || !TERM.active || !chatMode(TERM.active)) return;
    ev.preventDefault();
    toggle();
  }, true);

  return { railMenu, termBar, termBarKey, termShown: () => sync(), onState: () => sync(), rightOpen, open, toggle };
})();
