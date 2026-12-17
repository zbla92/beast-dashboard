'use strict';
(() => {
  ICONS.comment = '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.2A8 8 0 1 1 21 12z"/><path d="M8 10h8M8 14h5"/>';
  const KEY = 'bd.review';
  const MAX = 200;
  const RV = { list: load(), pill: null, editor: null, pick: null, ask: null, selTimer: null };

  function load() { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(RV.list.slice(-MAX))); } catch {} renderPill(); }

  const textOf = row => row.querySelector(':scope > .cvc').textContent.replace(/\u00a0/g, '');
  const indexOf = el => [...el.parentElement.children].indexOf(el);
  const numCell = row => row.querySelector(':scope > .cvn') || row.closest('.cvx').previousElementSibling.children[indexOf(row)];
  const numOf = row => +numCell(row).dataset.n;
  const rowOf = el => {
    const cell = el.closest('.cvg > .cvn');
    return cell ? cell.parentElement.nextElementSibling.firstElementChild.children[indexOf(cell)] : el.closest('.cvl');
  };
  const isFileView = row => !!row.closest('.cvd-lines.cvd-file');

  function rightOf(row) {
    const col = row.closest('.cvx');
    if (col) return col.nextElementSibling?.nextElementSibling.firstElementChild.children[indexOf(row)] || null;
    if (!row.parentElement.classList.contains('cvd-grid')) return null;
    let before = 0;
    for (let p = row.previousElementSibling; p && !p.classList.contains('cvd-span'); p = p.previousElementSibling) before++;
    return before % 2 ? null : row.nextElementSibling;
  }

  function lineAt(row) {
    if (!row || row.classList.contains('hunk') || row.classList.contains('blank')) return null;
    const kind = row.classList.contains('add') ? 'add' : row.classList.contains('del') ? 'del' : 'ctx';
    const partner = kind === 'ctx' ? rightOf(row) : null;
    const line = numOf(partner || row);
    return line ? { kind, line, side: kind === 'del' ? 'old' : 'new', code: textOf(row) } : null;
  }

  function whereOf(row) {
    const box = row.closest('[data-rel]');
    return box ? { file: box.dataset.rel, root: box.closest('[data-root]')?.dataset.root || null, session: box.closest('[data-session]')?.dataset.session || null } : null;
  }

  const rowsIn = scope => [...scope.querySelectorAll('.cvl')].map(row => ({ row, at: lineAt(row) })).filter(x => x.at);

  const refOf = pick => `${pick.file}:L${pick.from}${pick.to > pick.from ? '-' + pick.to : ''}`;

  function clearPick() {
    if (!RV.pick) return;
    for (const { row } of RV.pick.rows) row.classList.remove('rv-sel');
    RV.pick = null;
    if (RV.ask) { RV.ask.remove(); RV.ask = null; }
  }

  function placeAsk() {
    if (!RV.pick || !RV.ask) return;
    const last = RV.pick.rows.map(x => x.row).filter(r => r.isConnected).pop();
    if (!last) { clearPick(); return; }
    const r = last.getBoundingClientRect(); const w = RV.ask.offsetWidth; const pad = 10;
    RV.ask.style.left = Math.max(pad, Math.min(r.left + 40, innerWidth - w - pad)) + 'px';
    RV.ask.style.top = Math.max(pad, Math.min(r.bottom + 6, innerHeight - RV.ask.offsetHeight - pad)) + 'px';
  }

  function insertRef(text) {
    const ta = [...document.querySelectorAll('[data-chat] .creply')].find(x => x.closest('[data-chat]').dataset.chat === TERM.active);
    if (!ta) { toast('Open a chat to ask about this', 'err'); return; }
    const at = ta.selectionStart ?? ta.value.length;
    const lead = ta.value.slice(0, at);
    ta.setRangeText((lead && !/\s$/.test(lead) ? ' ' : '') + text + ' ', at, ta.selectionEnd ?? at, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
  }

  function ask() {
    const text = refOf(RV.pick);
    clearPick();
    if (FEAT.code?.toChat()) setTimeout(() => insertRef(text), 300); else insertRef(text);
  }

  function setPick(scope, where, side, a, b, source) {
    const rows = rowsIn(scope).filter(x => x.at.side === side && x.at.line >= a && x.at.line <= b);
    if (!rows.length) return;
    clearPick();
    RV.pick = { scope, file: where.file, side, from: a, to: b, rows, source };
    if (source === 'number') for (const { row } of rows) row.classList.add('rv-sel');
    RV.ask = h('div', { class: 'rv-ask', onmousedown: e => e.preventDefault() },
      h('span', { class: 'mono rv-ref' }, refOf(RV.pick)),
      h('button', { class: 'btn sm primary', onclick: ask }, ico('comment', 13), 'Ask about this'),
      h('button', { class: 'btn sm ghost icon', title: 'Dismiss', 'aria-label': 'Dismiss', onclick: clearPick }, ico('x', 13)));
    document.body.append(RV.ask);
    placeAsk();
  }

  function pickNumber(row, at, where, extend) {
    const scope = row.closest('.cvd-lines');
    const cur = RV.pick;
    if (extend && cur && cur.source === 'number' && cur.scope === scope && cur.side === at.side) {
      const anchor = cur.anchor;
      setPick(scope, where, at.side, Math.min(anchor, at.line), Math.max(anchor, at.line), 'number');
      RV.pick.anchor = anchor;
      return;
    }
    setPick(scope, where, at.side, at.line, at.line, 'number');
    if (RV.pick) RV.pick.anchor = at.line;
  }

  function pickSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const scope = (node.nodeType === 1 ? node : node.parentElement)?.closest('.cvd-lines');
    const where = scope && whereOf(scope);
    if (!where) return;
    const hit = rowsIn(scope).filter(x => range.intersectsNode(x.row));
    const side = hit.some(x => x.at.side === 'new') ? 'new' : 'old';
    const lines = hit.filter(x => x.at.side === side).map(x => x.at.line);
    if (lines.length) setPick(scope, where, side, Math.min(...lines), Math.max(...lines), 'text');
  }

  function closeEditor() { if (RV.editor) { RV.editor.remove(); RV.editor = null; } }

  function openEditor(lineEl, at, where) {
    if (!where.file) { toast('Could not tell which file this line is in', 'err'); return; }
    closeEditor();
    at = { ...at, file: where.file };
    const root = where.root; const session = where.session;
    const code = at.code;
    const ta = h('textarea', { class: 'txt rv-ta', rows: 2, placeholder: `Comment on ${at.file}:${at.line} — goes to the review tray` });
    const add = () => {
      const text = ta.value.trim(); if (!text) { ta.focus(); return; }
      RV.list.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), root, session, file: at.file, line: at.line, side: at.side, code: code.slice(0, 300), text: text.slice(0, 4000), at: Date.now() });
      save(); lineEl.classList.add('rv-has'); closeEditor();
      toast(`Added to review (${RV.list.length})`, 'ok');
    };
    ta.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); } if (e.key === 'Escape') { e.preventDefault(); closeEditor(); } });
    RV.editor = h('div', { class: 'rv-ed', onclick: e => e.stopPropagation() },
      h('div', { class: 'rv-where mono' }, `${at.file}:${at.line}`, at.side === 'old' ? h('span', { class: 'rv-old' }, 'removed line') : null),
      ta,
      h('div', { class: 'rv-btns' }, h('span', { class: 'dim rv-hint' }, IS_PHONE ? '' : '⌘/Ctrl+Enter adds'), h('span', { class: 'sp' }),
        h('button', { class: 'btn sm ghost', onclick: closeEditor }, 'Cancel'),
        h('button', { class: 'btn sm primary', onclick: add }, ico('comment', 13), 'Add to review')));
    RV.editor.style.width = Math.min(560, lineEl.closest('.cvd-lines').clientWidth - 24) + 'px';
    (lineEl.closest('.cvr') ? lineEl.closest('.cvd-lines') : lineEl).after(RV.editor);
    setTimeout(() => ta.focus(), 20);
  }

  document.addEventListener('click', e => {
    if (e.target.closest('.rv-ask, .rv-ed')) return;
    const row = rowOf(e.target);
    const at = lineAt(row); const where = at && whereOf(row);
    if (!where) { clearPick(); return; }
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && row.closest('.cvd-lines').contains(sel.anchorNode)) return;
    e.stopPropagation();
    if (e.target.closest('.cvn')) { pickNumber(row, at, where, e.shiftKey || matchMedia('(hover: none)').matches); return; }
    clearPick();
    if (where.root && !isFileView(row)) openEditor(row, at, where);
  });

  document.addEventListener('selectionchange', () => { clearTimeout(RV.selTimer); RV.selTimer = setTimeout(pickSelection, 200); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && RV.pick) { e.stopPropagation(); clearPick(); } }, true);
  addEventListener('scroll', () => { if (RV.pick) requestAnimationFrame(placeAsk); }, true);
  addEventListener('resize', placeAsk);

  const BLOCK = new Set(['permission']);
  const homeOf = c => (c || '').replace(/^\/home\/[^/]+\//, '~/');
  const inside = (a, b) => !!a && !!b && (a === b || a.startsWith(b.replace(/\/$/, '') + '/'));
  function sessionsFor(root) {
    const all = termSessions().claude.slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const near = all.filter(s => { const c = s.claude?.cwd || s.cwd; return inside(c, root) || inside(root, c); });
    return { all, near };
  }

  function message(items) {
    const byRoot = new Map();
    for (const c of items) { if (!byRoot.has(c.root)) byRoot.set(c.root, []); byRoot.get(c.root).push(c); }
    const parts = [];
    for (const [root, list] of byRoot) {
      parts.push(`Review comments on ${homeOf(root)} — please address each one:`);
      list.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
      for (const c of list) parts.push(`\n${c.file}:${c.line}${c.side === 'old' ? ' (removed line)' : ''}\n> ${c.code.trim() || '(blank line)'}\n${c.text}`);
      parts.push('');
    }
    return parts.join('\n').trim();
  }

  function tray() {
    const m = $('#modal');
    const roots = [...new Set(RV.list.map(c => c.root))];
    const pre = RV.list.slice().reverse().find(c => c.session)?.session;
    const { all, near } = sessionsFor(roots[0]);
    const def = (pre && all.some(s => s.name === pre) && pre) || (TERM.active && near.some(s => s.name === TERM.active) && TERM.active) || near[0]?.name || all[0]?.name || '';
    const sel = h('select', { class: 'txt rv-sel' }, ...all.map(s => h('option', { value: s.name }, (near.includes(s) ? 'near · ' : '') + sessTitle(s) + ' · ' + s.name)));
    sel.value = def;
    const list = h('div', { class: 'rv-list' });
    const draw = () => {
      if (!RV.list.length) { close(); return; }
      list.replaceChildren(...RV.list.map(c => h('div', { class: 'rv-item' },
        h('div', { class: 'rv-ih' }, fileIcon(c.file), h('span', { class: 'mono rv-f' }, `${c.file}:${c.line}`), roots.length > 1 ? h('span', { class: 'dim rv-r' }, homeOf(c.root)) : null, h('span', { class: 'sp' }),
          h('button', { class: 'btn sm ghost icon', title: 'remove this comment', onclick: () => { RV.list = RV.list.filter(x => x.id !== c.id); save(); draw(); } }, ico('x', 13))),
        h('div', { class: 'mono rv-code' }, c.code || ' '),
        h('div', { class: 'rv-txt' }, c.text))));
    };
    const close = () => { m.classList.add('hidden'); document.removeEventListener('keydown', onKey, true); };
    const onKey = e => { if (!box.isConnected || m.classList.contains('hidden')) { document.removeEventListener('keydown', onKey, true); return; } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const send = async () => {
      const name = sel.value; if (!name) return toast('Pick a session', 'err');
      const cl = claudeOf(name);
      if (cl && BLOCK.has(cl.state)) return toast('That session is waiting on a permission prompt — answer it first', 'err');
      const text = message(RV.list);
      try { await api('send', { session: name, text }); RV.list = []; save(); close(); toast('Review sent', 'ok'); openTerm(name); }
      catch (e) { toast('Send failed: ' + e.message, 'err'); }
    };
    const toDraft = () => {
      const name = sel.value; if (!name) return;
      const text = message(RV.list);
      const prev = loadDraft(name); saveDraft(name, prev ? prev.replace(/\s*$/, '\n\n') + text : text);
      RV.list = []; save(); close(); toast('Review is in the chat box — edit and send', 'ok'); openTerm(name);
    };
    const box = h('div', { class: 'box settings rv-box' },
      h('div', { class: 'sh' }, h('h3', null, `Review · ${RV.list.length} comment${RV.list.length === 1 ? '' : 's'}`), typeof helpTip === 'function' ? helpTip('review') : null, h('span', { class: 'sp' }),
        h('button', { class: 'btn sm ghost', title: 'drop every comment', onclick: async () => { if (await confirmBox({ title: 'Clear the review?', text: `${RV.list.length} comments are dropped.`, ok: 'Clear', danger: true })) { RV.list = []; save(); } else tray(); } }, 'Clear'),
        h('button', { class: 'btn sm ghost icon', onclick: close }, ico('x', 15))),
      h('div', { class: 'sbody' }, list),
      h('div', { class: 'foot rv-foot' }, h('span', { class: 'dim rv-to' }, 'To'), sel, h('span', { class: 'sp' }),
        h('button', { class: 'btn ghost', title: 'put it in the session\'s chat box instead of sending', onclick: toDraft }, 'To chat box'),
        h('button', { class: 'btn primary', onclick: send }, ico('send', 14), 'Send')));
    draw();
    m.replaceChildren(box); m.classList.remove('hidden'); m.onclick = e => { if (e.target === m) close(); };
    document.addEventListener('keydown', onKey, true);
  }

  function renderPill() {
    const n = RV.list.length;
    if (!n) { if (RV.pill) { RV.pill.remove(); RV.pill = null; } return; }
    if (!RV.pill) { RV.pill = h('button', { class: 'rv-pill', onclick: tray }); document.body.append(RV.pill); }
    RV.pill.replaceChildren(ico('comment', 15), h('span', null, 'Review'), h('b', null, String(n)));
    RV.pill.title = `${n} comment${n === 1 ? '' : 's'} on diff lines — click to send them to a session`;
  }

  function paletteItems() {
    return RV.list.length ? [{ kind: 'action', label: 'Review tray', sub: `${RV.list.length} comments on diff lines`, icon: '✎', hay: 'review comments tray diff send', run: tray, rank: 5 }] : [];
  }

  window.addEventListener('storage', e => { if (e.key === KEY) { RV.list = load(); renderPill(); } });
  setTimeout(renderPill, 0);
  FEAT.review = { paletteItems };
})();
