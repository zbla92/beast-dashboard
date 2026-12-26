'use strict';
FEAT.queue = (() => {
  const KEY = 'bd.chat.followUp', SHOW = 3;
  const more = new Set();
  const hm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const followUp = () => { try { return localStorage.getItem(KEY) === 'queue' ? 'queue' : 'steer'; } catch { return 'steer'; } };
  const setFollowUp = v => { try { localStorage.setItem(KEY, v === 'queue' ? 'queue' : 'steer'); } catch {} };

  function waitingRow(m, agent) {
    const when = agent === 'Codex' ? 'when the turn ends' : 'as soon as it can';
    return h('div', { class: 'qrow waiting', title: `Already in ${agent}'s input: ${agent} reads it ${when} — it can't be cancelled any more` },
      h('div', { class: 'qtext' }, m.text), h('div', { class: 'qmeta' }, `Waiting for ${agent}`, h('span', { class: 'qtime' }, ' · ' + hm(m.at))));
  }

  const movable = j => j.state === 'waiting' && !j.idx && !!j.whenFree && !j.resume && !['/clear', '/compact'].includes(j.prompts[0]);
  let moving = false;

  function moveButtons(j, line, refresh) {
    const i = line.findIndex(x => x.id === j.id);
    const button = (dir, label, icon, other) => h('button', { class: 'btn sm ghost qmove', title: label, 'aria-label': label, disabled: !other || !movable(other), onclick: ev => {
      if (moving) return;
      moving = true;
      const live = [...ev.currentTarget.closest('.qstack').querySelectorAll('.qmove:not(:disabled)')];
      live.forEach(b => { b.disabled = true; });
      api('schedule-move', { id: j.id, dir }).catch(e => { if (e.status !== 409) toast(e.message, 'err'); }).finally(() => { moving = false; live.forEach(b => { b.disabled = false; }); refresh(); });
    } }, ico(icon, 13));
    return [button('up', 'Move up', 'chevronUp', line[i - 1]), button('down', 'Move down', 'chevronDown', line[i + 1])];
  }

  function queuedRow(j, C, refresh, line, agent) {
    const compact = j.prompts[0] === '/compact' && j.prompts.length > 1;
    const text = j.prompts.slice(Math.max(j.idx || 0, compact ? 1 : 0)).join('\n\n');
    const drop = () => api('schedule-remove', { id: j.id });
    return h('div', { class: 'qrow queued', title: compact ? 'queued: the chat is compacted first, then this goes out by itself' : 'queued: goes out by itself when this turn is over' },
      h('div', { class: 'qtext' }, text), h('div', { class: 'qmeta' }, compact ? 'After compact' : 'Queued' + (j.prompts.length > 1 ? ` · ${j.prompts.length} messages` : '')),
      h('div', { class: 'qacts' },
        line && movable(j) ? moveButtons(j, line, refresh) : null,
        h('button', { class: 'btn sm ghost', title: agent === 'Codex' ? 'send it now — Codex reads it when the turn ends' : 'send it now — into the running turn', onclick: () => api('schedule-now', { id: j.id }).then(() => { toast('sent'); setTimeout(refresh, 800); }).catch(e => toast(e.message, 'err')) }, ico('send', 13), h('span', { class: 'ql' }, 'Send now')),
        j.key && j.key.startsWith('notify:') ? null : h('button', { class: 'btn sm ghost', title: 'take it out of the queue and back into the box', onclick: ev => { const box = ev.currentTarget.closest('[data-chat]'); drop().then(() => { const c = (box && box.querySelector('.cbox2') || {})._c || C, cur = c.ta.value.trim(); c.ta.value = cur ? cur + '\n\n' + text : text; c.grow(); c.ta.focus(); }).catch(e => toast(e.message, 'err')); } }, ico('pencil', 13), h('span', { class: 'ql' }, 'Edit')),
        h('button', { class: 'btn sm ghost danger', title: 'remove from the queue', onclick: () => drop().then(() => toast('removed from the queue')).catch(e => toast(e.message, 'err')) }, ico('x', 13), h('span', { class: 'ql' }, 'Cancel'))));
  }

  function stack(name, o) {
    const agent = isCodexChat(claudeOf(name)) ? 'Codex' : 'Claude';
    const line = o.jobs.length > 1 ? (o.all || o.jobs).filter(j => j.state === 'waiting' || j.state === 'running') : null;
    const rows = [...o.waiting.map(m => waitingRow(m, agent)), ...o.jobs.map(j => queuedRow(j, o.C, o.refresh, line, agent))];
    if (!rows.length) { more.delete(name); return null; }
    const extra = rows.length - SHOW;
    rows.slice(SHOW).forEach(r => r.classList.add('qextra'));
    const el = h('div', { class: 'qstack' + (more.has(name) ? ' open' : '') });
    const label = () => el.classList.contains('open') ? 'Show less' : `${extra} more`;
    const toggle = extra > 0 ? h('button', { class: 'qmore', onclick: ev => { const on = el.classList.toggle('open'); if (on) more.add(name); else more.delete(name); ev.currentTarget.textContent = label(); } }) : null;
    el.append(h('div', { class: 'qlist' }, rows, toggle));
    if (toggle) toggle.textContent = label();
    return el;
  }

  return { followUp, setFollowUp, stack };
})();
