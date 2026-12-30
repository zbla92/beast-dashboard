'use strict';
FEAT.peek = (() => {
  const { stack, stat, letter, icon, lines, rootForPath, rootInfo, sessionRoots, wsOf, pending, detail, changed, parse, quickOpen, tree } = FEAT.code;
  const enc = encodeURIComponent;
  const MIN_W = 480;
  const MAX_DEFAULT = 1100;
  const MIN_CHAT = 360;
  const SIDE_MIN = 860;
  const RAIL_MIN = 700;
  const NARROW = 640;
  const SPLIT_MIN = 900;
  const START_SLACK = 5000;
  const SNAP = 60;
  const STEP = 32;
  const REFRESH_MS = 3000;
  const REFRESH_NOW = 1000;
  const SNAP_MS = 2100;
  const LAND_MS = 10000;
  const CLOSE_MS = 2500;
  const MAX_TURNS = 30;
  const EDITS = ['Edit', 'MultiEdit', 'Write'];
  const USER_KEYS = ['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '];
  const phone = () => matchMedia('(max-width: 900px)').matches;
  const saved = (() => { try { return JSON.parse(localStorage.getItem('bd.peek')) || {}; } catch { return {}; } })();
  const PK = { on: !phone() && !!saved.on, w: saved.w, full: !!saved.full, rail: saved.rail !== false, wrap: saved.wrap !== false, split: !!saved.split };
  const R = { host: null, sess: null, scope: null, ck: null, items: [], file: null, keep: 0, cur: null, want: null, pop: false, layer: false, railSig: '', fileSig: '', retSig: '', now: null, nowId: null, nowSig: '', auto: true, dot: false, ended: null, follow: true, missed: 0, fallSig: '', seg: 'changed', segAuto: true, readsOpen: false, tx: new Map(), st: new Map(), treeSig: '' };
  const save = () => localStorage.setItem('bd.peek', JSON.stringify({ on: !phone() && PK.on, w: PK.w, full: PK.full, rail: PK.rail, wrap: PK.wrap, split: PK.split }));

  const defaultWidth = fw => Math.max(MIN_W, Math.min(MAX_DEFAULT, fw - 400));
  const clampWidth = (w, fw) => Math.max(MIN_W, Math.min(w ?? defaultWidth(fw), fw - MIN_CHAT));
  const insetOf = (w, fw) => Math.min(w, fw - MIN_CHAT);
  const firstScope = (items, busy) => { const t = (busy && items.find(e => e.kind === 'turn' && e.endAt == null)) || items.find(e => e.kind === 'turn' && e.endAt != null); return t ? { kind: 'turn', id: t.id } : { kind: 'wip' }; };
  const editCounts = steps => steps.reduce((m, s) => (s.k === 'tool' && s.done && s.file && EDITS.includes(s.name) ? m.set(s.file, (m.get(s.file) || 0) + 1) : m), new Map());
  const cardSig = (e, f, edits) => [e.id, e.endAt, f.a, f.d, edits].join('|');
  const closing = e => e.endAt != null && e.repos.some(x => !x.post);
  const pillText = (follow, missed) => (follow ? 'Following' : missed ? 'Follow ↓ ' + missed : 'Follow');
  const readsOf = steps => [...new Set(steps.filter(s => s.k === 'tool' && s.name === 'Read' && s.file).map(s => s.file))];
  const groupsOf = (items, t) => ({ edited: items.filter(x => x.live || t.edited.has(x.root + '/' + x.rel)), other: items.filter(x => !x.live && !t.edited.has(x.root + '/' + x.rel)), reads: t.reads.filter(f => !t.edited.has(f) && !items.some(x => x.root + '/' + x.rel === f)), outside: t.outside });
  const barLines = p => new Set(p.hunks.flatMap(hk => hk.rows.filter(r => r.t === 'add').map(r => +r.n)));
  const blockStarts = bars => [...bars].sort((a, b) => a - b).filter((n, i, a) => a[i - 1] !== n - 1);
  const nextBlock = (starts, at, dir) => (dir > 0 ? starts.find(n => n > at) ?? starts[0] : starts.findLast(n => n < at) ?? starts.at(-1));
  const readOpen = id => { try { return JSON.parse(localStorage.getItem('bd.peek.fopen.' + id)) || []; } catch { return []; } };

  const frames = () => document.getElementById('term-frames');
  const claude = name => S.runtime.sessions.find(s => s.name === name)?.claude || null;
  const live = () => TERM.open && !!TERM.active && !!claude(TERM.active);
  const panelOn = () => PK.on && live();
  const isFull = fw => !phone() && (PK.full || fw < SIDE_MIN);
  const wrapOn = () => PK.wrap || phone();
  const splitFits = () => R.scroll.clientWidth >= SPLIT_MIN;
  const expandable = () => R.scope.kind === 'wip' || R.scope.id === openOf()?.id;
  const hm = ts => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const baseOf = rel => rel.slice(rel.lastIndexOf('/') + 1);
  const dirOf = rel => rel.slice(0, rel.lastIndexOf('/') + 1);
  const turnsOf = () => (R.ck.items || []).filter(e => e.kind === 'turn' && e.endAt != null);
  const openOf = () => (R.ck.items || []).find(e => e.kind === 'turn' && e.endAt == null) || null;
  const blockOf = key => [...R.stack.list.children].find(el => el.cvBlock.key === key)?.cvBlock;
  const sumOf = e => e.repos.reduce((t, x) => ({ files: t.files + (x.files || 0), add: t.add + (x.add || 0), del: t.del + (x.del || 0) }), { files: 0, add: 0, del: 0 });
  const stepText = t => '+' + t.add + ' −' + t.del;

  function turnLabel(e) {
    if (e.kind === 'undo') return 'Undo at ' + hm(e.startAt);
    return e.endAt == null ? 'Now' : turnsOf()[0]?.id === e.id ? 'Last turn' : 'Turn ' + e.n;
  }

  function scopeLabel() {
    if (R.scope?.kind === 'wip') return 'Uncommitted';
    const e = R.scope && R.ck.items?.find(x => x.id === R.scope.id);
    if (e && e.endAt != null && R.ended === e.id) return 'Turn ' + e.n + ' · ' + durTxt(e.endAt - e.startAt);
    return e ? turnLabel(e) : 'Turn';
  }

  function liveFile() {
    const cl = claude(R.sess); const t = cl.touched?.[0];
    if (!isBusy(cl)) return null;
    return (t && t.at >= cl.toolAt ? t.path : R.now.steps.findLast(s => s.k === 'tool' && !s.done && s.file)?.file) || null;
  }

  function turnItems(e) {
    const N = R.now; const live = e.endAt == null; const shown = live || closing(e); const lf = live && liveFile(); const edits = N.id === e.id ? N.edits : new Map();
    const sigOf = shown ? { id: e.id, endAt: null } : e;
    return e.repos.flatMap(x => {
      const hit = rootForPath(x.top + '/'); const info = hit && rootInfo(hit.root);
      return (shown ? N.lists.get(x.top) || [] : x.list).map(f => { const abs = x.top + '/' + f.f; return { key: x.top + '|' + f.f, rel: f.f, rid: hit?.root, root: x.top, repo: info?.name || baseOf(x.top), branch: info?.branch, letter: f.s === '?' ? 'U' : f.s, add: f.a || 0, del: f.d || 0, binary: false,
        url: `${shown ? 'turn-diff?' : `checkpoint-diff?id=${enc(e.id)}&`}session=${enc(R.sess)}&top=${enc(x.top)}&file=${enc(f.f)}`, sig: cardSig(sigOf, f, edits.get(abs)), live: abs === lf, edits: edits.get(abs) || 0 }; });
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
    if (!e) return [];
    const N = R.now; const items = turnItems(e);
    return N.id === e.id ? items.sort((a, b) => (N.order.get(a.key) ?? 1e9) - (N.order.get(b.key) ?? 1e9)) : items;
  }

  function loadSteps(e) {
    if (R.tx.has(e.id)) return;
    const sess = R.sess;
    R.tx.set(e.id, []);
    fetchTranscript(sess, CHAT_FIRST_N).then(t => {
      const a = t.turns.find(x => x.role === 'assistant' && Date.parse(x.ts) >= e.startAt - START_SLACK && Date.parse(x.ts) <= e.endAt);
      if (R.sess === sess && a) { R.tx.set(e.id, a.steps); paint(); }
    }, () => R.tx.delete(e.id));
  }

  function touched() {
    const ws = wsOf(R.sess);
    if (R.scope.kind === 'wip') return { edited: new Set(sessionRoots(ws).flatMap(id => (ws.edited?.[id] || []).map(f => rootInfo(id).path + '/' + f.rel))), reads: [], outside: (ws?.outside || []).map(o => o.path) };
    const e = R.ck.items?.find(x => x.id === R.scope.id);
    if (e && e.endAt != null) loadSteps(e);
    const steps = !e ? [] : e.endAt == null ? R.now.steps : R.tx.get(e.id);
    const edited = [...editCounts(steps).keys()];
    return { edited: new Set(edited), reads: readsOf(steps), outside: edited.filter(f => !rootForPath(f)) };
  }

  function loadCk(force) {
    const c = R.ck; const state = claude(c.name)?.state;
    if (c.loading || (c.items && !force && c.state === state)) return;
    c.loading = true; c.state = state;
    return api('checkpoints/' + enc(c.name)).then(r => { c.items = r.items || []; }, () => { c.items = c.items || []; }).then(() => {
      c.loading = false;
      clearTimeout(c.retry);
      if (c.items.some(closing)) c.retry = setTimeout(() => { if (R.ck === c && panelOn()) loadCk(true); }, CLOSE_MS);
      paint();
    });
  }

  function reset() {
    clearTimeout(R.now?.timer);
    Object.assign(R, { sess: TERM.active, scope: null, file: null, keep: 0, cur: null, want: null, pop: false, railSig: '', fileSig: '', fallSig: '', nowId: null, nowSig: '', auto: true, dot: false, ended: null, follow: true, missed: 0, seg: 'changed', segAuto: true, readsOpen: false, tx: new Map(), st: new Map(), treeSig: '',
      now: { id: null, steps: [], lists: new Map(), edits: new Map(), order: new Map(), tool: new Map(), seen: null, land: [], last: null, at: 0, busy: false, timer: 0 },
      ck: { name: TERM.active, items: null, state: null, loading: false } });
    R.stack.set([], 'none');
  }

  function setScope(scope) {
    Object.assign(R, { scope, file: null, cur: null, pop: false, auto: false, dot: false, ended: null, follow: true, missed: 0 });
    paint();
    if (scope.id && scope.id === openOf()?.id) refreshNow();
  }

  function scopeMenu(ev) {
    const turns = turnsOf().slice(0, MAX_TURNS);
    const wip = R.scope?.kind === 'wip';
    const now = openOf();
    const row = (e, meta) => ({ el: h('div', { class: 'mi pk-ti' + (!wip && R.scope?.id === e.id ? ' cur' : ''), title: e.prompt || '', onclick: () => { closeMenu(); setScope({ kind: 'turn', id: e.id }); } },
      h('span', { class: 'pk-tt' }, withoutLeadingPaths(e.prompt?.replace(/^📎 /, '')) || turnLabel(e)), h('span', { class: 'pk-tm' }, h('span', null, turnLabel(e) + ' · ' + hm(e.startAt)), meta)) });
    openMenu(ev, [
      { label: 'Uncommitted', sub: 'everything not committed yet', cur: wip, onclick: () => setScope({ kind: 'wip' }) },
      ...(now || turns.length ? ['sep', { header: 'Changes by turn' }] : []),
      ...(now ? [row(now, null)] : []),
      ...turns.map(e => { const t = sumOf(e); return row(e, [h('span', null, plural(t.files, 'file')), stat(t.add, t.del)]); }),
    ]);
  }

  async function fetchFile(flash) {
    const f = R.file; if (!f) return;
    const tok = ++f.tok;
    const x = R.items.find(y => y.rid === f.root && y.rel === f.rel);
    const [r, d] = await Promise.all([api(`read/${enc(f.root)}?path=${enc(f.rel)}`).catch(e => ({ error: e.message })), x && !x.binary ? api(x.url).catch(() => null) : null]);
    if (R.file !== f || f.tok !== tok) return;
    f.at = Date.now();
    if (!r.error && f.text != null && r.mtime === f.mtime) return;
    f.flash = flash && f.text != null && r.text != null && !r.binary ? changed(f.text, r.text) : null;
    Object.assign(f, { text: r.text ?? null, mtime: r.mtime, binary: !!r.binary, truncated: !!r.truncated, error: r.error || null, bars: d?.text ? barLines(parse(d.text)) : new Set() });
    paint();
  }

  function jumpBlock(dir) {
    const f = R.file; const starts = f ? blockStarts(f.bars) : [];
    if (!starts.length) return;
    f.blk = nextBlock(starts, f.blk, dir);
    R.fileEl.querySelectorAll('.cvl')[f.blk - 1]?.scrollIntoView({ block: 'center' });
  }

  function openAt(root, rel, line = 0) {
    if (!R.file) R.keep = R.scroll.scrollTop;
    R.file = { root, rel, line, text: null, mtime: 0, binary: false, truncated: false, error: null, flash: null, bars: new Set(), blk: 0, at: 0, tok: 0 };
    R.cur = R.items.find(x => x.rid === root && x.rel === rel)?.key || null;
    R.pop = false; R.auto = false;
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
    [...R.scroll.querySelectorAll('.cvd-file')].find(el => el.getBoundingClientRect().bottom > top + 40)?.querySelector('.cvd-caret')?.click();
  }

  function toggleAll() { R.stack.setAll(R.stack.allClosed()); paint(); }

  function unfollow() {
    if (!R.follow) return;
    R.follow = false;
    paintNow();
  }

  function reveal(l, go) {
    const b = blockOf(l.key); if (!b?.parsed) return;
    const doms = [...b.el.querySelectorAll('.cvl')]; const rows = []; let i = 0;
    for (const hk of b.parsed.hunks) { i++; for (const r of hk.rows) { if (doms[i] && r.t === 'add' && l.adds.has(r.s) && (!l.from || (r.n >= l.from && r.n < l.to))) rows.push(doms[i]); i++; } }
    rows.forEach(r => { r.classList.remove('flash'); void r.offsetWidth; r.classList.add('flash'); });
    if (!go || R.file) return;
    const box = R.scroll.getBoundingClientRect();
    R.scroll.scrollTop += (rows[0] || b.el).getBoundingClientRect().top - box.top - box.height / 3;
  }

  function landed() {
    const N = R.now;
    N.land = N.land.filter(l => {
      const b = blockOf(l.key);
      if (!b || Date.now() - l.at > LAND_MS) return false;
      if (b.state !== 'ready' || !b.parsed || b.text === l.text) return true;
      N.last = l;
      reveal(l, R.follow);
      return false;
    });
  }

  function resume() {
    const N = R.now;
    Object.assign(R, { follow: true, missed: 0 });
    paintNow();
    if (N.last) reveal(N.last, true);
  }

  async function pull() {
    const N = R.now; const { sess, scope } = R;
    if (!panelOn()) return 0;
    const t = await fetchTranscript(sess, CHAT_FIRST_N).catch(() => null);
    if (!t) return 0;
    if (!openOf()?.repos.length) await loadCk(true);
    const e = openOf();
    if (R.sess !== sess || R.scope !== scope || e?.id !== scope.id) return 0;
    const last = t?.turns?.[t.turns.length - 1];
    const steps = last?.role === 'assistant' && !last.dur ? last.steps : [];
    const lists = await Promise.all(e.repos.map(x => api(`turn-diff?session=${enc(sess)}&top=${enc(x.top)}`).catch(() => null)));
    if (R.sess !== sess || R.scope !== scope) return 0;
    const done = steps.filter(s => s.k === 'tool' && s.done && s.file && EDITS.includes(s.name));
    Object.assign(N, { id: e.id, steps, edits: editCounts(steps), lists: new Map(e.repos.map((x, i) => [x.top, lists[i]?.list || (N.id === e.id && N.lists.get(x.top)) || []])) });
    const items = turnItems(e);
    const firstEdit = x => { const i = steps.findIndex(s => s.file === x.root + '/' + x.rel && EDITS.includes(s.name)); return i < 0 ? 1e9 : i; };
    items.filter(x => !N.order.has(x.key)).sort((a, b) => firstEdit(a) - firstEdit(b)).forEach(x => N.order.set(x.key, N.order.size));
    const fresh = N.seen ? done.filter(s => !N.seen.has(s.id)) : [];
    N.seen = new Set(done.map(s => s.id));
    const covered = abs => items.some(x => x.root + '/' + x.rel === abs);
    await Promise.all(done.filter(s => !N.tool.has(s.id) && (fresh.includes(s) || !covered(s.file))).map(s => api(`transcript-tool?session=${enc(sess)}&id=${enc(s.id)}`).then(d => N.tool.set(s.id, d), () => {})));
    if (R.sess !== sess || R.scope !== scope) return 0;
    if (!R.follow) R.missed += fresh.length;
    for (const s of fresh) {
      const x = items.find(y => y.root + '/' + y.rel === s.file); const hk = N.tool.get(s.id)?.hunks || [];
      if (x) N.land.push({ key: x.key, text: blockOf(x.key)?.text ?? null, at: Date.now(), adds: new Set(hk.flatMap(k => k.lines.filter(l => l[0] === '+').map(l => l.slice(1)))), from: Math.min(...hk.map(k => k.n)), to: Math.max(...hk.map(k => k.n + k.lines.filter(l => l[0] !== '-').length)) });
    }
    paint();
    const next = blockOf(N.land.at(-1)?.key);
    if (R.follow && fresh.length && next && !next.vis) next.el.scrollIntoView({ block: 'start' });
    return fresh.length;
  }

  function refreshNow(wait = 0) {
    const N = R.now; clearTimeout(N.timer);
    if (!panelOn()) return;
    const left = Math.max(wait, N.at + REFRESH_NOW - Date.now());
    if (N.busy || left > 0) { N.timer = setTimeout(refreshNow, N.busy ? REFRESH_NOW : left); return; }
    N.busy = true; N.at = Date.now();
    pull().catch(() => 0).then(n => { N.busy = false; if (n) refreshNow(SNAP_MS); });
  }

  function toggleSplit() {
    if (!splitFits()) return;
    PK.split = !PK.split; save();
    paint();
  }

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
    const f = R.file; const x = R.items.find(y => y.key === R.cur);
    const at = f ? rootInfo(f.root).path + '/' + f.rel : x && x.root + '/' + x.rel;
    openMenu(ev, [
      { label: 'Open in Code view', sub: phone() ? '' : FEAT.code.codeKey(), onclick: () => FEAT.code.open({ session: R.sess, root: f ? f.root : R.items[0]?.rid }) },
      ...(f ? [{ label: 'Edit in Code view', onclick: () => FEAT.code.open({ session: R.sess, root: f.root, file: f.rel }) }] : []),
      ...(at ? [{ label: 'Copy path', onclick: async () => { const ok = await FEAT.preview.copyText(at); toast(ok ? 'Copied' : 'copy failed', ok ? 'ok' : 'err'); } }] : []),
      ...(f ? [{ label: 'Download', onclick: () => h('a', { href: `/api/download/${enc(f.root)}?path=${enc(f.rel)}`, download: baseOf(f.rel) }).click() }] : []),
      { label: 'Refresh', onclick: () => { R.stack.reload(); loadCk(true); R.treeSig = ''; paint(); if (f) fetchFile(true); } },
      ...(R.narrow ? ['sep', { label: 'Collapse or expand all', onclick: toggleAll }] : []),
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
    R.scopeBtn = h('button', { class: 'pk-scope', title: 'Changes of one turn, or everything uncommitted (1, 2)', 'aria-haspopup': 'menu', onclick: scopeMenu }, R.scopeTxt, icon('chevronDown', 13));
    R.sumN = h('span');
    R.sumStat = stat(0, 0);
    R.sumRepo = h('span', { class: 'pk-repo' });
    R.sum = h('div', { class: 'pk-sum' }, R.sumN, R.sumStat, R.sumRepo);
    R.crumb = h('div', { class: 'pk-crumb', hidden: true });
    R.followBtn = h('button', { class: 'pk-follow', title: 'Follow the edits as they land (F)', onclick: resume });
    R.bar = h('div', { class: 'pk-now', hidden: true, onclick: () => { const x = R.items.find(y => y.live); if (x) toCard(x.key); } });
    R.splitBtn = btn('split', 'Side by side (S)', toggleSplit, 'pk-split');
    R.wrapBtn = btn('wrap', 'Wrap long lines (W)', toggleWrap, 'pk-wrap');
    R.allBtn = btn('collapseAll', 'Collapse or expand all files (Shift+X)', toggleAll, 'pk-all');
    R.fullBtn = btn('full', 'Full width (Ctrl+Alt+E)', () => setFull(!PK.full));
    R.findBtn = btn('search', 'Open any file (⌘P)', quickFind);
    R.head = h('header', { class: 'pk-head' }, R.railBtn, R.scopeBtn, R.sum, R.crumb, h('span', { class: 'pk-sp' }), R.followBtn, R.splitBtn, R.wrapBtn, R.allBtn, R.findBtn, btn('dots', 'More', moreMenu), R.fullBtn, btn('x', 'Close (Esc)', () => toggle(false)));
    R.segs = h('div', { class: 'pk-segs' }, ...[['changed', 'Changed'], ['files', 'Files']].map(([id, label]) => h('button', { class: 'pk-seg', 'data-seg': id, onclick: () => setSeg(id) }, label)));
    R.changes = h('div', { class: 'pk-changes' });
    R.filter = h('input', { class: 'pk-filter', placeholder: 'Filter files', 'aria-label': 'Filter files', autocomplete: 'off', spellcheck: 'false', oninput: filterTree });
    R.tree = h('div', { class: 'pk-tree' });
    R.files = h('div', { class: 'pk-files', hidden: true }, R.filter, R.tree);
    R.rail = h('nav', { class: 'pk-rail', 'aria-label': 'Files' }, R.segs, R.changes, R.files);
    R.scroll = h('div', { class: 'pk-scroll' });
    for (const type of ['wheel', 'touchmove']) R.scroll.addEventListener(type, unfollow, { passive: true });
    R.scroll.addEventListener('pointerdown', ev => { if (ev.target === R.scroll) unfollow(); });
    R.stack = stack({ scroller: R.scroll, onStat: () => { paintSum(); landed(); }, onOpen: x => (x.rid ? openAt(x.rid, x.rel) : toast('This repo is not known to the dashboard', 'err')), root: () => '', split: () => PK.split && splitFits(), wrap: wrapOn, gap: x => !!x.rid && expandable() });
    R.empty = h('div', { class: 'pk-empty' });
    R.fall = h('div', { class: 'cvd-list' });
    R.scroll.append(R.empty, R.stack.list, R.fall);
    R.fileEl = h('div', { class: 'pk-file', hidden: true });
    R.ret = h('button', { class: 'pk-ret', title: 'Back to the chat', onclick: () => setFull(false) });
    R.grip = h('div', { class: 'pk-grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize the panel', tabindex: '0', title: 'Drag to resize, double-click to reset', onpointerdown: grip, onkeydown: gripKey, ondblclick: () => { PK.w = undefined; save(); paint(); } });
    R.host = h('aside', { class: 'pk', id: 'term-ws', tabindex: '-1' }, h('div', { class: 'pk-handle', onpointerdown: dragSheet }, h('i')), R.grip, R.head, R.bar, h('div', { class: 'pk-body' }, R.rail, h('div', { class: 'pk-main' }, R.scroll, R.fileEl)), R.ret);
    R.host.addEventListener('keydown', ev => { if (USER_KEYS.includes(ev.key)) unfollow(); }, true);
    fr.append(R.host);
    new ResizeObserver(() => paint()).observe(fr);
    reset();
  }

  function paintRet(cl) {
    const waiting = !!FEAT.pin.waiting(TERM.active);
    const text = waiting ? 'Waiting on you' : ['working', 'permission', 'question'].includes(statusKey(cl)) && cl.lastTool || statusTitle(cl);
    const sig = [chatTitle(cl), text, stCss(cl), waiting].join('|');
    if (sig === R.retSig) return;
    R.retSig = sig;
    R.ret.className = 'pk-ret st-' + stCss(cl) + (waiting ? ' waiting' : '');
    R.ret.replaceChildren(h('span', { class: 'rdot' }), h('b', null, chatTitle(cl)), h('span', { class: 'pk-rs' }, text), icon('back', 13));
  }

  function paintSum() {
    const t = R.stack.total();
    R.sumN.textContent = plural(R.items.length, 'file');
    R.sumStat.set(t.add, t.del);
    const repos = [...new Set(R.items.map(x => x.repo))];
    R.sumRepo.textContent = repos.length ? [repos[0], R.items[0].branch].filter(Boolean).join(' · ') + (repos.length > 1 ? ' +' + plural(repos.length - 1, 'repo') : '') : '';
  }

  function setSeg(seg) {
    Object.assign(R, { seg, segAuto: false });
    paintRail();
  }

  function quickFind() {
    if (!PK.on) toggle(true);
    quickOpen(sessionRoots(wsOf(TERM.active)), R.findBtn, (root, rel) => openAt(root, rel));
  }

  function filterTree() {
    const q = R.filter.value.trim().toLowerCase();
    R.tree.querySelectorAll('.frow.file').forEach(r => { r.hidden = !!q && !r.dataset.path.toLowerCase().includes(q); });
    [...R.tree.querySelectorAll('.frow.dir')].reverse().forEach(r => { r.hidden = !!q && !r.nextElementSibling.querySelector('.frow.file:not([hidden])'); });
  }

  function paintFiles() {
    const ws = wsOf(R.sess); const ids = sessionRoots(ws);
    const sig = ids.join();
    if (sig === R.treeSig) return;
    R.treeSig = sig;
    R.filter.value = '';
    const multi = ids.length > 1;
    R.tree.replaceChildren(...(ids.length ? ids.flatMap(id => {
      const box = h('div');
      const st = R.st.get(id) || R.st.set(id, { open: new Set(readOpen(id)) }).get(id);
      tree({ id }, { st, key: 'bd.peek.fopen.' + id, onFile: e => openAt(id, e.path) }, '', box, 0);
      return [multi ? h('div', { class: 'pk-rg' }, rootInfo(id).name) : null, box];
    }) : [h('div', { class: 'pk-empty' }, ws ? 'No repos known for this chat.' : 'Loading…')]).filter(Boolean));
  }

  function railRows(list) {
    const multi = new Set(list.map(x => x.repo)).size > 1; let repo = null;
    return list.flatMap(x => [
      multi && x.repo !== repo ? h('div', { class: 'pk-rg' }, (repo = x.repo)) : null,
      h('button', { class: 'pk-row' + (x.key === R.cur ? ' on' : '') + (x.live ? ' live' : ''), title: x.rel, onclick: () => { unfollow(); toCard(x.key); } }, letter(x.letter), h('span', { class: 'pk-nm' }, h('b', null, baseOf(x.rel)), h('i', null, dirOf(x.rel))), x.edits > 1 ? h('em', { class: 'pk-x' }, '×' + x.edits) : null, x.add || x.del ? stat(x.add, x.del) : null),
    ]);
  }

  function fileRows(paths, onclick) {
    return paths.map(f => h(onclick ? 'button' : 'div', { class: 'pk-row', title: f, onclick: onclick && (() => onclick(f)) }, icon('file', 14), h('span', { class: 'pk-nm' }, h('b', null, baseOf(f)), h('i', null, dirOf(f).replace(/\/$/, '').split('/').slice(-2).join('/')))));
  }

  function paintRail() {
    R.segs.querySelectorAll('.pk-seg').forEach(b => b.classList.toggle('on', b.dataset.seg === R.seg));
    R.changes.hidden = R.seg !== 'changed'; R.files.hidden = R.seg !== 'files';
    if (R.seg === 'files') { paintFiles(); return; }
    const g = R.scope ? groupsOf(R.items, touched()) : { edited: [], other: [], reads: [], outside: [] };
    const reads = g.reads.filter(f => rootForPath(f));
    const sig = R.items.map(x => [x.key, x.letter, x.add, x.del, x.live, x.edits].join(':')).join(',') + '|' + R.cur + '|' + g.edited.length + '|' + reads.join() + '|' + g.outside.join() + '|' + R.readsOpen;
    if (sig === R.railSig) return;
    R.railSig = sig;
    const head = (label, n, onclick) => h(onclick ? 'button' : 'div', { class: 'pk-rh', onclick }, onclick ? icon(R.readsOpen ? 'chevronDown' : 'chevronRight', 12) : null, label, h('span', null, n));
    R.changes.replaceChildren(...[
      g.edited.length ? head('Edited', g.edited.length) : null, ...railRows(g.edited),
      g.other.length ? head('Other changes', g.other.length) : null, ...railRows(g.other),
      reads.length ? head('Read', reads.length, () => { R.readsOpen = !R.readsOpen; R.railSig = ''; paintRail(); }) : null, ...(R.readsOpen ? fileRows(reads, openFile) : []),
      g.outside.length ? head('Outside repos', g.outside.length) : null, ...fileRows(g.outside)].filter(Boolean));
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
    const sig = [f.root, f.rel, f.mtime, f.error, f.line, wrapOn(), f.bars.size].join('|');
    if (sig === R.fileSig) return;
    R.fileSig = sig;
    const note = text => h('div', { class: 'pk-empty' }, text);
    if (f.error) R.fileEl.replaceChildren(note(f.error));
    else if (f.text == null) R.fileEl.replaceChildren(note('Loading…'));
    else if (f.binary) R.fileEl.replaceChildren(note('Binary file, nothing to show.'));
    else R.fileEl.replaceChildren(...[lines(f.text, langOf(f.rel), { wrap: wrapOn(), line: f.line, rel: f.rel, root: rootInfo(f.root).path, flash: f.flash }), f.truncated ? note('Cut off after 2 MB.') : null].filter(Boolean));
    R.fileEl.querySelectorAll('.cvn').forEach(c => c.classList.toggle('chg', f.bars.has(+c.dataset.n)));
    R.fileEl.querySelector('.cvl.hit')?.scrollIntoView({ block: 'center' });
  }

  function nowSwitch() {
    const e = openOf();
    if (e?.id === R.nowId) return;
    if (!e) { R.dot = false; if (R.scope?.id === R.nowId) R.ended = R.nowId; } else if (R.auto && isBusy(claude(R.sess))) Object.assign(R, { scope: { kind: 'turn', id: e.id }, follow: true, missed: 0 }); else R.dot = true;
    R.nowId = e?.id || null;
  }

  function paintNow() {
    const e = openOf(); const cl = claude(R.sess);
    const on = !!e && R.scope?.id === e.id && !R.file && isBusy(cl);
    R.bar.hidden = R.followBtn.hidden = !on;
    R.scopeBtn.classList.toggle('new', R.dot);
    R.followBtn.classList.toggle('on', R.follow);
    R.followBtn.textContent = pillText(R.follow, R.missed);
    if (!on) return;
    const perm = cl.state === 'permission'; const [verb, ...rest] = (cl.lastTool || statusWord(cl)).split(' ');
    R.bar.classList.toggle('perm', perm);
    R.bar.replaceChildren(h('span', { class: 'pk-live' }), ...(perm ? [h('span', null, statusWord(cl) + ' · ')] : []), h('span', { class: 'pk-verb' }, verb), h('code', null, rest.join(' ')), h('span', { class: 'pk-sp' }), h('span', { class: 'pk-el' }, durTxt(Date.now() - e.startAt)));
  }

  function paintFall() {
    const N = R.now; const by = new Map(); const covered = new Set(R.items.map(x => x.root + '/' + x.rel));
    if (R.scope?.id === N.id) N.steps.filter(s => s.done && EDITS.includes(s.name) && !covered.has(s.file) && N.tool.get(s.id)?.hunks).forEach(s => by.set(s.file, [...(by.get(s.file) || []), s]));
    const sig = [...by].map(([f, ss]) => f + ss.map(s => s.id)).join();
    if (sig === R.fallSig) return;
    R.fallSig = sig;
    R.fall.replaceChildren(...[...by].map(([file, ss]) => h('section', { class: 'cvd-file', 'data-rel': file },
      h('header', { class: 'cvd-head' }, letter(ss[0].name === 'Write' ? 'A' : 'M'), h('span', { class: 'cvd-path', title: file }, h('span', { class: 'cvd-dir' }, dirOf(file)), h('b', null, baseOf(file))), h('span', { class: 'pk-note' }, 'edits in order')),
      ...ss.map(s => FEAT.code.hunks(N.tool.get(s.id).hunks, langOf(file))))));
  }

  function paintBody() {
    loadCk();
    if (!R.scope && R.ck.items) { R.scope = firstScope(R.ck.items, isBusy(claude(R.sess))); R.auto = true; }
    if (R.ck.items) nowSwitch();
    R.items = R.scope ? scopeItems() : [];
    R.stack.set(R.items, R.scope ? R.scope.kind + ':' + (R.scope.id || '') : 'none');
    for (const el of R.stack.list.children) {
      const x = R.items.find(y => y.key === el.cvBlock.key);
      el.classList.toggle('live', !!x?.live);
      el.querySelector('.cvd-path').dataset.x = x?.edits > 1 ? '×' + x.edits : '';
    }
    paintFall();
    const loading = !R.scope || (R.scope.kind === 'wip' && (!wsOf(R.sess) || sessionRoots(wsOf(R.sess)).some(id => !detail(id))));
    R.empty.hidden = R.items.length > 0 || R.fall.childElementCount > 0;
    R.empty.textContent = loading ? 'Loading…' : R.scope.kind === 'wip' ? 'No changes yet. ⌘P opens any file.' : R.scope.id === openOf()?.id ? 'No changes yet in this turn.' : 'This turn changed no files.';
    if (R.segAuto) R.seg = R.scope?.kind === 'wip' && !loading && !R.empty.hidden ? 'files' : 'changed';
    if (R.want && R.items.some(x => x.key === R.want)) { R.stack.scrollTo(R.want); R.want = null; }
    paintRail();
    paintSum();
    paintFile();
    paintNow();
  }

  function paint() {
    const fr = frames(); if (!fr) return;
    mount(fr);
    const on = panelOn();
    const fw = fr.clientWidth;
    const full = isFull(fw);
    const w = clampWidth(PK.w, fw);
    const show = () => {
      if (on && !fr.classList.contains('ws-drag')) fr.style.setProperty('--ws-w', w + 'px');
      if (on) fr.style.setProperty('--ws-inset', insetOf(w, fw) + 'px');
      fr.classList.toggle('ws-on', on);
      fr.classList.toggle('ws-full', on && full);
    };
    if (fr.classList.contains('ws-on') !== on) FEAT.pane.glide(show); else show();
    if (!on) { clearTimeout(R.now.timer); R.nowSig = ''; return; }
    if (R.sess !== TERM.active) reset();
    R.wide = !phone() && (full ? fw : w) >= RAIL_MIN;
    R.narrow = phone() || (full ? fw : w) < NARROW;
    R.allBtn.hidden = R.narrow;
    R.host.classList.toggle('wide', R.wide);
    R.host.classList.toggle('rail-on', R.wide ? PK.rail : R.pop);
    R.grip.setAttribute('aria-valuemin', MIN_W); R.grip.setAttribute('aria-valuemax', Math.max(MIN_W, fw - MIN_CHAT)); R.grip.setAttribute('aria-valuenow', w);
    R.railBtn.classList.toggle('on', R.wide ? PK.rail : R.pop);
    R.wrapBtn.classList.toggle('on', PK.wrap);
    R.splitBtn.hidden = !splitFits();
    R.splitBtn.classList.toggle('on', PK.split);
    R.fullBtn.classList.toggle('on', full);
    R.fullBtn.hidden = phone() || fw < SIDE_MIN;
    paintRet(claude(TERM.active));
    paintBody();
    if (R.scroll.clientWidth) R.stack.repaintAll();
    R.scopeTxt.textContent = scopeLabel();
  }

  function refreshFile() {
    if (R.file && R.file.text != null && Date.now() - R.file.at > REFRESH_MS) fetchFile(true);
  }

  function onState() {
    paint();
    if (!panelOn()) return;
    refreshFile();
    const e = openOf(); const cl = claude(R.sess);
    if (!e || R.scope?.id !== e.id || !isBusy(cl)) return;
    const sig = [cl.state, cl.lastTool, cl.lastEventAt, ...sessionRoots(wsOf(R.sess)).map(id => pending(id))].join('|');
    if (sig === R.nowSig) return;
    R.nowSig = sig;
    refreshNow();
  }

  function onKey(ev) {
    const mod = ev.metaKey || ev.ctrlKey;
    if (mod && ev.altKey && (ev.code === 'KeyF' || ev.code === 'KeyE') && live()) {
      ev.preventDefault(); ev.stopPropagation();
      if (ev.code === 'KeyF') toggle();
      else if (!phone()) { if (!PK.on) toggle(true); setFull(!PK.full); }
      return;
    }
    if (mod && !ev.altKey && !ev.shiftKey && ev.code === 'KeyP' && live()) {
      ev.preventDefault(); ev.stopPropagation();
      quickFind();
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
    t: toggleRail, w: toggleWrap, s: toggleSplit, X: toggleAll, x: collapseCard, n: () => jumpBlock(1), p: () => jumpBlock(-1),
    j: () => stepCard(1), ']': () => stepCard(1), k: () => stepCard(-1), '[': () => stepCard(-1),
    f: resume, 1: () => setScope(firstScope(R.ck.items || [], isBusy(claude(R.sess)))), 2: () => setScope({ kind: 'wip' }),
  };
  document.addEventListener('keydown', onKey, true);

  function termBar(name) {
    if (!claude(name)) return null;
    queueMicrotask(paint);
    return h('button', { class: 'btn sm ghost cvfiles' + (PK.on ? ' on' : ''), 'aria-pressed': PK.on ? 'true' : 'false', title: 'Code: what Claude changed, turn by turn, and every file of this chat', 'aria-label': 'Code', onclick: () => toggle() },
      ico('code', 15), h('span', { class: 'desk' }, 'Code'));
  }

  const termBarKey = () => PK.on;

  function toolOpen(t) {
    if (!t || !t.file || !EDITS.includes(t.name)) return null;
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
    Object.assign(R, { scope: { kind: 'turn', id: turn.id }, auto: false, file: null, want: turn.file ? turn.top + '|' + turn.file : null });
    R.ck.items?.some(e => e.id === turn.id) || loadCk(true);
    paint();
    return true;
  }

  return { termBar, termBarKey, toolOpen, onState, rightOpen: which => { if (which !== 'files' && panelOn()) toggle(false); }, filesOn: panelOn, sheetOpen: () => R.layer, closeSheet, toChat, showFiles: () => toggle(true), open, openFile, openTurn, paint };
})();
