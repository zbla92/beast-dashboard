'use strict';
(() => {
  const HUES = [210, 25, 150, 275, 45, 190, 330, 95, 240, 10, 170, 300];
  const hash = s => { let x = 0; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
  const mono = s => { const w = String(s).split(/[^A-Za-z0-9]+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).replace(/^./, c => c.toUpperCase()); };
  const orgTile = (name, size = 'sm') => h('span', { class: 'av ns-org ' + size, style: `--org:hsl(${HUES[hash(name) % HUES.length]} 22% 62%)`, title: name }, h('span', { class: 'g' }, mono(name)));
  const rootTile = (size = 'sm') => h('span', { class: 'av ns-root ' + size, title: 'no project' }, ico('folder', size === 'sm' ? 13 : 18));
  const devRoot = () => S.host.devRoot || '';
  const tilde = p => String(p || '').replace(/^\/home\/[^/]+\//, '~/');
  const ROOT = () => ({ kind: 'root', cwd: devRoot(), name: tilde(devRoot()) || '~/dev' });
  const fromProject = p => ({ kind: 'project', id: p.id, org: p.org || undefined, cwd: p.path, name: p.name || p.dirName });
  const fromOrg = o => ({ kind: 'org', org: o, cwd: devRoot() + '/' + o, name: o });
  const tileOf = (c, size = 'sm') => c.kind === 'project' ? avatar(c.id, size) : c.kind === 'org' ? orgTile(c.group ? c.group.split('/').pop() : c.org, size) : rootTile(size);
  const subOf = c => c.kind === 'project' ? [c.org, tilde(c.cwd)].filter(Boolean).join(' · ') : c.kind === 'org' ? 'folder · ' + tilde(c.cwd) : 'no project · ' + tilde(c.cwd);
  const targetOf = c => c.kind === 'project' ? { kind: 'project', id: c.id } : c.kind === 'org' ? { kind: 'org', org: c.org, ...(c.group ? { group: c.group } : {}) } : { kind: 'root' };
  const rows = (search, row) => {
    const q = search.trim().toLowerCase(), projects = S.projects.filter(p => !p.hidden);
    const projs = projects.filter(p => !q || [p.name, p.dirName, p.org, p.group].join(' ').toLowerCase().includes(q)).slice(0, q ? 40 : 200);
    const orgs = [...new Set(projects.map(p => p.org).filter(Boolean))].filter(o => !q || o.toLowerCase().includes(q));
    return [...(projs.length ? [h('div', { class: 'tsec' }, 'Projects'), ...projs.map(p => row(fromProject(p)))] : []),
      ...(orgs.length ? [h('div', { class: 'tsec' }, 'Org folders'), ...orgs.map(o => row(fromOrg(o)))] : []),
      h('div', { class: 'tsec' }, 'No project'), row(ROOT())];
  };

  const hereOf = name => {
    const sess = S.runtime.sessions.find(x => x.name === name); if (!sess || !sess.claude) return null;
    const cwd = sess.claude.cwd || sess.cwd || ''; const p = sess.project && byId()[sess.project];
    if (p && (!cwd || p.path === cwd)) return fromProject(p);
    const org = cwd.startsWith(devRoot() + '/') && cwd.slice(devRoot().length + 1);
    if (org && !org.includes('/') && S.projects.some(x => x.org === org)) return fromOrg(org);
    if (p) return fromProject(p);
    return ROOT();
  };

  function move(name) {
    const m = $('#modal'); m.classList.remove('hidden');
    const sess = S.runtime.sessions.find(x => x.name === name); const here = (sess && sess.claude && sess.claude.cwd) || '';
    let busy = false;
    const close = () => { m.classList.add('hidden'); document.removeEventListener('keydown', onEsc, true); };
    const onEsc = e => { if (!box.isConnected) { document.removeEventListener('keydown', onEsc, true); return; } if (e.key !== 'Escape' || m.classList.contains('hidden')) return; e.preventDefault(); e.stopPropagation(); close(); };
    document.addEventListener('keydown', onEsc, true);
    const q = h('input', { class: 'txt', placeholder: 'Search projects and folders…', autocomplete: 'off' });
    const list = h('div', { class: 'ntlist ns-picklist ns-movelist' });
    const status = h('div', { class: 'ns-status hidden' });
    const go = async c => {
      if (busy || c.cwd === here) return; busy = true; list.classList.add('busy');
      status.classList.remove('hidden'); status.classList.add('wait'); status.textContent = `Moving to ${c.name}…`;
      try { await api('chat-move', { session: name, target: targetOf(c) }); close(); }
      catch (e) { status.classList.remove('wait'); status.textContent = 'Could not move: ' + e.message; busy = false; list.classList.remove('busy'); }
    };
    const row = c => h('div', { class: 'ntrow ns-prow' + (c.cwd === here ? ' on' : ''), title: c.cwd === here ? 'the chat is here now' : '', onclick: () => go(c) }, tileOf(c), h('div', { class: 'ntn' }, h('div', { class: 'ntt' }, c.name), h('div', { class: 'nts' }, subOf(c))), c.cwd === here ? h('span', { class: 'dim ns-why' }, 'here now') : null);
    const render = () => list.replaceChildren(...rows(q.value, row));
    q.oninput = render;
    q.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const r = list.querySelector('.ntrow:not(.on)'); if (r) r.click(); } };
    const box = h('div', { class: 'box ntbox nsbox' },
      h('div', { class: 'sh' }, h('h3', null, 'Move chat'), h('span', { class: 'sp' }), h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', onclick: close }, ico('x', 15))),
      h('div', { class: 'dim ns-movehint' }, `${sess ? sessTitle(sess) : name} keeps its conversation; Claude continues in the folder you pick.`),
      q, list, status);
    m.replaceChildren(box); m.onclick = e => { if (e.target === m) close(); };
    render(); if (!IS_PHONE) setTimeout(() => q.focus(), 0);
  }

  FEAT.session = { move, folders: { ROOT, fromProject, fromOrg, hereOf, tileOf, subOf, targetOf, tilde } };
})();
