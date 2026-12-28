'use strict';
FEAT.mac = (() => {
  const TITLE = 'Connect a Mac';
  const st = { panel: null };

  function open(opener, done, host = '') {
    const input = h('input', { class: 'txt mc-host', name: 'host', value: host, placeholder: 'user@my-mac', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'User and address of the Mac' });
    const go = h('button', { class: 'btn primary', type: 'submit' }, 'Connect');
    const out = h('div', { class: 'mc-out', role: 'status' });
    const x = h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', 'aria-label': 'close', onclick: () => close() }, ico('x', 15));
    const step = (n, title, ...body) => h('li', { class: 'mc-step' }, h('span', { class: 'mc-n' }, String(n)), h('div', { class: 'mc-b' }, h('b', null, title), ...body));
    const layer = h('div', { class: 'modal', onclick: e => { if (e.target === layer) close(); } },
      h('div', { class: 'box pr-panel mc-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': TITLE },
        h('div', { class: 'sh' }, h('h3', null, TITLE), h('span', { class: 'sp' }), x),
        h('p', { class: 'mc-lead' }, 'Every chat can then build, test and sign on it. Your files, git and the chats stay here.'),
        h('ol', { class: 'mc-steps' },
          step(1, 'On the Mac, turn on Remote Login', h('span', { class: 'mc-hint' }, 'System Settings → General → Sharing → Remote Login'),
            h('span', { class: 'mc-hint' }, 'A sleeping Mac does not answer. To use it while you are away, plug it in, leave the lid open and turn on Battery → Options → Prevent automatic sleeping on power adapter when the display is off. The screen still locks.')),
          step(2, 'Type its user and address', h('span', { class: 'mc-hint' }, 'The user name on the Mac, then @, then its Tailscale or network name'),
            h('form', { class: 'mc-form', onsubmit: e => { e.preventDefault(); connect(); } }, input, go))),
        out));
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => {
      if (!layer.isConnected) return;
      layer.remove(); document.removeEventListener('keydown', onKey, true);
      opener.focus();
    };

    const command = text => h('div', { class: 'mc-cmd' }, h('code', null, text),
      h('button', { class: 'btn sm', type: 'button', onclick: async () => { const ok = await FEAT.preview.copyText(text); toast(ok ? 'copied' : 'copy failed', ok ? 'ok' : 'err'); } }, 'Copy'));
    const checkRow = c => h('div', { class: 'mc-check' + (c.ok ? ' ok' : '') }, ico(c.ok ? 'check' : 'x', 14), h('b', null, c.label), h('span', null, c.text));
    const view = r => [
      r.error ? h('p', { class: 'mc-err', role: 'alert' }, r.error) : '',
      r.detail ? h('p', { class: 'mc-hint' }, r.detail) : '',
      r.command ? h('p', { class: 'mc-hint' }, 'Open Terminal on the Mac, paste this line and press Enter. Then press Connect again.') : '',
      r.command ? command(r.command) : '',
      r.checks ? h('div', { class: 'mc-checks' }, r.checks.map(checkRow)) : '',
      r.checks ? h('p', { class: r.ok ? 'mc-done' : 'mc-err' }, r.ok ? `${r.name} is connected. New chats know about it; a running chat learns it when its Claude process next starts.` : 'Not connected yet: git is needed on the Mac.') : '',
      r.ok ? h('button', { class: 'btn primary', type: 'button', onclick: () => close() }, 'Done') : '',
    ];

    async function connect() {
      if (go.disabled) return;
      go.disabled = true;
      out.replaceChildren(h('p', { class: 'mc-hint' }, 'Asking the Mac…'));
      try {
        const r = await api('mac/connect', { host: input.value.trim() });
        out.replaceChildren(...view(r));
        if (r.ok) done().catch(e => toast(e.message, 'err'));
      } catch (e) { out.replaceChildren(h('p', { class: 'mc-err', role: 'alert' }, e.message)); }
      go.disabled = false;
    }

    document.body.append(layer);
    st.panel = layer;
    document.addEventListener('keydown', onKey, true);
    if (host) connect(); else input.focus();
  }

  function rows(row) {
    const head = h('div', { class: 'mc-rows' });

    async function paint() {
      const { available, host } = await api('mac');
      if (!available) return head.replaceChildren();
      const off = async () => {
        if (!confirm(`Disconnect ${host}? Chats can no longer use it. The copies on the Mac stay there.`)) return;
        await api('mac/disconnect', {});
        await paint();
      };
      head.replaceChildren(host
        ? row('Mac', `${host} · every chat can build, test and sign on it`, h('span', { class: 'mc-btns' },
          h('button', { class: 'btn sm', onclick: e => open(e.currentTarget, paint, host) }, 'Test'),
          h('button', { class: 'btn sm', onclick: () => off().catch(e => toast(e.message, 'err')) }, 'Disconnect')))
        : row(TITLE, 'chats on this machine build, test and sign on it', h('button', { class: 'btn sm primary', onclick: e => open(e.currentTarget, paint) }, 'Connect')));
    }
    paint().catch(e => toast(e.message, 'err'));
    return [head];
  }

  async function offer(el) {
    const s = await api('mac').catch(() => null);
    el.replaceChildren(...(s && s.available && !s.host ? [h('div', { class: 'pr-offer' }, ico('laptop', 20),
      h('div', { class: 'pr-offer-t' }, h('b', null, 'Use your Mac from this machine'), h('span', null, 'Chats build, test and sign iOS and macOS apps on it. Two steps.')),
      h('button', { class: 'btn sm primary', onclick: e => open(e.currentTarget, () => offer(el)) }, TITLE))] : []));
  }

  return { rows, offer, panelOpen: () => !!st.panel?.isConnected };
})();
