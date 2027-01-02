'use strict';
FEAT.setup = (() => {
  const TITLE = 'How Claude works';
  const SETS = [
    ['dashboard', 'Dashboard', 'How an agent works with Beast Code: uploads, plans, other chats, bots, secrets.'],
    ['context', 'Context', 'Who does what, and when to clear the context.'],
    ['code', 'Code', 'How to write code: match the repo, comments, commits, checks.'],
    ['prefs', 'Preferences', 'The choices below, written as rules. Kept up to date when you change them.'],
  ];
  const STATE_LABEL = { absent: 'not added', current: 'added', outdated: 'older text', broken: 'broken' };
  const LINKS = [['agents', 'AGENTS.md'], ['skills', 'Skills']];
  const LINK_LABEL = { absent: 'not linked', current: 'linked', outdated: 'points elsewhere', conflict: 'a real file is there' };
  const KNOBS = [
    ['clearAfter', 'Clear the context', 'How far a chat goes on a plan before it stops and reports, and when Run to the end clears.', [['step', 'After each step'], ['phase', 'After each phase'], ['off', 'Never']]],
    ['subagentModel', 'Subagent model', 'The model subagents start on when a task names none.', [['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['inherit', 'Same as chat']]],
    ['planAsk', 'Ask before a large request whether to make a plan', 'Chats ask first when a request has several steps or areas. Needs Plans on.', [['on', 'On'], ['off', 'Off']]],
  ];
  const SUBAGENT_LIMITS = Array.from({ length: 9 }, (_, n) => [n, n ? String(n) : 'No limit']);
  const GROUPS = [['add', 'Add'], ['could', 'Could add'], ['skip', 'Not needed']];

  const D = { data: null, error: null, sig: null, auto: false };
  const MOUNTS = new Map();
  const LINKED = !!location.search;

  const paint = () => {
    for (const [el, view] of MOUNTS) {
      if (el.isConnected === false) MOUNTS.delete(el);
      else el.replaceChildren(...view(D.data));
    }
  };

  async function load() {
    try {
      D.data = await api('setup');
      D.error = null;
    } catch (e) {
      D.error = e.message;
    }
    paint();
  }

  async function press(ctl, call) {
    ctl.disabled = true;
    ctl.classList.add('busy');
    try { await call(); } catch (e) { toast(e.message, 'err'); }
    paint();
  }

  const statesOf = (kind, name) => (kind === 'rules' ? D.data.rules.map(r => r.sets?.[name]) : D.data.codex.flatMap(c => Object.values(c.links)));

  function doneText(kind, name, value, before) {
    const want = value === 'install' ? 'current' : 'absent';
    const changed = statesOf(kind, name).filter((s, i) => s === want && s !== before[i]).length;
    if (!changed) return null;
    const verb = value === 'remove' ? 'removed' : before.includes('absent') ? 'added' : 'updated';
    if (kind === 'links') return `Codex rules and skills ${verb}`;
    return `${SETS.find(s => s[0] === name)[1]} rules ${verb}${changed > 1 ? ` on ${changed} logins` : ''}`;
  }

  async function apply(action) {
    const [kind, name, value] = action.split(':');
    const before = kind === 'rules' || kind === 'links' ? statesOf(kind, name) : null;
    const { log, ...data } = await api('setup/apply', { action });
    D.data = data;
    const box = kind === 'feature' && $(`#modal input[data-f="${name}"]`);
    if (box) box.checked = value === 'on';
    const done = before && doneText(kind, name, value, before);
    if (done) toast(done, 'ok');
    for (const line of log.filter(l => /^(left alone|skip|warning)\b/.test(l))) toast(line);
  }

  async function scan() {
    D.data = await api('setup/scan', {});
  }

  const row = (label, hint, ctl, cls = '') => h('div', { class: 'sr ' + cls }, h('div', { class: 'sr-l' }, h('div', { class: 'sr-k' }, label), hint ? h('div', { class: 'sr-h' }, hint) : null), h('div', { class: 'sr-c' }, ctl));
  const section = (title, note, ...rows) => h('div', { class: 'su-sec' }, h('h4', { class: 'su-h' }, title), note ? h('p', { class: 'su-note' }, note) : null, h('div', { class: 'su-card' }, rows));
  const actionBtn = (label, action, cls = '') => h('button', { class: 'btn sm ' + cls, onclick: ev => press(ev.currentTarget, () => apply(action)) }, label);

  function actionLabel(action) {
    const [kind, name, value] = action.split(':');
    if (kind === 'feature') return `Turn ${value} ${(D.data.features.find(f => f.id === name) || { label: name }).label}`;
    if (kind === 'rules') return `${value === 'install' ? 'Add' : 'Remove'} ${SETS.find(s => s[0] === name)[1]} rules`;
    if (kind === 'links') return `${value === 'install' ? 'Link' : 'Unlink'} Codex rules and skills`;
    if (name === 'maxSubagents') return `Subagents at a time: ${SUBAGENT_LIMITS[value][1]}`;
    const [, label, , choices] = KNOBS.find(k => k[0] === name);
    return `${label}: ${choices.find(c => c[0] === value)[1]}`;
  }

  function isDone(action) {
    const [kind, name, value] = action.split(':');
    if (kind === 'feature') return D.data.features.some(f => f.id === name && f.on === (value === 'on'));
    if (kind === 'pref') return String(D.data.prefs[name]) === value;
    return !statesOf(kind, name).some(s => s === 'outdated' || s === (value === 'install' ? 'absent' : 'current'));
  }

  const scanAction = action => (isDone(action) ? h('span', { class: 'badge su-st current' }, '✓ Done') : actionBtn(actionLabel(action), action));

  function scanItem(it) {
    return h('div', { class: 'su-item' },
      h('div', { class: 'su-item-t' }, h('b', null, it.title), h('p', { class: 'su-why' }, it.why)),
      it.action ? scanAction(it.action) : null);
  }

  function scanBody(sc) {
    if (sc.state === 'running') return [h('p', { class: 'su-why' }, 'Claude is looking at your setup…')];
    if (sc.state === 'failed') return [h('p', { class: 'hp-err' }, 'The scan failed: ' + sc.error)];
    if (sc.state === 'idle') return [h('p', { class: 'su-why' }, 'No scan yet. Scan asks Claude what is worth turning on.')];
    return [
      h('p', { class: 'su-sum' }, sc.summary),
      ...GROUPS.map(([g, label]) => ({ label, items: sc.items.filter(it => it.group === g) }))
        .filter(g => g.items.length)
        .map(g => h('div', { class: 'su-group' }, h('div', { class: 'su-gh' }, g.label), g.items.map(scanItem))),
    ];
  }

  function scanView(d) {
    if (!d) return [];
    const sc = d.scan;
    return [h('div', { class: 'su-sec su-scanbox' },
      h('div', { class: 'su-bar' }, h('h4', { class: 'su-h' }, 'What to set up'), h('span', { class: 'sp' }),
        h('button', { class: 'btn sm', disabled: sc.state === 'running', onclick: ev => press(ev.currentTarget, scan) }, sc.state === 'idle' ? 'Scan' : 'Scan again')),
      h('div', { class: 'su-card su-scan' }, scanBody(sc)))];
  }

  function loginRow(r) {
    return h('div', { class: 'su-login' },
      h('div', { class: 'su-login-n' }, h('b', null, r.login), h('span', { class: 'su-file' }, r.file)),
      r.error
        ? h('p', { class: 'hp-err su-err' }, r.error)
        : h('div', { class: 'su-states' }, SETS.map(([id, label]) => h('span', { class: 'badge su-st ' + r.sets[id] }, `${label}: ${STATE_LABEL[r.sets[id]]}`))));
  }

  function setRow([id, label, desc], logins) {
    const states = logins.map(r => r.sets[id]);
    const broken = logins.filter(r => r.sets[id] === 'broken').map(r => r.login);
    const hint = broken.length ? `${desc} Broken in ${broken.join(', ')}: fix the markers by hand.` : desc;
    return row(label, hint, h('span', { class: 'su-btns' },
      states.some(s => s === 'absent' || s === 'outdated') ? actionBtn(states.includes('absent') ? 'Add' : 'Update', `rules:${id}:install`, 'primary') : null,
      states.some(s => s === 'current' || s === 'outdated') ? actionBtn('Remove', `rules:${id}:remove`, 'ghost') : null), 'su-wrap');
  }

  function codexLoginRow(c) {
    return h('div', { class: 'su-login' },
      h('div', { class: 'su-login-n' }, h('b', null, c.login), h('span', { class: 'su-file' }, c.dir)),
      h('div', { class: 'su-states' }, LINKS.map(([id, label]) => h('span', { class: 'badge su-st ' + c.links[id] }, `${label}: ${LINK_LABEL[c.links[id]]}`))));
  }

  function codexSection(codex) {
    const states = codex.flatMap(c => Object.values(c.links));
    return h('div', { class: 'su-sec' },
      h('h4', { class: 'su-h' }, 'Codex logins'),
      h('p', { class: 'su-note' }, 'Codex reads AGENTS.md and a skills folder in its own folder. These links point them at your Claude rules and skills. A real file or folder already there is never replaced.'),
      h('div', { class: 'su-card' }, codex.map(codexLoginRow)),
      h('div', { class: 'su-card' }, row('Rules and skills', 'The same CLAUDE.md and skills a Claude chat reads.', h('span', { class: 'su-btns' },
        states.some(s => s === 'absent' || s === 'outdated') ? actionBtn(states.includes('absent') ? 'Add' : 'Update', 'links:codex:install', 'primary') : null,
        states.includes('current') ? actionBtn('Remove', 'links:codex:remove', 'ghost') : null), 'su-wrap')));
  }

  function knobRow([key, label, hint, choices], prefs) {
    return row(label, hint, h('span', { class: 'seg' }, choices.map(([v, l]) =>
      h('button', { class: 'segb' + (prefs[key] === v ? ' on' : ''), onclick: ev => press(ev.currentTarget, () => apply(`pref:${key}:${v}`)) }, l))), 'su-wrap');
  }

  function limitRow(prefs) {
    const pick = h('select', { class: 'txt sm', onchange: ev => press(ev.target, () => apply('pref:maxSubagents:' + ev.target.value)) },
      SUBAGENT_LIMITS.map(([n, l]) => h('option', { value: n, selected: n === prefs.maxSubagents }, l)));
    return row('Most subagents at a time', 'How many subagents one chat runs at once.', pick);
  }

  function pageView(d) {
    if (!d) return [h('p', { class: D.error ? 'hp-err' : 'dim' }, D.error ? 'Could not load this page: ' + D.error : 'Loading…')];
    const logins = d.rules.filter(r => !r.error);
    return [
      h('div', { class: 'su-sec' },
        h('h4', { class: 'su-h' }, 'Agent rules'),
        h('p', { class: 'su-note' }, 'Rules Claude reads in every chat. Everything on this page applies when you press it, without Save. The buttons change every login; only the marked block is written.'),
        h('div', { class: 'su-card' }, d.rules.map(loginRow)),
        h('div', { class: 'su-card' }, SETS.map(s => setRow(s, logins)))),
      ...(d.codex.length ? [codexSection(d.codex)] : []),
      section('Preferences', 'Written into the Preferences rules once that set is added.',
        knobRow(KNOBS[0], d.prefs), limitRow(d.prefs), knobRow(KNOBS[1], d.prefs), knobRow(KNOBS[2], d.prefs)),
    ];
  }

  const slot = (body, cls, view) => {
    const el = $('.' + cls, body) || body.appendChild(h('div', { class: cls }));
    MOUNTS.set(el, view);
    el.replaceChildren(...view(D.data));
  };

  async function mount(body) {
    slot(body, 'su-scan-slot', scanView);
    slot(body, 'su-page', pageView);
    await load();
  }

  function pane() {
    const body = h('div', null);
    mount(body);
    return h('section', { class: 'sg sm-pane', 'data-sec': 'setup', 'data-title': TITLE, 'data-icon': 'sliders', 'data-tint': 'var(--blue)' },
      h('div', { class: 'sg-t' }, h('span', { class: 'sg-ic', style: '--tint:var(--blue)' }, ico('sliders', 16)), TITLE), body);
  }

  const paletteItems = () => [{ kind: 'action', label: 'Settings: ' + TITLE, sub: 'agent rules, preferences and what to set up', icon: 'sliders', hay: 'settings your setup agent rules preferences subagents clear scan codex', run: () => settingsModal('setup'), rank: 36 }];

  const whatsNew = HELP_LIVE['whats-new'];
  HELP_LIVE['whats-new'] = async body => {
    const app = $('.pr-offer-slot', body) || body.appendChild(h('div', { class: 'pr-offer-slot' }));
    const mac = $('.mc-offer-slot', body) || body.appendChild(h('div', { class: 'mc-offer-slot' }));
    slot(body, 'su-scan-slot', scanView);
    await Promise.all([FEAT.pair.offer(app), FEAT.mac.offer(mac), whatsNew(body), load()]);
  };

  const blocked = () => LINKED || document.body.classList.contains('recording') || Object.values(OVERLAY_OPEN).some(isOpen => isOpen());

  async function autoOpen() {
    if (S.settings?.seenVersion === S.host.version) return;
    const wn = await api('whats-new');
    if (!wn.pending || blocked()) return;
    FEAT.help.open('whats-new', () => api('whats-new/seen', {}).catch(e => toast(e.message, 'err')));
    const sc = (await api('setup')).scan;
    if (sc.state === 'running' || sc.version === wn.version) return;
    await scan();
    paint();
  }

  function onState() {
    if (!D.auto && S.host?.version && !S.host.test && !S.host.firstRun) {
      D.auto = true;
      autoOpen().catch(() => {});
    }
    const sig = JSON.stringify(S.setupScan);
    if (sig === D.sig) return;
    D.sig = sig;
    if (MOUNTS.size) load();
  }

  return { onState, mount, pane, paletteItems };
})();
