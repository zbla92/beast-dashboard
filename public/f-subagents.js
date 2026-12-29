'use strict';
// F: subagents + cost by model. Registers FEAT.subagents { chatBar, models }.
(() => {
  const FAMS = ['opus', 'sonnet', 'haiku', 'fable', 'other'];
  const AGENT_ROWS = 4;
  const AGENTS_IDLE = 30000;
  const FAM_LABEL = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable', other: 'Other' };
  const famOf = id => { const m = String(id || '').toLowerCase(); return m.includes('opus') ? 'opus' : m.includes('sonnet') ? 'sonnet' : m.includes('haiku') ? 'haiku' : (m.includes('fable') || m.includes('mythos')) ? 'fable' : 'other'; };
  const money = v => v == null ? '–' : v > 0 && v < 0.01 ? '<$0.01' : v < 10 ? '$' + v.toFixed(2) : '$' + v.toFixed(0);
  const dur = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's' : Math.floor(s / 3600) + 'h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0') + 'm'; };
  const tok = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n || 0);
  const modelBadge = a => { const id = a.modelId || a.model; const fam = famOf(id); const nm = id ? (typeof modelName === 'function' ? modelName(id) : id) : '?'; return h('span', { class: 'sa-mod sa-f-' + fam, title: id || '' }, nm); };
  const agentDur = a => dur((a.running ? Date.now() : a.lastAt) - a.startedAt);

  // ---- per-session data, shared by all chips of that session -------------------------------------------------
  const DATA = new Map();     // tmux name -> { at, j, err }
  const CHIPS = new Set();    // { el, name }
  const fetchAgents = async name => {
    const e = DATA.get(name) || {}; if (e.busy) return; e.busy = true; DATA.set(name, e);
    try { e.j = await api('subagents/' + encodeURIComponent(name)); e.err = null; } catch (x) { e.err = x; if (!e.j) e.j = { agents: [] }; }
    e.busy = false; e.at = Date.now(); paintChips(name);
    if (e.j && e.j.partial && !e.more) { e.more = true; setTimeout(() => { e.more = false; fetchAgents(name); }, 300); }   // server parses a bounded amount per call: ask again until complete
  };
  function chipLabel(agents) {
    const run = agents.filter(a => a.running).length;
    return run ? { t: run + ' running', run: true } : { t: agents.length + ' agent' + (agents.length === 1 ? '' : 's'), run: false };
  }
  function paintChips(name) {
    for (const c of CHIPS) {
      if (c.name !== name) continue;
      const ag = (DATA.get(name)?.j?.agents) || [];
      if (!ag.length) { c.el.style.display = 'none'; continue; }
      const l = chipLabel(ag); c.el.style.display = ''; c.el.replaceChildren(ico('diamond', 11), ' ' + l.t); c.el.classList.toggle('sa-run', l.run);
      c.el.title = ag.length + ' subagent' + (ag.length === 1 ? '' : 's') + ' in this session · ' + money(ag.reduce((s, a) => s + a.cost, 0)) + ' API-equivalent';
    }
  }
  let ticker = null;
  function tick() {
    for (const c of [...CHIPS]) if (!c.el.isConnected && Date.now() - c.born > 3000) CHIPS.delete(c);
    if (!CHIPS.size) { clearInterval(ticker); ticker = null; return; }
    if (document.hidden) return;
    for (const n of new Set([...CHIPS].map(c => c.name))) if (due(n)) fetchAgents(n);
  }
  function due(name) {
    const e = DATA.get(name);
    return !e || !e.at || isBusy(claudeOf(name)) || (e.j?.agents || []).some(a => a.running) || Date.now() - e.at >= AGENTS_IDLE;
  }

  function chatBar(name) {
    const el = h('button', { class: 'btn sm sa-chip', style: 'display:none', onclick: () => sheet(name) });
    const c = { el, name, born: Date.now() }; CHIPS.add(c);
    const e = DATA.get(name); if (e && e.j) paintChips(name);
    if (!e || !e.at || Date.now() - e.at > 3000) setTimeout(() => { if (el.isConnected) fetchAgents(name); }, 0);
    if (!ticker) ticker = setInterval(tick, 5000);
    return el;
  }

  function sessMenu(name, sess, cl) {
    if (!cl) return null;
    const count = () => { const ag = DATA.get(name)?.j?.agents; return !ag ? '' : !ag.length ? 'none yet' : chipLabel(ag).t; };
    const sub = h('span', { class: 'c' }, count());
    fetchAgents(name).then(() => { sub.textContent = count(); });
    return { el: h('div', { class: 'mi', title: 'subagents of this session, with their cost', onclick: () => { closeMenu(); sheet(name); } }, h('span', { class: 'ico' }, ico('diamond', 15)), h('span', { class: 'k' }, 'Subagents'), sub) };
  }

  // ---- the sheet ------------------------------------------------------------------------------------------
  function sheet(name, agentId) {
    const m = $('#modal'); m.classList.remove('hidden');
    const st = { agent: null, timer: null };
    let box = null; const owns = () => box && m.firstChild === box && !m.classList.contains('hidden');
    const cleanup = () => { clearInterval(st.timer); document.removeEventListener('keydown', esc, true); if (m.onclick === onOut) m.onclick = null; };
    const close = () => { const mine = owns(); cleanup(); if (mine) m.classList.add('hidden'); };
    const esc = e => { if (!owns()) return cleanup(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (st.agent) { st.agent = null; draw(); } else close(); } };
    const onOut = e => { if (e.target === m) close(); };
    document.addEventListener('keydown', esc, true);
    const title = h('h3', null, gl('◇ Subagents'));
    const back = h('button', { class: 'btn sm ghost', onclick: () => { st.agent = null; draw(); } }, gl('← all'));
    const body = h('div', { class: 'sa-body' });
    box = h('div', { class: 'box sa-box' }, h('div', { class: 'sa-head' }, back, title, typeof helpTip === 'function' ? helpTip('subagents') : null, h('span', { class: 'sa-sp' }), h('span', { class: 'dim mono sa-sess' }, name), h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', onclick: close }, ico('x', 15))), body);
    m.replaceChildren(box); m.onclick = onOut;
    let list = (DATA.get(name)?.j?.agents) || null; let detail = null; let want = agentId || null;

    const statusLine = a => a.status ? h('div', { class: 'sa-status sa-s-' + a.status.state }, h('i'), h('span', null, a.status.text)) : null;
    const filesText = f => f.slice(0, 4).join(', ') + (f.length > 4 ? ' and ' + (f.length - 4) + ' more' : '');
    const groupRow = g => g.k === 'text' ? h('div', { class: 'sa-step sa-st-text ttext', html: mdLite(g.text) }) : h('div', { class: 'sa-step sa-act' },
      h('div', null, h('b', null, g.label), g.count > 1 ? h('span', { class: 'dim' }, ' · ' + g.count + ' times') : null, g.open ? h('span', { class: 'sa-live' }, ' now') : g.failed ? h('span', { class: 'sa-bad' }, ' · the last one failed') : null),
      g.files.length ? h('div', { class: 'dim' }, filesText(g.files)) : null,
      g.notes.slice(-3).map(n => h('div', { class: 'dim' }, n)));

    function drawList() {
      const ag = list || [];
      title.replaceChildren(...gl('◇ Subagents' + (ag.length ? ' · ' + ag.length : '')));
      if (list == null) return body.replaceChildren(h('div', { class: 'sa-empty dim' }, 'Loading…'));
      if (!ag.length) return body.replaceChildren(h('div', { class: 'sa-empty dim' }, 'No subagents in this session yet.'));
      const total = ag.reduce((s, a) => s + a.cost, 0);
      const rows = ag.slice().reverse().map(a => h('button', { class: 'sa-row' + (a.running ? ' sa-run' : ''), onclick: () => { st.agent = a; detail = null; draw(); } },
        h('div', { class: 'sa-r1' }, h('span', { class: 'sa-type' }, a.type), modelBadge(a), a.running ? h('span', { class: 'sa-live' }, 'running') : null, a.background ? h('span', { class: 'sa-bg dim' }, 'bg') : null, h('span', { class: 'sa-sp' }), h('span', { class: 'mono sa-cost' }, money(a.cost))),
        h('div', { class: 'sa-desc' }, a.description || '(no description)'),
        a.status && a.status.state !== 'done' ? statusLine(a) : null,
        h('div', { class: 'sa-r3 dim mono' }, agentDur(a), ' · ', a.tools + ' tool' + (a.tools === 1 ? '' : 's'), ' · ', tok(a.tokens.out) + ' out', ' · ', ago(a.startedAt) + ' ago'),
        a.flag ? h('div', { class: 'sa-flag' }, gl('⚠ ' + a.flag, 12)) : null));
      body.replaceChildren(h('div', { class: 'sa-sum dim mono' }, ag.filter(a => a.running).length + ' running · ' + money(total) + ' API-equivalent'), ...rows);
    }
    function drawDetail() {
      const a = st.agent; title.replaceChildren(...gl('◇ ' + a.type));
      const head = h('div', { class: 'sa-dh' }, h('div', { class: 'sa-desc sa-task' }, a.description || ''), statusLine(a), modelBadge(a), h('span', { class: 'mono dim' }, agentDur(a) + ' · ' + money(a.cost) + ' · ' + a.tools + ' steps'), a.flag ? h('div', { class: 'sa-flag', style: 'flex-basis:100%' }, gl('⚠ ' + a.flag, 12)) : null);
      if (!detail) return body.replaceChildren(head, h('div', { class: 'sa-empty dim' }, 'Loading…'));
      if (detail.error) return body.replaceChildren(head, h('div', { class: 'sa-empty dim' }, detail.error));
      const cmds = detail.steps.filter(s => s.k === 'tool').map(s => h('div', { class: 'sa-step sa-st-tool mono' }, h('b', null, s.name), ' ', s.summary));
      const done = a.done && detail.result;
      const groups = done && detail.groups.at(-1)?.k === 'text' ? detail.groups.slice(0, -1) : detail.groups;
      const fold = (cls, label, ...kids) => h('details', { class: 'sa-prompt ' + cls, open: body.querySelector('.' + cls)?.open || null }, h('summary', null, label), ...kids);
      body.replaceChildren(...[head,
        done ? h('div', { class: 'sa-h' }, 'Result') : null,
        done ? h('div', { class: 'sa-result ttext', html: mdLite(detail.result) }) : null,
        groups.length ? h('div', { class: 'sa-h' }, 'What it did, newest first') : null,
        h('div', { class: 'sa-steps' }, ...groups.slice().reverse().map(groupRow)),
        fold('sa-f-task', 'The task it was given', h('pre', { class: 'sa-pre' }, detail.prompt || '')),
        cmds.length ? fold('sa-f-cmds', 'Commands', h('div', { class: 'sa-steps' }, ...cmds)) : null].filter(Boolean));
    }
    function draw() {
      back.style.display = st.agent ? '' : 'none';
      const sc = body.scrollTop;
      if (st.agent) drawDetail(); else drawList();
      body.scrollTop = sc;
    }
    async function refresh() {
      if (!owns()) return cleanup();
      try { await fetchAgents(name); list = DATA.get(name)?.j?.agents || []; } catch {}
      if (want && !st.agent) { st.agent = list.find(a => a.agentId === want) || null; want = null; }
      if (st.agent) {
        const fresh = list.find(a => a.agentId === st.agent.agentId); if (fresh) st.agent = fresh;
        const id = st.agent.agentId;
        try { const d = await api('subagents/' + encodeURIComponent(name) + '?agent=' + encodeURIComponent(id)); if (st.agent && st.agent.agentId === id) detail = d; } catch (e) { if (st.agent && st.agent.agentId === id) detail = { error: e.message }; }
      }
      if (owns()) draw(); else cleanup();
    }
    draw(); refresh(); st.timer = setInterval(() => { if (!document.hidden) refresh(); }, 4000);
  }

  // ---- Sheet: cost by model ---------------------------------------------------------------------------------
  const T = { el: null, models: null, flagged: [], busy: false, sig: '', range: 'week' };
  async function loadTile() {
    if (T.busy) return; T.busy = true;
    try {
      T.models = await api('usage/models?days=7');
      const midnight = new Date(); midnight.setHours(0, 0, 0, 0); const flagged = [];
      // one session at a time, and only the ones that can be running subagents (+ the open chat), so a restart does not fan out to every session
      const BUSY = new Set(['working', 'agents', 'command', 'waiting', 'done', 'stopped', 'permission', 'question']);
      const names = (S.runtime.sessions || []).filter(s => s.claude && (BUSY.has(statusKey(s.claude)) || s.name === (typeof TERM !== 'undefined' && TERM.active))).map(s => s.name);
      for (const n of names) {
        try {
          let j = await api('subagents/' + encodeURIComponent(n));
          for (let i = 0; j.partial && i < 40; i++) { await new Promise(r => setTimeout(r, 150)); j = await api('subagents/' + encodeURIComponent(n)); }
          for (const a of j.agents) if (a.flag && a.startedAt >= midnight.getTime()) flagged.push({ ...a, session: n });
        } catch {}
      }
      flagged.sort((x, y) => y.startedAt - x.startedAt); T.flagged = flagged;
    } catch {} finally { T.busy = false; paintTile(); }
  }
  const share = (v, total) => { const p = v / total * 100; return p > 0 && p < 1 ? '<1%' : Math.round(p) + '%'; };
  function stack(by, total) {
    const bar = h('div', { class: 'sa-stack' });
    if (!(total > 0)) { bar.append(h('i', { class: 'sa-f-none', style: 'flex:1' })); return bar; }
    for (const f of FAMS) if (by[f] > 0) bar.append(h('i', { class: 'sa-bg-' + f, style: `flex:${by[f]}`, title: `${FAM_LABEL[f]} ${money(by[f])}` }, by[f] / total >= .1 ? `${FAM_LABEL[f]} ${share(by[f], total)}` : null));
    return bar;
  }
  function agentRows(M, total) {
    const rows = [...(M.agents || []).map(a => ({ label: `${a.type} · ${FAM_LABEL[a.family] || a.family}`, cost: a.cost, fam: a.family })), { label: 'Main threads', cost: M.totals.main, fam: 'other' }].filter(r => r.cost > 0).sort((x, y) => y.cost - x.cost);
    const rest = rows.slice(AGENT_ROWS).reduce((sum, r) => sum + r.cost, 0);
    const shown = rest > 0 ? [...rows.slice(0, AGENT_ROWS), { label: 'Everything else', cost: rest, fam: 'other' }] : rows;
    return h('div', { class: 'sa-ags' }, ...shown.map(r => h('div', { class: 'sa-ag', title: `${r.label} · ${money(r.cost)}` }, h('i', { class: 'sa-bg-' + r.fam }), h('span', { class: 'sa-fld' }, r.label), h('span', { class: 'dim mono' }, share(r.cost, total)), h('b', { class: 'mono' }, money(r.cost)))));
  }
  function paintTile() {
    const el = T.el; const M = T.models; if (!el || !M) return;
    const sig = JSON.stringify([M, T.range, T.flagged.map(a => a.agentId)]);
    if (sig === T.sig) return; T.sig = sig;
    const today = M.days[M.days.length - 1]; const tTot = FAMS.reduce((s, f) => s + today.byFamily[f], 0); const wTot = FAMS.reduce((s, f) => s + M.totals.byFamily[f], 0);
    const day = T.range === 'today'; const by = day ? today.byFamily : M.totals.byFamily; const total = day ? tTot : wTot;
    const subShare = M.totals.main + M.totals.sub > 0 ? share(M.totals.sub, M.totals.main + M.totals.sub) : null;
    const pick = (key, label) => h('button', { class: 'segb' + (T.range === key ? ' on' : ''), onclick: () => { T.range = key; paintTile(); } }, label);
    el.replaceChildren(...[
      h('div', { class: 'k' }, h('span', null, 'Models'), h('div', { class: 'seg' }, pick('week', '7 days'), pick('today', 'Today')), h('b', { class: 'mono sa-total', title: 'API-equivalent cost' }, money(total)), h('span', { class: 'sp' }), subShare ? h('span', { class: 'dim', title: 'share of the 7-day cost that ran in subagents' }, `${subShare} in subagents`) : null),
      h('div', { class: 'sa-grid' }, stack(by, total), wTot > 0 ? agentRows(M, wTot) : null),
      T.flagged.length ? h('div', { class: 'sa-fl' }, h('div', { class: 'sa-lbl' }, gl('⚠ Flagged today', 12)), ...T.flagged.slice(0, 5).map(a => h('div', { class: 'sa-flrow' }, h('span', { class: 'sa-flag' }, a.flag), h('span', { class: 'dim sa-fld' }, (a.description || a.type) + ' · ' + a.session), h('b', { class: 'mono' }, money(a.cost))))) : null].filter(Boolean));
  }
  function modelsSheet() {
    const m = $('#modal'); m.classList.remove('hidden');
    T.el = h('div', { class: 'tile sa-tile' }, h('div', { class: 'sa-empty dim' }, 'Loading…')); T.sig = '';
    const box = h('div', { class: 'box sa-box sa-mdl' },
      h('div', { class: 'sa-head' }, h('h3', null, gl('◇ Cost by model')), h('span', { class: 'sa-sp' }), h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', onclick: () => close() }, ico('x', 15))),
      h('div', { class: 'sa-body' }, T.el));
    const owns = () => m.firstChild === box && !m.classList.contains('hidden');
    const timer = setInterval(() => { if (!owns()) cleanup(); else if (!document.hidden) loadTile(); }, 60000);
    const cleanup = () => { clearInterval(timer); document.removeEventListener('keydown', esc, true); if (m.onclick === onOut) m.onclick = null; };
    const close = () => { const mine = owns(); cleanup(); if (mine) m.classList.add('hidden'); };
    const esc = e => { if (!owns()) return cleanup(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const onOut = e => { if (e.target === m) close(); };
    document.addEventListener('keydown', esc, true);
    m.replaceChildren(box); m.onclick = onOut;
    if (T.models) paintTile();
    loadTile();
  }

  // ?subagents=<tmux name>[&agent=<id>] or &chip=1: opens that chat with the sheet on top (screenshots / tests)
  function deepLink(q) {
    const n = q.get('subagents'); if (!n) return false;
    history.replaceState(null, '', location.pathname);
    openTerm(n);
    if (q.get('chip')) setTimeout(() => { const sc = document.querySelector('.cscroll'); if (sc) sc.scrollTop = 0; }, 3500);   // &chip=1: show the chat bar (screenshots)
    else setTimeout(() => sheet(n, q.get('agent')), 2500);
    return true;
  }

  FEAT.subagents = { chatBar, sessMenu, models: modelsSheet, deepLink, sheet, agents: name => DATA.get(name)?.j?.agents || [], partial: name => !!DATA.get(name)?.j?.partial };
})();
