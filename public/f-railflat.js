'use strict';
(() => {
  const LEAD = /^[\s:–—·|]/;
  const SEP = /^[\s:\-–—·|]+/;
  const WORD = { perm: 'Allow', input: 'Answer', done: 'Done', failed: 'Error', limit: 'Limit', stopped: 'Stopped' };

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

  const css = (it, kind, active) => `k-${kind}${it.claude ? ' st-' + stCss(displayState(it.claude)) : ''}${needsYou(it.claude) ? ' need' : ''}${it.claude?.settled ? ' settled' : ''}${active ? ' on' : ''}`;

  const icon = (it, kind) => h('span', { class: 'rav' }, kind === 'other' ? ico('terminal', 15) : avatar(it.pid, 'sm'), h('i', { class: 'rdot' }));

  function status(it) {
    const cl = it.claude;
    const word = WORD[pillKey(cl, it.name)];
    if (word) return h('span', { class: 'rst' }, word);
    if (cl?.state === 'ended') return h('span', { class: 'rst' }, 'Exited');
    const age = cl?.since ? ago(cl.since).replace(/\.\d+/, '') : '';
    if (cl?.state === 'working') return h('span', { class: 'rst' }, `Working ${age}`.trim());
    return age && displayState(cl) !== 'unknown' ? h('span', { class: 'rage' }, age) : null;
  }

  function tip(it, kind) {
    const cl = it.claude;
    const n = names(it, kind);
    if (!cl) return [it.name, n.where].join(' · ');
    const settled = cl.settled ? (cl.settled.until ? 'snoozed' : 'settled') : '';
    return [it.name, n.name, n.where, stateLabel(cl), settled, multiAcct() ? acct(it.account) : '', 'right-click for options'].filter(Boolean).join(' · ');
  }

  FEAT.railflat = { names, strip, sections, css, icon, status, tip };
})();
