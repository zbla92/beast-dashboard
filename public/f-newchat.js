'use strict';
FEAT.newchat = (() => {
  const F = FEAT.session.folders;
  const DRAFT = '_new', CHOICES = 'bd.nc', RECENT = 'bd.nc.recent', CARDS = IS_PHONE ? 8 : 12;
  const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const write = (key, v) => { try { v == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(v)); } catch {} };

  const sameFolder = (a, b) => !!a && !!b && a.kind === b.kind && a.id === b.id && a.org === b.org && a.group === b.group;
  const uniqueFolders = list => list.filter((c, i) => c && list.findIndex(x => sameFolder(x, c)) === i);
  const startFolder = (onScreen, recent, root) => onScreen || recent[0] || root;
  const suggestion = (guess, folder, manual) => !manual && guess && guess.confident && guess.best && guess.best.kind !== 'root' && !sameFolder(guess.best, folder) ? guess.best : null;
  const loginFor = (lock, allowed, usual) => lock || (allowed.includes(usual) ? usual : allowed[0]);
  const joinText = (before, added) => [before.trimEnd(), added].filter(Boolean).join('\n\n');
  const relPath = (p, root) => p.path.startsWith(root + '/') ? p.path.slice(root.length + 1) : p.path;
  const nameIn = (p, list, root) => list.some(x => x !== p && x.name === p.name) ? relPath(p, root).split('/').slice(-2).join('/') : p.name;
  const findProjects = (list, q, root) => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), text = p => [p.name, p.org, p.group, relPath(p, root)].join(' ').toLowerCase();
    const inName = p => words.every(w => p.name.toLowerCase().includes(w)) ? 0 : 1;
    return list.filter(p => words.every(w => text(p).includes(w))).sort((a, b) => inName(a) - inName(b));
  };
  const groupTabs = list => {
    const sizes = {}; for (const p of list) if (p.org) sizes[p.org] = (sizes[p.org] || 0) + 1;
    const own = p => p.org && (sizes[p.org] > 1 || p.org !== p.dirName);
    return [...[...new Set(list.filter(own).map(p => p.org))].sort().map(org => ({ id: 'org:' + org, name: org, org, list: list.filter(p => p.org === org) })), { id: 'other', name: 'Other', list: list.filter(p => !own(p)) }].filter(t => t.list.length);
  };

  const ST = { view: 'new', folder: null, manual: false, touched: false, acct: null, codex: null, model: 'default', effort: null, busy: false, error: '', guess: null, seq: 0, timer: 0 };
  const OLD = { acct: null, seq: 0, timer: 0, find: null };
  let ui = null, tab = 'recent', hit = 0;

  const revive = c => {
    if (!c) return null;
    if (c.kind === 'project') { const p = S.projects.find(x => x.id === c.id); return p ? F.fromProject(p) : null; }
    return c.kind === 'org' ? S.projects.some(p => p.org === c.org) ? c : null : F.ROOT();
  };
  const recentUsed = () => (read(RECENT) || []).map(revive).filter(Boolean);
  const cardFolders = () => {
    const live = S.runtime.sessions.filter(s => s.project && s.claude).sort((a, b) => (b.claude.lastEventAt || 0) - (a.claude.lastEventAt || 0)).map(s => byId()[s.project]);
    return uniqueFolders([...recentUsed(), ...[...live, ...S.projects].filter(p => p && !p.hidden).map(F.fromProject)]).slice(0, CARDS);
  };
  const saveChoices = () => write(CHOICES, { folder: ST.folder, manual: ST.manual, touched: ST.touched, acct: ST.acct, codex: ST.codex, model: ST.model, effort: ST.effort });
  const forgetChoices = () => { Object.assign(ST, { folder: null, manual: false, touched: false, model: 'default', effort: null, guess: null }); write(CHOICES, null); };

  const login = () => loginFor(acctLock(ST.folder.cwd), acctAllowed(ST.folder.cwd), ST.touched ? ST.acct : ST.folder.account || savedAcct());
  const codex = () => isCodexLogin(login());
  const codexLogin = () => codex() ? login() : null;
  const picked = () => ST.codex === codexLogin() ? { model: ST.model, effort: ST.effort } : { model: 'default', effort: null };
  const modelOpts = () => codex() ? [['default', 'Default', 'login default'], ...(codexModels(login()) || []).map(m => [m.id, m.name, m.id])] : [MODEL_OPTS.at(-1), ...MODEL_OPTS.slice(0, -1)].map(([v, l]) => [v, l, MODEL_SUB[v]]);
  const effortsOf = model => { if (!codex()) return EFFORT_OPTS.map(([v]) => v); const list = codexModels(login()) || []; return (list.find(m => model === 'default' ? m.isDefault : m.id === model) || {}).efforts || []; };

  const setFolder = c => { Object.assign(ST, { folder: c, manual: true, guess: null }); saveChoices(); clearSearch(); paint(); ui.scroller.scrollTo({ top: 0, behavior: 'smooth' }); findHere(); };
  const setLogin = v => { Object.assign(ST, { acct: v, touched: true }); localStorage.setItem('bd.nt.acct', v); saveChoices(); paint(); findHere(); };
  const setRunner = change => { const now = { ...picked(), ...change }; if (now.effort && !effortsOf(now.model).includes(now.effort)) now.effort = null; Object.assign(ST, now, { codex: codexLogin() }); saveChoices(); paint(); findHere(); };
  const findHere = () => { if (!IS_PHONE && ui && ST.view === 'new') setTimeout(() => ui.find.focus({ preventScroll: true }), 0); };

  const modelMenu = ev => openMenu(ev, [{ header: 'Model' }, ...modelOpts().map(([v, l, sub]) => ({ label: l, sub, icon: v === picked().model ? ico('check', 14) : '', cur: v === picked().model, onclick: () => setRunner({ model: v }) }))]);
  const effortMenu = ev => {
    const cur = picked().effort, levels = effortsOf(picked().model);
    openMenu(ev, [{ header: 'Effort' }, { label: 'Default', sub: 'login default', icon: cur ? '' : ico('check', 14), cur: !cur, onclick: () => setRunner({ effort: null }) },
      ...levels.map(v => ({ el: h('div', { class: 'mi' + (v === cur ? ' cur' : ''), onclick: () => { closeMenu(); setRunner({ effort: v }); } }, h('span', { class: 'ico' }, v === cur ? ico('check', 14) : ''), h('span', { class: 'k' }, v), effortBar(v, levels)) }))]);
  };

  const searching = () => !!ui && ui.find.value.trim() !== '';
  const clearSearch = () => { hit = 0; if (ui) ui.find.value = ''; };
  const visible = () => S.projects.filter(p => !p.hidden);
  const tile = (c, sub, first) => h('button', { class: 'nc-rec' + (sameFolder(c, ST.folder) ? ' on' : '') + (first ? ' hit' : ''), type: 'button', title: F.subOf(c), onclick: () => setFolder(c) }, F.tileOf(c), h('span', { class: 'nc-rn' }, h('b', null, c.name), sub ? h('span', null, sub) : null));
  const grid = tiles => h('div', { class: 'nc-grid' }, tiles);
  function renderList() {
    const all = visible(), root = S.host.devRoot || '', q = ui.find.value.trim(), named = p => ({ ...F.fromProject(p), name: nameIn(p, all, root) });
    const tabs = groupTabs(all), now = tabs.find(t => t.id === tab);
    ui.tabs.replaceChildren(...[{ id: 'recent', name: 'Recent' }, ...tabs].map(t => h('button', { class: 'nc-tab' + (!q && t.id === (now ? tab : 'recent') ? ' on' : ''), type: 'button', onclick: () => { tab = t.id; clearSearch(); renderList(); } }, t.name, t.list ? h('span', { class: 'n' }, t.list.length) : null)));
    if (q) {
      const found = findProjects(all, q, root); hit = Math.max(0, Math.min(hit, found.length - 1));
      ui.list.replaceChildren(found.length ? grid(found.map((p, i) => tile(named(p), [p.org, p.group].filter(Boolean).join(' / '), i === hit))) : h('div', { class: 'tsempty' }, 'No project matches'));
      return;
    }
    if (!now) { ui.list.replaceChildren(grid([...cardFolders().filter(c => c.kind !== 'root').map(c => { const p = c.kind === 'project' && byId()[c.id]; return tile(p ? named(p) : c, c.org === c.name ? '' : c.org); }), tile({ ...F.ROOT(), name: 'No project' }, F.tilde(S.host.devRoot))])); return; }
    const groups = [...new Set(now.list.map(p => now.org && p.group || ''))].sort();
    ui.list.replaceChildren(...groups.flatMap(g => [g ? h('div', { class: 'nc-group' }, g.split('/').pop()) : null, grid([...(now.org && g === groups[0] ? [tile({ ...F.fromOrg(now.org), name: 'All of ' + now.org })] : []), ...now.list.filter(p => (now.org && p.group || '') === g).map(p => tile(named(p)))])]).filter(Boolean));
  }
  const findKey = ev => {
    if (ev.key === 'Enter') { ev.preventDefault(); if (searching()) ui.list.querySelector('.nc-rec.hit')?.click(); else openChat(); }
    else if (searching() && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) { ev.preventDefault(); hit += ev.key === 'ArrowDown' ? 1 : -1; renderList(); ui.list.querySelector('.hit')?.scrollIntoView({ block: 'nearest' }); }
  };

  function paint() {
    if (!ui || !ST.folder) return;
    const c = ST.folder, lock = acctLock(c.cwd), now = picked(), tip = suggestion(ST.guess, c, ST.manual);
    if (codex()) codexModels(login());
    const modelLabel = now.model === 'default' ? 'Default model' : (modelOpts().find(([v]) => v === now.model) || [])[1] || now.model;
    ui.el.classList.toggle('nc-old', ST.view === 'old');
    ui.el.classList.toggle('nc-busy', ST.busy);
    ui.folder.replaceChildren(F.tileOf(c, 'lg'), h('span', { class: 'nc-fn' }, h('b', null, c.name), h('span', null, F.subOf(c))), ui.open);
    ui.runner.replaceChildren(
      ...(multiAcct() ? [h('span', { class: 'seg nc-logins', title: lock ? 'this folder always uses this login (Settings → Accounts)' : 'login' }, acctBtns(login(), setLogin, lock, acctAllowed(c.cwd)))] : []),
      h('span', { class: 'mpick' },
        h('button', { class: 'mpill', type: 'button', title: 'model', onclick: modelMenu }, ico('chip', 14), h('span', { class: 'ml' }, modelLabel), ico('chevronDown', 11)),
        h('button', { class: 'mpill', type: 'button', title: 'effort', onclick: effortMenu }, ico('brain', 14), h('span', { class: 'ml' }, now.effort || 'Default effort'), now.effort ? effortBar(now.effort, effortsOf(now.model)) : null, ico('chevronDown', 11))));
    ui.tip.replaceChildren(...(tip ? [h('button', { class: 'nc-tip', type: 'button', onclick: () => setFolder(tip) }, F.tileOf(tip), h('span', null, 'Looks like ', h('b', null, tip.name)), h('span', { class: 'nc-switch' }, 'Switch'))] : []));
    renderList();
    const waiting = loadDraft(DRAFT).trim();
    ui.waiting.replaceChildren(...(waiting ? [h('span', { class: 'nc-wt', title: waiting }, 'Goes into the chat for you to send: ', h('b', null, waiting)), h('button', { class: 'btn sm ghost icon', type: 'button', title: 'leave it out', 'aria-label': 'Leave the text out', onclick: () => { saveDraft(DRAFT, ''); ST.guess = null; paint(); findHere(); } }, ico('x', 13))] : []));
    ui.status.textContent = ST.error;
    ui.open.disabled = ST.busy; ui.open.textContent = ST.busy ? 'Opening…' : 'Open chat';
  }

  const guess = () => {
    clearTimeout(ST.timer); const n = ++ST.seq, text = loadDraft(DRAFT).trim();
    if (ST.manual) return;
    if (!text) { if (ST.guess) { ST.guess = null; paint(); } return; }
    ST.timer = setTimeout(async () => {
      const r = await api('guess-project', { text, context: ST.folder.id || null }).catch(() => null);
      if (r && n === ST.seq && !ST.busy) { ST.guess = r; paint(); }
    }, 300);
  };

  function typeInto(name, tries = 60) {
    if (TERM.active !== name || !tries) return;
    const box = $('#term-chat[data-chat] .creply');
    if (box) box.focus({ preventScroll: true }); else setTimeout(() => typeInto(name, tries - 1), 50);
  }
  async function openChat() {
    if (ST.busy) return;
    const folder = ST.folder, account = login(), { model, effort } = picked(), text = loadDraft(DRAFT);
    Object.assign(ST, { busy: true, error: '' }); ST.seq++; clearTimeout(ST.timer); paint();
    try {
      const r = await api('chat-new', { empty: true, account, target: F.targetOf(folder), ...(model === 'default' ? {} : { model }), ...(effort ? { effort } : {}) });
      write(RECENT, uniqueFolders([folder, ...recentUsed()]).slice(0, CARDS).map(({ account: _, ...c }) => c));
      saveDraft(r.name, text); saveDraft(DRAFT, '');
      const here = onScreen();
      forgetChoices(); ST.folder = folder;
      if (here) { openTerm(r.name, { chat: true, replace: true }); if (!IS_PHONE) typeInto(r.name); } else toast('Chat opened in ' + folder.name, 'ok');
    } catch (e) { ST.error = 'Could not open the chat: ' + e.message; if (!onScreen()) toast(ST.error, 'err'); }
    ST.busy = false;
    paint();
  }

  function dayGroup(ts) {
    const d = new Date(ts), now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (ts >= start) return 'Today';
    if (ts >= start - 864e5) return 'Yesterday';
    if (ts >= start - 6 * 864e5) return 'This week';
    return d.getFullYear() === now.getFullYear() ? 'Earlier this year' : 'Older';
  }
  const titleOf = it => it.label || it.title || it.firstPrompt || it.id.slice(0, 8);
  const projName = id => byId()[id]?.name || id;
  const resume = (it, q) => it.live ? openTerm(it.live) : openTranscriptFile({ sessionId: it.id, cwd: it.cwd, account: it.account, file: it.file, title: titleOf(it), mtime: it.lastAt, uuid: it.found?.uuid, words: q });
  const LETTERS = { s: '[sš]', c: '[cčć]', z: '[zž]', š: '[sš]', č: '[cčć]', ć: '[cčć]', ž: '[zž]', đ: '(?:đ|dj)' };
  const marked = (text, words) => {
    const list = words.filter(w => w.length > 1).sort((a, b) => b.length - a.length).map(w => [...w.toLowerCase()].map(c => LETTERS[c] || c.replace(/[^\p{L}\p{N}]/u, '\\$&')).join('').replace(/dj/g, '(?:dj|đ)'));
    return list.length ? text.split(new RegExp(`(${list.join('|')})`, 'giu')).map((part, i) => i % 2 ? h('mark', null, part) : part) : [text];
  };
  const lineOf = (it, words) => {
    if (it.found?.snippet) return marked(it.found.snippet, words);
    const last = it.lastPrompt && FEAT.problems.previewOf(it.lastPrompt);
    return last && last !== it.firstPrompt ? [ico('prompt', 11), ' ' + last] : F.tilde(it.cwd);
  };
  const paletteItem = (it, q) => ({ kind: 'hit', sid: it.id, label: titleOf(it), tag: it.account, icon: it.live ? '●' : '○', sub: lineOf(it, q.split(/\s+/)), extra: F.tilde(it.cwd) + ' · ' + ago(it.lastAt) + ' ago', run: () => resume(it, q) });
  function histRow(it, words = []) {
    const ids = it.projects || [], pid = it.project || ids[0], sub = lineOf(it, words);
    return h('div', { class: 'ntrow ns-hrow', onclick: () => resume(it, words.join(' ')) },
      pid ? avatar(pid, 'sm') : F.tileOf(F.ROOT()),
      h('div', { class: 'ntn' }, h('div', { class: 'ntt' }, h('span', { class: 'ns-ht' }, titleOf(it)), it.live ? h('span', { class: 'badge tag chat', title: 'running now: ' + it.live }, 'live') : null, words.length && multiAcct() ? h('span', { class: 'badge tag acc ' + it.account }, acct(it.account)) : null), h('div', { class: 'nts' + (it.found?.snippet ? ' ns-found' : '') }, sub),
        ids.length ? h('div', { class: 'ns-chips' }, ids.slice(0, 3).map(id => h('span', { class: 'ns-pchip' }, projName(id))), ids.length > 3 ? h('span', { class: 'dim ns-more' }, '+' + (ids.length - 3)) : null) : null),
      h('div', { class: 'ns-meta dim' }, h('span', null, ago(it.lastAt)), it.prompts ? h('span', { title: 'prompts' }, it.prompts, ' ', ico('prompt', 11)) : null));
  }
  async function loadOld() {
    clearTimeout(OLD.timer);
    const n = ++OLD.seq, q = ui.oldIn.value.trim(), words = q.split(/\s+/).filter(Boolean), say = text => ui.oldList.replaceChildren(h('div', { class: 'tsempty' }, text));
    ui.oldLogins.replaceChildren(...acctBtns(OLD.acct, v => { OLD.acct = v; ui.oldList.replaceChildren(); loadOld(); }));
    ui.oldLogins.classList.toggle('hidden', !!q);
    if (!ui.oldList.childElementCount) say('loading…');
    let r; try { r = await api(`history?account=${q ? '' : encodeURIComponent(OLD.acct)}&limit=200&q=${encodeURIComponent(q)}`); } catch (e) { if (n === OLD.seq) say(e.message); return; }
    if (n !== OLD.seq) return;
    ui.deep.classList.toggle('hidden', !q || r.inside || !!r.loading);
    if (r.loading) OLD.timer = setTimeout(() => { if (onScreen() && ST.view === 'old') loadOld(); }, 1500);
    const loading = 'Still loading old chats · only names for now';
    if (r.loading && !r.items.length) return say(loading);
    if (!r.items.length) return say(q ? r.inside ? 'Nothing found. Try other words, or fewer.' : 'No conversation matches. Try “Search inside conversations”.' : `No ${acctName(OLD.acct)} conversations yet.`);
    const rows = r.loading ? [h('div', { class: 'tsempty dim' }, loading)] : []; let last = null;
    for (const it of r.items) { const g = !q ? dayGroup(it.lastAt || 0) : it.named ? 'In the name' : it.found.missing ? 'No chat has every word · closest ones' : 'In the conversation'; if (g !== last) { rows.push(h('div', { class: 'tsec' }, g)); last = g; } rows.push(histRow(it, words)); }
    if (r.total > r.items.length) rows.push(h('div', { class: 'tsempty dim' }, `${r.total - r.items.length} ${q ? 'more' : 'older'} — narrow the search`));
    ui.oldList.replaceChildren(...rows);
  }
  const searchInside = () => { const q = ui.oldIn.value.trim(); openPalette('search'); if (q) setTimeout(() => { const i = $('#pal-in'); if (i) { i.value = '? ' + q; i.dispatchEvent(new Event('input', { bubbles: true })); } }, 20); };
  function showView(view) {
    ST.view = view; paint();
    if (view === 'new') return findHere();
    if (OLD.find !== null) { ui.oldIn.value = OLD.find; OLD.find = null; }
    OLD.acct = OLD.acct || login(); loadOld();
    if (!IS_PHONE) setTimeout(() => ui.oldIn.focus(), 0);
  }

  function build() {
    const folder = h('div', { class: 'nc-folder' });
    const find = h('input', { class: 'txt', placeholder: 'Find a project…', autocomplete: 'off', 'aria-label': 'Find a project', oninput: () => { hit = 0; renderList(); }, onkeydown: findKey, onfocus: () => { if (IS_PHONE) setTimeout(() => find.scrollIntoView({ block: 'start', behavior: 'smooth' }), 300); } });
    const runner = h('div', { class: 'nc-runner' }), tip = h('div', { class: 'nc-tips' }), tabs = h('div', { class: 'nc-tabs' }), list = h('div', { class: 'nc-list' });
    const waiting = h('div', { class: 'nc-waiting' }), status = h('div', { class: 'nc-status', role: 'alert' }), openBtn = h('button', { class: 'btn primary nc-open', type: 'button', onclick: openChat }, 'Open chat');
    const fresh = h('div', { class: 'nc nc-fresh' },
      h('div', { class: 'nc-top' }, h('h2', { class: 'nc-title' }, 'Start in'), h('button', { class: 'nc-more', type: 'button', onclick: () => showView('old') }, ico('clock', 15), 'Continue an old chat', ico('chevronRight', 13))),
      h('div', { class: 'nc-set' }, folder, runner, waiting, status), tip,
      h('label', { class: 'nc-find' }, ico('search', 16), find), tabs, list);
    const oldLogins = h('span', { class: 'seg nc-logins' }), oldList = h('div', { class: 'ns-hist' });
    const oldIn = h('input', { class: 'txt', placeholder: 'Search old chats by any word…', autocomplete: 'off', oninput: () => { clearTimeout(OLD.timer); OLD.timer = setTimeout(loadOld, 250); }, onkeydown: async ev => { if (ev.key !== 'Enter') return; ev.preventDefault(); await loadOld(); oldList.querySelector('.ns-hrow')?.click(); } });
    const past = h('div', { class: 'nc nc-past' },
      h('div', { class: 'nc-phead' }, h('button', { class: 'btn sm', type: 'button', onclick: () => showView('new') }, ico('back', 14), 'New chat'), h('h2', { class: 'nc-title' }, 'Continue an old chat'), multiAcct() ? oldLogins : null),
      h('div', { class: 'ns-sbar' }, oldIn, h('button', { class: 'btn sm ghost ns-deep hidden', type: 'button', title: 'full-text search inside every conversation (both accounts)', onclick: searchInside }, gl('⌕ Search inside conversations'))),
      oldList);
    const scroller = h('div', { class: 'cscroll' }, fresh, past), pane = $('#term-new');
    ui = { folder, runner, waiting, status, open: openBtn, tip, find, tabs, list, scroller, oldIn, oldList, oldLogins, deep: past.querySelector('.ns-deep'), el: pane };
    pane.replaceChildren(scroller);
  }

  const onScreen = () => TERM.open && TERM.draft && !(IS_PHONE && TERM.showList);
  function choose(from, text, opts) {
    const before = loadDraft(DRAFT), kept = read(CHOICES);
    if (!ST.folder && kept && (before || opts.back)) Object.assign(ST, kept, { folder: revive(kept.folder) });
    const project = opts.project && (S.projects.find(p => p.id === opts.project) || S.projects.find(p => p.dirName === opts.project || p.name === opts.project));
    const given = opts.here ? F.hereOf(opts.here) : project ? F.fromProject(project) : null;
    const account = opts.here ? (claudeOf(opts.here) || {}).account : acctIds().includes(opts.account) ? opts.account : null;
    if (!before && !onScreen() && !opts.back) forgetChoices();
    if (given) Object.assign(ST, { folder: given, manual: true, guess: null });
    else if (!ST.folder) ST.folder = startFolder(from && F.hereOf(from), recentUsed(), F.ROOT());
    if (account) Object.assign(ST, { acct: account, touched: true });
    ST.error = '';
    saveChoices();
    return text ? joinText(before, String(text).slice(0, 100000)) : before;
  }
  function show() {
    TERM.open = true; TERM.showList = false; TERM.active = null; TERM.draft = true;
    if (!ST.folder) choose(null, '', { back: true });
    renderTermPanel(true); renderChatPane(); renderRail(); navTo();
    if (!ui) build();
    showView(ST.view);
  }
  function open(view, text, opts = {}) {
    if (UI.drawer) closeDrawer();
    ST.view = view === 'resume' ? 'old' : 'new';
    OLD.find = opts.find ?? null;
    if (ST.busy) { if (text || opts.project || opts.here) toast('Another chat is still opening. Try again in a moment.', 'err'); return show(); }
    tab = 'recent'; clearSearch();
    const message = choose(TERM.open && !(IS_PHONE && TERM.showList) ? TERM.active : null, text, opts);
    saveDraft(DRAFT, message);
    show();
    if (text) guess();
  }

  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape' || !onScreen() || PAL.open || UI.menuOpen || UI.drawer || modalOpen() || document.body.classList.contains('recording')) return;
    if (!searching() && ST.view === 'new') return;
    ev.preventDefault(); ev.stopPropagation();
    if (ST.view === 'new') { clearSearch(); renderList(); findHere(); } else showView('new');
  }, true);

  return { open, show, paletteItem, holds: () => ST.busy };
})();
