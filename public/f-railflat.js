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
    const title = strip(project, isNewChat(it.name) ? chatTitle(cl) : (cl?.label || withoutLeadingPaths(cl?.title) || ''));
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

  const css = (it, kind, active) => `k-${kind}${it.claude ? ' st-' + stCss(it.claude) : ''}${needsYou(it.claude) ? ' need' : ''}${it.claude?.settled ? ' settled' : ''}${active ? ' on' : ''}`;

  const phase = name => [...name].reduce((x, c) => (x * 31 + c.charCodeAt(0)) >>> 0, 0) * 41 % 110 / 100;

  const icon = (it, kind) => h('span', { class: 'rav' }, kind === 'other' ? ico('terminal', 15) : avatar(it.pid, 'sm'), h('i', { class: 'rdot', style: `animation-delay:-${phase(it.name)}s` }));

  function status(it) {
    const cl = it.claude;
    const key = statusKey(cl);
    if (key === 'unknown') return null;
    const age = cl.since ? ago(cl.since).replace(/\.\d+/, '') : '';
    if (key === 'idle') return age ? h('span', { class: 'rage' }, age) : null;
    return h('span', { class: 'rst' }, key === 'working' ? `${statusWord(cl, true)} ${age}`.trim() : statusWord(cl, true));
  }

  function tip(it, kind) {
    const cl = it.claude;
    const n = names(it, kind);
    if (!cl) return [it.name, n.where].join(' · ');
    const settled = cl.settled ? (cl.settled.until ? 'snoozed' : 'settled') : '';
    return [it.name, n.name, n.where, statusTitle(cl), quietText(cl), settled, multiAcct() ? acct(it.account) : '', 'right-click for options'].filter(Boolean).join(' · ');
  }

  FEAT.railflat = { names, strip, sections, shown, css, icon, status, tip };
})();
