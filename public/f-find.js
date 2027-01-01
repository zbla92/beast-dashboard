'use strict';
FEAT.find = (() => {
  const MARK = 'bd-find', MARK_ON = 'bd-find-on', LOAD_CAP = 200;
  const supported = !!(window.Highlight && window.CSS && CSS.highlights && Element.prototype.checkVisibility);
  const ui = { box: null, bar: null, input: null, count: null, toolsBtn: null, ranges: [], idx: -1, tools: false, loading: false };

  const covered = () => modalOpen() || UI.menuOpen || PAL.open;
  const boxes = () => [...document.querySelectorAll('[data-chat]')].filter(b => b.getClientRects().length && b.querySelector(':scope > .cscroll > .conv'));
  const canLoadMore = ({ o, t }) => t.total > t.turns.length || (t.more && o.n < LOAD_CAP);
  const patternOf = q => new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');

  const hidden = el => !el.checkVisibility() && (!el.closest('.put-away') || !!el.closest('.turn:not(.steps) > .tmid'));
  const rangesIn = (conv, pattern) => {
    const roots = ui.tools ? conv.querySelectorAll(':scope > .turn') : conv.querySelectorAll('.ttext');
    const out = [];
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode, el = node.parentElement;
        if (el.closest('.who') || (!ui.tools && hidden(el))) continue;
        for (const m of node.nodeValue.matchAll(pattern)) {
          const range = document.createRange();
          range.setStart(node, m.index);
          range.setEnd(node, m.index + m[0].length);
          out.push(range);
        }
      }
    }
    return out;
  };

  const paint = () => {
    if (ui.ranges.length) CSS.highlights.set(MARK, new Highlight(...ui.ranges)); else CSS.highlights.delete(MARK);
    const on = ui.ranges[ui.idx];
    if (on) {
      const mark = new Highlight(on);
      mark.priority = 1;
      CSS.highlights.set(MARK_ON, mark);
    } else CSS.highlights.delete(MARK_ON);
    const q = ui.input.value;
    ui.count.textContent = !q ? '' : ui.ranges.length ? `${ui.idx + 1} / ${ui.ranges.length}` : 'No matches';
  };

  const reveal = range => {
    const el = range.startContainer.parentElement;
    el.closest('.put-away')?._updatesOf.click();
    if (!el.checkVisibility()) el.closest('.turn:not(.steps)')?.querySelector(':scope > .tfold, :scope > .who > .tsteps')?.click();
    el.closest('.tgroup:not(.open)')?.querySelector(':scope > .tg-sum').click();
    el.closest('.trow:not(.open)')?.querySelector(':scope > .tr-sum').click();
    el.closest('.cscroll')._scroll.jump(() => el.scrollIntoView({ block: 'center' }));
  };

  const show = idx => {
    ui.idx = (idx + ui.ranges.length) % ui.ranges.length;
    paint();
    reveal(ui.ranges[ui.idx]);
  };

  const step = by => { if (ui.ranges.length) show(ui.idx + by); };

  const search = (jump = true) => {
    const conv = ui.box.querySelector(':scope > .cscroll > .conv'), q = ui.input.value;
    const kept = ui.ranges[ui.idx], prev = ui.idx;
    ui.ranges = q ? rangesIn(conv, patternOf(q)) : [];
    const same = kept ? ui.ranges.findIndex(r => r.startContainer === kept.startContainer && r.startOffset === kept.startOffset) : -1;
    ui.idx = same >= 0 ? same : jump ? ui.ranges.length - 1 : Math.min(Math.max(prev, 0), ui.ranges.length - 1);
    paint();
    if (ui.ranges.length && ((jump && same < 0) || ui.loading)) reveal(ui.ranges[ui.idx]);
    ui.loading = false;
    const state = ui.box._find;
    if (q && state && canLoadMore(state)) { ui.loading = true; state.o.more(); }
  };

  function close() {
    if (!ui.bar) return;
    ui.bar.remove();
    CSS.highlights.delete(MARK);
    CSS.highlights.delete(MARK_ON);
    Object.assign(ui, { box: null, bar: null, input: null, count: null, toolsBtn: null, ranges: [], idx: -1, loading: false });
  }

  function open(box) {
    if (ui.bar && ui.box === box) { ui.input.focus(); ui.input.select(); return; }
    close();
    const keepFocus = ev => ev.preventDefault();
    ui.input = h('input', { class: 'txt fnd-in', type: 'text', placeholder: 'Find in chat', 'aria-label': 'Find in chat', enterkeyhint: 'search', autocomplete: 'off', autocapitalize: 'off', spellcheck: false,
      oninput: () => search(),
      onkeydown: ev => {
        ev.stopPropagation();
        if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); step(ev.shiftKey ? -1 : 1); }
      } });
    ui.count = h('span', { class: 'fnd-n dim mono' });
    ui.toolsBtn = h('button', { class: 'btn sm ghost fnd-tools', type: 'button', 'aria-pressed': 'false', title: 'also search tool calls, opening them when you jump to a match', onmousedown: keepFocus,
      onclick: () => { ui.tools = !ui.tools; ui.toolsBtn.setAttribute('aria-pressed', String(ui.tools)); search(); } }, 'Tools');
    ui.bar = h('div', { class: 'fnd', role: 'search' }, ui.input, ui.count,
      h('button', { class: 'btn sm ghost icon', type: 'button', title: 'previous match (Shift+Enter)', 'aria-label': 'Previous match', onmousedown: keepFocus, onclick: () => step(-1) }, ico('arrowUp', 15)),
      h('button', { class: 'btn sm ghost icon', type: 'button', title: 'next match (Enter)', 'aria-label': 'Next match', onmousedown: keepFocus, onclick: () => step(1) }, ico('arrowDown', 15)),
      ui.toolsBtn,
      h('button', { class: 'btn sm ghost icon', type: 'button', title: 'close (Esc)', 'aria-label': 'Close find', onmousedown: keepFocus, onclick: close }, ico('x', 15)));
    ui.box = box;
    box.append(ui.bar);
    ui.input.focus();
  }

  const openFor = name => { const box = boxes().filter(b => b.dataset.chat === name).pop(); if (box) open(box); };

  document.addEventListener('keydown', ev => {
    if (!supported || covered()) return;
    if (ev.key === 'Escape' && ui.bar && !ev.isComposing) { ev.preventDefault(); ev.stopPropagation(); close(); return; }
    if (ev.key.toLowerCase() !== 'f' || !(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.shiftKey) return;
    const box = boxes().pop();
    if (!box) return;
    ev.preventDefault();
    open(box);
  }, true);

  return {
    conversation(name, conv, box, o, t) {
      box._find = { o, t };
      if (ui.bar && !ui.bar.isConnected) close();
      if (ui.bar && ui.box === box && ui.input.value) queueMicrotask(() => { if (ui.bar && ui.box === box) search(false); });
    },
    sessMenu(name, sess, cl) {
      return supported && cl && boxes().some(b => b.dataset.chat === name) ? { label: 'Find in chat', sub: 'Ctrl+F', icon: ico('search', 15), title: 'search this conversation', onclick: () => openFor(name) } : null;
    },
  };
})();
