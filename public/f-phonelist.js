'use strict';
FEAT.phonelist = (() => {
  const AUTO = /^\s*<task-notification>/;
  const MAX = 120, TAP_SLOP = 8;

  function plain(text) {
    const t = String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!?\[([^\]]*)\]\([^)]*\)?/g, '$1')
      .replace(/(^|\n|[.:!?]\s)(?:\s*(?:>|[-*+]|\d+\.)(?=\s))+/g, '$1')
      .replace(/(^|\s)#{1,6}(?=\s)/g, '$1')
      .replace(/\*\*|__|`/g, '')
      .replace(/\|/g, ' ')
      .replace(/(^|\s):?-{3,}:?(?=\s|$)/g, '$1')
      .replace(/\s+/g, ' ').trim();
    return t.length > MAX ? t.slice(0, MAX - 1) + '…' : t;
  }

  const own = text => text && !AUTO.test(text) ? plain(FEAT.problems ? FEAT.problems.previewOf(text) : text) : '';

  function preview(it, kind) {
    const where = FEAT.railflat.names(it, kind).where;
    if (kind !== 'claude') return { word: '', css: '', text: where };
    const cl = it.claude;
    const sig = FEAT.signal.of(it.name, cl);
    const plan = sig.id === 'rest' && !!FEAT.plan2?.planOf(it.name)?.waiting.length;
    return { word: plan ? 'Plan question' : sig.long, css: plan ? 'rst rplan' : 'rst sgw', text: (statusKey(cl) === 'permission' ? sig.detail : own(sig.detail)) || plain(cl?.lastMessage) || where };
  }

  function lines(it, kind) {
    const n = FEAT.railflat.names(it, kind);
    const p = preview(it, kind);
    const sig = it.claude && FEAT.signal.of(it.name, it.claude);
    const name = kind === 'claude' && n.name === it.project && n.where ? `${n.name} ${n.where}` : n.name;
    return [
      h('div', { class: 'tl' }, h('div', { class: 'tn' }, name), FEAT.signal.chip(it.load), sig && !sig.going ? FEAT.signal.time(sig.since, 'row') : null),
      h('div', { class: 'ts' }, p.word ? h('span', { class: p.css }, p.word) : null, p.text ? h('em', null, p.text) : null, kind === 'claude' ? FEAT.plan2?.termItem(it.name) : null),
    ];
  }

  function button(it) {
    if (!it.claude) return null;
    const F = FEAT.signal, sig = F.of(it.name, it.claude);
    let from = null, moved = 0;
    return h('button', {
      type: 'button', class: 'sgb', 'aria-label': `${FEAT.railflat.names(it, 'claude').name}, ${F.title(it.name, it.claude, it.load)}`,
      onpointerdown: ev => { from = [ev.clientX, ev.clientY]; moved = 0; },
      onpointerup: ev => { moved = from ? Math.hypot(ev.clientX - from[0], ev.clientY - from[1]) : 0; },
      onclick: ev => {
        ev.stopPropagation();
        const tapped = moved <= TAP_SLOP;
        from = null; moved = 0;
        if (tapped) FEAT.glance.sheet(it.name);
      },
    }, F.glyph(sig), sig.going ? F.time(sig.since, 'going') : null);
  }

  let only = null, scroll = false, top = 0;

  const signal = it => FEAT.signal.of(it.name, it.claude);
  const waiting = () => termSessions().claude.filter(it => needsYou(it.claude));
  const listed = () => { const list = waiting(); return list.length ? [...list, ...termSessions().claude.filter(it => !signal(it).fill && !signal(it).dim)].map(it => it.name) : null; };

  function shown(S3) {
    if (!only) return S3;
    const claude = only.map(name => S3.claude.find(it => it.name === name)).filter(Boolean);
    if (claude.length) return { ...S3, claude, dev: [], other: [] };
    only = null;
    return S3;
  }

  function opening() {
    scroll = true;
    if (only) only = listed();
  }

  const all = () => { only = null; };

  function toggle() {
    const list = $('#term-list');
    only = only ? null : listed();
    if (only) top = list.scrollTop;
    renderTermPanel(true);
    list.scrollTop = only ? 0 : top;
  }

  function head() {
    const bar = $('.termside-head');
    const n = waiting().length;
    let pill = bar.querySelector('.waitpill');
    bar.querySelector('.termside-title').textContent = only ? 'Waiting' : 'Sessions';
    if (!only && !n) { pill?.remove(); return; }
    if (!pill) bar.append(pill = h('button', { type: 'button', onclick: toggle }));
    pill.className = only ? 'btn waitpill on' : 'btn waitpill';
    pill.replaceChildren(...only ? ['Show all'] : [FEAT.signal.shape('bang'), n === 1 ? '1 needs you' : `${n} need you`]);
    pill.setAttribute('aria-pressed', String(!!only));
    pill.setAttribute('aria-label', only ? 'Show all sessions' : n === 1 ? 'Show only the chat that needs you' : `Show only the ${n} chats that need you`);
  }

  function termRows() {
    head();
    if (!scroll) return;
    scroll = false;
    if (TERM.active) [...document.querySelectorAll('#term-list .titem')].find(el => el.dataset.session === TERM.active)?.scrollIntoView({ block: 'nearest' });
  }

  const key = S3 => JSON.stringify([only, FEAT.signal.offline(), S3.claude.filter(it => needsYou(it.claude)).length, S3.claude.map(it => {
    const p = preview(it, 'claude');
    const plan = FEAT.plan2?.planOf(it.name);
    return [it.claude && FEAT.signal.key(it.name, it.claude), it.load, p.word, p.text, plan?.pct, plan?.complete, plan?.waiting.length];
  })]);

  return { plain, preview, lines, button, key, waiting, shown, opening, all, termRows };
})();
