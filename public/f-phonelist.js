'use strict';
FEAT.phonelist = (() => {
  const AUTO = /^\s*<task-notification>/;
  const MAX = 120;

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

  const asked = prompt => {
    const text = prompt && !AUTO.test(prompt) ? plain(FEAT.problems ? FEAT.problems.previewOf(prompt) : prompt) : '';
    return text ? 'You: ' + text : '';
  };

  function preview(it, kind) {
    const where = FEAT.railflat.names(it, kind).where;
    if (kind !== 'claude') return { word: '', css: '', text: where };
    const cl = it.claude;
    const key = statusKey(cl);
    const quiet = key === 'idle' || key === 'unknown';
    const asks = cardWaits(cl);
    const plan = !asks && quiet && !!FEAT.plan2?.planOf(it.name)?.waiting.length;
    const own = key === 'permission' ? cl.ask?.what
      : key === 'question' ? plain(cl.ask?.questions?.[0]?.question)
      : key === 'limit' ? plain(cl.limitText)
      : key === 'working' ? quietText(cl) || asked(cl.lastPrompt) || plain(cl.lastMessage)
      : plain(cl?.lastMessage);
    const word = asks ? 'Needs you' : plan ? 'Plan question' : quiet ? '' : statusWord(cl, true);
    return { word, css: asks ? 'rst rask' : plan ? 'rst rplan' : 'rst', text: own || asked(cl?.lastPrompt) || where };
  }

  function lines(it, kind) {
    const n = FEAT.railflat.names(it, kind);
    const p = preview(it, kind);
    const cl = it.claude;
    const since = statusKey(cl) !== 'unknown' && cl.since;
    const name = kind === 'claude' && n.name === it.project && n.where ? `${n.name} ${n.where}` : n.name;
    const working = p.word && statusKey(cl) === 'working';
    const word = working ? [FEAT.railflat.dots(), since ? h('span', null, `${p.word} `, FEAT.railflat.age(since)) : p.word] : p.word;
    return [
      h('div', { class: 'tl' }, h('div', { class: 'tn' }, name), since && !working ? FEAT.railflat.age(since, 'rage') : null),
      h('div', { class: 'ts' }, p.word ? h('span', { class: p.css }, word) : null, p.text ? h('em', null, p.text) : null, kind === 'claude' ? FEAT.plan2?.termItem(it.name) : null),
    ];
  }

  let only = null, scroll = false, top = 0;

  const waiting = () => termSessions().claude.filter(it => needsYou(it.claude));

  function shown(S3) {
    if (!only) return S3;
    const claude = S3.claude.filter(it => only.has(it.name));
    if (claude.length) return { ...S3, claude, dev: [], other: [] };
    only = null;
    return S3;
  }

  function opening() {
    scroll = true;
    if (!only) return;
    const names = waiting().map(it => it.name);
    only = names.length ? new Set(names) : null;
  }

  const all = () => { only = null; };

  function toggle() {
    const list = $('#term-list');
    const names = waiting().map(it => it.name);
    if (only) only = null;
    else if (names.length) { top = list.scrollTop; only = new Set(names); }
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
    pill.textContent = only ? 'Show all' : `${n} waiting`;
    pill.setAttribute('aria-pressed', String(!!only));
    pill.setAttribute('aria-label', only ? 'Show all sessions' : n === 1 ? 'Show only the chat that waits' : `Show only the ${n} chats that wait`);
  }

  function termRows() {
    head();
    if (!scroll) return;
    scroll = false;
    if (TERM.active) [...document.querySelectorAll('#term-list .titem')].find(el => el.dataset.session === TERM.active)?.scrollIntoView({ block: 'nearest' });
  }

  const key = S3 => JSON.stringify([only && [...only], S3.claude.filter(it => needsYou(it.claude)).length, S3.claude.map(it => {
    const p = preview(it, 'claude');
    const plan = FEAT.plan2?.planOf(it.name);
    return [p.word, p.text, plan?.pct, plan?.complete, plan?.waiting.length];
  })]);

  return { plain, preview, lines, key, waiting, shown, opening, all, termRows };
})();
