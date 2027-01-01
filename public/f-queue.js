'use strict';
FEAT.queue = (() => {
  const KEY = 'bd.chat.followUp', SHOW = 3, UNDO_MS = 8000;
  const more = new Set(), dropping = new Set(), renamed = new Map();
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

  const lineOf = async session => (await api('state')).claude.schedule.filter(j => j.session === session && (j.state === 'waiting' || j.state === 'running'));
  const idNow = id => renamed.has(id) ? idNow(renamed.get(id)) : id;

  function undoToast(undo) {
    const el = h('div', { class: 'toast ok' }, 'removed from the queue', h('button', { class: 'qundo', onclick: () => { el.remove(); undo(); } }, 'Undo'));
    $('#toasts').append(el);
    setTimeout(() => el.remove(), UNDO_MS);
  }

  async function restore(j, behind, refresh) {
    let id;
    try { id = (await api('schedule', { session: j.session, prompts: j.prompts.slice(j.idx || 0), msgId: 'undo-' + j.id })).job.id; }
    catch (e) { toast('Not back in the queue: ' + e.message, 'err'); return undoToast(() => restore(j, behind, refresh)); }
    renamed.set(j.id, id);
    try {
      const line = await lineOf(j.session), ids = behind.map(idNow);
      const me = line.findIndex(x => x.id === id), first = line.findIndex(x => ids.includes(x.id));
      for (let n = first < 0 ? 0 : me - first; n > 0; n--) await api('schedule-move', { id, dir: 'up' });
      toast(me < 0 ? 'put back and already sent' : 'back in the queue');
    } catch (e) { toast('Back in the queue, but not in its old place: ' + e.message, 'err'); }
    refresh();
  }

  async function cancel(job, refresh) {
    if (dropping.has(job.id)) return;
    dropping.add(job.id);
    try {
      const line = await lineOf(job.session), at = line.findIndex(x => x.id === job.id), j = line[at];
      if (!j) return toast('it is no longer in the queue, it may have been sent', 'err');
      await api('schedule-remove', { id: j.id });
      if (j.key || j.own || j.auto) toast('removed from the queue');
      else undoToast(() => restore(j, line.slice(at + 1).map(x => x.id), refresh));
    } catch (e) { toast('Not removed: ' + e.message, 'err'); }
    finally { dropping.delete(job.id); refresh(); }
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
        h('button', { class: 'btn sm ghost danger', title: 'remove from the queue', onclick: () => cancel(j, refresh) }, ico('x', 13), h('span', { class: 'ql' }, 'Cancel'))));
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
