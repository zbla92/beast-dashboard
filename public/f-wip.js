'use strict';
FEAT.wip = (() => {
  const pending = r => r.staged + r.unstaged + r.untracked + r.conflicts;

  function orgAccounts() {
    const P = byId(); const votes = {};
    for (const s of S.runtime.sessions) {
      const cl = s.claude; if (!cl || !cl.account) continue;
      const org = P[s.project]?.org; if (!org) continue;
      const v = votes[org] || (votes[org] = {}); v[cl.account] = (v[cl.account] || 0) + 1;
    }
    return (org, fb = 'personal') => { const v = Object.entries(votes[org] || {}).sort((a, b) => b[1] - a[1]); if (v.length && (v.length === 1 || v[0][1] !== v[1][1])) return v[0][0]; const set = (S.settings?.orgAccounts || {})[org]; return acctIds().includes(set) ? set : fb; };
  }

  function insertDraft(name, text) {
    const block = text.trim() + '\n\n';
    const ta = TERM.open && TERM.active === name ? document.querySelector('.creply') : null;
    if (ta) { ta.value = (ta.value ? ta.value.replace(/\s*$/, '\n\n') : '') + block; ta.dispatchEvent(new Event('input', { bubbles: true })); saveDraft(name, ta.value); return; }
    const cur = loadDraft(name);
    saveDraft(name, (cur ? cur.replace(/\s*$/, '\n\n') : '') + block);
  }

  function total() {
    const rs = (S.wip?.roots || []).filter(r => pending(r) || r.ahead);
    return rs.length ? { repos: rs.length, files: rs.reduce((a, r) => a + pending(r), 0), ahead: rs.reduce((a, r) => a + r.ahead, 0) } : null;
  }

  return { total, insertDraft, orgAccount: org => orgAccounts()(org, null) };
})();
