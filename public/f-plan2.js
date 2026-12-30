'use strict';
(() => {
  ICONS.archive = '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>';
  const OPEN_KEY = 'bd.plan2.open';
  const readOpen = () => {
    try {
      const v = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch { return {}; }
  };
  const OPEN = readOpen();
  const EXP = { phases: {}, act: null };
  const TICKING = new Set();
  const PV = { phone: false, ctx: null, rerender: null, seen: null };
  const PH = { name: null };
  const ST = { sums: [], requests: [], busy: false, again: false, sig: '', skey: null, was: false, timer: 0, auto: '{}' };
  const DET = {};
  const STALE = new Set();
  const FETCHING = new Set();
  const SENT = new Set();
  const SENDING = new Set();
  const DRAFT = {};
  const SH = { close: null };
  const DEEP = { id: new URLSearchParams(location.search).get('plan') };
  const QS = { id: null, pick: null, sig: '', render: null, close: null };
  const ARCH = { list: null, err: '', seq: 0 };
  const AP = { box: null, body: null, onKey: null, tab: 'open', all: false, detail: null, ask: null, filter: '', focus: null, shown: '', scroll: {}, sig: '' };
  const DONE = new Map();
  const CARDS = new Map();
  const GONE = new Map();
  const ANSWERED = new Map();
  const TEXT_MAX = 2000;
  const RING_R = 11;
  const RING_C = 2 * Math.PI * RING_R;
  const UNDO_MS = 8000;
  const ANSWERED_MS = 1500;

  const LOOSE_SHORT = { waiting: 'waiting', stuck: 'step unchanged', idle: 'quiet', gone: 'chat gone', released: 'no chat', nearly: 'nearly done', replaced: 'replaced', quiet: 'quiet' };

  const enabled = () => !!(S.settings && S.settings.plans);
  const isPhone = () => matchMedia('(max-width: 900px)').matches;
  const planFor = (sums, name) => sums.find(p => !p.archived && p.sessions.includes(name)) || null;
  const clock = iso => iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const dayMonth = ts => new Date(ts).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const finishedWhen = (iso, now = new Date()) => new Date(iso).toDateString() === now.toDateString() ? clock(iso) : `${dayMonth(iso)}, ${clock(iso)}`;
  const ringMarkup = (pct, size) => {
    const dash = (RING_C * Math.max(0, Math.min(100, pct)) / 100).toFixed(1);
    return `<svg viewBox="0 0 28 28" width="${size}" height="${size}"><circle class="t" cx="14" cy="14" r="${RING_R}"/><circle class="a" cx="14" cy="14" r="${RING_R}" stroke-dasharray="${dash} ${RING_C.toFixed(1)}" transform="rotate(-90 14 14)"/></svg>`;
  };
  const ring = (p, size) => h('span', { class: 'fp2-ring' + (p.complete ? ' full' : ''), html: ringMarkup(p.pct, size) }, p.waiting.length ? h('i', { class: 'fp2-dot' }) : null);
  const projectOf = (projects, id) => projects.find(x => x.id === id) || null;
  const projectName = p => projectOf(S.projects || [], p.projectId)?.name || p.id.split('/')[0];
  const orgOf = id => { const pr = projectOf(S.projects || [], id); return pr ? pr.org || pr.id : null; };
  const isOpen = (name, hasOwn) => isPhone() ? PH.name === name : name in OPEN ? !!OPEN[name] : hasOwn;

  async function load() {
    if (!enabled()) return;
    if (ST.busy) { ST.again = true; return; }
    ST.busy = true;
    try {
      const d = await api('plans?v=2');
      ST.sums = d.plans || [];
      ST.requests = (d.requests || []).filter(r => r.kind === 'plan-finished');
      pruneSent();
      pruneAnswers();
      sync();
      paintRequests();
      if (DEEP.id) openAll(DEEP.id);
      DEEP.id = null;
      if (TERM.open) renderTermPanel();
    } catch {
    } finally {
      ST.busy = false;
      if (ST.again) { ST.again = false; load(); }
    }
  }

  function onPlan(ev) {
    if (!enabled()) return;
    if (ev.removed) { delete DET[ev.id]; STALE.delete(ev.id); } else STALE.add(ev.id);
    clearTimeout(ST.timer);
    ST.timer = setTimeout(() => { load(); if (modalShown()) loadArchived(); }, 150);
  }

  async function loadArchived() {
    ARCH.seq += 1;
    const seq = ARCH.seq;
    try {
      const d = await api('plans?v=2&archived=1');
      if (seq !== ARCH.seq) return;
      ARCH.list = d.plans || [];
      ARCH.err = '';
    } catch (e) {
      if (seq !== ARCH.seq) return;
      ARCH.err = e.message;
    }
    paintAll();
  }

  async function ensureDetail(p) {
    const have = DET[p.id];
    if (have && have.mtime === p.mtime && !STALE.has(p.id)) return;
    if (FETCHING.has(p.id)) return;
    FETCHING.add(p.id);
    try {
      STALE.delete(p.id);
      DET[p.id] = await api('plan/' + p.id);
      sync(true);
    } catch { STALE.add(p.id); }
    FETCHING.delete(p.id);
  }

  const planLabel = p => p.title || p.topic;

  const gateChip = (g, onOpen) => g ? h('button', { class: 'fp2-gate ' + (g.ok ? 'ok' : 'bad'), title: ['last gate', g.task, g.text, g.at ? clock(g.at) : ''].filter(Boolean).join(' · '), onclick: onOpen }, gl(`${g.ok ? '✓' : '✗'} ${g.text || 'gate'}`, 11)) : null;
  const modelChip = m => m ? h('span', { class: 'fp2-model' }, m) : null;
  const spin = () => h('span', { class: 'fp2-spin' });

  const oneLine = s => String(s == null ? '' : s).replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const clipTo = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;

  function answerMsg(topic, w, text) {
    const a = oneLine(text);
    if (!a || a.length > TEXT_MAX) return null;
    return `Plan ${topic}, answer to ${w.id} ("${clipTo(oneLine(w.q), 160)}"): ${a} — record it with plan answer ${w.id} "<this answer>" --plan ${topic}, then carry on with the plan.`;
  }

  const answerChip = (p, w, text) => {
    const ask = oneLine(text);
    if (!ask || ask.length > TEXT_MAX) return null;
    return { quote: `${w.id}: ${oneLine(w.q)}`, ask, plan: { id: p.id, topic: p.topic, q: w.id } };
  };

  const withNote = (base, note) => {
    const n = oneLine(note);
    if (n.length > TEXT_MAX) return null;
    return n ? `${base} Note: ${n}` : base;
  };

  const updateMsg = (topic, note) => withNote(`Update the plan ${topic} with the plan CLI: plan show --plan ${topic}, edit plan.md at the path from plan path --plan ${topic}, status changes only through plan start|done|fail|ask|answer|next|note. New work becomes new steps; if the plan was finished, run plan reopen --plan ${topic} after adding them. Do not change frozen contracts without asking me. Then tell me in a few lines what changed, and start on the new steps only if I said so.`, note);

  const makeMsg = note => withNote(SHARED_CHAT.MAKE_PLAN, note);

  const continueMsg = topic => `Continue the plan ${topic}: run plan use ${topic}, then plan show, and carry on with it.`;

  const leaveMsg = topic => `This chat no longer works on the plan ${topic}: run plan use --clear. The plan itself stays as it is. Do not work on it unless I ask.`;

  const targetOf = p => p.sessions.includes(TERM.active) ? TERM.active : p.sessions[0] || null;
  const NOT_LIVE = 'No live session runs this plan';
  const isLive = name => { const cl = name ? claudeOf(name) : null; return !!cl && cl.state !== 'ended'; };
  const sessLabel = name => { const s = ((S.runtime && S.runtime.sessions) || []).find(x => x.name === name); return s ? sessTitle(s) : name; };

  const stacksAnswers = name => !!FEAT.quotes && isLive(name) && claudeOf(name).mode === 'chat';
  const stagedOf = (p, w, name) => {
    const chip = stacksAnswers(name) ? FEAT.quotes.answerOf(name, p.id, w.id) : null;
    return chip && chip.ask.trim() ? chip : null;
  };
  const jobOf = (p, w, name) => {
    if (!FEAT.quotes || !name) return null;
    const mark = FEAT.quotes.answerMark({ topic: p.topic, q: w.id });
    return ((S.claude && S.claude.schedule) || []).find(j => j.session === name && j.state !== 'failed' && j.prompts.some(t => t.includes(mark))) || null;
  };
  const tagOf = (p, w, name) => {
    if (stagedOf(p, w, name)) return 'added';
    const job = jobOf(p, w, name);
    if (job && job.state !== 'done') return 'queued';
    return job || SENT.has(p.id + '|' + w.id) ? 'sent' : null;
  };

  async function sendToSession(p, text) {
    const target = targetOf(p);
    if (!isLive(target)) { toast(NOT_LIVE, 'err'); return false; }
    const cl = claudeOf(target);
    if (cl.state === 'permission') { toast(`${isCodexChat(cl) ? 'Codex' : 'Claude'} is at a permission prompt — answer it first`, 'err'); return false; }
    try { await api('send', { session: target, text }); } catch (e) { toast(e.message, 'err'); return false; }
    if (target !== TERM.active) toast('Sent to ' + sessLabel(target), 'ok');
    return true;
  }

  async function sendOnce(name, text) {
    const key = name + '|' + text;
    if (SENDING.has(key)) return false;
    SENDING.add(key);
    try { return await sendToSession({ sessions: [name] }, text); } finally { SENDING.delete(key); }
  }

  const clearJob = name => ((S.claude && S.claude.schedule) || []).find(j => j.session === name && j.prompts[0] === '/clear' && j.state !== 'done' && j.state !== 'failed');

  async function clearAndContinue(name, p) {
    const key = name + '|/clear';
    if (SENDING.has(key)) return;
    SENDING.add(key);
    try { await api('schedule', { session: name, at: Date.now(), prompts: ['/clear', continueMsg(p.topic)], whenFree: true }); toast('Clearing, then continuing ' + p.topic, 'ok'); } catch (e) { toast(e.message, 'err'); } finally { SENDING.delete(key); }
  }

  async function runToEnd(name, p) {
    const key = name + '|/clear';
    if (SENDING.has(key)) return;
    SENDING.add(key);
    try { await api('plan-auto', { session: name, topic: p.topic, on: true }); toast('Running ' + p.topic + ' to the end', 'ok'); } catch (e) { toast(e.message, 'err'); } finally { SENDING.delete(key); }
  }

  async function stopAuto(name) {
    try {
      const r = await api('plan-auto', { session: name, on: false });
      if (r.told === false) toast('Claude could not be told; the plan stops when this turn ends', 'err');
      else toast(r.auto ? 'Claude finishes this step, then stops' : 'The plan no longer runs by itself', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  }

  const AUTO_TRIES = 5;
  const autoOf = name => ((S.claude && S.claude.planAuto) || {})[name] || null;
  const autoStuck = (name, lv, auto) => auto.tries >= AUTO_TRIES && !(lv && lv.turn) && restingState(claudeOf(name) || {}) && !clearJob(name);

  const stopsAfter = p => `Stops after ${p && p.now ? p.now.id : 'this step'}`;
  const runsHere = (name, p) => p.sessions.includes(name) && !allDone(p) && !!stepsOpen(p) && isLive(name) && claudeOf(name).mode === 'chat';

  function convTail(name, lv) {
    const auto = enabled() ? autoOf(name) : null;
    if (!auto) return [];
    const p = planFor(ST.sums, name);
    const stuck = !auto.stopping && autoStuck(name, lv, auto);
    const text = auto.stopping ? stopsAfter(p) : stuck ? `Stuck after ${AUTO_TRIES} tries` : 'Running to the end';
    return [h('div', { class: 'fp2-auto' }, ico('play', 12), h('span', { class: 'fp2-auto-t' }, text + ' · ', h('b', null, auto.topic)),
      stuck && p ? h('button', { class: 'btn sm', onclick: () => runToEnd(name, p) }, 'Try again') : null,
      auto.stopping ? null : h('button', { class: 'btn sm', onclick: () => stopAuto(name) }, 'Turn off'))];
  }

  function autoInfo(name, p) {
    if (!runsHere(name, p)) return null;
    const auto = autoOf(name);
    const left = p.total - p.done;
    const steps = `${left} step${left > 1 ? 's' : ''} left`;
    if (!auto) return { on: false, text: 'Clears and continues by itself, no questions' };
    if (auto.stopping) return { on: false, text: stopsAfter(p) };
    if (autoStuck(name, null, auto)) return { on: true, stuck: true, text: `Stuck after ${AUTO_TRIES} tries` };
    if (clearJob(name)?.state === 'waiting' && !restingState(claudeOf(name))) return { on: true, text: 'Starts when Claude is free · ' + steps };
    return { on: true, text: p.now ? `Working on ${p.now.id} · ${steps}` : steps };
  }

  function autoSwitch(name, p, info) {
    const flip = async ev => {
      const on = ev.target.checked;
      ev.target.disabled = true;
      await (on ? runToEnd(name, p) : stopAuto(name));
      sync(true);
    };
    return h('div', { class: 'fp2-run' + (info.stuck ? ' stuck' : info.on ? ' on' : '') },
      h('div', { class: 'fp2-run-t' }, h('b', null, 'Run to the end'), h('span', null, info.text)),
      info.stuck ? h('button', { class: 'btn sm', onclick: () => runToEnd(name, p) }, 'Try again') : null,
      h('label', { class: 'sw' }, h('input', { type: 'checkbox', role: 'switch', checked: info.on, 'aria-label': 'Run the plan to the end', onchange: flip }), h('i')));
  }

  async function saveAnswer(id, q, text) {
    try { await api('plan-answer', { id, q, text }); } catch (e) { toast(e.message, 'err'); return false; }
    load();
    return true;
  }

  function sheet({ title, sub, body, foot, onClose }) {
    if (SH.close) SH.close();
    const phone = isPhone();
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const scrim = h('div', { class: 'fp2-sh-scrim', onclick: () => close() });
    const box = h('div', { class: 'fp2-sh' + (phone ? ' phone' : ''), role: 'dialog', 'aria-modal': 'true' },
      phone ? h('div', { class: 'fp2-grab' }) : null,
      h('div', { class: 'fp2-sh-top' }, h('b', null, title), sub != null ? h('span', { class: 'fp2-sh-sub' }, sub) : null, h('span', { class: 'fp2-sp' }), h('button', { class: 'fp2-x', 'aria-label': 'close', onclick: () => close() }, ico('x', 16))),
      h('div', { class: 'fp2-sh-body' }, body), foot);
    function close() {
      if (SH.close !== close) return;
      SH.close = null;
      document.removeEventListener('keydown', onKey, true);
      scrim.remove();
      box.remove();
      if (onClose) onClose();
    }
    SH.close = close;
    document.addEventListener('keydown', onKey, true);
    document.body.append(scrim, box);
    return close;
  }

  const askedAt = iso => {
    if (!iso) return '';
    const d = new Date(iso);
    if (d.toDateString() === new Date().toDateString()) return clock(iso);
    const opt = Date.now() - d < 6 * 86400000 ? { weekday: 'short' } : { day: 'numeric', month: 'short' };
    return d.toLocaleDateString([], opt) + ' ' + clock(iso);
  };

  const blocksOf = list => [...new Set(list.flatMap(w => w.blocks || []))];

  function questionsOf(p) {
    const d = DET[p.id];
    const full = {};
    for (const w of (d && d.waiting) || []) full[w.id] = w;
    return p.waiting.map(w => ({ ...w, detail: full[w.id] ? full[w.id].detail || '' : '' }));
  }

  function pruneSent() {
    for (const key of SENT) {
      const i = key.lastIndexOf('|');
      const p = ST.sums.find(x => x.id === key.slice(0, i));
      if (!p || !p.waiting.some(w => w.id === key.slice(i + 1))) SENT.delete(key);
    }
  }

  function pruneAnswers() {
    if (!FEAT.quotes) return;
    const open = c => c.update ? ST.sums.some(p => p.id === c.update.id) : ST.sums.some(p => p.id === c.plan.id && p.waiting.some(w => w.id === c.plan.q));
    for (const s of (S.runtime && S.runtime.sessions) || []) FEAT.quotes.keepAnswers(s.name, open);
  }

  const chipKey = c => c.plan.id + '|' + c.plan.q;
  const answered = chips => (chips || []).filter(c => c.plan && String(c.ask || '').trim());

  function answersSent(chips) {
    for (const c of answered(chips)) SENT.add(chipKey(c));
    renderQuestions();
  }

  function answersBack(chips) {
    for (const c of answered(chips)) SENT.delete(chipKey(c));
    renderQuestions();
  }

  function stageAnswer(name, p, w, text) {
    const key = p.id + '|' + w.id;
    const ask = oneLine(text);
    if (ask.length > TEXT_MAX) return false;
    const found = FEAT.quotes.answerOf(name, p.id, w.id);
    if (!ask) { if (found) FEAT.quotes.remove(name, found.id); }
    else {
      if (found) FEAT.quotes.setAsk(name, found.id, ask);
      else FEAT.quotes.addAnswer(name, answerChip(p, w, ask));
      SENT.delete(key);
    }
    delete DRAFT[key];
    return true;
  }

  function stagePicked() {
    const p = ST.sums.find(x => x.id === QS.id);
    const w = p && QS.pick && p.waiting.find(x => x.id === QS.pick);
    if (!w || !(p.id + '|' + w.id in DRAFT)) return true;
    const target = targetOf(p);
    return !stacksAnswers(target) || stageAnswer(target, p, w, DRAFT[p.id + '|' + w.id]);
  }

  function nextUnanswered(p, name, from) {
    const open = p.waiting.filter(w => w.id === from || !tagOf(p, w, name));
    const at = open.findIndex(w => w.id === from);
    return [...open.slice(at + 1), ...open.slice(0, at)][0] || null;
  }

  function showChat(name) {
    closeAll();
    if (isPhone() && PH.name) { PH.name = null; panelChanged(); }
    if (TERM.active !== name || !TERM.open || TERM.showList) openTerm(name);
    if (TERM.view[name] === 'term') setMode('chat');
  }

  function reviewInChat(name) {
    if (!stagePicked()) { toast(`An answer is over ${TEXT_MAX} characters — shorten it first`, 'err'); return; }
    if (QS.close) QS.close();
    showChat(name);
    FEAT.quotes.reveal(name);
  }

  function updateInChat(name, p) {
    if (SH.close) SH.close();
    showChat(name);
    FEAT.quotes.addUpdate(name, { id: p.id, topic: p.topic, line: updateMsg(p.topic, '') });
    FEAT.quotes.focusBox(name);
  }

  function questionsRow(p) {
    const n = p.waiting.length;
    const blocks = blocksOf(p.waiting);
    return h('button', { class: 'fp2-qrow', onclick: () => openQuestions(p.id) },
      h('i', { class: 'fp2-wdot' }), h('span', { class: 'fp2-qn' }, h('b', null, n), ` open question${n > 1 ? 's' : ''}`),
      blocks.length ? h('span', { class: 'fp2-qb' }, 'blocks ' + blocks.join(' · ')) : null,
      ico('chevronRight', 14));
  }

  const tagText = agent => ({ added: 'in your message', queued: `queued · goes out when ${agent} is free`, sent: `sent · waiting for ${agent}` });

  function questionCard(p, w, live, target) {
    const key = p.id + '|' + w.id;
    const on = QS.pick === w.id;
    const small = !!QS.pick && !on;
    const staged = stagedOf(p, w, target);
    const tag = tagOf(p, w, target);
    const meta = h('div', { class: 'fp2-sh-meta' }, w.id, w.asked ? ' · asked ' + askedAt(w.asked) : '', ...(w.blocks.length ? [' · blocks ', h('b', null, w.blocks.join(', '))] : []),
      tag ? h('span', { class: 'fp2-sh-sent ' + tag }, tagText(isCodexChat(target && claudeOf(target)) ? 'Codex' : 'Claude')[tag]) : null);
    const card = h('div', { class: 'fp2-sh-q' + (on ? ' on' : '') + (small ? ' small' : '') + (staged ? ' staged' : '') },
      h('button', { class: 'fp2-sh-qh', onclick: () => { stagePicked(); QS.pick = on ? null : w.id; QS.sig = ''; renderQuestions(); } },
        h('i', { class: 'fp2-wdot' }),
        h('span', { class: 'fp2-sh-qt' }, h('span', { class: 'fp2-sh-qq' }, w.q), !small && w.detail ? h('span', { class: 'fp2-sh-qd' }, w.detail) : null, staged && !on ? h('span', { class: 'fp2-sh-qa' }, staged.ask) : null, meta)));
    if (on) card.append(stacksAnswers(target) ? stackBox(p, w, key, target, staged) : answerBox(p, w, key, live, target));
    return card;
  }

  function stackBox(p, w, key, target, staged) {
    const ta = h('textarea', { class: 'fp2-sh-ta', rows: 3, placeholder: 'Your answer…', autocomplete: 'off', autocapitalize: 'sentences', spellcheck: true });
    ta.value = key in DRAFT ? DRAFT[key] : staged ? staged.ask : '';
    const over = h('div', { class: 'fp2-sh-pv hidden' });
    const btn = h('button', { class: 'btn primary fp2-sh-go' }, ico(staged ? 'check' : 'plus', 14), staged ? 'Update' : 'Add to message');
    const update = () => {
      const a = oneLine(ta.value);
      btn.disabled = !answerChip(p, w, ta.value);
      over.replaceChildren(...(a.length > TEXT_MAX ? [h('span', { class: 'fp2-sh-over' }, `Too long: ${a.length} of ${TEXT_MAX} characters`)] : []));
      over.classList.toggle('hidden', a.length <= TEXT_MAX);
    };
    const go = () => {
      if (!answerChip(p, w, ta.value) || !stageAnswer(target, p, w, ta.value)) return;
      const next = nextUnanswered(p, target, w.id);
      if (!next) { QS.pick = null; reviewInChat(target); return; }
      QS.pick = next.id;
      QS.sig = '';
      renderQuestions();
    };
    btn.onclick = go;
    ta.addEventListener('input', () => { DRAFT[key] = ta.value; update(); });
    ta.addEventListener('keydown', ev => { if (ev.key === 'Escape') return; ev.stopPropagation(); if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); go(); } });
    update();
    const drop = staged ? h('button', { class: 'btn ghost', onclick: () => { delete DRAFT[key]; FEAT.quotes.remove(target, staged.id); QS.sig = ''; renderQuestions(); } }, 'Remove') : null;
    const hint = h('span', { class: 'fp2-sh-hint' }, 'Collects in the message box of ', h('b', null, sessLabel(target)), '. Nothing goes to Claude until you send it there.');
    requestAnimationFrame(() => {
      if (!ta.isConnected) return;
      ta.scrollIntoView({ block: 'nearest' });
      if (!isPhone()) ta.focus();
    });
    return h('div', { class: 'fp2-sh-ans' }, ta, over, h('div', { class: 'fp2-sh-foot' }, hint, drop, btn));
  }

  function answerBox(p, w, key, live, target) {
    const ta = h('textarea', { class: 'fp2-sh-ta', rows: 3, placeholder: 'Your answer…', autocomplete: 'off', autocapitalize: 'sentences', spellcheck: true });
    ta.value = DRAFT[key] || '';
    const pv = h('div', { class: 'fp2-sh-pv' });
    const btn = h('button', { class: 'btn primary fp2-sh-go' }, ico(live ? 'send' : 'check', 14), live ? 'Send' : 'Save to plan');
    const update = () => {
      const a = oneLine(ta.value);
      const msg = answerMsg(p.topic, w, ta.value);
      btn.disabled = SENDING.has(key) || !msg;
      if (a.length > TEXT_MAX) pv.replaceChildren(h('span', { class: 'fp2-sh-over' }, `Too long: ${a.length} of ${TEXT_MAX} characters`));
      else if (live) pv.replaceChildren(...(msg ? [h('span', { class: 'fp2-sh-pvl' }, 'Message'), msg] : [h('span', { class: 'dim' }, 'The message to Claude shows here as you type.')]));
      else pv.replaceChildren();
      pv.classList.toggle('hidden', !pv.childNodes.length);
    };
    const go = async () => {
      const msg = answerMsg(p.topic, w, ta.value);
      if (!msg || SENDING.has(key)) return;
      SENDING.add(key); update();
      const ok = live ? await sendToSession(p, msg) : await saveAnswer(p.id, w.id, oneLine(ta.value));
      SENDING.delete(key);
      if (!ok) { update(); renderQuestions(); return; }
      delete DRAFT[key];
      if (live) SENT.add(key);
      if (QS.close) QS.close();
    };
    btn.onclick = go;
    ta.addEventListener('input', () => { DRAFT[key] = ta.value; update(); });
    ta.addEventListener('keydown', ev => { if (ev.key === 'Escape') return; ev.stopPropagation(); if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); go(); } });
    update();
    const hint = live
      ? h('span', { class: 'fp2-sh-hint' }, 'Goes to ', h('b', null, sessLabel(target)), ' as a message; Claude records it with ', h('code', null, 'plan answer'), '.')
      : h('span', { class: 'fp2-sh-hint' }, 'Saved into the plan with ', h('code', null, 'plan answer ' + w.id), '; the next session on this plan sees it in its plan context.');
    requestAnimationFrame(() => { if (ta.isConnected && !isPhone()) ta.focus(); });
    return h('div', { class: 'fp2-sh-ans' }, ta, pv, h('div', { class: 'fp2-sh-foot' }, hint, btn));
  }

  function renderQuestions() {
    if (!QS.render) return;
    const p = ST.sums.find(x => x.id === QS.id);
    const list = p ? questionsOf(p) : [];
    const target = p ? targetOf(p) : null;
    const live = isLive(target);
    if (QS.pick && !list.some(w => w.id === QS.pick)) QS.pick = null;
    if (p && QS.pick && SENDING.has(p.id + '|' + QS.pick)) return;
    const staged = p ? list.map(w => { const c = stagedOf(p, w, target); return c ? c.ask : null; }) : [];
    const sig = JSON.stringify([list, QS.pick, live, target, stacksAnswers(target), staged, p ? list.map(w => tagOf(p, w, target)) : []]);
    if (sig === QS.sig) return;
    QS.sig = sig;
    QS.render(p, list, live, target);
  }

  function openQuestions(id) {
    const p = ST.sums.find(x => x.id === id);
    if (!p) return;
    if (SH.close) SH.close();
    const count = h('span', { class: 'fp2-sh-n' });
    const topic = h('span', { class: 'fp2-sh-tp' });
    const body = h('div', { class: 'fp2-sh-list' });
    const foot = h('div', { class: 'fp2-sh-bottom hidden' });
    Object.assign(QS, { id, pick: p.waiting.length === 1 ? p.waiting[0].id : null, sig: '' });
    QS.render = (cur, list, live, target) => {
      topic.textContent = cur ? cur.topic : '';
      count.textContent = list.length;
      count.classList.toggle('hidden', !list.length);
      const head = !list.length ? h('div', { class: 'dim fp2-sh-empty' }, 'No open questions.')
        : stacksAnswers(target) ? h('div', { class: 'fp2-sh-intro dim' }, 'Answer the ones you want. They collect in the chat box and you send them together from there.')
        : live ? h('div', { class: 'fp2-sh-intro dim' }, 'Pick one to answer. Tasks it blocks wait until it is answered.')
          : h('div', { class: 'fp2-sh-nolive' }, h('i'), h('span', null, h('b', null, 'No live session'), ` runs ${cur.topic}. Answers are saved into the plan instead of sent as a message.`));
      body.replaceChildren(head, ...list.map(w => questionCard(cur, w, live, target)));
      const ready = cur ? list.filter(w => stagedOf(cur, w, target)).length : 0;
      foot.classList.toggle('hidden', !ready);
      foot.replaceChildren(...(ready ? [h('span', { class: 'fp2-sh-ready' }, `${ready} of ${list.length} in your message`), h('button', { class: 'btn primary', onclick: () => reviewInChat(target) }, 'Review in chat')] : []));
    };
    QS.close = sheet({ title: 'Open questions', sub: [topic, count], body, foot, onClose: () => { stagePicked(); Object.assign(QS, { id: null, pick: null, sig: '', render: null, close: null }); } });
    renderQuestions();
    ensureDetail(p);
  }

  function noteSheet({ key, title, p, build, placeholder, intro, goLabel }) {
    const ta = h('textarea', { class: 'fp2-sh-ta fp2-note', rows: 3, placeholder, autocomplete: 'off', autocapitalize: 'sentences', spellcheck: true });
    ta.value = DRAFT[key] || '';
    const pv = h('div', { class: 'fp2-sh-pv' });
    const btn = h('button', { class: 'btn primary fp2-sh-go' }, goLabel ? null : ico('send', 14), goLabel || 'Send');
    const update = () => {
      DRAFT[key] = ta.value;
      const msg = build(ta.value);
      btn.disabled = SENDING.has(key) || !msg;
      if (msg) pv.replaceChildren(h('span', { class: 'fp2-sh-pvl' }, 'Message'), msg);
      else pv.replaceChildren(h('span', { class: 'fp2-sh-over' }, `Too long: ${oneLine(ta.value).length} of ${TEXT_MAX} characters`));
    };
    const go = async () => {
      const msg = build(ta.value);
      if (!msg || SENDING.has(key)) return;
      SENDING.add(key); update();
      const ok = await sendToSession(p, msg);
      SENDING.delete(key);
      if (!ok) { update(); return; }
      delete DRAFT[key];
      close();
    };
    btn.onclick = go;
    ta.addEventListener('input', update);
    ta.addEventListener('keydown', ev => { if (ev.key === 'Escape') return; ev.stopPropagation(); if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); go(); } });
    update();
    requestAnimationFrame(() => { if (ta.isConnected && !isPhone()) ta.focus(); });
    const hint = h('span', { class: 'fp2-sh-hint' }, 'Goes to ', h('b', null, sessLabel(targetOf(p))), ' as a message.');
    const close = sheet({ title, body: h('div', { class: 'fp2-sh-ans fp2-note-b' }, h('div', { class: 'fp2-sh-intro dim' }, intro), ta, pv, ...(goLabel ? [hint, h('div', { class: 'fp2-sh-foot fp2-sh-btns' }, h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), btn)] : [h('div', { class: 'fp2-sh-foot' }, hint, btn)])) });
    return close;
  }

  const openUpdate = p => stacksAnswers(targetOf(p)) ? updateInChat(targetOf(p), p) : noteSheet({ key: 'upd|' + p.id, title: 'Edit ' + p.topic, p, build: note => updateMsg(p.topic, note), placeholder: 'What should change? (optional)', intro: 'Claude changes the plan in this chat and shows you what changed.', goLabel: 'Send to Claude' });

  const openMake = name => noteSheet({ key: 'make|' + name, title: 'Make a plan', p: { sessions: [name] }, build: makeMsg, placeholder: 'What is this plan for? (optional)', intro: 'Claude drafts a plan for this session and waits for your go before starting.' });

  async function planOp(op, p, extra) {
    const key = op + '|' + p.id;
    if (SENDING.has(key)) return null;
    SENDING.add(key);
    try { return await api(op, { id: p.id, ...extra }); } catch (e) { toast(e.message, 'err'); return null; } finally { SENDING.delete(key); }
  }

  const persistOpen = () => { try { localStorage.setItem(OPEN_KEY, JSON.stringify(OPEN)); } catch {} };

  async function completePlan(p) {
    const name = TERM.active;
    const inPanel = TERM.open && p.sessions.includes(name) && !!document.getElementById('fp2-panel');
    const req = ST.requests.find(r => r.id === p.id);
    const d = DET[p.id];
    const detail = AP.detail;
    GONE.set(p.id, p.mtime);
    if (detail && detail.id === p.id) AP.detail = null;
    paintAll(true);
    const r = await planOp('plan-complete', p);
    if (!r) {
      GONE.delete(p.id);
      AP.detail = detail;
      paintAll(true);
      return;
    }
    if (req) {
      CARDS.set(p.id, { req, sessions: p.sessions, archived: r.id });
      ST.requests = ST.requests.filter(x => x !== req);
    }
    if (inPanel) DONE.set(name, { p, d, archived: r.id, restored: false });
    if (modalShown()) { undoToast(`${p.topic} completed`, p.id, r.id); loadArchived(); }
    paintRequests();
    sync(true);
    load();
  }

  async function undoArchive(id, archived) {
    if (!await planOp('plan-restore', { id: archived })) return;
    GONE.delete(id);
    CARDS.delete(id);
    for (const done of DONE.values()) if (done.p.id === id) done.restored = true;
    if (modalShown()) loadArchived();
    paintRequests();
    sync(true);
    load();
  }

  async function restorePlan(p) {
    const r = await planOp('plan-restore', p);
    if (!r) return;
    if (AP.detail) Object.assign(AP, { tab: 'open', detail: { ...AP.detail, restored: r.id } });
    paintAll(true);
    load();
  }

  function undoToast(msg, id, archived) {
    const undo = h('button', { class: 'fp2-undo', onclick: () => { el.remove(); undoArchive(id, archived); } }, 'Undo');
    const el = h('div', { class: 'toast ok' }, msg, undo);
    $('#toasts').append(el);
    setTimeout(() => el.remove(), UNDO_MS);
  }

  async function archivePlan(p, outcome) {
    const r = await planOp('plan-archive', p, outcome && { outcome });
    if (!r) return;
    GONE.set(p.id, p.mtime);
    undoToast(`${p.topic} ${outcome || 'archived'}`, p.id, r.id);
    if (modalShown()) loadArchived();
    paintAll(true);
    load();
  }

  async function keepPlan(p) {
    if (!await planOp('plan-keep', p)) return;
    toast(`${p.topic} stays open; it comes back in a week`, 'ok');
    load();
  }

  async function continuePlan(p) {
    const r = await planOp('plan-continue', p);
    if (!r) return;
    closeAll();
    openTerm(r.session);
  }

  const loosePlans = list => list.filter(p => !p.archived && p.loose && p.loose.reason !== 'finished');
  const closing = () => {
    if (!enabled()) return null;
    const finished = ST.requests.length;
    const n = finished + loosePlans(ST.sums).length;
    return n ? { n, finished } : null;
  };

  const fcHead = (label, when) => h('div', { class: 'fp2-fc-h' }, ico('check', 14), h('b', null, label), h('span', { class: 'fp2-sp' }), h('span', { class: 'fp2-cc' }, finishedWhen(when)));
  const fcName = req => h('div', { class: 'fp2-fc-t' }, h('span', { class: 'fp2-cn' }, req.topic), req.title && req.title !== req.topic ? h('span', { class: 'fp2-fc-n' }, req.title) : null);

  function finishedCard(req) {
    const p = ST.sums.find(x => x.id === req.id);
    return h('div', { class: 'fp2-fc', 'data-id': req.id },
      fcHead('Plan finished', req.since),
      fcName(req),
      h('div', { class: 'fp2-fc-m' }, `${req.done}/${req.total} steps. Complete it, add to it, or keep it open?`),
      h('div', { class: 'fp2-lr-b' },
        h('button', { class: 'btn grn', onclick: () => completePlan(p) }, 'Complete'),
        p && isLive(targetOf(p)) ? h('button', { class: 'btn', onclick: () => openUpdate(p) }, 'Update plan') : null,
        h('button', { class: 'btn', onclick: () => keepPlan(req) }, 'Keep open')));
  }

  const completedCard = c => h('div', { class: 'fp2-fc', 'data-id': c.req.id },
    fcHead('Completed · archived', c.req.since),
    fcName(c.req),
    h('div', { class: 'fp2-lr-b' }, h('button', { class: 'btn', onclick: () => undoArchive(c.req.id, c.archived) }, 'Undo')));

  function requests(name) {
    if (!enabled()) return [];
    const item = (r, sig, make) => ({
      id: 'plan:' + r.id,
      at: Date.parse(r.since) || 0,
      sig,
      card: () => { const el = make(); el.classList.add('rq', 'rq-ok'); return el; },
    });
    const asked = ST.requests.filter(r => ST.sums.some(p => p.id === r.id && p.sessions.includes(name)));
    const done = [...CARDS.values()].filter(c => c.sessions.includes(name) && !ST.requests.some(r => r.id === c.req.id));
    return [...asked.map(r => item(r, JSON.stringify(r), () => finishedCard(r))), ...done.map(c => item(c.req, c.archived, () => completedCard(c)))];
  }

  const keepButton = p => h('button', { class: 'btn sm ghost', title: 'Hide it for a week', onclick: () => keepPlan(p) }, 'Keep');

  function openFromLink(u) {
    try {
      const id = new URL(u, location.origin).searchParams.get('plan');
      if (id) openAll(id);
    } catch {}
  }

  const allDone = p => p.complete || p.finished;

  const stepsOpen = p => {
    const n = p.total - p.done;
    return n > 0 ? `${n} step${n > 1 ? 's' : ''} still open` : '';
  };

  function confirmComplete(p) {
    const close = sheet({ title: `Complete ${p.topic}?`, body: h('div', { class: 'fp2-sh-confirm' },
      h('div', { class: 'fp2-sh-intro' }, 'It moves to Archived. You can open it there and restore it any time.'),
      h('div', { class: 'fp2-sh-foot fp2-sh-btns' },
        h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
        h('button', { class: 'btn grn', onclick: () => { close(); completePlan(p); } }, 'Complete'))) });
    return close;
  }

  function confirmDrop(p) {
    const close = sheet({ title: `Drop ${p.topic}?`, body: h('div', { class: 'fp2-sh-confirm' },
      h('div', { class: 'fp2-sh-intro' }, 'It moves to Archived as dropped. You can restore it any time.'),
      h('div', { class: 'fp2-sh-foot fp2-sh-btns' },
        h('button', { class: 'btn', onclick: () => close() }, 'Cancel'),
        h('button', { class: 'btn danger solid', onclick: () => { close(); archivePlan(p, 'dropped'); } }, 'Drop'))) });
    return close;
  }

  function actionsMenu(p, rerender, at = 'panel') {
    const canMake = isLive(TERM.active);
    const canEdit = isLive(targetOf(p));
    const open = stepsOpen(p);
    const item = (label, small, on, dis) => h('div', { class: 'mi' + (dis ? ' dis' : ''), role: 'menuitem', onclick: () => { EXP.act = null; rerender(); on(); } }, h('span', { class: 'fp2-mi-t' }, label, small ? h('small', null, small) : null));
    const on = EXP.act === at;
    const btn = h('button', { class: 'fp2-x fp2-act-b' + (on ? ' on' : ''), 'aria-label': 'plan actions', 'aria-expanded': String(on), onclick: () => { EXP.act = on ? null : at; rerender(); } }, ico('dots', 16));
    const canClear = runsHere(TERM.active, p) && !autoOf(TERM.active) && !clearJob(TERM.active);
    const menu = on ? h('div', { class: 'menu fp2-actm', role: 'menu' },
      canClear ? item('Clear and continue', 'A clean chat goes on with this plan', () => clearAndContinue(TERM.active, p)) : null,
      item('Edit plan…', canEdit ? 'Tell Claude what to change' : NOT_LIVE, () => openUpdate(p), !canEdit),
      item('New plan…', canMake ? 'Ask Claude to make a plan' : NOT_LIVE, () => openMake(TERM.active), !canMake),
      p.sessions.includes(TERM.active) ? item('Leave this plan', canMake ? 'This chat stops working on it; the plan stays' : NOT_LIVE, () => sendOnce(TERM.active, leaveMsg(p.topic)), !canMake) : null,
      open ? h('div', { class: 'sep' }) : null,
      open ? item('Complete anyway', open, () => confirmComplete(p)) : null) : null;
    return h('span', { class: 'fp2-act' }, btn, menu);
  }

  function bucketEvents(timeline, phases) {
    const task = {}; const phase = {}; const qTask = {}; const taskPhase = {};
    const st = { created: null, open: [], lastPhase: phases.length ? phases[0].n : null };
    for (const ph of phases) for (const t of ph.tasks) taskPhase[t.id] = ph.n;
    const put = (m, k, e) => { (m[k] = m[k] || []).push(e); };
    for (const e of timeline || []) {
      if (e.type === 'create') { st.created = e; continue; }
      if (e.type === 'archive') continue;
      if (e.type === 'phase') { put(phase, e.phase, e); continue; }
      if (e.type === 'start') st.open.push(e.task);
      if (e.type === 'done' || e.type === 'fail' || e.type === 'undo') st.open = st.open.filter(id => id !== e.task);
      const direct = e.task || (e.q && qTask[e.q]) || null;
      const id = direct || (e.type === 'note' || e.q ? st.open[st.open.length - 1] || null : null);
      if (e.q && !(e.q in qTask)) qTask[e.q] = id;
      if (id && taskPhase[id] !== undefined) { st.lastPhase = taskPhase[id]; put(task, id, e); } else put(phase, st.lastPhase, e);
    }
    return { task, phase, created: st.created };
  }

  const EV_LABEL = { start: 'started', done: 'done', fail: 'failed', note: 'note', ask: 'asked', answer: 'answered', finish: 'finished', reopen: 'reopened', restore: 'restored', undo: 'unticked' };

  const eventText = e => e.type === 'done' || e.type === 'fail' ? (e.gate && e.gate.text) || e.text : e.text;

  const STATUS_LABEL = { todo: 'to do', doing: 'in progress', done: 'done', blocked: 'blocked', failed: 'failed' };
  const waitsOn = t => t.by && t.by.length && t.status !== 'done' ? 'waits on ' + t.by.join(', ') : '';
  const findTask = (d, id) => {
    for (const ph of d.phases) {
      const t = ph.tasks.find(x => x.id === id);
      if (t) return { t, ph };
    }
    return null;
  };

  const detailSection = (label, ...kids) => h('div', { class: 'fp2-dsec' }, h('div', { class: 'fp2-dsh' }, label), ...kids);

  function detailEvent(e) {
    const text = eventText(e);
    return h('div', { class: 'fp2-dev ' + e.type }, h('span', { class: 'fp2-evt' }, clock(e.ts)), h('b', null, EV_LABEL[e.type] || e.type), h('span', { class: 'fp2-dev-x' }, text || ''));
  }

  const detailLog = evs => evs.length ? h('div', { class: 'fp2-dlog' }, evs.map(detailEvent)) : h('div', { class: 'dim fp2-dnone' }, 'Nothing logged yet.');

  function phaseSheet(p, d, n, nav) {
    const ph = d.phases.find(x => x.n === n);
    if (!ph) return null;
    const logged = bucketEvents(d.timeline, d.phases).phase[n] || [];
    const evs = logged.filter(e => e.type !== 'phase');
    const done = ph.total && ph.done >= ph.total ? logged.filter(e => e.type === 'phase').pop() : null;
    const rows = ph.tasks.map(t => h('button', { class: 'fp2-dtr', onclick: () => nav.task(t.id) },
      taskIcon(t.status), h('span', { class: 'fp2-id' }, t.id),
      h('span', { class: 'fp2-dtr-t' }, t.title, waitsOn(t) ? h('small', null, waitsOn(t)) : null),
      modelChip(t.model), ico('chevronRight', 14)));
    return {
      title: 'Phase ' + n, sub: p.topic,
      body: h('div', { class: 'fp2-dbody' },
        h('div', { class: 'fp2-dtitle' }, h('span', { class: 'fp2-id' }, 'P' + n), ' ', ph.name),
        h('div', { class: 'fp2-dmeta' }, `${ph.done}/${ph.total} tasks done${done ? ' · done ' + clock(done.ts) : ''}`),
        detailSection('Tasks', h('div', { class: 'fp2-dtrs' }, rows)),
        detailSection('Log', detailLog(evs))),
    };
  }

  function taskSheet(p, d, id, nav) {
    const f = findTask(d, id);
    if (!f) return null;
    const { t, ph } = f;
    const evs = bucketEvents(d.timeline, d.phases).task[id] || [];
    const gateEv = [...evs].reverse().find(e => e.gate);
    const wait = waitsOn(t);
    const noteText = d.nextNote || p.nextNote;
    const noted = p.next || p.now;
    const note = !p.finished && noted && noted.id === t.id && noteText ? detailSection('Note', h('div', { class: 'fp2-body-t' }, noteText)) : null;
    const gate =t.gate ? detailSection('Gate',
      h('div', { class: 'fp2-dgate ' + (t.gate.ok ? 'ok' : 'bad') }, gl(`${t.gate.ok ? '✓' : '✗'} ${t.gate.text || 'gate'}`)),
      gateEv ? h('div', { class: 'fp2-dmeta' }, askedAt(gateEv.ts)) : null) : null;
    return {
      title: 'Task ' + id, sub: p.topic,
      body: h('div', { class: 'fp2-dbody' },
        h('div', { class: 'fp2-dtitle' }, t.title),
        h('div', { class: 'fp2-dmeta' }, taskIcon(t.status), STATUS_LABEL[t.status] || t.status, wait ? ' · ' + wait : '', modelChip(t.model),
          h('button', { class: 'fp2-dlink', onclick: () => nav.phase(ph.n) }, 'P' + ph.n + ' ' + ph.name)),
        note,
        gate,
        detailSection('Log', detailLog(evs)),
        detailSection('Task card', t.body ? h('div', { class: 'fp2-body-t' }, t.body) : h('div', { class: 'dim fp2-dnone' }, 'No task card.'))),
    };
  }

  async function openDetail(p, make) {
    if (!DET[p.id] || !DET[p.id].phases) await ensureDetail(p);
    const d = DET[p.id];
    if (!d || !d.phases) return;
    const s = make(d);
    if (s) sheet(s);
  }

  const gateSheet = p => ({
    title: 'Last gate', sub: p.topic,
    body: h('div', { class: 'fp2-dbody' },
      h('div', { class: 'fp2-dgate ' + (p.lastGate.ok ? 'ok' : 'bad') }, gl(`${p.lastGate.ok ? '✓' : '✗'} ${p.lastGate.text || 'gate'}`)),
      p.lastGate.at ? h('div', { class: 'fp2-dmeta' }, askedAt(p.lastGate.at)) : null),
  });

  const detailNav = p => ({
    task: id => openDetail(p, d => taskSheet(p, d, id, detailNav(p))),
    phase: n => openDetail(p, d => phaseSheet(p, d, n, detailNav(p))),
  });

  const taskIcon = s => h('span', { class: 'fp2-si ' + s }, s === 'done' ? ico('check', 11) : s === 'failed' ? '!' : s === 'blocked' ? '?' : null);

  function tickBox(p, t) {
    const pending = TICKING.has(p.id + '|' + t.id);
    const ticked = pending ? t.status !== 'done' : t.status === 'done';
    const icon = taskIcon(ticked ? 'done' : t.status === 'done' ? 'todo' : t.status);
    return h('button', { class: 'fp2-tick' + (pending ? ' busy' : ''), role: 'checkbox', 'aria-checked': String(ticked), 'aria-label': `${ticked ? 'mark not done' : 'mark done'} ${t.id}`, title: ticked ? 'Mark as not done' : 'Mark as done', disabled: pending, onclick: () => pressTick(p, t) }, icon);
  }

  async function pressTick(p, t) {
    const key = p.id + '|' + t.id;
    if (TICKING.has(key)) return;
    TICKING.add(key);
    sync(true);
    try {
      await api('plan-step', { id: p.id, task: t.id, done: t.status !== 'done' });
      STALE.add(p.id);
      await Promise.all([load(), ensureDetail(p)]);
    } catch (e) { toast(e.message, 'err'); }
    TICKING.delete(key);
    sync(true);
  }

  function whyLine(p, t, evs, nav) {
    const latest = type => [...evs].reverse().find(e => e.type === type);
    if (t.status === 'failed') {
      const e = latest('fail');
      return h('button', { class: 'fp2-why fail', onclick: () => nav.task(t.id) }, (e && eventText(e)) || (t.gate && t.gate.text) || 'Failed');
    }
    if (t.status !== 'blocked') return null;
    const open = p.waiting.find(w => (w.blocks || []).includes(t.id));
    const e = latest('ask');
    return h('button', { class: 'fp2-why ask', onclick: () => p.waiting.length ? openQuestions(p.id) : nav.task(t.id) }, (open && open.q) || (e && eventText(e)) || 'Waiting on your answer');
  }

  function taskRow(p, t, evs, nav, readOnly) {
    const cur = !readOnly && currentId(p) === t.id;
    const isNow = !readOnly && !!p.now && p.now.id === t.id;
    const isNext = !readOnly && !p.finished && !isNow && !!p.next && p.next.id === t.id;
    const steps = isNow ? p.now.steps || [] : [];
    return h('div', { class: 'fp2-task ' + t.status + (cur ? ' cur' : '') + (isNext ? ' nxt' : '') },
      h('div', { class: 'fp2-task-h' },
        readOnly ? taskIcon(t.status) : tickBox(p, t),
        h('span', { class: 'fp2-id' }, t.id),
        h('button', { class: 'fp2-task-t', onclick: () => nav.task(t.id) }, t.title),
        isNext ? h('span', { class: 'fp2-nx' }, 'next') : null,
        t.status === 'skipped' ? h('span', { class: 'fp2-tag', title: 'left open when the plan was archived' }, 'skipped') : null,
        h('span', { class: 'fp2-model' }, t.model)),
      steps.length ? h('div', { class: 'fp2-steps' }, steps.map(s => h('div', { class: 'fp2-step ' + s.s }, s.s === 'completed' ? ico('check', 11) : s.s === 'in_progress' ? spin() : h('i', { class: 'fp2-pt' }), h('span', null, s.c)))) : null,
      readOnly ? null : whyLine(p, t, evs, nav));
  }

  const currentId = p => (p.now && p.now.id) || (!p.finished && p.next && p.next.id) || null;

  function steps(p, d, rerender, nav, readOnly) {
    const b = bucketEvents(d.timeline, d.phases);
    const current = currentId(p);
    const wrap = h('div', { class: 'fp2-list' });
    for (const ph of d.phases) {
      const complete = !!ph.total && ph.done >= ph.total;
      const key = p.id + '|' + ph.n;
      const here = ph.tasks.some(t => t.id === current);
      const saved = EXP.phases[key];
      const folded = !readOnly && (saved && (!here || saved.at === current) ? saved.folded : complete && !here);
      const count = h('span', { class: 'fp2-ph-c' }, `${ph.done}/${ph.total}`);
      const title = h('button', { class: 'fp2-pn', title: `P${ph.n} ${ph.name}`, onclick: () => nav.phase(ph.n) }, h('span', null, 'P' + ph.n), ' ', h('b', null, ph.name));
      const fold = () => {
        EXP.phases[key] = { folded: !folded, at: current };
        rerender();
        const again = document.getElementById(`fp2-ph-tg-${p.id}-${ph.n}`);
        if (again) again.focus({ preventScroll: true });
      };
      const head = h('div', { class: 'fp2-ph-h' + (complete ? ' done' : '') }, title,
        complete ? h('span', { class: 'fp2-ph-ok' }, ico('check', 14)) : null,
        readOnly ? count : h('button', { id: `fp2-ph-tg-${p.id}-${ph.n}`, class: 'fp2-ph-tg', 'aria-label': `${folded ? 'show' : 'hide'} phase ${ph.n} tasks`, 'aria-expanded': String(!folded), onclick: fold }, count, ico(folded ? 'chevronRight' : 'chevronDown', 14)));
      wrap.append(h('div', { class: 'fp2-ph' }, head,
        folded ? null : h('div', null, ph.tasks.map(t => taskRow(p, t, b.task[t.id] || [], nav, readOnly)))));
    }
    return wrap;
  }

  function panelBody(p, rerender, readOnly, d = DET[p.id] || p) {
    const nav = detailNav(p);
    const out = [];
    if (!readOnly && p.waiting.length) out.push(questionsRow(p));
    if (d.phases && !d.phases.length) out.push(h('div', { class: 'dim fp2-load' }, 'No steps yet'));
    else if (d.phases) out.push(steps(p, d, rerender, nav, readOnly));
    else out.push(h('div', { class: 'dim fp2-load' }, 'loading…'));
    if (d.errors && d.errors.length && d.phases) out.push(h('div', { class: 'fp2-err' }, `${d.errors.length} line${d.errors.length > 1 ? 's' : ''} in plan.md could not be read`));
    return out;
  }

  const outcomePill = p => p.outcome ? h('span', { class: 'fp2-oc ' + p.outcome, title: p.supersededBy ? 'replaced by ' + p.supersededBy : null }, p.outcome) : null;

  function panelChanged() {
    sync(true);
    if (TERM.open) renderTermPanel();
    window.dispatchEvent(new Event('resize'));
  }

  const closeButton = () => h('button', { class: 'fp2-x', 'aria-label': 'close plan', onclick: toggle }, ico('x', 16));

  const planSummary = (p, ...meta) => [
    p.title && p.title !== p.topic ? h('div', { class: 'fp2-ptitle' }, p.title) : null,
    h('div', { class: 'fp2-bar head' }, h('i', { style: `width:${p.pct}%` })),
    h('div', { class: 'fp2-pmeta' }, h('span', null, h('b', null, `${p.pct}%`), ` · ${p.done} of ${p.total} step${p.total === 1 ? '' : 's'}`), ...meta),
  ];

  const statePill = p => {
    if (p.waiting.length || p.finished) return null;
    return p.loose ? h('span', { class: 'fp2-st dim' }, `${LOOSE_SHORT[p.loose.reason]} ${ago(Date.parse(p.loose.since))}`) : null;
  };

  function liveSummary(p) {
    const nav = detailNav(p);
    const req = ST.requests.find(r => r.id === p.id);
    return planSummary(p,
      gateChip(p.lastGate, () => { if (p.lastGate.task) nav.task(p.lastGate.task); else sheet(gateSheet(p)); }),
      statePill(p),
      allDone(p) ? h('span', { class: 'fp2-pstate' }, req ? 'Finished ' + finishedWhen(req.since) : 'All done')
        : p.phase ? h('button', { class: 'fp2-phase', title: `Phase ${p.phase.n} · ${p.phase.name}`, onclick: () => nav.phase(p.phase.n) }, `Phase ${p.phase.n} of ${p.phase.of}`) : null);
  }

  function allButton() {
    const n = needsOf(inOrg(livePlans())).length;
    const here = hereOrg();
    return h('button', { class: 'fp2-allb', title: n ? `${n} plan${n > 1 ? 's need' : ' needs'} you${here ? ` in ${here}` : ''}` : 'Open and archived plans', onclick: () => openAll() },
      'Plans', n ? h('span', { class: 'fp2-sh-n' }, n) : null);
  }

  function planHead(p, rerender) {
    const d = DET[p.id];
    const made = d && d.phases && bucketEvents(d.timeline, d.phases).created;
    return [
      h('div', { class: 'fp2-row' },
        h('span', { class: 'fp2-ptopic', title: planLabel(p) + (made ? ' · started ' + finishedWhen(made.ts) : '') }, p.topic),
        h('span', { class: 'fp2-sp' }),
        allButton(),
        typeof helpTip === 'function' ? helpTip('plans') : null,
        actionsMenu(p, rerender),
        closeButton()),
      ...liveSummary(p),
    ];
  }

  const doneHead = done => [
    h('div', { class: 'fp2-row' }, h('span', { class: 'fp2-ptopic', title: planLabel(done.p) }, done.p.topic), h('span', { class: 'fp2-sp' }), allButton(), closeButton()),
    ...planSummary(done.p, h('span', { class: 'fp2-pstate' }, done.restored ? 'Open' : 'Completed')),
  ];

  function doneFoot(done) {
    const name = TERM.active;
    if (!done.restored) return [h('div', { class: 'fp2-did' }, h('span', null, ico('check', 14), 'Completed · archived'), h('button', { class: 'btn', onclick: () => undoArchive(done.p.id, done.archived) }, 'Undo'))];
    return [h('div', { class: 'fp2-did' }, h('span', null, 'Open again. No chat holds it now.'), isLive(name) ? h('button', { class: 'btn', onclick: () => sendOnce(name, continueMsg(done.p.topic)) }, 'Continue here') : null)];
  }

  const emptyHead = () => [h('div', { class: 'fp2-row' }, h('span', { class: 'fp2-ptopic' }, 'Plan'), h('span', { class: 'fp2-sp' }), allButton(), closeButton())];

  function emptyBody() {
    const can = isLive(TERM.active);
    return h('div', { class: 'fp2-none' }, h('span', null, 'No plan in this chat'),
      h('button', { class: 'btn', disabled: !can, title: can ? 'Ask Claude to make a plan in this chat' : NOT_LIVE, onclick: () => openMake(TERM.active) }, ico('plus', 13), 'New plan'));
  }

  function planFoot(p) {
    const info = autoInfo(TERM.active, p);
    if (info) return [autoSwitch(TERM.active, p, info)];
    if (!allDone(p) && stepsOpen(p)) return [];
    const complete = h('button', { class: 'btn fp2-wide grn', onclick: () => allDone(p) ? completePlan(p) : confirmComplete(p) }, gl('✓ Complete plan'));
    const req = ST.requests.find(r => r.id === p.id);
    return req ? [h('div', { class: 'fp2-foot-b' }, h('button', { class: 'btn', onclick: () => keepPlan(req) }, 'Keep open'), complete)] : [complete];
  }

  function panel(phone) {
    const top = h('div', { class: 'fp2-top' });
    const body = h('div', { class: 'fp2-pbody' });
    const foot = h('div', { class: 'fp2-foot' });
    const rerender = () => {
      const scroll = body.scrollTop;
      const { own, done } = PV.ctx;
      const p = done ? done.p : own;
      const id = p ? p.id : null;
      const same = PV.shownId === id;
      PV.shownId = id;
      if (done) {
        top.replaceChildren(...doneHead(done).filter(Boolean));
        body.replaceChildren(...(done.d && done.d.phases ? panelBody(p, rerender, true, done.d) : []));
        foot.replaceChildren(...doneFoot(done));
      } else if (p) {
        top.replaceChildren(...planHead(p, rerender).filter(Boolean));
        body.replaceChildren(...panelBody(p, rerender, false));
        foot.replaceChildren(...planFoot(p));
      } else {
        top.replaceChildren(...emptyHead());
        body.replaceChildren(emptyBody());
        foot.replaceChildren();
      }
      for (const el of [body, foot]) el.classList.toggle('covered', !!p && !done && EXP.act === 'panel');
      body.scrollTop = same ? scroll : 0;
      if (!p || done) return;
      const cur = body.querySelector('.fp2-task.cur');
      const seen = p.id + '|' + currentId(p);
      if (cur && PV.seen !== seen && !p.waiting.length) { PV.seen = seen; requestAnimationFrame(() => { body.scrollTop += cur.getBoundingClientRect().top - body.getBoundingClientRect().top - 48; }); }
    };
    PV.seen = null;
    PV.rerender = rerender;
    return h('div', { id: 'fp2-panel', class: 'fp2-panel' + (phone ? ' sheet' : '') },
      phone ? h('div', { class: 'fp2-grab' }) : null, top, body, foot);
  }

  const livePlans = () => ST.sums.filter(p => !p.archived && GONE.get(p.id) !== p.mtime);
  const openAsks = p => {
    const target = targetOf(p);
    return p.waiting.filter(w => !['sent', 'queued'].includes(tagOf(p, w, target)));
  };
  const KINDS = ['question', 'finished', 'abandoned'];
  const needKind = p => {
    if (ANSWERED.has(p.id) || openAsks(p).length) return 'question';
    if ((p.loose && p.loose.reason === 'finished') || ST.requests.some(r => r.id === p.id)) return 'finished';
    return p.loose && p.loose.reason !== 'waiting' ? 'abandoned' : null;
  };
  const hereOrg = () => {
    if (!TERM.open || !TERM.active) return null;
    const s = ((S.runtime && S.runtime.sessions) || []).find(x => x.name === TERM.active);
    return orgOf(s?.project);
  };
  const inOrg = list => {
    const here = hereOrg();
    const own = ownId();
    return here ? list.filter(p => p.id === own || orgOf(p.projectId) === here) : list;
  };
  const inScope = list => AP.all ? list : inOrg(list);
  const nearFirst = () => {
    const here = hereOrg();
    const s = here && S.runtime.sessions.find(x => x.name === TERM.active);
    const far = p => !here ? 0 : p.projectId === s.project ? 0 : orgOf(p.projectId) === here ? 1 : 2;
    return (a, b) => far(a) - far(b);
  };
  const needsOf = list => {
    const near = nearFirst();
    return list.map(p => ({ p, kind: needKind(p) })).filter(n => n.kind)
      .sort((a, b) => near(a.p, b.p) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || String((a.p.loose || {}).since || '').localeCompare(String((b.p.loose || {}).since || '')) || a.p.topic.localeCompare(b.p.topic));
  };
  const ownId = () => { const p = TERM.open && TERM.active ? planFor(ST.sums, TERM.active) : null; return p ? p.id : null; };
  const chatTag = p => p.id === ownId() ? h('span', { class: 'fp2-tag g' }, 'this chat') : null;
  const modalShown = () => !!AP.box && AP.box.isConnected && !$('#modal').classList.contains('hidden');

  function pickPlan(p) {
    if (p.id !== ownId()) {
      delete AP.scroll[p.id];
      AP.detail = p.archived ? { id: p.id, snap: p } : { id: p.id };
      paintAll();
      return;
    }
    const name = TERM.active;
    closeAll();
    if (isPhone()) PH.name = name;
    else { OPEN[name] = true; persistOpen(); feat('rightOpen', 'plan'); }
    panelChanged();
  }

  function backToList() {
    AP.detail = null;
    EXP.act = null;
    paintAll();
  }

  function showAnswered(p, text) {
    ANSWERED.set(p.id, text);
    paintAll();
    setTimeout(() => { ANSWERED.delete(p.id); sync(); }, ANSWERED_MS);
  }

  function unfold(id) {
    AP.ask = id;
    paintAll();
    AP.box.querySelector('.fp2-lr-ta')?.focus();
  }

  const rowLine = (p, ...text) => h('button', { class: 'fp2-lr-l', tabindex: '-1', onclick: () => pickPlan(p) }, ...text);
  const rowActions = (...buttons) => h('div', { class: 'fp2-lr-a' }, ...buttons);

  function answerPart(p) {
    const target = targetOf(p);
    const said = (label, text) => rowLine(p, h('b', null, label), text);
    if (ANSWERED.has(p.id)) return [said('Answered: ', ANSWERED.get(p.id))];
    const asks = openAsks(p);
    const w = asks.find(x => !stagedOf(p, x, target)) || asks[0];
    const staged = stagedOf(p, w, target);
    const all = () => p.waiting.length > 1 ? h('button', { class: 'btn sm ghost', onclick: () => openQuestions(p.id) }, `All ${p.waiting.length} questions`) : null;
    if (staged) return [said('Answered, not sent yet: ', staged.ask), rowActions(
      h('button', { class: 'btn sm', title: `In the message box of ${sessLabel(target)}`, onclick: () => reviewInChat(target) }, 'Review in chat'),
      all() || h('button', { class: 'btn sm ghost', onclick: () => openQuestions(p.id) }, 'Change'))];
    const line = rowLine(p, w.q);
    if (AP.ask !== p.id) return [line, rowActions(h('button', { class: 'btn sm', onclick: () => unfold(p.id) }, 'Answer'))];
    const key = p.id + '|' + w.id;
    const live = isLive(target);
    const stacks = stacksAnswers(target);
    const ta = h('textarea', { class: 'fp2-sh-ta fp2-lr-ta', 'data-key': key, rows: 2, placeholder: 'Your answer…', autocomplete: 'off', autocapitalize: 'sentences', spellcheck: true });
    ta.value = DRAFT[key] || '';
    const usable = () => !SENDING.has(key) && !!answerChip(p, w, ta.value);
    const go = h('button', { class: 'btn sm primary', disabled: !usable(), onclick: async () => {
      if (!usable()) return;
      const text = oneLine(ta.value);
      if (stacks) { AP.ask = null; stageAnswer(target, p, w, text); paintAll(); return; }
      SENDING.add(key);
      const ok = live ? await sendToSession(p, answerMsg(p.topic, w, text)) : await saveAnswer(p.id, w.id, text);
      SENDING.delete(key);
      if (!ok) return;
      delete DRAFT[key];
      SENT.add(key);
      if (AP.ask === p.id) AP.ask = null;
      showAnswered(p, text);
    } }, 'Answer');
    ta.addEventListener('input', () => { DRAFT[key] = ta.value; go.disabled = !usable(); });
    ta.addEventListener('keydown', ev => { if (ev.key !== 'Escape') ev.stopPropagation(); });
    const hint = stacks ? ['Goes into the message box of ', h('b', null, sessLabel(target))] : live ? ['Goes to ', h('b', null, sessLabel(target)), ' as a message'] : ['Saved into the plan'];
    return [line, ta, h('div', { class: 'fp2-lr-t' }, ...hint), rowActions(all(), go)];
  }

  function needPart(p, kind) {
    if (kind === 'question') return answerPart(p);
    if (kind === 'finished') {
      const req = ST.requests.find(r => r.id === p.id);
      return [rowLine(p, 'All steps done'), rowActions(
        h('button', { class: 'btn sm grn', onclick: () => completePlan(p) }, 'Complete'),
        h('button', { class: 'btn sm ghost', onclick: () => keepPlan(req || p) }, 'Keep open'))];
    }
    const reason = p.loose.reason;
    return [rowLine(p, `${LOOSE_SHORT[reason]} ${ago(Date.parse(p.loose.since))}`), rowActions(
      h('button', { class: 'btn sm', onclick: () => continuePlan(p) }, 'Continue'),
      reason === 'nearly' ? h('button', { class: 'btn sm ghost', onclick: () => archivePlan(p) }, 'Archive') : h('button', { class: 'btn sm ghost', onclick: () => confirmDrop(p) }, 'Drop'),
      keepButton(p))];
  }

  const projectLabel = p => h('span', { class: 'fp2-pj' }, projectName(p));
  const countLine = p => [h('span', { class: 'fp2-sp' }), h('span', { class: 'fp2-cc' }, `${p.done}/${p.total}`), ico('chevronRight', 14)];

  const needCard = (p, kind) => h('div', { class: `fp2-lr ${kind}` + (AP.ask === p.id ? ' open' : '') + (AP.focus === p.id ? ' on' : ''), 'data-id': p.id },
    h('button', { class: 'fp2-lr-h', title: planLabel(p), onclick: () => pickPlan(p) },
      h('span', { class: 'fp2-cn' }, p.topic), projectLabel(p), chatTag(p), ...countLine(p)),
    ...needPart(p, kind));

  const progressRow = p => h('button', { class: 'fp2-it', title: planLabel(p), 'data-id': p.id, onclick: () => pickPlan(p) },
    h('span', { class: 'fp2-it-l' }, h('span', { class: 'fp2-cn' }, p.topic), projectLabel(p), chatTag(p), ...countLine(p)),
    h('span', { class: 'fp2-bar thin' + (p.complete ? ' full' : '') }, h('i', { style: `width:${p.pct}%` })));

  const groupHead = (label, n) => h('div', { class: 'fp2-gh' }, label, h('span', null, n));

  function openRows(plans) {
    const needs = needsOf(plans);
    const near = nearFirst();
    const rest = plans.filter(p => !needs.some(n => n.p === p)).sort((a, b) => near(a, b) || a.topic.localeCompare(b.topic));
    if (!plans.length) return [h('div', { class: 'fp2-anone dim' }, AP.all || !hereOrg() ? 'No open plans.' : `No open plans in ${hereOrg()}.`)];
    return [
      needs.length ? groupHead('Needs you', needs.length) : null,
      ...needs.map(n => needCard(n.p, n.kind)),
      rest.length ? groupHead('In progress', rest.length) : null,
      ...rest.map(progressRow),
    ].filter(Boolean);
  }
  const archivedPlans = () => inScope(ARCH.list || []).filter(p => p.archived).sort((a, b) => String(b.archived).localeCompare(String(a.archived)));

  function archivedRows() {
    const all = archivedPlans();
    const q = AP.filter.trim().toLowerCase();
    const found = all.filter(p => !q || `${p.topic} ${p.title || ''} ${projectName(p)}`.toLowerCase().includes(q));
    if (!found.length) return [h('div', { class: 'fp2-anone dim' }, ARCH.err || (!ARCH.list ? 'loading…' : q ? 'No archived plan matches.' : 'No archived plans.'))];
    return found.map(p => h('button', { class: 'fp2-arow', title: planLabel(p), 'data-id': p.id, onclick: () => pickPlan(p) },
      h('span', { class: 'fp2-arow-t' },
        h('span', { class: 'fp2-it-l' }, h('span', { class: 'fp2-cn' }, p.topic), projectLabel(p), outcomePill(p)),
        h('small', null, [p.title && p.title !== p.topic ? p.title : null, `${p.done}/${p.total}`, 'archived ' + dayMonth(p.archived)].filter(Boolean).join(' · '))),
      ico('chevronRight', 14)));
  }

  const modalClose = () => h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', 'aria-label': 'close', onclick: closeAll }, ico('x', 15));

  function listParts(plans) {
    const tab = (key, label) => h('button', { class: 'segb' + (AP.tab === key ? ' on' : ''), 'aria-pressed': String(AP.tab === key), onclick: () => { AP.tab = key; AP.ask = null; paintAll(); } }, label);
    const here = hereOrg();
    const side = (all, label) => h('button', { class: 'segb' + (AP.all === all ? ' on' : ''), 'aria-pressed': String(AP.all === all), onclick: () => { AP.all = all; AP.ask = null; paintAll(); } }, label);
    const scope = here ? h('div', { class: 'seg fp2-scope' }, side(false, here), side(true, 'All')) : null;
    const rows = h('div', { class: 'fp2-rows' }, AP.tab === 'open' ? openRows(inScope(plans)) : archivedRows());
    const filter = AP.tab === 'open' ? null : h('input', { class: 'txt fp2-filter', 'data-key': 'filter', type: 'search', placeholder: 'Filter by name, title or project', 'aria-label': 'Filter archived plans', autocomplete: 'off' });
    if (filter) {
      filter.value = AP.filter;
      filter.addEventListener('input', () => { AP.filter = filter.value; rows.replaceChildren(...archivedRows()); });
    }
    AP.body = h('div', { class: 'fp2-ab' }, scope, filter, rows);
    return [
      h('div', { class: 'sh' }, h('h3', null, 'Plans'), h('div', { class: 'seg' }, tab('open', 'Open'), tab('archived', ARCH.list ? `Archived ${archivedPlans().length}` : 'Archived')), h('span', { class: 'sp' }), modalClose()),
      AP.body,
    ];
  }

  function detailParts(p) {
    const { snap, restored } = AP.detail;
    const rerender = () => paintAll(true);
    AP.body = h('div', { class: 'fp2-pbody' }, panelBody(p, rerender, !!snap));
    const foot = h('div', { class: 'fp2-foot' }, snap ? h('button', { class: 'btn fp2-wide', disabled: !!restored, onclick: () => restorePlan(p) }, gl('↶ Restore this plan')) : planFoot(p));
    if (!snap && EXP.act === 'modal') for (const el of [AP.body, foot]) el.classList.add('covered');
    return [
      h('div', { class: 'sh' }, h('button', { class: 'btn sm ghost fp2-back', onclick: backToList }, AP.tab === 'archived' ? '‹ Archived' : '‹ Plans'), h('span', { class: 'sp' }), snap ? null : actionsMenu(p, rerender, 'modal'), modalClose()),
      h('div', { class: 'fp2-top' },
        h('div', { class: 'fp2-row fp2-pvname' }, h('span', { class: 'fp2-ptopic' }, p.topic), snap ? outcomePill(p) : null, snap ? h('span', { class: 'fp2-tag' }, 'read only') : null),
        snap ? planSummary(p, h('span', { class: 'fp2-pstate' }, 'Archived ' + dayMonth(p.archived))) : liveSummary(p)),
      AP.body,
      foot,
    ];
  }

  function detailPlan(plans) {
    if (!AP.detail) return null;
    if (AP.detail.restored && plans.some(x => x.id === AP.detail.restored)) AP.detail = { id: AP.detail.restored };
    const { id, snap, restored } = AP.detail;
    const gone = snap && !restored && ARCH.list && !ARCH.list.some(x => x.id === id);
    const p = snap ? gone ? null : snap : plans.find(x => x.id === id) || null;
    if (!p) AP.detail = null;
    return p;
  }

  function paintAll(force) {
    if (!AP.box) return;
    if (!modalShown() || !enabled()) { closeAll(); return; }
    const plans = livePlans();
    const p = detailPlan(plans);
    const asks = plans.map(x => x.waiting.map(w => { const staged = stagedOf(x, w, targetOf(x)); return [tagOf(x, w, targetOf(x)), staged && staged.ask]; }));
    const sig = JSON.stringify([AP.tab, AP.all, hereOrg(), AP.detail, AP.ask, plans, asks, plans.map(x => isLive(targetOf(x))), ST.requests, ARCH.list, ARCH.err, ownId(), [...ANSWERED], EXP, p && DET[p.id] && DET[p.id].mtime, p && STALE.has(p.id), p && autoInfo(TERM.active, p)]);
    if (sig === AP.sig && !force) return;
    AP.sig = sig;
    if (AP.body) AP.scroll[AP.shown] = AP.body.scrollTop;
    const held = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.key;
    AP.shown = p ? p.id : AP.tab;
    AP.box.replaceChildren(...(p ? detailParts(p) : listParts(plans)));
    AP.body.scrollTop = AP.scroll[AP.shown] || 0;
    const again = held && AP.box.querySelector(`[data-key="${held}"]`);
    if (again) again.focus({ preventScroll: true });
    if (p) ensureDetail(p);
  }

  function openAll(focus, all = false) {
    if (!enabled()) return;
    const outside = !!focus && !inOrg(livePlans()).some(p => p.id === focus);
    if (SH.close) SH.close();
    closeAll();
    const m = $('#modal');
    const box = h('div', { class: 'box fp2-all' + (isPhone() ? ' phone' : '') });
    const onKey = e => {
      if (!modalShown()) { closeAll(); return; }
      if (e.key !== 'Escape' || SH.close) return;
      e.preventDefault();
      e.stopPropagation();
      if (EXP.act === 'modal') { EXP.act = null; paintAll(); }
      else if (AP.detail) backToList();
      else if (AP.ask) { AP.ask = null; paintAll(); }
      else closeAll();
    };
    Object.assign(AP, { box, body: null, onKey, tab: 'open', all: all || outside, detail: null, ask: null, filter: '', focus: focus || null,
 shown: '', scroll: {}, sig: '' });
    EXP.act = null;
    m.classList.remove('hidden');
    m.replaceChildren(box);
    m.onclick = e => { if (e.target === m) closeAll(); };
    document.addEventListener('keydown', onKey, true);
    paintAll();
    loadArchived();
    const on = focus && box.querySelector(`[data-id="${focus}"]`);
    if (on) on.scrollIntoView({ block: 'nearest' });
  }

  function closeAll() {
    if (!AP.box) return;
    document.removeEventListener('keydown', AP.onKey, true);
    if (AP.box.isConnected) $('#modal').classList.add('hidden');
    Object.assign(AP, { box: null, body: null, onKey: null, detail: null });
    EXP.act = null;
  }

  function remove(...ids) { for (const id of ids) { const el = document.getElementById(id); if (el) el.remove(); } }

  const LEAVE_MS = 240;
  function slideOut(el) {
    if (!el) return;
    if (el.classList.contains('sheet')) { el.remove(); return; }
    el.classList.add('leaving');
    setTimeout(() => { if (el.classList.contains('leaving')) el.remove(); }, LEAVE_MS);
  }

  function teardown() {
    if (SH.close && !modalShown()) SH.close();
    remove('fp2-panel', 'fp2-scrim');
    const main = $('.termmain');
    if (main) main.classList.remove('fp2-open');
    ST.sig = '';
  }

  const panelOpen = (name, own, phone) => {
    if (phone) return isOpen(name, !!own);
    return !filesOn() && (DONE.has(name) || isOpen(name, !!own));
  };

  function termBar(name) {
    if (!enabled() || isPhone()) return null;
    const own = planFor(ST.sums, name);
    if (!own && !claudeOf(name)) return null;
    const open = panelOpen(name, own, false);
    const n = own ? own.waiting.length : 0;
    const title = own ? `Plan — ${planLabel(own)} · ${own.done}/${own.total}${n ? ` · ${n} waiting on you` : ''}` : 'Plan of this chat';
    return h('button', { class: 'btn sm ghost fp2-btn' + (open ? ' on' : ''), title, 'aria-pressed': open ? 'true' : 'false', onclick: toggle },
      own ? ring(own, 18) : ico('checkSquare', 14), h('span', { class: 'desk' }, 'Plan'),
      own ? h('span', { class: 'fp2-cnt' }, `${own.done}/${own.total}`) : null);
  }

  function sync(force) {
    renderQuestions();
    paintAll(force);
    const main = $('.termmain');
    const panelEl = () => document.getElementById('fp2-panel');
    if (!enabled() || !main || !TERM.open || !TERM.active) { PH.name = null; if (panelEl() || SH.close) teardown(); return; }
    const name = TERM.active;
    if (PH.name && PH.name !== name) { DONE.delete(PH.name); PH.name = null; }
    const own = planFor(ST.sums, name);
    if (!own && !claudeOf(name)) { PH.name = null; DONE.delete(name); if (panelEl() || SH.close) teardown(); return; }
    const kept = DONE.get(name);
    if (kept && own && (kept.restored || own.id !== kept.p.id || own.mtime !== kept.p.mtime)) DONE.delete(name);
    const phone = isPhone();
    if (!phone && filesOn() && (DONE.has(name) || isOpen(name, !!own))) { DONE.delete(name); OPEN[name] = false; persistOpen(); }
    const open = panelOpen(name, own, phone);
    const done = DONE.get(name) || null;
    const current = done ? done.p : own;
    const dm = current && DET[current.id] ? DET[current.id].mtime : 0;
    const sig = JSON.stringify([name, own, done && [done.p.id, done.restored], ST.requests, needsOf(inOrg(livePlans())).length, dm, current && STALE.has(current.id), open, phone, EXP, current ? isLive(targetOf(current)) : isLive(name), current && autoInfo(name, current), !!clearJob(name)]);
    if (sig === ST.sig && !force) return;
    ST.sig = sig;
    if (main.classList.contains('fp2-open') !== (open && !phone)) FEAT.pane.glide(() => main.classList.toggle('fp2-open'));
    const old = document.getElementById('fp2-panel');
    if (!open) { remove('fp2-scrim'); slideOut(old); return; }
    PV.ctx = { own, done };
    if (old && PV.phone === phone) { old.classList.remove('leaving'); PV.rerender(); }
    else {
      remove('fp2-panel', 'fp2-scrim');
      const el = panel(phone);
      PV.rerender();
      if (phone) document.body.append(h('div', { id: 'fp2-scrim', class: 'fp2-scrim', onclick: toggle }), el); else main.append(el);
      PV.phone = phone;
    }
    if (current && !done) ensureDetail(current);
  }

  function toggle() {
    const name = TERM.active; if (!name) return;
    EXP.act = null;
    const own = planFor(ST.sums, name);
    const was = panelOpen(name, own, isPhone());
    DONE.delete(name);
    if (isPhone()) PH.name = PH.name === name ? null : name;
    else {
      OPEN[name] = !was;
      persistOpen();
      if (OPEN[name]) feat('rightOpen', 'plan');
    }
    panelChanged();
  }

  const filesOn = () => !!(FEAT.peek && FEAT.peek.filesOn && FEAT.peek.filesOn());

  function rightOpen(which) {
    const name = TERM.active;
    if (which === 'plan' || !name || isPhone() || !enabled()) return;
    if (DONE.delete(name) || isOpen(name, !!planFor(ST.sums, name))) {
      OPEN[name] = false;
      persistOpen();
      panelChanged();
    }
  }

  function onState() {
    const on = enabled();
    if (!on) { ST.was = false; if (document.getElementById('fp2-panel')) teardown(); return; }
    const key = ((S.runtime && S.runtime.sessions) || []).map(x => x.name + '@' + (x.cwd || '')).join('|');
    if (!ST.was || key !== ST.skey) { ST.was = true; ST.skey = key; load(); }
    sync();
    const auto = JSON.stringify((S.claude && S.claude.planAuto) || {});
    if (auto !== ST.auto) { ST.auto = auto; renderChatPane(true); }
  }

  function termShown() { sync(); }

  function termBarKey() {
    if (!enabled()) return null;
    const sums = ST.sums.map(p => [p.id, p.pct, p.done, p.total, p.waiting.length, p.sessions.join(',')].join(':')).join('|');
    const name = TERM.active;
    const own = name ? planFor(ST.sums, name) : null;
    return [sums, name && !isPhone() && panelOpen(name, own, false)].join('#');
  }

  function termItem(name) {
    if (!enabled()) return null;
    const p = planFor(ST.sums, name);
    return p ? h('span', { class: 'fp2-rail', title: `${planLabel(p)} — ${p.done}/${p.total}${p.waiting.length ? ' · waiting on you' : ''}` }, ring(p, 26)) : null;
  }

  function live() { load(); }

  const planOf = name => enabled() ? planFor(ST.sums, name) : null;

  function sessMenu(name, sess, cl) {
    if (!enabled() || !cl) return null;
    const own = planFor(ST.sums, name);
    if (own) {
      if (!isPhone()) return null;
      const n = own.waiting.length;
      return { label: `Plan · ${own.topic} ${own.done}/${own.total}`, sub: n ? `${n} open question${n > 1 ? 's' : ''}` : '', icon: ico('checkSquare', 15), onclick: () => { if (PH.name !== name) toggle(); } };
    }
    const can = isLive(name);
    const count = inOrg(livePlans()).length;
    return [
      { label: 'Make a plan…', sub: can ? '' : NOT_LIVE, icon: ico('plus', 15), disabled: !can, onclick: () => openMake(name) },
      isPhone() ? { label: 'Plans', sub: count ? `${count} open` : '', icon: ico('checkSquare', 15), onclick: () => openAll() } : null,
    ].filter(Boolean);
  }

  document.addEventListener('click', ev => {
    if (!EXP.act || (ev.target.closest && ev.target.closest('.fp2-act'))) return;
    EXP.act = null;
    if (PV.rerender && document.getElementById('fp2-panel')) PV.rerender();
    paintAll();
  }, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  setInterval(() => { if (!document.hidden) load(); }, 60000);
  addEventListener('resize', () => sync());

  if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', ev => { if (ev.data && ev.data.open) openFromLink(ev.data.open); });
  try { new BroadcastChannel('bd-nav').onmessage = ev => { if (ev.data && ev.data.open) openFromLink(ev.data.open); }; } catch {}

  FEAT.plan2 = { requests, convTail, rightOpen, onState, termShown, termBar, termBarKey, termItem, plan: onPlan, live, sessMenu, planFor, planOf, readOpen, ringMarkup, bucketEvents,  answerMsg, answerChip, finishedCard, openAll, closing, answersSent, answersBack, updateMsg, makeMsg, continueMsg, leaveMsg, finishedWhen, openMake, actionsMenu, questionsRow, sheet, sendToSession, saveAnswer, phaseSheet, taskSheet };
})();
