'use strict';
FEAT.peek = (() => {
  const { stack, stat, letter, icon, lines, rootForPath, rootInfo, sessionRoots, wsOf, pending, detail, changed } = FEAT.code;
  const enc = encodeURIComponent;
  const MIN_W = 480;
  const MAX_DEFAULT = 1100;
  const MIN_CHAT = 360;
  const SIDE_MIN = 860;
  const RAIL_MIN = 700;
  const SNAP = 60;
  const STEP = 32;
  const REFRESH_MS = 3000;
  const MAX_TURNS = 30;
  const phone = () => matchMedia('(max-width: 900px)').matches;
  const saved = (() => { try { return JSON.parse(localStorage.getItem('bd.peek')) || {}; } catch { return {}; } })();
  const PK = { on: !phone() && !!saved.on, w: saved.w, full: !!saved.full, rail: saved.rail !== false, wrap: saved.wrap !== false, split: !!saved.split };
  const R = { host: null, sess: null, scope: null, ck: null, items: [], file: null, keep: 0, cur: null, want: null, pop: false, layer: false, railSig: '', fileSig: '', retSig: '' };
  const save = () => localStorage.setItem('bd.peek', JSON.stringify({ on: !phone() && PK.on, w: PK.w, full: PK.full, rail: PK.rail, wrap: PK.wrap, split: PK.split }));

  const defaultWidth = fw => Math.max(MIN_W, Math.min(MAX_DEFAULT, fw - 400));
  const clampWidth = (w, fw) => Math.max(MIN_W, Math.min(w ?? defaultWidth(fw), fw - MIN_CHAT));
  const insetOf = (w, fw) => Math.min(w, fw - MIN_CHAT);
  const firstScope = items => { const t = items.find(e => e.kind === 'turn'); return t ? { kind: 'turn', id: t.id } : { kind: 'wip' }; };

  const frames = () => document.getElementById('term-frames');
  const claude = name => S.runtime.sessions.find(s => s.name === name)?.claude || null;
  const live = () => TERM.open && !!TERM.active && !!claude(TERM.active);
  const panelOn = () => PK.on && live();
  const isFull = fw => !phone() && (PK.full || fw < SIDE_MIN);
  const wrapOn = () => PK.wrap || phone();
  const hm = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const baseOf = rel => rel.slice(rel.lastIndexOf('/') + 1);
  const dirOf = rel => rel.slice(0, rel.lastIndexOf('/') + 1);
  const turnsOf = () => (R.ck.items || []).filter(e => e.kind === 'turn');
  const sumOf = e => e.repos.reduce((t, x) => ({ files: t.files + (x.files || 0), add: t.add + (x.add || 0), del: t.del + (x.del || 0) }), { files: 0, add: 0, del: 0 });
  const stepText = t => '+' + t.add + ' −' + t.del;

  function turnLabel(e) {
    if (e.kind === 'undo') return 'Undo at ' + hm(e.startAt);
    return turnsOf()[0]?.id === e.id ? 'Last turn' : 'Turn ' + e.n;
  }

  function scopeLabel() {
    if (R.scope?.kind === 'wip') return 'Uncommitted';
    const e = R.scope && R.ck.items?.find(x => x.id === R.scope.id);
    return e ? turnLabel(e) : 'Turn';
  }

  function turnItems(e) {
    return e.repos.flatMap(x => {
      const hit = rootForPath(x.top + '/'); const info = hit && rootInfo(hit.root);
      return x.list.map(f => ({ key: x.top + '|' + f.f, rel: f.f, rid: hit?.root, root: x.top, repo: info?.name || baseOf(x.top), branch: info?.branch, letter: f.s === '?' ? 'U' : f.s, add: f.a || 0, del: f.d || 0, binary: false,
        url: `checkpoint-diff?session=${enc(R.sess)}&id=${enc(e.id)}&top=${enc(x.top)}&file=${enc(f.f)}`, sig: [e.id, e.endAt, f.a, f.d].join('|') }));
    });
  }

  function wipItems() {
    return sessionRoots(wsOf(R.sess)).flatMap(id => {
      const info = rootInfo(id);
      return (detail(id)?.files || []).map(f => {
        const url = `git/${enc(id)}/headdiff?file=${enc(f.rel)}&untracked=${f.x === '?' ? 1 : 0}`;
        return { key: id + '|' + f.rel, rel: f.rel, rid: id, root: info.path, repo: info.name, branch: info.branch, letter: f.x === '?' ? 'U' : f.status === 'U' ? '!' : f.y !== '.' ? f.y : f.x, add: f.add || 0, del: f.del || 0, binary: !!f.binary,
          url, sig: [url, f.x, f.y, f.add, f.del, f.mtime].join('|') };
      });
    });
  }

  function scopeItems() {
    if (R.scope.kind === 'wip') return wipItems();
    const e = R.ck.items?.find(x => x.id === R.scope.id);
    return e ? turnItems(e) : [];
  }

  function loadCk(force) {
    const c = R.ck; const state = claude(c.name)?.state;
    if (c.loading || (c.items && !force && c.state === state)) return;
    c.loading = true; c.state = state;
    api('checkpoints/' + enc(c.name)).then(r => { c.items = r.items || []; }, () => { c.items = c.items || []; }).then(() => { c.loading = false; paint(); });
  }

  function reset() {
    Object.assign(R, { sess: TERM.active, scope: null, file: null, keep: 0, cur: null, want: null, pop: false, railSig: '', fileSig: '', ck: { name: TERM.active, items: null, state: null, loading: false } });
    R.stack.set([], 'none');
  }

  function setScope(scope) {
    Object.assign(R, { scope, file: null, cur: null, pop: false });
    paint();
  }

  function scopeMenu(ev) {
    const turns = turnsOf().slice(0, MAX_TURNS);
    const wip = R.scope?.kind === 'wip';
    openMenu(ev, [
      ...turns.map(e => ({ label: turnLabel(e), sub: [hm(e.startAt), stepText(sumOf(e)), (e.prompt || '').slice(0, 60)].filter(Boolean).join(' · '), cur: !wip && R.scope?.id === e.id, onclick: () => setScope({ kind: 'turn', id: e.id }) })),
      ...(turns.length ? ['sep'] : []),
      { label: 'Uncommitted', cur: wip, onclick: () => setScope({ kind: 'wip' }) },
    ]);
  }

  async function fetchFile(flash) {
    const f = R.file; if (!f) return;
    const tok = ++f.tok;
    const r = await api(`read/${enc(f.root)}?path=${enc(f.rel)}`).catch(e => ({ error: e.message }));
    if (R.file !== f || f.tok !== tok) return;
    f.at = Date.now();
    if (!r.error && f.text != null && r.mtime === f.mtime) return;
    f.flash = flash && f.text != null && r.text != null && !r.binary ? changed(f.text, r.text) : null;
    Object.assign(f, { text: r.text ?? null, mtime: r.mtime, binary: !!r.binary, truncated: !!r.truncated, error: r.error || null });
    paint();
  }

  function openAt(root, rel, line = 0) {
    if (!R.file) R.keep = R.scroll.scrollTop;
    R.file = { root, rel, line, text: null, mtime: 0, binary: false, truncated: false, error: null, flash: null, at: 0, tok: 0 };
    R.cur = R.items.find(x => x.rid === root && x.rel === rel)?.key || null;
    R.pop = false;
    paint();
    fetchFile();
  }

  function leaveFile() {
    R.file = null;
    paint();
    R.scroll.scrollTop = R.keep;
  }

  function toCard(key) {
    if (R.file) leaveFile();
    R.cur = key; R.pop = false;
    R.stack.mark(key);
    paint();
    R.stack.scrollTo(key);
  }

  function stepCard(dir) {
    if (!R.items.length) return;
    const top = R.scroll.getBoundingClientRect().top;
    const at = R.file ? R.items.findIndex(x => x.key === R.cur) : [...R.scroll.querySelectorAll('.cvd-file')].findIndex(el => el.getBoundingClientRect().bottom > top + 40);
    const next = R.items[Math.max(0, Math.min(R.items.length - 1, at + dir))];
    if (R.file) openAt(next.rid, next.rel); else toCard(next.key);
  }

  function collapseCard() {
    const top = R.scroll.getBoundingClientRect().top;
    [...R.scroll.querySelectorAll('.cvd-file')].find(el => el.getBoundingClientRect().bottom > top + 40)?.querySelector('.cvd-caret').click();
  }

  function toggleAll() { R.stack.setAll(R.stack.allClosed()); paint(); }

  function toggleWrap() {
    PK.wrap = !PK.wrap; save();
    R.stack.repaintAll();
    paint();
  }

  function toggleRail() {
    if (R.wide) { PK.rail = !PK.rail; save(); } else R.pop = !R.pop;
    paint();
  }

  function setFull(v) {
    if (phone()) return;
    PK.full = v; save();
    paint();
  }

  function toggle(v) {
    PK.on = v ?? !PK.on;
    if (!PK.on) PK.full = false;
    if (phone()) {
      if (PK.on && !R.layer) { R.layer = true; pushLayer('peek'); }
      if (!PK.on && R.layer) { R.layer = false; popLayer(); }
    } else save();
    if (PK.on) feat('rightOpen', 'files');
    paint();
    if (TERM.open) renderTermPanel(true);
  }

  function closeSheet() {
    R.layer = false; PK.on = false;
    paint();
    if (TERM.open) renderTermPanel(true);
  }

  function toChat() {
    if (!panelOn()) return false;
    if (!phone() && !isFull(frames().clientWidth)) return false;
    if (phone() || !PK.full) toggle(false); else setFull(false);
    return true;
  }

  function escape() {
    if (R.pop) { R.pop = false; paint(); } else if (R.file) leaveFile(); else if (PK.full) setFull(false); else toggle(false);
  }

  function moreMenu(ev) {
    const f = R.file; const rid = f ? f.root : R.items[0]?.rid;
    openMenu(ev, [
      f ? { label: 'Edit in Code view', onclick: () => FEAT.code.open({ session: R.sess, root: f.root, file: f.rel }) } : { label: 'Open in Code view', onclick: () => FEAT.code.open({ session: R.sess, root: rid }) },
      ...(f ? [
        { label: 'Copy path', onclick: () => navigator.clipboard.writeText(rootInfo(f.root).path + '/' + f.rel).then(() => toast('Copied')) },
        { label: 'Download', onclick: () => h('a', { href: `/api/download/${enc(f.root)}?path=${enc(f.rel)}`, download: baseOf(f.rel) }).click() },
      ] : []),
      { label: 'Refresh', onclick: () => { R.stack.reload(); loadCk(true); if (f) fetchFile(true); } },
      ...(phone() ? ['sep', { label: 'Collapse or expand all', onclick: toggleAll }] : []),
    ]);
  }

  function grip(ev) {
    ev.preventDefault();
    const fr = frames(); const fw = fr.clientWidth; const right = fr.getBoundingClientRect().right;
    let raw = 0;
    fr.classList.add('ws-drag');
    const mv = e => { raw = Math.round(right - e.clientX); fr.style.setProperty('--ws-w', clampWidth(raw, fw) + 'px'); };
    const up = () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      fr.classList.remove('ws-drag');
      if (raw > fw - MIN_CHAT + SNAP) PK.full = true; else if (raw) PK.w = clampWidth(raw, fw);
      save(); paint();
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }

  function gripKey(ev) {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    const fw = frames().clientWidth;
    PK.w = clampWidth(clampWidth(PK.w, fw) + (ev.key === 'ArrowLeft' ? STEP : -STEP), fw);
    save(); paint();
  }

  function dragSheet(ev) {
    const y0 = ev.clientY;
    R.host.style.transition = 'none';
    const move = e => { R.host.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; };
    const up = e => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      R.host.style.transition = ''; R.host.style.transform = '';
      if (e.clientY - y0 > 90) toggle(false);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }

  function mount(fr) {
    if (R.host && fr.contains(R.host)) return;
    const btn = (name, title, onclick, cls = '') => h('button', { class: 'pk-ib ' + cls, title, 'aria-label': title, onclick }, icon(name, 16));
    R.railBtn = btn('sidebar', 'Changed files (T)', toggleRail);
    R.scopeTxt = h('span');
    R.scopeBtn = h('button', { class: 'pk-scope', title: 'Choose what to show (1, 2)', 'aria-haspopup': 'menu', onclick: scopeMenu }, R.scopeTxt, icon('chevronDown', 13));
    R.sumN = h('span');
    R.sumStat = stat(0, 0);
    R.sumRepo = h('span', { class: 'pk-repo' });
    R.sum = h('div', { class: 'pk-sum' }, R.sumN, R.sumStat, R.sumRepo);
    R.crumb = h('div', { class: 'pk-crumb', hidden: true });
    R.wrapBtn = btn('wrap', 'Wrap long lines (W)', toggleWrap, 'pk-wrap');
    R.allBtn = btn('collapseAll', 'Collapse or expand all files (Shift+X)', toggleAll, 'pk-all');
    R.fullBtn = btn('full', 'Full width (Ctrl+Alt+E)', () => setFull(!PK.full));
    R.head = h('header', { class: 'pk-head' }, R.railBtn, R.scopeBtn, R.sum, R.crumb, h('span', { class: 'pk-sp' }), R.wrapBtn, R.allBtn, btn('dots', 'More', moreMenu), R.fullBtn, btn('x', 'Close (Esc)', () => (phone() ? toggle(false) : toggle(false))));
    R.rail = h('nav', { class: 'pk-rail', 'aria-label': 'Changed files' });
    R.scroll = h('div', { class: 'pk-scroll' });
    R.stack = stack({ scroller: R.scroll, onStat: () => paintSum(), onOpen: x => (x.rid ? openAt(x.rid, x.rel) : toast('This repo is not known to the dashboard', 'err')), root: () => '', split: () => false, wrap: wrapOn });
    R.empty = h('div', { class: 'pk-empty' });
    R.scroll.append(R.empty, R.stack.list);
    R.fileEl = h('div', { class: 'pk-file', hidden: true });
    R.ret = h('button', { class: 'pk-ret', title: 'Back to the chat', onclick: () => setFull(false) });
    R.grip = h('div', { class: 'pk-grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize the panel', tabindex: '0', title: 'Drag to resize, double-click to reset', onpointerdown: grip, onkeydown: gripKey, ondblclick: () => { PK.w = undefined; save(); paint(); } });
    R.host = h('aside', { class: 'pk', id: 'term-ws', tabindex: '-1' }, h('div', { class: 'pk-handle', onpointerdown: dragSheet }, h('i')), R.grip, R.head, h('div', { class: 'pk-body' }, R.rail, h('div', { class: 'pk-main' }, R.scroll, R.fileEl)), R.ret);
    fr.append(R.host);
    new ResizeObserver(() => paint()).observe(fr);
    reset();
  }

  function paintRet(cl) {
    const waiting = !!FEAT.requests?.waiting?.(TERM.active);
    const text = waiting ? 'Waiting on you' : cl.lastTool || stateLabel(cl);
    const sig = [chatTitle(cl), text, displayState(cl), waiting].join('|');
    if (sig === R.retSig) return;
    R.retSig = sig;
    R.ret.className = 'pk-ret st-' + stCss(displayState(cl)) + (waiting ? ' waiting' : '');
    R.ret.replaceChildren(h('span', { class: 'rdot' }), h('b', null, chatTitle(cl)), h('span', { class: 'pk-rs' }, text), icon('back', 13));
  }

  function paintSum() {
    const t = R.stack.total();
    R.sumN.textContent = plural(R.items.length, 'file');
    R.sumStat.set(t.add, t.del);
    const repos = [...new Set(R.items.map(x => x.repo))];
    R.sumRepo.textContent = repos.length ? [repos[0], R.items[0].branch].filter(Boolean).join(' · ') + (repos.length > 1 ? ' +' + plural(repos.length - 1, 'repo') : '') : '';
  }

  function paintRail() {
    const sig = R.items.map(x => [x.key, x.letter, x.add, x.del].join(':')).join(',') + '|' + R.cur;
    if (sig === R.railSig) return;
    R.railSig = sig;
    const multi = new Set(R.items.map(x => x.repo)).size > 1;
    let repo = null;
    R.rail.replaceChildren(h('div', { class: 'pk-rh' }, 'Changed', h('span', null, R.items.length)), ...R.items.flatMap(x => [
      multi && x.repo !== repo ? h('div', { class: 'pk-rg' }, (repo = x.repo)) : null,
      h('button', { class: 'pk-row' + (x.key === R.cur ? ' on' : ''), title: x.rel, onclick: () => toCard(x.key) }, letter(x.letter), h('span', { class: 'pk-nm' }, h('b', null, baseOf(x.rel)), h('i', null, dirOf(x.rel))), x.add || x.del ? stat(x.add, x.del) : null),
    ]).filter(Boolean));
  }

  function paintCrumb(f) {
    const x = R.items.find(y => y.rid === f.root && y.rel === f.rel);
    R.crumb.replaceChildren(h('button', { class: 'pk-ib', title: 'Back to the changes (Esc)', 'aria-label': 'Back to the changes', onclick: leaveFile }, icon('back', 16)),
      h('span', { class: 'pk-cs' }, scopeLabel()), h('span', { class: 'pk-cs' }, '/'), h('span', { class: 'pk-cp', title: f.rel }, h('i', null, dirOf(f.rel)), h('b', null, baseOf(f.rel))), x ? letter(x.letter) : null, x && (x.add || x.del) ? stat(x.add, x.del) : null);
  }

  function paintFile() {
    const f = R.file;
    R.scroll.hidden = !!f; R.fileEl.hidden = !f;
    R.scopeBtn.hidden = R.sum.hidden = !!f; R.crumb.hidden = !f;
    if (!f) return;
    paintCrumb(f);
    const sig = [f.root, f.rel, f.mtime, f.error, f.line, wrapOn()].join('|');
    if (sig === R.fileSig) return;
    R.fileSig = sig;
    const note = text => h('div', { class: 'pk-empty' }, text);
    if (f.error) R.fileEl.replaceChildren(note(f.error));
    else if (f.text == null) R.fileEl.replaceChildren(note('Loading…'));
    else if (f.binary) R.fileEl.replaceChildren(note('Binary file, nothing to show.'));
    else R.fileEl.replaceChildren(lines(f.text, langOf(f.rel), { wrap: wrapOn(), line: f.line, rel: f.rel, root: rootInfo(f.root).path, flash: f.flash }), f.truncated ? note('Cut off after 2 MB.') : null);
    R.fileEl.querySelector('.cvl.hit')?.scrollIntoView({ block: 'center' });
  }

  function paintBody() {
    loadCk();
    if (!R.scope && R.ck.items) R.scope = firstScope(R.ck.items);
    R.items = R.scope ? scopeItems() : [];
    R.stack.set(R.items, R.scope ? R.scope.kind + ':' + (R.scope.id || '') : 'none');
    const loading = !R.scope || (R.scope.kind === 'wip' && (!wsOf(R.sess) || sessionRoots(wsOf(R.sess)).some(id => !detail(id))));
    R.empty.hidden = R.items.length > 0;
    R.empty.textContent = loading ? 'Loading…' : R.scope.kind === 'wip' ? 'No changes yet.' : 'This turn changed no files.';
    if (R.want && R.items.some(x => x.key === R.want)) { R.stack.scrollTo(R.want); R.want = null; }
    paintRail();
    paintSum();
    paintFile();
  }

  function paint() {
    const fr = frames(); if (!fr) return;
    mount(fr);
    const on = panelOn();
    const fw = fr.clientWidth;
    const full = isFull(fw);
    fr.classList.toggle('ws-on', on);
    fr.classList.toggle('ws-full', on && full);
    if (!on) return;
    if (R.sess !== TERM.active) reset();
    const w = clampWidth(PK.w, fw);
    if (!fr.classList.contains('ws-drag')) fr.style.setProperty('--ws-w', w + 'px');
    fr.style.setProperty('--ws-inset', insetOf(w, fw) + 'px');
    R.wide = !phone() && (full ? fw : w) >= RAIL_MIN;
    R.host.classList.toggle('wide', R.wide);
    R.host.classList.toggle('rail-on', R.wide ? PK.rail : R.pop);
    R.grip.setAttribute('aria-valuemin', MIN_W); R.grip.setAttribute('aria-valuemax', Math.max(MIN_W, fw - MIN_CHAT)); R.grip.setAttribute('aria-valuenow', w);
    R.railBtn.classList.toggle('on', R.wide ? PK.rail : R.pop);
    R.wrapBtn.classList.toggle('on', PK.wrap);
    R.fullBtn.classList.toggle('on', full);
    R.fullBtn.hidden = phone() || fw < SIDE_MIN;
    paintRet(claude(TERM.active));
    paintBody();
    R.scopeTxt.textContent = scopeLabel();
  }

  function refreshFile() {
    if (R.file && R.file.text != null && Date.now() - R.file.at > REFRESH_MS) fetchFile(true);
  }

  function onState() {
    paint();
    if (panelOn()) refreshFile();
  }

  function onKey(ev) {
    const mod = ev.metaKey || ev.ctrlKey;
    if (mod && ev.altKey && (ev.code === 'KeyF' || ev.code === 'KeyE') && live()) {
      ev.preventDefault(); ev.stopPropagation();
      if (ev.code === 'KeyF') toggle();
      else if (!phone()) { if (!PK.on) toggle(true); setFull(!PK.full); }
      return;
    }
    const at = document.activeElement;
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(at?.tagName) || at?.isContentEditable;
    if (!panelOn() || typing || mod || ev.altKey || !(R.host.contains(at) || (at === document.body && isFull(frames().clientWidth)))) return;
    const act = ev.key === 'Escape' ? (UI.menuOpen || !$('#modal').classList.contains('hidden') ? null : escape) : KEYS[ev.key];
    if (!act) return;
    ev.preventDefault(); ev.stopPropagation();
    act();
  }

  const KEYS = {
    t: toggleRail, w: toggleWrap, X: toggleAll, x: collapseCard,
    j: () => stepCard(1), ']': () => stepCard(1), k: () => stepCard(-1), '[': () => stepCard(-1),
    1: () => setScope(firstScope(R.ck.items || [])), 2: () => setScope({ kind: 'wip' }),
  };
  document.addEventListener('keydown', onKey, true);

  function badge(name) {
    const ws = claude(name) && wsOf(name); if (!ws) return null;
    const ids = sessionRoots(ws); if (!ids.length) return null;
    return { repos: ids.length, files: ids.reduce((n, id) => n + pending(id), 0) };
  }

  function termBar(name) {
    if (!claude(name)) return null;
    queueMicrotask(paint);
    const b = badge(name);
    return h('button', { class: 'btn sm ghost cvfiles' + (PK.on ? ' on' : ''), 'aria-pressed': PK.on ? 'true' : 'false', title: 'Repos of this chat with their changes', onclick: () => toggle() },
      ico('folder', 14), h('span', { class: 'desk' }, 'Files'), b ? h('span', { class: 'pill' + (b.files ? ' warn' : '') }, b.files || plural(b.repos, 'repo')) : null);
  }

  const termBarKey = name => { const b = badge(name); return [PK.on, b && b.repos, b && b.files]; };

  function toolOpen(t) {
    if (!t || !t.file || !['Edit', 'MultiEdit', 'Write'].includes(t.name)) return null;
    return h('button', { class: 'tr-open', title: 'open ' + t.file + ' in the viewer', onclick: ev => { ev.stopPropagation(); openFile(t.file); } }, 'open');
  }

  function open(abs, line = 0) {
    const hit = rootForPath(abs);
    if (!hit) return false;
    if (!live()) { FEAT.code.open({ root: hit.root, file: hit.rel }); return true; }
    if (!PK.on) toggle(true);
    openAt(hit.root, hit.rel, line);
    return true;
  }

  function openFile(abs, line = 0) {
    if (!open(abs, line)) toast('Not inside a known git repo: ' + abs, 'err');
  }

  function openTurn(turn) {
    if (!live() || turn.session !== TERM.active || !rootForPath(turn.top + '/')) return false;
    if (!PK.on) toggle(true);
    if (R.sess !== TERM.active) reset();
    Object.assign(R, { scope: { kind: 'turn', id: turn.id }, file: null, want: turn.file ? turn.top + '|' + turn.file : null });
    R.ck.items?.some(e => e.id === turn.id) || loadCk(true);
    paint();
    return true;
  }

  return { termBar, termBarKey, toolOpen, onState, rightOpen: which => { if (which !== 'files' && panelOn()) toggle(false); }, filesOn: panelOn, sheetOpen: () => R.layer, closeSheet, toChat, showFiles: () => toggle(true), open, openFile, openTurn, paint };
})();
