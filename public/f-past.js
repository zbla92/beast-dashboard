'use strict';
// F: older messages load as you scroll up, also those from before a /clear. Registers FEAT.past { merge, load, check, measure, watch }.
FEAT.past = (() => {
  const PAGE = 12, AHEAD = 6, PAD = 30000, PAD_LOW = 8000, KEEP = 80, RETRY_MS = 10000, REST_MS = 400, PAUSE_MS = 90, TRIM_MS = 15000;
  const sidOf = file => String(file || '').split('/').pop().replace(/\.jsonl$/, '');
  const start = name => ({ name, file: null, own: [], win: [], groups: [], more: false, loaded: false, cursor: null, cover: null, cut: false, loading: false, retryAt: 0, scrolledAt: 0 });
  const restart = st => Object.assign(st, { own: [], groups: [], loaded: false, cursor: null, cover: null, cut: false });
  const size = st => st.own.length + st.groups.reduce((a, g) => a + g.turns.length, 0);

  function follow(st, t) {
    if (st.file && sidOf(st.file) !== sidOf(t.file)) {
      const was = [...st.own, ...st.win], ids = new Set(t.turns.map(x => x.id));
      if (st.groups.some(g => sidOf(g.file) === sidOf(t.file)) || was.some(x => ids.has(x.id))) restart(st);
      else if (was.length) st.groups.push({ file: st.file, turns: was, cut: st.cut });
      Object.assign(st, { own: [], win: [], cover: null, cut: false });
    }
    st.file = t.file;
    const win = st.cover && t.turns[0]?.id === st.cover ? t.turns.slice(1) : t.turns;
    const all = [...st.own, ...st.win], i = win.length ? all.findIndex(x => x.id === win[0].id) : -1;
    if (i >= 0) st.own = all.slice(0, i);
    else if (all.length) restart(st);
    st.win = win;
  }

  const line = (...text) => h('div', { class: 'cpast-line' }, h('span', null, ...text));
  const day = ts => new Date(ts).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const cutLine = () => line('The part before this is too big to show');

  function view(st, conv) {
    if (!st.groups.length) return st.cut ? cutLine() : null;
    const el = conv?.querySelector(':scope > .cpast') || h('div', { class: 'cpast' });
    const old = new Map([...el.children].filter(x => x.dataset.h).map(x => [x.dataset.h, x]));
    const items = [];
    st.groups.forEach((g, i) => {
      if (g.cut) items.push(cutLine());
      for (const turn of g.turns) {
        let row = old.get(turn.h);
        if (!row) { row = convTurn(turn, st.name, { file: g.file }); row.dataset.h = turn.h; row._turn = turn; }
        items.push(row);
      }
      const next = st.groups[i + 1], first = (next ? next.turns : [...st.own, ...st.win])[0];
      items.push(line('New conversation', first?.ts ? ' · ' + day(first.ts) : '', next ? '' : ` · ${isCodexChat(claudeOf(st.name)) ? 'Codex' : 'Claude'} sees only what is below`));
    });
    if (st.cut) items.push(cutLine());
    syncChildren(el, foldUpdates(items, el));
    return el;
  }

  function merge(box, name, t, o, same) {
    const st = box._past = same && box._past || start(name);
    Object.assign(st, { t, o });
    if (!t.file) return { turns: t.turns, el: null, more: false, count: t.turns.length };
    const scroller = same && box.querySelector('.cscroll');
    follow(st, t);
    if (scroller && !st.loading && Date.now() - st.scrolledAt > TRIM_MS && following(scroller) && size(st) > KEEP) restart(st);
    if (!st.loaded && !st.groups.length) st.more = t.total > t.turns.length || !!t.more || !!t.past;
    return { turns: [...st.own, ...st.win], el: view(st, scroller && scroller.querySelector('.conv')), more: st.more, count: size(st) + st.win.length };
  }

  const oldest = st => {
    const g = st.groups[0], first = (g ? g.turns : [...st.own, ...st.win])[0];
    return st.cursor || { sid: sidOf(g ? g.file : st.file), before: first?.id || '', ts: first?.ts || 0 };
  };

  function add(st, at, page) {
    const seen = new Set([...st.groups.flatMap(g => g.turns), ...st.own, ...st.win].map(x => x.id));
    let turns = page.turns;
    if (page.cover) { if (!st.groups.length && st.win.length > 1 && st.win[0].id === at.before) { st.cover = at.before; st.win = st.win.slice(1); } else turns = turns.slice(0, -1); }
    turns = turns.filter(x => !seen.has(x.id));
    const g = st.groups[0];
    if (!g && sidOf(page.file) === sidOf(st.file)) { st.own = [...turns, ...st.own]; st.cut = page.cut; }
    else if (g && sidOf(page.file) === sidOf(g.file)) { g.turns = [...turns, ...g.turns]; g.cut = page.cut; }
    else if (turns.length) st.groups.unshift({ file: page.file, turns, cut: page.cut });
    st.cursor = { sid: sidOf(page.file), before: page.turns[0].id, ts: page.turns[0].ts || 0 };
  }

  const above = scroller => scroller.scrollTop - scroller.querySelector(':scope > .cpad').offsetHeight;

  // Moving scrollTop during a flick throws the reader back a frame or two, so a page takes its height out of the empty
  // space above the chat (.cpad) and that space is filled up again once the scroll rests.
  function keepPlace(scroller, change) {
    const top = scroller.getBoundingClientRect().top;
    const anchor = [...scroller.querySelectorAll('.conv > .turn, .conv > .tevent, .cpast > *')].find(el => el.getBoundingClientRect().bottom > top);
    const was = anchor && anchor.getBoundingClientRect().top;
    scroller.style.overflowAnchor = 'none';
    change(() => anchor?.isConnected ? anchor.getBoundingClientRect().top - was : 0);
    scroller.scrollHeight;
    scroller.style.overflowAnchor = '';
  }

  function render(box, st) {
    const scroller = box.querySelector('.cscroll'), pad = scroller.querySelector(':scope > .cpad');
    keepPlace(scroller, moved => {
      renderConversation(box, st.name, st.t, st.o);
      if (following(scroller)) return;
      pad.style.height = Math.max(0, pad.getBoundingClientRect().height - moved()) + 'px';
      const left = moved();
      if (Math.abs(left) >= 1) scroller.scrollTop += left;
    });
  }

  function refill(box) {
    const st = box._past, scroller = box.querySelector('.cscroll'), pad = scroller?.querySelector(':scope > .cpad');
    if (!st || !pad || !scroller.clientHeight) return;
    const height = st.more ? PAD : 0;
    if (pad.offsetHeight === height) return;
    clearTimeout(st.rest);
    if (!st.more && above(scroller) >= 0) return;
    const wait = st.more ? st.scrolledAt + (pad.offsetHeight < PAD_LOW ? PAUSE_MS : REST_MS) - Date.now() : 0;
    if (scroller._touch != null || wait > 0) { st.rest = setTimeout(() => refill(box), Math.max(wait, PAUSE_MS)); return; }
    keepPlace(scroller, moved => {
      pad.style.height = height + 'px';
      if (following(scroller)) pinBottom(scroller); else scroller.scrollTop += moved();
    });
  }

  async function load(box, n = PAGE) {
    const st = box._past; if (!st || st.loading || !st.more) return;
    const at = oldest(st), btn = box.querySelector('.colder');
    st.loading = true; if (btn) btn.textContent = 'loading…';
    try {
      const page = await api(`transcript-past/${encodeURIComponent(st.name)}?sid=${encodeURIComponent(at.sid)}&before=${encodeURIComponent(at.before)}&ts=${at.ts}&n=${n}`);
      const now = oldest(st);
      if (box._past !== st || now.sid !== at.sid || now.before !== at.before || document.body.classList.contains('recording')) return;
      if (page.turns.length) add(st, at, page);
      st.loaded = true; st.more = page.more;
    } catch { st.retryAt = Date.now() + RETRY_MS; } finally {
      st.loading = false;
      if (box._past === st && box.dataset.chat === st.name && box.querySelector('.cscroll') && !document.body.classList.contains('recording')) render(box, st);
    }
  }

  const innerHeightOf = el => {
    const css = getComputedStyle(el);
    return ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce((px, k) => px - parseFloat(css[k]), el.getBoundingClientRect().height);
  };
  const measure = scroller => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!scroller.clientHeight) return;
    const sizes = [...scroller.querySelectorAll('.conv > .turn:not(.sized), .cpast > .turn:not(.sized)')].map(el => [el, innerHeightOf(el)]);
    for (const [el, height] of sizes) { el.style.containIntrinsicBlockSize = `auto ${height}px`; el.classList.add('sized'); }
  }));

  function check(box) {
    refill(box);
    const st = box._past, scroller = box.querySelector('.cscroll');
    if (!st || !st.more || st.loading || Date.now() < st.retryAt || !scroller || !scroller.clientHeight || document.body.classList.contains('recording')) return;
    if (above(scroller) < scroller.clientHeight * AHEAD) load(box);
  }

  function watch(box, scroller) {
    scroller.prepend(h('div', { class: 'cpad' }));
    scroller.addEventListener('scroll', () => { if (box._past) box._past.scrolledAt = Date.now(); check(box); }, { passive: true });
  }

  return { merge, load, check, measure, watch };
})();
