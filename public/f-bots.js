'use strict';
FEAT.bots = (() => {
  const NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
  const NAME_BAD_RE = /-$|-\d{6}-\d{4}|^run$/;
  const FILLER = new Set('a an the my our your his her its their this that these those i me we you it he she they to and or but for of in on at with from by into about as so if then when what which who how is are was be been should would could can will shall must do does did has have had please bot want need every each all any some'.split(' '));
  const NAME_WORDS = 3;
  const NAME_MAX = 32;
  const TITLE_MAX = 60;
  const STATE_LABEL = { idle: 'idle', working: 'working', waiting: 'needs an answer', error: 'error' };
  const REFRESH_MS = 30000;
  const WEEK_MS = 7 * 86400e3;
  const RUNS_PER_BOT = 200;
  const V = { list: [], runs: {}, at: 0, busy: false, ok: false, sig: '' };

  const enc = encodeURIComponent;
  const valid = p => !!p && !p.error;
  const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  const sorted = list => [...list].sort(byName);
  const sessionSig = () => S.runtime.sessions.filter(s => s.claude?.specialist).map(s => s.name + ':' + (s.claude?.state || '')).join(',');
  const fold = v => v.toLowerCase().replace(/đ/g, 'dj').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const nameFits = v => NAME_RE.test(v) && !NAME_BAD_RE.test(v) && !acctIds().some(a => a !== 'personal' && v.endsWith('-' + a));

  function stateOf(p) {
    if (p.error) return 'error';
    const calls = p.recentCalls || [];
    if (calls.some(c => c.state === 'waiting') || p.thread?.state === 'waiting') return 'waiting';
    if (p.thread?.state === 'working' || p.active > 0 || calls.some(c => c.state === 'working' || c.state === 'starting')) return 'working';
    return 'idle';
  }

  function fallbackTile(p, size) {
    const color = p.iconColor || '#64748b';
    return h('span', { class: 'bt-tile', style: `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.46)}px;color:${color};background:color-mix(in srgb, ${color} 20%, transparent)` }, p.iconGlyph || (p.name || '?').slice(0, 1).toUpperCase());
  }
  const tile = (p, size) => window.BOT_ICON?.tile(p, size) || fallbackTile(p, size);

  const pinOf = p => p.provider && p.provider !== 'claude' ? p.model : (p.model || 'sonnet') + ' · ' + (p.effort || 'high');
  const newRuns = p => (FEAT.specialists?.unseenRuns() || []).filter(r => r.specialist === p.name).length;

  function statsOf(p) {
    const calls = (V.runs[p.name] || []).filter(r => r.mode === 'run');
    const week = calls.filter(r => r.startedAt > Date.now() - WEEK_MS);
    const times = week.filter(r => r.state === 'done' && r.endedAt).map(r => r.endedAt - r.startedAt).sort((a, b) => a - b);
    return { week: week.length, median: times.length ? times[Math.floor(times.length / 2)] : null, last: calls[0] || null };
  }

  const stat = (value, label) => h('span', { class: 'bt-stat' }, h('b', null, value), h('span', null, label));

  function row(p) {
    const st = stateOf(p);
    const open = valid(p) ? p.active || 0 : 0;
    const { week, median, last } = valid(p) ? statsOf(p) : {};
    const fresh = valid(p) ? newRuns(p) : 0;
    return h('button', { class: 'bt-row st-' + st, onclick: () => valid(p) ? openDetail(p.name) : toast(p.name + ': ' + p.error, 'err'), title: p.error || p.description || p.name },
      tile(p, 36),
      h('span', { class: 'bt-body' },
        h('span', { class: 'bt-name' }, h('span', { class: 'bt-nm' }, p.title || p.name), valid(p) ? h('span', { class: 'bt-pin mono' }, pinOf(p)) : null,
          fresh ? h('span', { class: 'badge bt-new-runs', title: plural(fresh, 'new finished call') }, 'new') : null),
        h('span', { class: 'bt-desc' }, p.error || (open ? plural(open, 'open call') : p.description) || 'No description yet')),
      valid(p) ? h('span', { class: 'bt-stats' }, stat(week, 'in 7 days'), stat(median ? durTxt(median) : '–', 'median'), stat(last ? ago(last.startedAt) + ' ago' : '–', 'last call')) : null,
      h('i', { class: 'bt-dot st-' + (last?.state === 'error' ? 'error' : st), title: last?.state === 'error' ? 'The last call failed' : STATE_LABEL[st] }));
  }

  const newRow = () => h('button', { class: 'bt-row bt-new', onclick: create }, h('span', { class: 'bt-tile bt-plus' }, ico('plus', 18)), h('span', { class: 'bt-body' }, h('span', { class: 'bt-name' }, 'New bot'), h('span', { class: 'bt-desc' }, 'Say in one sentence what it should do')));

  function paintCount() {
    const el = $('#bots-count');
    if (el) el.textContent = V.list.length;
  }

  function paint() {
    paintCount();
    const root = $('#bots');
    if (!root || UI.view !== 'bots') return;
    const head = h('div', { class: 'bt-head' }, h('h2', { class: 'bt-title' }, 'Bots'), h('span', { class: 'n' }, V.list.length), h('span', { class: 'bt-sp' }),
      h('button', { class: 'btn sm ghost icon bt-help', title: 'How bots work', 'aria-label': 'How bots work', onclick: () => FEAT.help?.open('bots') }, '?'));
    const note = !V.ok && !V.list.length ? h('div', { class: 'note bt-note' }, 'Bots are not available.') : null;
    root.replaceChildren(...[head, note].filter(Boolean), h('div', { class: 'bt-list' }, ...sorted(V.list).map(row), newRow()));
  }

  async function refresh(force) {
    if (V.busy || (!force && Date.now() - V.at < 4000)) return;
    V.busy = true;
    try {
      const r = await api('specialists');
      V.list = r.specialists || []; V.ok = true;
      if (UI.view === 'bots') await Promise.all(V.list.filter(valid).map(async p => { try { V.runs[p.name] = (await api('specialist/' + enc(p.name) + '?runs=' + RUNS_PER_BOT)).runs || []; } catch {} }));
    } catch { V.ok = false; }
    V.busy = false; V.at = Date.now();
    paint();
  }

  function onState() {
    const sig = sessionSig();
    if (!V.at || sig !== V.sig) { V.sig = sig; refresh(false); }
  }

  const shown = () => refresh(true);

  function openDetail(name, section = 'calls', focus = null) {
    for (const r of FEAT.specialists?.unseenRuns() || []) if (r.specialist === name) FEAT.specialists.dismissRun(r.runId);
    FEAT.botSettings?.open(name, section, focus);
    paint();
  }

  async function openChat(name) {
    try {
      const r = await api('specialist/' + enc(name) + '/chat', {});
      const tmux = r.thread?.tmux;
      if (!tmux) throw new Error('The chat did not start');
      openTerm(tmux, { chat: true });
    } catch (e) { toast(e.message, 'err'); }
  }

  const closeModal = () => $('#modal').classList.add('hidden');
  const wordsOf = sentence => (sentence.match(/[\p{L}\p{N}]+/gu) || []).filter(w => fold(w).replace(/[^a-z0-9]/g, '') && !FILLER.has(fold(w))).slice(0, NAME_WORDS);

  function nameFor(sentence) {
    const words = wordsOf(sentence).map(w => fold(w).replace(/[^a-z0-9]/g, ''));
    const taken = new Set(V.list.map(p => p.name));
    const base = [...words.map((_, i) => words.slice(0, words.length - i).join('-').slice(0, NAME_MAX - 3).replace(/-+$/, '')), 'bot'].find(nameFits);
    let name = base;
    for (let n = 2; taken.has(name); n++) name = base + '-' + n;
    return name;
  }

  function createBody(sentence) {
    const text = sentence.trim().replace(/\s+/g, ' ');
    const title = wordsOf(text).join(' ') || 'Bot';
    return { name: nameFor(text), template: 'blank', title: title[0].toUpperCase() + title.slice(1, TITLE_MAX), description: text };
  }

  function create() {
    const m = $('#modal'); m.classList.remove('hidden');
    const err = h('div', { class: 'ns-status hidden' });
    const job = h('textarea', { class: 'txt', rows: 3, placeholder: 'Checks the invoices I send it and tells me what is missing', maxlength: 300 });
    const named = h('div', { class: 'dim bt-named' });
    const go = h('button', { class: 'btn primary ns-send' }, 'Create');
    const sync = () => {
      go.disabled = !job.value.trim();
      named.textContent = go.disabled ? 'It gets a name from your sentence.' : 'It will be called ' + nameFor(job.value) + '.';
    };
    job.oninput = () => { err.classList.add('hidden'); sync(); };
    const submit = async () => {
      if (go.disabled) return;
      go.disabled = true; err.classList.add('hidden');
      const body = createBody(job.value);
      try {
        await api('specialist', body);
        closeModal();
        await refresh(true);
        openDetail(body.name, 'knowledge');
      } catch (e) { go.disabled = false; err.textContent = e.message; err.classList.remove('hidden'); }
    };
    go.onclick = submit;
    job.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } };
    const box = h('div', { class: 'box bt-create' },
      h('div', { class: 'sh' }, h('h3', null, 'New bot'), h('span', { class: 'sp' }), h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', onclick: closeModal }, ico('x', 15))),
      h('div', { class: 'bt-form' }, h('label', { class: 'bt-f' }, h('span', null, 'What should it do?'), job), named, err),
      h('div', { class: 'bt-foot' }, h('span', { class: 'sp' }), go));
    m.replaceChildren(box); m.onclick = e => { if (e.target === m) closeModal(); };
    sync(); if (!IS_PHONE) job.focus();
  }

  setInterval(() => { if (!document.hidden) refresh(true); }, REFRESH_MS);
  refresh(true);

  return { openChat, openDetail, create, all: () => V.list, refresh, paint, shown, onState, createBody };
})();
