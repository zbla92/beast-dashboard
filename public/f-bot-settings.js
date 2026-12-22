'use strict';
FEAT.botSettings = (() => {
  const SECTIONS = [['calls', 'Calls'], ['knowledge', 'Knowledge'], ['access', 'Access']];
  const MODELS = [['', 'Default'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['fable', 'Fable']];
  const EFFORTS = [['', 'Default'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']];
  const PERMS = [['bypassPermissions', 'Bypass'], ['acceptEdits', 'Accept edits'], ['auto', 'Auto'], ['manual', 'Manual'], ['dontAsk', 'Do not ask'], ['plan', 'Plan']];
  const PROVIDERS = [['claude', 'Claude'], ['openai', 'OpenAI'], ['xai', 'xAI']];
  const MODEL_HINT = { openai: 'model id, e.g. gpt-5', xai: 'model id, e.g. grok-4' };
  const reloadLists = () => { FEAT.specialists?.refresh?.(true); FEAT.bots?.refresh?.(true); };
  const SOURCE_LABEL = { chat: 'learned in chat', teach: 'taught in a call', upload: 'upload', profile: 'instructions', outside: 'outside change', undo: 'undo', trainer: 'trainer' };
  const CALL_STATE_LABEL = { starting: 'starting', working: 'working', waiting: 'needs an answer', done: 'done', error: 'failed', stopped: 'stopped' };
  const FINAL_RUN = ['done', 'error', 'stopped'];
  const TEACH_WAIT_SEC = 120;
  const CALLS_SHOWN = 50;
  const CHANGE_LABEL = { added: 'added', modified: 'changed', deleted: 'deleted' };
  const HIDDEN_SOURCES = new Set(['start', 'preamble']);
  const ACCESS_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
  const AUTO_ICONS = new Set(['', 'auto', '◆']);
  const PAGE = 50;

  const D = { name: null, p: null, keys: [], palette: [], onEsc: null, token: 0, section: 'calls', focus: null, paint: null };
  const enc = encodeURIComponent;
  const isApi = provider => Object.hasOwn(MODEL_HINT, provider || '');
  const fail = (el, msg) => { el.replaceChildren(msg || ''); el.classList.toggle('hidden', !msg); };
  const url = path => 'specialist/' + enc(D.name) + path;
  const ownsSession = tmux => typeof tmux === 'string' && (tmux === 'claude-spec-' + D.name || acctIds().some(a => a !== 'personal' && tmux === 'claude-spec-' + D.name + '-' + a) || tmux.startsWith('claude-spec-' + D.name + '-') && /^\d{6}-\d{4}/.test(tmux.slice(('claude-spec-' + D.name + '-').length)));

  const opts = (list, cur) => {
    const items = list.some(([v]) => v === (cur ?? '')) || cur == null ? list : [...list, [cur, cur]];
    return items.map(([v, l]) => h('option', { value: v }, l));
  };
  const select = (list, cur) => { const s = h('select', { class: 'txt' }, opts(list, cur)); s.value = cur ?? ''; return s; };
  const field = (label, el, cls = '') => h('label', { class: 'sp-f ' + cls }, h('span', null, label), el);
  const textInput = (value, max) => h('input', { class: 'txt', value: value || '', maxlength: max, autocomplete: 'off', spellcheck: 'false' });
  const changed = (cur, base) => Object.fromEntries(Object.keys(cur).filter(k => cur[k] !== base[k]).map(k => [k, cur[k]]));
  const when = at => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const fallbackTile = p => h('span', { class: 'bs-tile', style: p.iconColor ? 'background:' + p.iconColor : null }, p.iconGlyph || String(p.title || p.name || '?')[0].toUpperCase());

  const undoMessage = e => {
    const m = e.message || '';
    if (/busy/.test(m)) return 'The bot is working right now. Try again when it is idle.';
    if (/preamble/.test(m)) return 'This part is managed by the dashboard and cannot be undone.';
    if (/starting point/.test(m)) return 'The starting point cannot be undone.';
    if (/later changes/.test(m)) return 'Later changes touch the same lines. Undo those first.';
    return m || 'Could not undo this change.';
  };

  const saver = (err, btn, run) => async () => {
    fail(err, ''); btn.disabled = true;
    try { await run(); } catch (e) {
      fail(err, e.message);
      if (e.status === 409) err.append(h('button', { class: 'btn sm ghost bs-reload', type: 'button', onclick: () => open(D.name, D.section, D.focus) }, 'Reload'));
    }
    btn.disabled = false;
  };

  async function update(body) {
    if (!Object.keys(body).length) { toast('Nothing to save'); return; }
    await api(url(''), { ...body, ifUpdatedAt: D.p.updatedAt });
    const r = await api(url(''));
    D.p = r.specialist;
    toast('Saved', 'ok');
    reloadLists();
  }

  function aboutFields() {
    const p = D.p;
    const title = textInput(p.title, 60);
    const desc = textInput(p.description, 300);
    const keyed = D.keys.includes(p.icon);
    const legacy = !keyed && !AUTO_ICONS.has(p.icon) && !/^[a-z][a-z0-9-]*$/.test(p.icon || '') ? p.icon : null;
    const stored = () => D.keys.includes(D.p.icon) || (legacy && legacy === D.p.icon) ? D.p.icon : 'auto';
    const pick = { icon: stored(), color: p.color || null };
    const iconRow = h('div', { class: 'bs-icons', role: 'group', 'aria-label': 'Icon' });
    const colorRow = h('div', { class: 'bs-swatches', role: 'group', 'aria-label': 'Colour' });
    const iconBtn = (value, label, content) => h('button', { class: 'bs-ic' + (pick.icon === value ? ' on' : ''), type: 'button', title: label, 'aria-pressed': pick.icon === value ? 'true' : 'false', 'data-icon': value, onclick: () => { pick.icon = value; paintIcons(); } }, content);
    const paintIcons = () => iconRow.replaceChildren(
      iconBtn('auto', 'Auto, from the name', h('span', { class: 'bs-auto' }, 'Auto')),
      ...(legacy ? [iconBtn(legacy, 'Current', h('span', { class: 'bs-glyph' }, legacy))] : []),
      ...D.keys.map(k => iconBtn(k, k, window.BOT_ICON?.svg(k, 18) || h('span', { class: 'bs-keyname' }, k))));
    const swatch = (value, label, content, style) => h('button', { class: 'bs-sw' + (pick.color === value ? ' on' : ''), type: 'button', title: label, 'aria-pressed': pick.color === value ? 'true' : 'false', 'data-color': value || 'auto', style, onclick: () => { pick.color = value; paintColors(); } }, content);
    const paintColors = () => colorRow.replaceChildren(swatch(null, 'Auto, from the name', 'Auto', null), ...D.palette.map(c => swatch(c, c, null, 'background:' + c)));
    paintIcons(); paintColors();
    return {
      els: [field('Name', h('input', { class: 'txt', value: p.name, readonly: true })), field('Title', title), field('Description', desc),
        h('div', { class: 'sp-f' }, h('span', null, 'Icon'), iconRow), h('div', { class: 'sp-f' }, h('span', null, 'Colour'), colorRow)],
      body: () => changed({ title: title.value.trim(), description: desc.value.trim(), icon: pick.icon, color: pick.color }, { title: D.p.title || '', description: D.p.description || '', icon: stored(), color: D.p.color || null })
    };
  }

  function modelInput(provider, cur) {
    const pick = select(MODELS, isApi(provider) ? '' : cur || '');
    const id = h('input', { class: 'txt', value: isApi(provider) ? cur || '' : '', maxlength: 128, autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
    const box = h('span', { class: 'sp-model' }, pick, id);
    const show = pv => { pick.classList.toggle('hidden', isApi(pv)); id.classList.toggle('hidden', !isApi(pv)); id.placeholder = MODEL_HINT[pv] || ''; };
    show(provider);
    return { box, show, value: pv => isApi(pv) ? id.value.trim() || null : pick.value || null };
  }

  function modelFields() {
    const p = D.p;
    const provider = select(PROVIDERS, p.provider || 'claude');
    const model = modelInput(provider.value, p.model);
    const effort = select(EFFORTS, p.effort || '');
    const account = select(acctIds().filter(a => !isCodexLogin(a)).map(a => [a, acct(a)]), p.account);
    const perm = select(PERMS, p.permissionMode);
    const claudeOnly = [field('Effort', effort), field('Account', account), field('Permission mode', perm)];
    const keyNote = h('div', { class: 'ns-status hidden' });
    const show = () => {
      model.show(provider.value);
      for (const f of claudeOnly) f.classList.toggle('hidden', isApi(provider.value));
      fail(keyNote, isApi(provider.value) && provider.value === (D.p.provider || 'claude') ? D.p.keyError : '');
    };
    provider.onchange = show;
    show();
    return {
      els: [field('Provider', provider), field('Model', model.box), ...claudeOnly, keyNote],
      body: () => {
        const cloud = isApi(provider.value);
        const cur = { provider: provider.value, model: model.value(provider.value), effort: effort.value || null, account: account.value, permissionMode: cloud ? D.p.permissionMode : perm.value };
        const body = changed(cur, { provider: D.p.provider || 'claude', model: D.p.model || null, effort: D.p.effort || null, account: D.p.account, permissionMode: D.p.permissionMode });
        return body.provider === undefined ? body : { ...body, model: cur.model };
      }
    };
  }

  function accessPane() {
    const name = h('input', { class: 'txt mono', placeholder: 'DB_URL', maxlength: 64, autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false' });
    const value = h('input', { class: 'txt', type: 'password', placeholder: 'value', autocomplete: 'new-password', autocapitalize: 'off', spellcheck: 'false' });
    const note = h('input', { class: 'txt', placeholder: 'note (optional)', maxlength: 200, autocomplete: 'off' });
    const save = h('button', { class: 'btn primary', type: 'button' }, 'Save');
    const list = h('div', { class: 'bs-list' });
    const err = h('div', { class: 'ns-status hidden' });
    const form = h('div', { class: 'sp-accform' }, name, value, note, save);
    const help = h('div', { class: 'dim sp-note' });
    const C = { items: [], ask: null, usable: true, asked: true };
    const paint = () => {
      help.replaceChildren(!C.usable ? 'OpenAI and xAI bots do not get credentials.'
        : 'Credentials stay on this machine in the bot\'s private folder, are never committed and are given only to this bot. A saved value is never shown again. '
          + (C.asked ? 'When the bot lacks a login or a key, it asks for it on a card in the chat. To give or change one now, tell the bot in its chat which one.' : 'To change one, type a new value.'));
      form.classList.toggle('hidden', !C.usable || C.asked);
      list.replaceChildren(...(C.items.length ? C.items.map(a => h('div', { class: 'sp-acc' },
        h('div', { class: 'sp-cm' }, h('div', { class: 'sp-ct mono' }, a.name), h('div', { class: 'dim sp-cs' }, a.note || 'No note', ' · value saved')),
        h('div', { class: 'sp-cacts' }, C.ask === a.name
          ? [h('span', { class: 'dim' }, 'Remove it?'), h('button', { class: 'btn sm danger solid', type: 'button', onclick: () => remove(a) }, 'Remove'), h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { C.ask = null; paint(); } }, 'Cancel')]
          : [C.asked ? null : h('button', { class: 'btn sm', type: 'button', onclick: () => { name.value = a.name; note.value = a.note || ''; value.value = ''; value.focus(); } }, 'Replace'), h('button', { class: 'btn sm danger', type: 'button', onclick: () => { C.ask = a.name; paint(); } }, 'Remove')]))) : [h('div', { class: 'dim sp-none' }, 'No credentials yet.')]));
    };
    const load = async () => {
      try { const r = await api(url('/accesses')); C.items = r.accesses || []; C.usable = r.usedByRuns !== false; C.asked = r.askedInChat !== false; fail(err, ''); } catch (e) { fail(err, e.message); }
      paint();
    };
    const remove = async a => {
      C.ask = null; fail(err, '');
      try { await api(url('/accesses/' + enc(a.name) + '/delete'), {}); await load(); } catch (e) { fail(err, e.message); paint(); }
    };
    const add = async () => {
      const n = name.value.trim();
      if (!ACCESS_RE.test(n)) { fail(err, 'Use a name like DB_URL: capital letters, digits and underscores.'); return; }
      if (!value.value) { fail(err, 'Type the value.'); return; }
      save.disabled = true; fail(err, '');
      const body = { name: n, value: value.value };
      if (note.value.trim()) body.note = note.value.trim();
      try {
        await api(url('/accesses'), body);
        value.value = ''; name.value = ''; note.value = '';
        await load();
      } catch (e) { fail(err, e.message); }
      save.disabled = false;
    };
    save.onclick = add;
    for (const el of [name, value, note]) el.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } };
    paint();
    return {
      first: name, load,
      el: h('div', { class: 'bs-pane' }, h('div', { class: 'bs-scroll' }, help, h('div', { class: 'bs-listbox' }, list), form, err))
    };
  }

  function diffView(diff, truncated) {
    const cls = l => l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : l.startsWith('@@') ? 'hunk' : '';
    return h('div', { class: 'sp-diff' },
      h('pre', null, diff.split('\n').map(l => h('span', { class: 'dl ' + cls(l) }, l + '\n'))),
      truncated ? h('div', { class: 'dim sp-note' }, 'The diff is cut short because it is large.') : null);
  }

  function learnedList() {
    const M = { commits: [], more: false, ask: null, open: new Map(), ready: false };
    const list = h('div', { class: 'bs-list' });
    const err = h('div', { class: 'ns-status hidden' });
    const paint = () => {
      const rows = M.commits.filter(c => !HIDDEN_SOURCES.has(c.source));
      list.replaceChildren(...(rows.length ? rows.map(row) : [h('div', { class: 'dim sp-none' }, M.ready ? 'Nothing learned yet.' : 'Loading…')]),
        ...(M.more ? [h('button', { class: 'btn sm ghost', type: 'button', onclick: more }, 'Show older')] : []));
    };
    const load = async () => {
      try { const r = await api(url('/train/history?limit=' + PAGE)); M.commits = r.commits || []; M.more = !!r.more; M.ready = true; fail(err, ''); } catch (e) { fail(err, e.message); }
      paint();
    };
    const more = async () => {
      const last = M.commits[M.commits.length - 1]; if (!last) return;
      try { const r = await api(url('/train/history?limit=' + PAGE + '&before=' + enc(last.id))); M.commits = [...M.commits, ...(r.commits || [])]; M.more = !!r.more; paint(); } catch (e) { fail(err, e.message); }
    };
    const view = async c => {
      if (M.open.has(c.id)) { M.open.delete(c.id); paint(); return; }
      M.open.set(c.id, { loading: true }); paint();
      try { const r = await api(url('/train/commit/' + enc(c.id))); M.open.set(c.id, { diff: r.diff, truncated: r.truncated }); } catch (e) { M.open.set(c.id, { error: e.message }); }
      paint();
    };
    const undo = async c => {
      M.ask = null; fail(err, '');
      try { await api(url('/train/undo'), { commit: c.id }); await load(); } catch (e) { fail(err, undoMessage(e)); paint(); }
    };
    const row = c => {
      const o = M.open.get(c.id);
      const acts = M.ask === c.id
        ? [h('span', { class: 'dim' }, 'Undo this change?'), h('button', { class: 'btn sm danger solid', type: 'button', onclick: () => undo(c) }, 'Undo'), h('button', { class: 'btn sm ghost', type: 'button', onclick: () => { M.ask = null; paint(); } }, 'Cancel')]
        : [h('button', { class: 'btn sm ghost', type: 'button', onclick: () => view(c) }, o ? 'Hide' : 'View'), c.undone ? null : h('button', { class: 'btn sm', type: 'button', onclick: () => { M.ask = c.id; paint(); } }, 'Undo')];
      return h('div', { class: 'sp-commit' + (c.undone ? ' undone' : '') },
        h('div', { class: 'sp-crow' },
          h('div', { class: 'sp-cm' },
            h('div', { class: 'sp-ct' }, c.message || c.short),
            h('div', { class: 'dim sp-cs' }, when(c.at), ' · ', SOURCE_LABEL[c.source] || c.source, c.undone ? ' · undone' : ''),
            (c.files || []).length ? h('div', { class: 'sp-cfiles' }, c.files.map(f => h('span', { class: 'badge tag' }, f.path + ' · ' + (CHANGE_LABEL[f.change] || f.change)))) : null),
          h('div', { class: 'sp-cacts' }, acts)),
        o ? h('div', { class: 'sp-cdetail' }, o.loading ? h('div', { class: 'dim' }, 'Loading…') : o.error ? h('div', { class: 'ns-status' }, o.error) : o.diff ? diffView(o.diff, o.truncated) : h('div', { class: 'dim' }, 'No text changes.')) : null);
    };
    paint();
    return { load, els: [h('div', { class: 'dim sp-note' }, 'What the bot learned, newest first. Undo takes one change back.'), h('div', { class: 'bs-listbox' }, list), err] };
  }

  function callsPane() {
    const C = { runs: [], ready: false, open: new Map() };
    const list = h('div', { class: 'bs-list' });
    const err = h('div', { class: 'ns-status hidden' });
    const view = async r => {
      if (C.open.has(r.runId)) { C.open.delete(r.runId); paint(); return; }
      C.open.set(r.runId, null); paint();
      const text = await api(url('/agent/' + enc(r.agentId))).then(d => d.result || 'No answer yet.', e => e.message);
      if (C.open.has(r.runId)) { C.open.set(r.runId, text); paint(); }
    };
    const answer = r => h('div', { class: 'bs-answer ttext', html: C.open.get(r.runId) === null ? 'Loading…' : mdLite(C.open.get(r.runId)) });
    const pick = r => { if (r.kind === 'subagent') { view(r); return; } close(); FEAT.specialists.openRun(r); };
    const row = r => {
      const took = r.endedAt ? ' · ' + durTxt(r.endedAt - r.startedAt) : '';
      const line = h('button', { class: 'bs-call' + (r.runId === D.focus ? ' on' : ''), type: 'button', 'data-run': r.runId, onclick: () => pick(r) },
        h('i', { class: 'sp-dot rs-' + r.state }),
        h('span', { class: 'bs-calltx' },
          h('span', { class: 'bs-callt' }, r.kind === 'teach' ? h('span', { class: 'badge tag' }, 'teach') : null, FEAT.specialists.callTitle(r)),
          h('span', { class: 'dim sp-cs' }, FEAT.specialists.calledFrom(r), ' · ', CALL_STATE_LABEL[r.state] || r.state, took, ' · ', ago(r.startedAt), ' ago')));
      return C.open.has(r.runId) ? [line, answer(r)] : line;
    };
    const paint = () => {
      list.replaceChildren(...(C.runs.length ? C.runs.flatMap(row) : [h('div', { class: 'dim sp-none' }, C.ready ? 'No calls yet.' : 'Loading…')]));
      list.querySelector('.bs-call.on')?.scrollIntoView({ block: 'center' });
    };
    const load = async () => {
      try { const r = await api(url('?runs=' + CALLS_SHOWN)); C.runs = r.runs || []; C.ready = true; fail(err, ''); } catch (e) { fail(err, e.message); }
      paint();
      const focused = C.runs.find(r => r.runId === D.focus && r.kind === 'subagent');
      if (focused) view(focused);
    };
    paint();
    return {
      first: null, load,
      el: h('div', { class: 'bs-pane' }, h('div', { class: 'bs-scroll' }, h('div', { class: 'dim sp-note' }, 'Every call to this bot, newest first. Open one to read its answer.'), h('div', { class: 'bs-listbox' }, list), err))
    };
  }

  function teachBox(learned) {
    const text = h('textarea', { class: 'txt bs-teach', rows: 3, placeholder: 'Remember that …', maxlength: 100000 });
    const reply = h('div', { class: 'bs-reply hidden' });
    const err = h('div', { class: 'ns-status hidden' });
    const send = h('button', { class: 'btn primary ns-send', type: 'button' }, 'Teach');
    const finished = r => r.state === 'done' ? r.text || 'Done.' : FINAL_RUN.includes(r.state) ? 'It did not finish: ' + (r.error || r.state) : 'Still learning. Follow it in Calls.';
    send.onclick = saver(err, send, async () => {
      if (!text.value.trim()) return;
      reply.classList.add('hidden');
      const r = await api(url('/teach'), { text: text.value.trim(), wait: true, timeoutSec: TEACH_WAIT_SEC });
      text.value = '';
      reply.replaceChildren(finished(r));
      reply.classList.remove('hidden');
      reloadLists();
      await learned.load();
    });
    return { first: text, els: [h('div', { class: 'dim sp-note' }, 'Tell the bot what to remember or do differently.'), text, h('div', { class: 'bs-act' }, send), reply, err] };
  }

  function instructionsBox() {
    const ins = h('textarea', { class: 'sp-ins', spellcheck: 'false' });
    ins.value = D.p.instructions || '';
    const err = h('div', { class: 'ns-status hidden' });
    const save = h('button', { class: 'btn primary ns-send', type: 'button' }, 'Save');
    save.onclick = saver(err, save, () => update(changed({ instructions: ins.value }, { instructions: D.p.instructions || '' })));
    return { first: ins, els: [field('Instructions', ins), h('div', { class: 'bs-act' }, save), err] };
  }

  const expertNote = () => ({ first: null, els: [h('div', { class: 'dim sp-note' }, 'This bot reads what it knows from its agent file. To change it, tell it in its chat.')] });

  function knowledgePane() {
    const learned = learnedList();
    const top = isApi(D.p.provider) ? instructionsBox() : D.p.retired ? expertNote() : teachBox(learned);
    return { first: top.first, load: learned.load, el: h('div', { class: 'bs-pane' }, h('div', { class: 'bs-scroll' }, ...top.els, ...learned.els)) };
  }

  function settingsPane() {
    const p = D.p;
    const about = aboutFields(), model = modelFields();
    const err = h('div', { class: 'ns-status hidden' });
    const save = h('button', { class: 'btn primary ns-send', type: 'button' }, 'Save');
    save.onclick = saver(err, save, async () => {
      const body = { ...about.body(), ...model.body() };
      await update(body);
      if (body.provider) mount('settings'); else D.paint?.();
    });
    const edited = (p.skill?.accounts || []).filter(a => a.state === 'edited');
    const regen = async () => {
      try { await api(url('/skill/sync'), { force: true }); toast('Skill regenerated', 'ok'); } catch (e) { fail(err, e.message); }
    };
    const skillWarn = edited.length ? h('div', { class: 'sp-skillwarn' },
      h('span', null, 'The skill was edited by hand in ' + edited.map(a => a.account).join(' and ') + '. Regenerating writes it again from this profile; the edited copy is saved in the profile first.'),
      h('button', { class: 'btn sm', type: 'button', onclick: regen }, 'Regenerate skill')) : null;
    const arch = h('span', { class: 'sp-arch' });
    const plain = () => arch.replaceChildren(h('button', { class: 'btn sm danger', type: 'button', onclick: ask }, ico('archive', 13), 'Archive bot'));
    const ask = () => arch.replaceChildren(h('span', { class: 'dim' }, 'Move this bot to the archive?'), h('button', { class: 'btn sm danger solid', type: 'button', onclick: doArchive }, 'Archive'), h('button', { class: 'btn sm ghost', type: 'button', onclick: plain }, 'Cancel'));
    const doArchive = async () => {
      try {
        await api(url('/archive'), { endChat: true });
        close();
        if (ownsSession(TERM.active)) closeTermPanel();
        reloadLists();
      } catch (e) { plain(); fail(err, e.message); }
    };
    plain();
    return {
      first: null,
      el: h('div', { class: 'bs-pane' },
        h('div', { class: 'bs-scroll' }, ...about.els, ...model.els,
          h('div', { class: 'dim sp-note' }, 'A new model or permission mode applies the next time the bot starts. A chat that is already open keeps its own.'), skillWarn, err),
        h('div', { class: 'sp-foot' }, arch, h('span', { class: 'sp' }), save))
    };
  }

  function close() {
    $('#modal').classList.add('hidden');
    if (D.onEsc) document.removeEventListener('keydown', D.onEsc, true);
    D.onEsc = null; D.paint = null; D.token++;
  }

  function mount(section) {
    const m = $('#modal');
    if (D.onEsc) document.removeEventListener('keydown', D.onEsc, true);
    m.classList.remove('hidden');
    const panes = { calls: callsPane(), knowledge: knowledgePane(), access: accessPane(), settings: settingsPane() };
    const loaded = new Set();
    const tabs = SECTIONS.map(([id, label]) => h('button', { class: 'bs-tab', type: 'button', role: 'tab', 'data-section': id, onclick: () => show(id) }, label));
    const secs = Object.entries(panes).map(([id, pane]) => h('div', { class: 'bs-sec hidden', 'data-section': id, role: id === 'settings' ? 'region' : 'tabpanel' }, pane.el));
    const gear = h('button', { class: 'btn sm ghost icon bs-gear', type: 'button', title: 'Settings of this bot', 'aria-label': 'Settings of this bot', onclick: () => show(D.section === 'settings' ? 'calls' : 'settings') }, ico('gear', 15));
    const show = id => {
      D.section = id;
      SECTIONS.forEach(([sid], i) => {
        tabs[i].classList.toggle('on', sid === id);
        tabs[i].setAttribute('aria-selected', sid === id ? 'true' : 'false');
      });
      Object.keys(panes).forEach((sid, i) => secs[i].classList.toggle('hidden', sid !== id));
      gear.classList.toggle('on', id === 'settings');
      gear.setAttribute('aria-pressed', id === 'settings' ? 'true' : 'false');
      if (panes[id].load && !loaded.has(id)) { loaded.add(id); panes[id].load(); }
      if (!IS_PHONE) panes[id].first?.focus();
    };
    const headParts = () => [
      window.BOT_ICON?.tile ? window.BOT_ICON.tile(D.p, 28) : fallbackTile(D.p),
      h('h3', null, D.p.title || D.p.name),
      h('span', { class: 'sp' }),
      h('button', { class: 'btn sm', type: 'button', onclick: () => { close(); FEAT.bots?.openChat(D.name); } }, ico('chat', 13), 'Chat'),
      gear,
      h('button', { class: 'btn sm ghost icon', type: 'button', title: 'close (Esc)', 'aria-label': 'Close', onclick: close }, ico('x', 15))
    ];
    const head = h('div', { class: 'sh' }, headParts());
    D.paint = () => head.replaceChildren(...headParts());
    const box = h('div', { class: 'box spbox bsbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': D.p.title || D.p.name }, head, h('div', { class: 'bs-tabs', role: 'tablist' }, tabs), h('div', { class: 'bs-body' }, secs));
    const onEsc = e => {
      if (!m.querySelector('.bsbox')) { document.removeEventListener('keydown', onEsc, true); return; }
      if (e.key !== 'Escape' || m.classList.contains('hidden')) return;
      e.preventDefault(); e.stopPropagation(); close();
    };
    D.onEsc = onEsc; document.addEventListener('keydown', onEsc, true);
    m.onclick = e => { if (e.target === m) close(); };
    m.replaceChildren(box);
    show(Object.hasOwn(panes, section) ? section : 'calls');
  }

  async function open(name, section = 'calls', focus = null) {
    const token = ++D.token;
    try {
      const [detail, all] = await Promise.all([api('specialist/' + enc(name)), api('specialists')]);
      if (token !== D.token) return;
      D.name = name; D.p = detail.specialist; D.focus = focus;
      D.keys = all.iconKeys || window.BOT_ICON?.keys || [];
      D.palette = all.palette || [];
      mount(section);
    } catch (e) { toast(e.message, 'err'); }
  }

  return { open };
})();
