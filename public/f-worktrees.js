'use strict';
// F2: git worktrees. Palette entry + a dialog per project.
// Local git only: nothing here fetches, pulls or pushes.
FEAT.worktrees = (() => {
  let sum = {};            // { [projectId]: { count, dirty, stale } } from /api/worktrees
  let busy = false;

  async function load() {
    if (busy) return; busy = true;
    try {
      const d = await api('worktrees');
      sum = d;
    } catch { /* offline / server restarting: keep what we have */ }
    finally { busy = false; }
  }
  load();
  setInterval(() => { if (!document.hidden) load(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

  // POST that keeps the structured error (api() would drop `conflicts`)
  async function post(path, body) {
    const r = await fetch('/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(e => { throw cutOff(e); });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = Object.assign(new Error(j.error || r.statusText), { status: r.status, said: !!j.error }); e.conflicts = j.conflicts; throw cutOff(e); }
    return j;
  }

  const isDirty = w => (w.dirty || 0) + (w.untracked || 0) > 0;
  const isStale = w => w.prunable || (!w.sessions.length && !isDirty(w) && !w.active && !w.agentBusy && w.merged);
  const ACTIVE_MIN = 30, TAB_TTL = 15000;
  const cache = {};        // projectId -> { d, at, p: in-flight promise }
  const uiState = new Map();   // projectId|path -> { diff: {html}|null, panel: {force, delB}|null }  survives re-renders
  const stOf = (pid, path) => { const k = pid + '|' + path; let v = uiState.get(k); if (!v) uiState.set(k, v = { diff: null, panel: null }); return v; }

  function open(p) {
    const m = $('#modal'); m.classList.remove('hidden');
    const body = h('div', { class: 'sbody' });
    tab(body, p);
    m.replaceChildren(h('div', { class: 'box' },
      h('div', { class: 'sh' }, h('h3', null, `Worktrees: ${p.name}`), h('span', { class: 'sp' }), h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', onclick: () => m.classList.add('hidden') }, ico('x', 15))),
      body));
    m.onclick = e => { if (e.target === m) m.classList.add('hidden'); };
  }

  function paletteItems() {
    return S.projects.filter(p => sum[p.id]?.count).map(p => ({
      kind: 'action', label: `Worktrees: ${p.name}`, sub: plural(sum[p.id].count, 'extra worktree') + (sum[p.id].dirty ? ` · ${sum[p.id].dirty} dirty` : ''),
      icon: '⎇', hay: `worktrees worktree branches ${p.name}`, run: () => open(p), rank: 35,
    }));
  }

  // ---------- the tab ----------
  function tab(el, p) {
    const root = h('div', { class: 'wtx' }, h('div', { class: 'dim' }, 'loading…'));
    el.append(root);
    const c = cache[p.id];
    const refresh = async () => {
      const cur = cache[p.id] || (cache[p.id] = { d: null, at: 0, p: null });
      if (!cur.p) {
        cur.p = (async () => {
          try { cur.d = await api(`worktrees/${p.id}`); cur.at = Date.now(); cur.err = null; } catch (e) { cur.err = e.message; }
          finally { cur.p = null; }
        })();
        load();   // keep the chip + counts in step
      }
      await cur.p;
      if (!root.isConnected) return;
      if (cur.d) paint(root, p, cur.d, refresh); else if (cur.err) root.replaceChildren(h('div', { class: 'dim' }, cur.err));
    };
    if (c && c.d) { paint(root, p, c.d, refresh); if (Date.now() - c.at > TAB_TTL) refresh(); }
    else refresh();
  }

  function paint(root, p, d, refresh) {
    const sig = JSON.stringify(d); if (root._sig === sig && root.childNodes.length > 1) return; root._sig = sig;
    const ws = d.worktrees || [];
    const prunable = ws.filter(w => w.prunable).length;
    const head = h('div', { class: 'wtx-head' },
      h('span', { class: 'wtx-base', title: 'worktrees are compared with this branch' }, 'base ', h('b', null, d.base || '?')),
      d.main ? h('span', { class: 'wtx-pill' + (d.main.dirty ? ' warn' : ' mute'), title: d.main.path }, `main checkout: ${d.main.branch || 'detached'}${d.main.dirty ? ` · ${d.main.dirty} uncommitted` : ''}`) : null,
      h('span', { class: 'wtx-sp' }),
      h('button', { class: 'btn sm', title: prunable ? `${plural(prunable, 'worktree')} whose folder is gone` : 'drop records of worktrees whose folder is gone', onclick: async () => {
        try { const r = await post('worktree-prune', { id: p.id }); toast('Prune\n' + (r.out || 'done').split('\n').slice(-3).join('\n'), 'ok'); } catch (e) { toast('Prune failed: ' + e.message, 'err'); }
        refresh();
      } }, 'Prune', prunable ? h('span', { class: 'wtx-n' }, prunable) : null),
      h('button', { class: 'btn sm', onclick: () => refresh() }, gl('↻ refresh')));
    root.replaceChildren(head, ...(ws.length ? ws.map(w => wcard(p, d, w, refresh)) : [h('div', { class: 'chclean' }, 'No extra worktrees in this repo.')]));
  }

  function wcard(p, d, w, refresh) {
    const stale = isStale(w);
    const st = stOf(p.id, w.path);
    const diffBox = h('div', { class: 'cvd-box wtx-diff hidden', 'data-root': w.path });
    const panel = h('div', { class: 'wtx-panel hidden' });
    const run = async (label, fn) => {
      try { const r = await fn(); if (r?.out) toast(label + '\n' + r.out.split('\n').slice(-3).join('\n'), 'ok'); }
      catch (e) { toast(label + ' failed: ' + e.message + (e.conflicts?.length ? '\n' + e.conflicts.slice(0, 6).join('\n') : ''), 'err'); }
      uiState.delete(p.id + '|' + w.path);
      if (cache[p.id]) cache[p.id].at = 0;
      refresh();
    };

    const sess = w.sessions.map(n => h('button', { class: 'lchip cl wtx-sess', title: 'open the terminal ' + n, onclick: () => openTerm(n) }, h('i', { class: 'd' }), w.claude && S.runtime.sessions.find(s => s.name === n)?.claude ? 'Claude' : 'shell', h('span', { class: 'wtx-sn' }, n)));

    const badges = [
      w.detached ? h('span', { class: 'wtx-pill mute' }, 'detached') : null,
      w.active ? h('span', { class: 'wtx-pill info', title: `files changed in the last ${ACTIVE_MIN} minutes: maybe an agent is working here` }, 'active') : null,
      w.locked ? h('span', { class: 'wtx-pill mute' }, gl('🔒 locked')) : null,
      w.prunable ? h('span', { class: 'wtx-pill hot', title: 'the folder no longer exists: use Prune' }, 'folder missing') : null,
      isDirty(w) ? h('span', { class: 'wtx-pill warn', title: `${w.dirty} modified, ${w.untracked} untracked` }, [ico('dot', 9), ` ${w.dirty + w.untracked} uncommitted`]) : null,
      w.merged ? h('span', { class: 'wtx-pill ok', title: 'the branch tip is in ' + d.base }, gl('✓ merged')) : (w.ahead ? h('span', { class: 'wtx-pill info' }, `${w.ahead} to merge`) : null),
      stale && !w.prunable ? h('span', { class: 'wtx-pill mute', title: 'merged, nothing running in it: safe to remove' }, 'stale') : null,
    ];

    const canMerge = !w.prunable && !w.detached && w.branch && w.ahead > 0 && !w.merged;
    const showDiff = (r) => {
      const note = text => h('div', { class: 'cvd-note' }, text);
      const nodes = r.error && !r.text ? [note(r.error)]
        : !r.text ? [note('Nothing to show: no commits beyond ' + (d.base || 'base') + ' and no uncommitted changes.')]
        : [r.error ? note('(' + r.error + ')') : r.truncated ? note('(truncated at 600 KB)') : null, FEAT.code.diff(r.text)].filter(Boolean);
      diffBox.replaceChildren(...nodes); st.diff = { nodes };
    };
    const diffBtn = h('button', { class: 'btn sm' + (st.diff ? ' on' : ''), onclick: async () => {
      if (!diffBox.classList.contains('hidden')) { diffBox.classList.add('hidden'); diffBtn.classList.remove('on'); st.diff = null; return; }
      diffBox.classList.remove('hidden'); diffBtn.classList.add('on'); diffBox.textContent = 'loading…'; st.diff = { nodes: null };
      try { showDiff(await api(`worktree-diff/${p.id}?path=${encodeURIComponent(w.path)}`)); }
      catch (e) { diffBox.textContent = e.message; st.diff = null; }
    } }, 'Diff');
    if (st.diff && st.diff.nodes) { diffBox.classList.remove('hidden'); diffBox.replaceChildren(...st.diff.nodes); }
    else if (st.diff) { st.diff = null; }

    const mergeBtn = h('button', { class: 'btn sm', disabled: !canMerge, title: canMerge ? `git merge ${w.branch} into ${d.base} (main checkout)` : w.merged ? 'already merged' : 'nothing to merge', onclick: async () => {
      if (!await confirmBox({ title: `Merge ${w.branch} into ${d.base}?`, text: `Runs "git merge --no-edit ${w.branch}" in the main checkout. On a conflict it is aborted. Nothing is pushed.`, ok: 'Merge' })) return;
      run(`Merged ${w.branch}`, () => post('worktree-merge', { id: p.id, path: w.path }));
    } }, 'Merge into ' + (d.base || 'base'));

    const openPanel = () => {
      const ps = st.panel || (st.panel = { force: false, delB: !!w.merged });
      const force = h('input', { type: 'checkbox', checked: ps.force });
      const delB = h('input', { type: 'checkbox', checked: ps.delB });
      const dirty = isDirty(w);
      const needForce = dirty || w.active || w.agentBusy;
      const go = h('button', { class: 'btn sm danger', disabled: needForce && !ps.force, onclick: async () => {
        const forced = force.checked, drop = delB.checked;
        const text = [w.path, forced ? 'Uncommitted changes will be DISCARDED.' : null, drop ? `Branch ${w.branch} will be deleted${forced ? ' even if unmerged' : ' if it is merged'}.` : null];
        if (!await confirmBox({ title: `Remove the worktree ${w.name}?`, text, ok: 'Remove', danger: true })) return;
        run(`Removed ${w.name}`, () => post('worktree-remove', { id: p.id, path: w.path, force: forced, deleteBranch: drop && !!w.branch }));
      } }, 'Remove');
      force.addEventListener('change', () => { ps.force = force.checked; go.disabled = needForce && !force.checked; });
      delB.addEventListener('change', () => { ps.delB = delB.checked; });
      panel.replaceChildren(...[
        w.sessions.length ? h('div', { class: 'wtx-warn' }, `A session is running here (${w.sessions.join(', ')}): stop it first, removal is refused.`) : null,
        (w.active || w.agentBusy) ? h('div', { class: 'wtx-warn' }, w.active ? `Files here changed in the last ${ACTIVE_MIN} minutes: maybe an agent is working in it. Tick force to remove it anyway.` : 'A Claude session in this repo is working; this worktree may belong to it. Tick force to remove it anyway.') : null,
        needForce ? h('label', { class: 'wtx-chk' }, force, h('span', null, dirty ? `force: discard ${w.dirty} modified and ${w.untracked} untracked file${w.dirty + w.untracked > 1 ? 's' : ''}` : 'force: remove even though it looks active')) : null,
        w.branch ? h('label', { class: 'wtx-chk' }, delB, h('span', null, w.merged ? `also delete branch ${w.branch} (merged)` : `also delete branch ${w.branch}` + (w.ahead ? ` (${plural(w.ahead, 'commit')} not merged: git keeps it unless forced)` : ''))) : null,
        h('div', { class: 'wtx-row' }, go, h('button', { class: 'btn sm', onclick: () => { st.panel = null; panel.classList.add('hidden'); } }, 'Cancel'))].filter(Boolean));
      panel.classList.remove('hidden');
    };
    const removeBtn = h('button', { class: 'btn sm danger', onclick: () => {
      if (!panel.classList.contains('hidden')) { panel.classList.add('hidden'); st.panel = null; return; }
      openPanel();
    } }, 'Remove');
    if (st.panel) openPanel();

    return h('div', { class: 'wtx-card' + (w.active ? ' active' : '') + (isDirty(w) ? ' dirty' : '') + (stale ? ' stale' : '') },
      h('div', { class: 'wtx-top' },
        h('span', { class: 'wtx-name' }, h('span', { class: 'ico' }, ico('branch', 13)), h('b', null, w.branch || ('HEAD@' + w.head))),
        h('span', { class: 'wtx-ab', title: `vs ${d.base}: ${w.ahead} ahead, ${w.behind} behind` }, w.ahead ? h('span', { class: 'up' }, ico('arrowUp', 11), w.ahead) : null, w.behind ? h('span', { class: 'dn' }, ico('arrowDown', 11), w.behind) : null, !w.ahead && !w.behind ? h('span', { class: 'dim' }, '=') : null),
        h('span', { class: 'wtx-sp' }), ...badges),
      h('div', { class: 'wtx-path mono', title: w.path }, w.path),
      h('div', { class: 'wtx-meta' },
        w.diffstat.files ? h('span', { class: 'wtx-stat', title: `${d.base}...${w.branch}, committed work only` }, `${plural(w.diffstat.files, 'file')} `, h('span', { class: 'chnum add' }, '+' + w.diffstat.ins), ' ', h('span', { class: 'chnum del' }, '−' + w.diffstat.del)) : h('span', { class: 'dim' }, 'no committed changes vs ' + (d.base || 'base')),
        w.last ? h('span', { class: 'wtx-last', title: w.last.subject }, w.last.subject, h('i', null, ' · ' + ago(w.last.ts))) : null),
      sess.length ? h('div', { class: 'wtx-sessions' }, sess) : null,
      h('div', { class: 'wtx-actions' }, diffBtn, mergeBtn, h('span', { class: 'wtx-sp' }), removeBtn),
      panel, diffBox);
  }

  return { paletteItems, open };
})();
