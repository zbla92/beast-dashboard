'use strict';
(() => {
  const ICON = { dirty: 'pencil', ahead: 'arrowUp', clean: 'check' };

  function gitItem(roots, short) {
    if (!roots.length) return null;
    const dirty = roots.reduce((n, r) => n + (r.changed || 0), 0);
    if (dirty) return { kind: 'dirty', text: short ? `${dirty} uncommitted` : plural(dirty, 'uncommitted file') };
    const ahead = roots.reduce((n, r) => n + (r.unpushed || 0), 0);
    if (ahead) return { kind: 'ahead', text: short ? `${ahead} not pushed` : `${plural(ahead, 'commit')} not pushed` };
    return roots.every(r => r.remote && r.unpushed === 0) ? { kind: 'clean', text: 'All pushed' } : null;
  }

  function taskItem(p) {
    if (!p || p.finished || p.complete) return null;
    if (p.now?.status === 'doing') return { lead: '', id: p.now.id, title: p.now.title };
    return p.next ? { lead: 'Next: ', id: p.next.id, title: p.next.title } : null;
  }

  function stateItem(cl, name) {
    const rested = cl.state === 'needs-you' && seenFinished(cl);
    const key = pillKey(cl, name) || (rested ? (cl.interrupted ? 'stopped' : 'done') : null);
    if (!key) return null;
    const [css, , word] = PILLS[key];
    const at = key === 'done' ? cl.doneAt || cl.since : cl.since;
    return { css, word, age: at && Date.now() - at >= 60000 ? ago(at) : '' };
  }

  function model(name, cl) {
    const state = stateItem(cl, name);
    return {
      state,
      other: !state && displayState(cl) !== 'idle' ? displayState(cl) : null,
      task: IS_PHONE ? null : taskItem(FEAT.plan2?.planOf(name)),
      git: gitItem((S.wip?.roots || []).filter(r => r.live.includes(name)), IS_PHONE),
    };
  }

  function titleLine(name, cl) {
    const { state, other, task, git } = model(name, cl);
    if (!state && !other && !task && !git) return null;
    return h('span', { class: 'tline' },
      state ? h('span', { class: 'st s-' + state.css, title: stateLabel(cl) }, IS_PHONE && git ? state.word : `${state.word} ${state.age}`.trim()) : other ? stateBadge(cl, IS_PHONE, name) : null,
      task ? h('span', { class: 'task', title: `${task.lead}${task.id} ${task.title}` }, task.lead, h('b', null, task.id), ' ' + task.title) : null,
      git ? h('span', { class: 'git ' + git.kind }, IS_PHONE ? null : ico(ICON[git.kind], 13), git.text) : null);
  }

  const termBarKey = name => { const cl = name && claudeOf(name); return cl ? model(name, cl) : null; };

  FEAT.status = { titleLine, termBarKey, model, gitItem, taskItem };
})();
