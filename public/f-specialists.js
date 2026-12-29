'use strict';
FEAT.specialists = (() => {
  const callRe = () => new RegExp('^claude-spec-([a-z0-9][a-z0-9-]{0,31}?)-\\d{6}-\\d{4}(?:-\\d{1,2})?' + acctSuffix() + '?$');
  const threadRe = () => new RegExp('^claude-spec-([a-z0-9][a-z0-9-]{0,31}?)' + acctSuffix() + '?$');
  const PROVIDERS = [['claude', 'Claude'], ['openai', 'OpenAI'], ['xai', 'xAI']];
  const MODEL_HINT = { openai: 'model id, e.g. gpt-5', xai: 'model id, e.g. grok-4' };
  const FINAL_RUN = ['done', 'error', 'stopped'];
  const CALL_TITLE_MAX = 80;
  const LIVE_HINT = 'This call is still working. You can reply once it has a result.';
  const CALL_CMD_RE = /\bbd-(?:bot|ask)\s+(?:--\S+\s+)*([a-z0-9][a-z0-9-]*)\b/;
  const CARD_STATE = { starting: 'working', working: 'working', waiting: 'waiting', done: 'done', error: 'error', stopped: 'stopped' };
  const CARD_RUNS = 50;
  const CARD_TTL = 10000;
  const CARD_TASK_MAX = 140;
  const MATCH_CHARS = 60;
  const TILE_PX = { sm: 24, md: 36 };
  const V = { list: [], at: 0, busy: false, ok: false, sig: '' };
  const CALLS = new Map();
  const ASKED = new Set();
  const PHANTOM = new Map();
  const BOT_RUNS = new Map();
  const SEEN_KEY = 'bd.spec.seen';
  const SINCE_KEY = 'bd.spec.since';
  const SEEN_CAP = 200;
  const SEEN = { ids: new Set(), at: new Map(), since: 0 };
  const FIN = new Map();
  const FETCHED = new Map();
  const HOME = { node: null, key: '' };

  const enc = encodeURIComponent;
  const hue = n => n.split('').reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
  const valid = p => !!p && !p.error;
  const runOf = s => !!s.claude?.specialist;
  const ownerOf = s => s.claude?.specialist || null;
  const runSessions = name => S.runtime.sessions.filter(s => runOf(s) && ownerOf(s) === name).sort((a, b) => a.name < b.name ? -1 : 1);
  const firstLine = t => String(t || '').split('\n').find(l => l.trim())?.trim() || '';
  const cut = (t, n) => t.length > n ? t.slice(0, n - 1) + '…' : t;
  const isApi = provider => Object.hasOwn(MODEL_HINT, provider || '');
  const providerLabel = provider => (PROVIDERS.find(([v]) => v === provider) || [provider, provider])[1];
  const modelLabel = (m, provider) => isApi(provider) ? m || providerLabel(provider) : m ? modelName(m) : 'Default';
  const sessionSig = () => S.runtime.sessions.filter(runOf).map(s => s.name + ':' + (s.claude?.state || '')).join(',');
  const isFinal = r => FINAL_RUN.includes(r.state);
  const isSubagent = r => r.kind === 'subagent';

  function kindOf(tmux) {
    const s = typeof tmux === 'string' ? tmux : '';
    const call = callRe().exec(s);
    const name = (call || threadRe().exec(s))?.[1];
    const p = name && V.list.find(x => x.name === name && valid(x));
    return p ? { p, call: !!call } : null;
  }
  const callOf = tmux => kindOf(tmux)?.call ? CALLS.get(tmux) || null : null;
  const callTitle = r => cut(firstLine(r.task) || r.runId, CALL_TITLE_MAX);
  const callerTitle = tmux => { const s = S.runtime.sessions.find(x => x.name === tmux); return (s && sessTitle(s)) || tmux; };
  const calledFrom = r => r.caller ? 'called from ' + callerTitle(r.caller) : isSubagent(r) ? 'called from a closed chat' : 'called from outside the dashboard';

  function loadCall(id) {
    if (ASKED.has(id)) return;
    ASKED.add(id);
    api('specialist/run/' + enc(id)).then(r => { CALLS.set(id, r); renderChatPane(false); }, () => {});
  }

  const store = {
    get: k => { try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { if (typeof localStorage !== 'undefined') localStorage.setItem(k, v); } catch {} }
  };
  const trimSeen = (entries, since, cap) => {
    if (entries.length <= cap) return { kept: entries, since };
    const dropped = entries.slice(0, entries.length - cap);
    return { kept: entries.slice(-cap), since: Math.max(since, ...dropped.map(e => e.endedAt || 0)) };
  };
  const seenEntries = () => [...SEEN.ids].map(id => ({ id, endedAt: SEEN.at.get(id) || 0 }));
  const loadSeen = () => {
    try {
      const entries = JSON.parse(store.get(SEEN_KEY) || '[]').map(e => typeof e === 'string' ? { id: e, endedAt: 0 } : e).filter(e => e && typeof e.id === 'string');
      SEEN.ids = new Set(entries.map(e => e.id));
      SEEN.at = new Map(entries.map(e => [e.id, Number(e.endedAt) || 0]));
    } catch {}
    const since = Number(store.get(SINCE_KEY));
    SEEN.since = since > 0 ? since : Date.now();
    if (!(since > 0)) store.set(SINCE_KEY, String(SEEN.since));
  };
  loadSeen();
  const markSeen = (id, endedAt) => {
    if (SEEN.ids.has(id)) return false;
    SEEN.ids.add(id);
    SEEN.at.set(id, Number(endedAt) || Date.now());
    const t = trimSeen(seenEntries(), SEEN.since, SEEN_CAP);
    SEEN.ids = new Set(t.kept.map(e => e.id));
    SEEN.at = new Map(t.kept.map(e => [e.id, e.endedAt]));
    if (t.since !== SEEN.since) { SEEN.since = t.since; store.set(SINCE_KEY, String(t.since)); }
    store.set(SEEN_KEY, JSON.stringify(t.kept));
    return true;
  };
  const finKey = () => [...FIN.keys()].filter(id => !SEEN.ids.has(id)).join(',');
  const threadTmux = name => V.list.find(p => p.name === name)?.thread?.tmux;
  const watching = r => !!TERM.open && (TERM.active === r.tmux || TERM.active === threadTmux(r.specialist));
  const collect = runs => {
    for (const r of runs) {
      if (isSubagent(r) || !isFinal(r) || FIN.has(r.runId) || SEEN.ids.has(r.runId) || !((r.endedAt || 0) > SEEN.since)) continue;
      if (watching(r)) markSeen(r.runId, r.endedAt); else FIN.set(r.runId, r);
    }
  };
  const announce = () => {
    if (typeof renderHeader === 'function') renderHeader();
  };
  const unseenRuns = () => [...FIN.values()].filter(r => !SEEN.ids.has(r.runId)).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0)).map(r => ({ ...r, title: V.list.find(p => p.name === r.specialist)?.title || r.specialist }));
  const dismissRun = id => { markSeen(id, FIN.get(id)?.endedAt); FIN.delete(id); announce(); };
  const seenByUser = (id, endedAt) => { const added = markSeen(id, endedAt); const had = FIN.delete(id); if (added || had) announce(); };

  async function gather() {
    for (const p of V.list.filter(valid)) {
      const lr = p.lastRun; if (!lr || !isFinal(lr)) continue;
      const sig = lr.runId + ':' + lr.state + ':' + p.active;
      if (FETCHED.get(p.name) === sig) continue;
      collect([lr]);
      if (!((lr.endedAt || 0) > SEEN.since)) { FETCHED.set(p.name, sig); continue; }
      try { const r = await api('specialist/' + enc(p.name) + '?runs=10'); collect(r.runs || []); FETCHED.set(p.name, sig); } catch {}
    }
  }

  const fallbackTile = (p, px) => h('span', { class: 'sp-tile', style: `width:${px}px;height:${px}px;background:${p.iconColor || `hsl(${hue(p.name)} 40% 45%)`}` }, p.iconGlyph || p.name.slice(0, 1).toUpperCase());
  const tile = (p, size = 'sm') => window.BOT_ICON?.tile ? window.BOT_ICON.tile(p, TILE_PX[size]) : fallbackTile(p, TILE_PX[size]);

  async function refresh(force) {
    if (V.busy || (!force && Date.now() - V.at < 4000)) return;
    V.busy = true;
    const finals = () => [...CALLS].map(([k, r]) => k + isFinal(r)).join(',');
    const finalsBefore = finals();
    try {
      const r = await api('specialists');
      V.list = r.specialists || []; V.ok = true;
      for (const p of V.list) for (const c of p.recentCalls || []) CALLS.set(c.runId, c);
    } catch { V.ok = false; }
    const before = finKey();
    try { await gather(); } catch {}
    V.busy = false; V.at = Date.now();
    if (finalsBefore !== finals() && TERM.open) renderChatPane(false);
    if (before !== finKey()) announce();
  }

  function onState() {
    const sig = sessionSig();
    if (V.at && sig === V.sig) return;
    if (V.busy || Date.now() - V.at < 4000) return;
    V.sig = sig;
    refresh(false);
  }

  const keyOf = () => [V.ok, V.list.map(p => [p.name, p.title, p.iconKey, p.iconColor, p.iconGlyph, p.provider, p.model, p.active, p.error, p.thread?.state, p.thread?.tmux, p.description, (p.recentCalls || []).map(r => [r.runId, r.state, r.caller, r.task])]), V.list.map(p => runSessions(p.name).map(s => [s.name, s.claude?.state, s.claude?.needsYou, s.claude?.title, s.claude?.firstPrompt, s.claude?.label]))];

  const runLabel = s => firstLine(s.claude?.title || s.claude?.firstPrompt || s.claude?.label) || s.name;
  const runState = cl => { const st = cl?.state || 'unknown'; return st === 'needs-you' ? 'idle' : st; };

  const openBot = name => FEAT.bots?.openDetail(name);

  function openRun(r) {
    if (isSubagent(r)) { FEAT.bots?.openDetail(r.specialist, 'calls', r.runId); return; }
    if (isFinal(r)) dismissRun(r.runId);
    CALLS.set(r.runId, { ...CALLS.get(r.runId), ...r });
    openTerm(r.runId);
  }

  const create = () => FEAT.bots?.create();

  function paletteItems() {
    const out = [];
    for (const p of V.list.filter(valid)) {
      const t = p.title || p.name;
      out.push({ kind: 'action', label: 'Bot: ' + t, sub: p.description || modelLabel(p.model, p.provider), icon: p.iconGlyph || '◆', hay: ['bot', p.name, t, p.description].join(' '), run: () => openBot(p.name), group: 'Bots', rank: 26 });
    }
    return out;
  }

  const activeRows = () => S.runtime.sessions.filter(s => runOf(s) && ['working', 'permission'].includes(s.claude?.state)).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

  function homeTiles() {
    const rows = activeRows();
    if (!rows.length) return null;
    if (!HOME.node) HOME.node = h('section', { class: 'sp-home' });
    const key = Math.floor(Date.now() / 60000) + JSON.stringify(rows.map(s => [s.name, s.claude.state, s.claude.since, runLabel(s)])) + V.list.map(p => p.title || p.name).join(',');
    if (HOME.key !== key) {
      HOME.key = key;
      HOME.node.replaceChildren(
        h('h2', { class: 'sp-home-t' }, 'Bots at work ', h('span', { class: 'n' }, rows.length)),
        ...rows.map(s => {
          const p = V.list.find(x => x.name === ownerOf(s)) || { name: ownerOf(s) };
          const st = runState(s.claude);
          return h('button', { class: 'sp-home-row st-' + st, title: 'open ' + s.name, onclick: () => openTerm(s.name) },
            tile(p), h('span', { class: 'sp-home-n' }, p.title || p.name), h('span', { class: 'sp-home-m' }, runLabel(s)),
            h('span', { class: 'sp-home-s' }, statusWord(s.claude), s.claude.since ? ' · ' + ago(s.claude.since) : ''));
        }));
    }
    return HOME.node;
  }

  function phantom(tmux) {
    if (!kindOf(tmux)?.call) return null;
    if (!PHANTOM.has(tmux)) PHANTOM.set(tmux, { mode: 'chat', account: acctOfName(tmux) });
    return PHANTOM.get(tmux);
  }

  function termTitle(tmux) {
    const k = kindOf(tmux);
    if (!k) return null;
    const r = k.call ? CALLS.get(tmux) : null;
    return r ? callTitle(r) : k.p.title || k.p.name;
  }
  const termTile = tmux => { const k = kindOf(tmux); return k ? tile(k.p, 'sm') : null; };

  function callItem(r) {
    return { el: h('div', { class: 'mi sp-callmi', title: r.runId, onclick: () => { closeMenu(); openRun(r); } },
      h('span', { class: 'ico' }, h('i', { class: 'sp-dot rs-' + r.state })),
      h('span', { class: 'k sp-callmi-tx' }, h('span', { class: 'sp-callmi-t' }, callTitle(r)), h('span', { class: 'sp-callmi-s dim' }, calledFrom(r)))) };
  }

  function openCalls(ev, p) {
    const anchor = ev.currentTarget;
    const show = runs => {
      const calls = runs.filter(r => r.mode === 'run').sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
      for (const r of calls) CALLS.set(r.runId, { ...CALLS.get(r.runId), ...r });
      openMenu({ currentTarget: anchor }, calls.length ? calls.map(callItem) : [{ info: true, label: 'No calls yet', sub: '' }]);
    };
    api('specialist/' + enc(p.name) + '?runs=50').then(r => show(r.runs || []), () => show(p.recentCalls || []));
  }

  function termBar(tmux) {
    const k = kindOf(tmux);
    if (!k) return null;
    const label = h('span', { class: 'sp-botname' }, k.p.title || k.p.name);
    const chip = k.call
      ? h('button', { class: 'btn sm ghost sp-botchip', title: 'open ' + (k.p.title || k.p.name), onclick: () => openBot(k.p.name) }, tile(k.p, 'sm'), label)
      : h('span', { class: 'sp-botchip', title: k.p.description || k.p.name }, tile(k.p, 'sm'), label);
    if (k.call) return [chip];
    return [chip,
      h('button', { class: 'btn sm ghost sp-barbtn', title: 'Every call to this bot', onclick: ev => openCalls(ev, k.p) }, ico('clock', 14), h('span', { class: 'desk' }, 'Calls')),
      h('button', { class: 'btn sm ghost sp-barbtn', title: 'Bot settings', 'aria-label': 'Bot settings', onclick: () => FEAT.botSettings?.open(k.p.name, 'settings') }, ico('gear', 14))];
  }
  const termBarKey = () => keyOf();

  function chatBar(name) {
    if (!kindOf(name)?.call) return null;
    const r = CALLS.get(name);
    if (!r) { loadCall(name); return null; }
    return h('span', { class: 'sp-called dim' }, calledFrom(r));
  }

  function composerShown(box) {
    const reply = box.querySelector('.creply');
    if (!reply) return;
    const r = callOf(box.dataset.chat);
    const lock = !!r && !isFinal(r);
    if (lock === (reply.dataset.spLock === '1')) return;
    reply.dataset.spLock = lock ? '1' : '';
    if (lock) { reply.dataset.spHint = reply.placeholder; reply.placeholder = LIVE_HINT; } else reply.placeholder = reply.dataset.spHint || '';
    reply.disabled = lock;
    for (const b of box.querySelectorAll('.csend')) b.disabled = lock;
  }

  function sendCall(name, text, ms, msgId) {
    const r = callOf(name);
    if (!r) return null;
    return api('specialist/run/' + enc(r.runId) + '/send', { text, wait: false, msgId }, ms).then(x => { CALLS.set(r.runId, { ...r, ...x }); refresh(true); return x; });
  }

  function loadBotRuns(name) {
    const cur = BOT_RUNS.get(name);
    if (cur && Date.now() - cur.at < CARD_TTL) return;
    BOT_RUNS.set(name, { at: Date.now(), runs: cur?.runs || [] });
    api('specialist/' + enc(name) + '?runs=' + CARD_RUNS).then(r => { BOT_RUNS.set(name, { at: Date.now(), runs: r.runs || [] }); renderChatPane(false); }, () => {});
  }

  function matchRun(cmd, runs, session) {
    return runs.find(r => {
      if (session && r.caller && r.caller !== session) return false;
      const needle = firstLine(r.task).replace(/^Teach: /, '').slice(0, MATCH_CHARS);
      return cmd.includes(r.runId) || !!needle && cmd.includes(needle);
    });
  }

  function toolCard(t, ctx) {
    if (t.name !== 'Bash') return null;
    const name = CALL_CMD_RE.exec(t.cmd || '')?.[1];
    const p = name && V.list.find(x => x.name === name && valid(x));
    if (!p) return null;
    loadBotRuns(name);
    const found = matchRun(t.cmd, BOT_RUNS.get(name).runs, ctx.session);
    if (!found) return null;
    const r = { ...found, ...CALLS.get(found.runId) };
    const st = CARD_STATE[r.state] || 'working';
    const took = isFinal(r) ? r.endedAt - r.startedAt : Date.now() - r.startedAt;
    return h('button', { class: 'bot-call st-' + st, title: r.runId, onclick: () => FEAT.bots?.openDetail(name, 'calls', r.runId) },
      tile(p, 'md'),
      h('span', { class: 'bc-body' },
        h('span', { class: 'bc-head' }, h('b', null, p.title || p.name), h('i', { class: 'bc-dot' }), h('span', { class: 'bc-state' }, st === 'error' ? 'failed' : st), h('span', { class: 'bc-time mono' }, durTxt(took))),
        h('span', { class: 'bc-task' }, cut(firstLine(r.task).replace(/^Teach: /, ''), CARD_TASK_MAX))));
  }

  return { phantom, termTitle, termTile, termBar, termBarKey, chatBar, composerShown, callOf, sendCall, onState, paletteItems, homeTiles, unseenRuns, dismissRun, markSeen: seenByUser, trimSeen, openRun, create, refresh, callTitle, calledFrom, toolCard };
})();
