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

  function stateItem(cl) {
    const rested = cl.state === 'needs-you' && seenFinished(cl);
    const key = rested ? (cl.interrupted ? 'stopped' : 'done') : statusKey(cl);
    if (!PILLS[key]) return null;
    const at = key === 'done' ? cl.doneAt || cl.since : cl.since;
    return { css: PILLS[key][0], word: STATUS_WORDS[key](cl.status)[0], age: at && Date.now() - at >= 60000 ? ago(at) : '', quiet: quietText(cl) };
  }

  function model(name, cl) {
    const state = stateItem(cl);
    return {
      state,
      other: !state && statusKey(cl) !== 'idle' ? statusKey(cl) : null,
      task: IS_PHONE ? null : taskItem(FEAT.plan2?.planOf(name)),
      git: gitItem((S.wip?.roots || []).filter(r => r.live.includes(name)), IS_PHONE),
    };
  }

  const shown = new Map();

  function titleLine(name, cl) {
    const { state, other, task, git } = model(name, cl);
    const was = shown.get(name); shown.set(name, statusKey(cl));
    if (!state && !other && !task && !git) return null;
    const pill = state && h('span', { class: 'st s-' + state.css, title: [statusTitle(cl), state.quiet].filter(Boolean).join(' · ') }, [IS_PHONE && (git || state.quiet) ? state.word : `${state.word} ${state.age}`.trim(), state.quiet].filter(Boolean).join(' · '));
    if (pill && was && was !== statusKey(cl)) fadeIn(pill);
    return h('span', { class: 'tline' },
      pill || (other ? stateBadge(cl, IS_PHONE) : null),
      task ? h('span', { class: 'task', title: `${task.lead}${task.id} ${task.title}` }, task.lead, h('b', null, task.id), ' ' + task.title) : null,
      git ? h('span', { class: 'git ' + git.kind }, IS_PHONE ? null : ico(ICON[git.kind], 13), git.text) : null);
  }

  const termBarKey = name => { const cl = name && claudeOf(name); return cl ? model(name, cl) : null; };

  FEAT.status = { titleLine, termBarKey, model, gitItem, taskItem };
})();
