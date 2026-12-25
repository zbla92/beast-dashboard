'use strict';
// Settings → Power → Shut down (settings.shutdownButton, off by default): power the machine off. Unlike Sleep nothing
// brings it back over the network — someone presses its power key — so this asks first and says what stops with it.
// The server powers off a few seconds after its answer (lib/poweroff.js). If the machine is still on well after that,
// the state carries the reason (S.host.powerOff.error), the row shows it, and the phone gets a push.
FEAT.power = (() => {
  const hostName = () => S.settings.serverName || S.host.hostname || 'the server';
  const hm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  function modal() {
    const m = $('#modal'); m.classList.remove('hidden');
    const close = () => { m.classList.add('hidden'); document.removeEventListener('keydown', esc, true); };
    const esc = e => {
      if (!box.isConnected || m.classList.contains('hidden')) { document.removeEventListener('keydown', esc, true); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    };
    document.addEventListener('keydown', esc, true);
    const host = hostName();
    const cl = S.runtime.sessions.filter(s => s.claude);
    const busy = cl.filter(s => isBusy(s.claude));
    const dev = S.runtime.sessions.filter(s => s.managed).length;
    const btn = h('button', { class: 'btn danger', onclick: async () => {
      btn.disabled = true; btn.textContent = 'Shutting down…';
      try {
        const r = await api('poweroff', { confirm: true }); const wait = r.delay || 4;
        toast(`${host} shuts down in ${wait} s`, 'ok'); close();
        // still connected long after that: the server has written down why it is still on
        setTimeout(() => { const p = S.host.powerOff; if (p?.error && p.at === r.at) toast(`${host} did not shut down: ${p.error}`, 'err'); }, (wait + 30) * 1000);
      } catch (e) { btn.disabled = false; btn.replaceChildren(...gl('⏻ Shut down now')); toast('Shut down failed: ' + e.message, 'err'); }
    } }, gl('⏻ Shut down now'));
    const box = h('div', { class: 'box', style: 'width:min(460px,92vw)' },
      h('h3', null, gl(`⏻ Shut ${host} down?`)),
      h('p', { style: 'margin:0 0 10px' }, 'It stays off until someone presses its power key — nothing on the network can switch it back on.'),
      h('p', { class: 'dim', style: 'margin:0 0 10px;font-size:13px' }, 'Until then the dashboard, terminals and Tailscale are unreachable.'),
      busy.length ? h('p', { style: 'margin:0 0 10px;color:var(--amber)' }, gl(`⚠ ${busy.length} Claude agent${busy.length === 1 ? '' : 's'} ${busy.length === 1 ? 'is' : 'are'} still working (${busy.map(s => s.claude.label || s.name).slice(0, 3).join(', ')}) — ${busy.length === 1 ? 'it stops' : 'they stop'} mid-turn.`)) : null,
      cl.length ? h('p', { class: 'dim', style: 'margin:0 0 10px;font-size:13px' }, `${cl.length} Claude session${cl.length === 1 ? '' : 's'} and every terminal end. ` + (S.settings.autoRestore ? 'They come back when the dashboard starts again.' : 'Settings → Sessions → Bring chats back after a reboot would bring the Claude sessions back on the next start.')) : null,
      dev ? h('p', { class: 'dim', style: 'margin:0 0 10px;font-size:13px' }, `${dev} dev server${dev === 1 ? '' : 's'} running here will stop.`) : null,
      h('div', { class: 'foot' }, h('button', { class: 'btn ghost', onclick: close }, 'Cancel'), btn));
    m.replaceChildren(box);
    m.onclick = e => { if (e.target === m) close(); };
  }

  return {
    // a row for the Power section of Settings (row = settingsModal's row helper)
    powerRows(row) {
      if (!S.settings.shutdownButton) return null;
      const p = S.host.powerOff;
      return row('Shut down', p?.error ? `the try at ${hm(p.at)} did not shut it down: ${p.error}` : 'power the server off now — it stays off until someone presses its power key',
        h('button', { class: 'btn sm danger', onclick: modal }, gl('⏻ Shut down…')));
    },
    // both are in the row under the Ctrl+K list; typing finds them in the list too
    paletteFoot: () => [S.settings?.sleepButton && { label: '☾ Sleep…', run: sleepModal }, S.settings?.shutdownButton && { label: '⏻ Shut down…', danger: true, run: modal }],
    paletteItems: () => (PAL.q.trim() ? [
      S.settings?.sleepButton && { kind: 'action', label: 'Sleep', sub: `suspend ${hostName()}, asks first`, icon: '☾', hay: 'sleep suspend', run: sleepModal, rank: 37 },
      S.settings?.shutdownButton && { kind: 'action', label: 'Shut down', sub: `power ${hostName()} off, asks first`, icon: 'power', hay: 'shut down shutdown power off poweroff turn off', run: modal, rank: 37 },
    ] : []),
    modal,
  };
})();
