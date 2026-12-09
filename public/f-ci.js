'use strict';
FEAT.ci = (() => {
  const pills = new Map();
  const LABEL = { running: 'CI running', passed: 'CI passed', failed: 'CI failed' };

  function paint(el, r) {
    el.className = 'cipill ' + r.state;
    const what = r.state === 'failed' ? [r.job, r.workflow].filter(Boolean)[0] : r.sha;
    const text = h('span', { class: 'cipt' }, LABEL[r.state], what ? ' · ' + what : '');
    const send = r.state === 'failed' && r.session ? (r.sent
      ? h('span', { class: 'dim' }, 'sent to the session')
      : h('button', { class: 'btn sm', type: 'button', onclick: e => { e.currentTarget.disabled = true; api(`ci/${r.id}/send`, {}).catch(err => { toast(err.message, 'err'); e.currentTarget.disabled = false; }); } }, 'Send to session')) : null;
    el.replaceChildren(h('span', { class: 'cidot' }), r.url && r.url.startsWith('https://') ? h('a', { class: 'cilink', href: r.url, target: '_blank', rel: 'noopener' }, text) : text, send);
  }

  return {
    convTail(name) {
      const mine = (S.ci || []).filter(r => r.session === name);
      for (const id of pills.keys()) if (!mine.some(r => r.id === id)) pills.delete(id);
      const r = mine[0];
      if (!r) return null;
      if (!pills.has(r.id)) pills.set(r.id, h('div', { 'data-id': r.id }));
      const el = pills.get(r.id);
      paint(el, r);
      return el;
    },
  };
})();
