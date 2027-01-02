'use strict';
(() => {
  const LEAD = /^[\s:–—·|]/;
  const SEP = /^[\s:\-–—·|]+/;
  const DAY = 24 * 3600e3;

  function strip(project, text) {
    if (!text || !project) return text || '';
    const t = text.trim();
    const p = project.toLowerCase();
    if (t.toLowerCase() === p) return '';
    if (t.toLowerCase().startsWith(p) && LEAD.test(t.slice(p.length))) return t.slice(p.length).replace(SEP, '');
    return t;
  }

  function names(it, kind) {
    if (kind === 'dev') return { name: it.rename || it.project, where: [it.label, ...it.ports.map(p => ':' + p.port)].filter(Boolean).join(' ') };
    if (kind === 'other') return { name: it.rename || it.name, where: home(it.cwd) };
    const cl = it.claude;
    const inst = instOf(it);
    const project = it.pid ? it.project : '';
    const title = strip(project, isNewChat(it.name) ? chatTitle(cl) : (cl?.label || it.rename || withoutLeadingPaths(cl?.title) || ''));
    const copy = inst.wt ? inst.wt.name : inst.n ? '#' + inst.n : '';
    return title ? { name: title, where: [project, copy].filter(Boolean).join(' · ') } : { name: it.project, where: copy };
  }

  const sections = S3 => [
    ...orgGroups(S3.claude).map(og => ({ title: og.org, kind: 'claude', items: og.items })),
    { title: 'Dev servers', kind: 'dev', items: S3.dev },
    { title: 'Shells', kind: 'other', items: S3.other },
  ].filter(s => s.items.length);

  const isActive = it => isBusy(it.claude) || inBackground(it.claude) || Date.now() - (it.claude?.workedAt || it.activity || 0) < DAY;

  function shown(S3, show) {
    if (show !== 'active' && show !== 'inactive') return S3;
    const keep = list => list.filter(it => isActive(it) === (show === 'active'));
    return { ...S3, claude: keep(S3.claude), dev: keep(S3.dev), other: keep(S3.other) };
  }

  const css = (it, kind, active) => `k-${kind}${it.claude ? ' st-' + stCss(it.claude) : ''}${needsYou(it.claude) ? ' need' : ''}${cardWaits(it.claude) ? ' asks' : ''}${it.claude?.settled ? ' settled' : ''}${active ? ' on' : ''}`;

  const icon = (it, kind) => h('span', { class: 'rav' }, kind === 'other' ? ico('terminal', 15) : avatar(it.pid, 'sm'), h('i', { class: 'rdot' }));

  const dots = () => h('span', { class: 'rwk' }, h('i'), h('i'), h('i'));

  const age = (since, cls = '') => h('span', { class: `${cls} wtimer`.trim(), 'data-since': since, 'data-fmt': 'row' }, rowAge(since));

  function status(it) {
    const cl = it.claude;
    const key = statusKey(cl);
    if (cardWaits(cl)) return h('span', { class: 'rst rask', title: statusTitle(cl) }, key === 'working' ? dots() : null, 'Needs you');
    if (key === 'unknown') return null;
    if (key === 'idle') return cl.since ? age(cl.since, 'rage') : null;
    const word = statusWord(cl, true);
    if (key !== 'working') return h('span', { class: 'rst' }, word);
    return h('span', { class: 'rst', title: `${word} ${rowAge(cl.since)}`.trim() }, dots(), cl.since ? age(cl.since) : '');
  }

  function tip(it, kind) {
    const cl = it.claude;
    const n = names(it, kind);
    if (!cl) return [it.name, n.where].join(' · ');
    const settled = cl.settled ? 'snoozed' : '';
    return [it.name, n.name, n.where, statusTitle(cl), quietText(cl), settled, multiAcct() ? acct(it.account) : '', 'right-click for options'].filter(Boolean).join(' · ');
  }

  FEAT.railflat = { names, strip, sections, shown, css, icon, dots, age, status, tip };
})();
