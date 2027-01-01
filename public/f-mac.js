'use strict';
FEAT.mac = (() => {
  const TITLE = 'Connect a Mac';
  const st = { panel: null };

  function open(opener, done, host = '') {
    const go = h('button', { class: 'btn primary', type: 'button', onclick: () => start() }, ico('sparkle', 14), host ? 'Let an agent fix it' : 'Start the agent');
    const out = h('div', { class: 'mc-out', role: 'status' });
    const x = h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', 'aria-label': 'close', onclick: () => close() }, ico('x', 15));
    const step = (n, title, text) => h('li', { class: 'mc-step' }, h('span', { class: 'mc-n' }, String(n)), h('div', { class: 'mc-b' }, h('b', null, title), h('span', { class: 'mc-hint' }, text)));
    const plan = () => [
      h('p', { class: 'mc-lead' }, 'Every chat can then build, test and sign on it. An agent sets it up in a new chat, you type no address:'),
      h('ol', { class: 'mc-steps' },
        step(1, 'It finds your Mac', 'On Tailscale or on the local network. The Mac has to be awake.'),
        step(2, 'It signs in', 'The first time you get one line to paste in Terminal on the Mac. If Remote Login is off, it tells you where to turn it on.'),
        step(3, 'It checks what is there', 'git, Xcode, a logged-in user for signing, and whether the Mac falls asleep.'),
        step(4, 'It tells you if everything is set up', 'If something is missing, you get the exact thing to do. It installs and changes nothing else without your yes.')),
      h('div', { class: 'mc-go' }, go),
    ];
    const layer = h('div', { class: 'modal', onclick: e => { if (e.target === layer) close(); } },
      h('div', { class: 'box pr-panel mc-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': host ? 'Mac' : TITLE },
        h('div', { class: 'sh' }, h('h3', null, host ? 'Mac' : TITLE), h('span', { class: 'sp' }), x),
        ...(host ? [] : plan()),
        out));
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => {
      if (!layer.isConnected) return;
      layer.remove(); document.removeEventListener('keydown', onKey, true);
      opener.focus();
    };
    const checkRow = c => h('div', { class: 'mc-check' + (c.ok ? ' ok' : '') }, ico(c.ok ? 'check' : 'x', 14), h('b', null, c.label), h('span', null, c.text));
    const fine = r => r.ok && r.checks.every(c => c.ok);
    const view = r => [
      r.error ? h('p', { class: 'mc-err', role: 'alert' }, r.error) : '',
      r.detail ? h('p', { class: 'mc-hint' }, r.detail) : '',
      r.checks ? h('div', { class: 'mc-checks' }, r.checks.map(checkRow)) : '',
      r.checks ? h('p', { class: r.ok ? 'mc-done' : 'mc-err' }, r.ok ? `${r.name} is connected.` : 'git is needed on the Mac.') : '',
      fine(r) ? h('button', { class: 'btn primary', type: 'button', onclick: () => close() }, 'Done') : go,
    ];

    async function start() {
      if (go.disabled) return;
      go.disabled = true;
      try {
        const r = await api('mac/ask', { account: savedAcct() });
        if (!r.sent) { saveDraft(r.name, r.prompt); toast('The chat started, but the message did not arrive. It is in the chat box, press Send.', 'err'); }
        close();
        $('#modal').classList.add('hidden');
        if (FEAT.help?.layerOpen()) FEAT.help.closeLayer(false);
        openTerm(r.name, { chat: true });
      } catch (e) { out.replaceChildren(h('p', { class: 'mc-err', role: 'alert' }, 'Could not start the agent: ' + e.message), ...(host ? [go] : [])); }
      go.disabled = false;
    }

    async function test() {
      out.replaceChildren(h('p', { class: 'mc-hint' }, 'Asking the Mac…'));
      try {
        const r = await api('mac/connect', { host });
        out.replaceChildren(...view(r));
        if (r.ok) done().catch(e => toast(e.message, 'err'));
      } catch (e) { out.replaceChildren(h('p', { class: 'mc-err', role: 'alert' }, e.message), go); }
    }

    document.body.append(layer);
    st.panel = layer;
    document.addEventListener('keydown', onKey, true);
    if (host) test(); else go.focus();
  }

  function rows(row) {
    const head = h('div', { class: 'mc-rows' });

    async function paint() {
      const { available, host } = await api('mac');
      if (!available) return head.replaceChildren();
      const off = async () => {
        if (!await confirmBox({ title: `Disconnect ${host}?`, text: 'Chats can no longer use it. The copies on the Mac stay there.', ok: 'Disconnect', danger: true })) return;
        await api('mac/disconnect', {});
        await paint();
      };
      head.replaceChildren(host
        ? row('Mac', `${host} · every chat can build, test and sign on it`, h('span', { class: 'mc-btns' },
          h('button', { class: 'btn sm', onclick: e => open(e.currentTarget, paint, host) }, 'Test'),
          h('button', { class: 'btn sm', onclick: () => off().catch(e => toast(e.message, 'err')) }, 'Disconnect')))
        : row(TITLE, 'an agent sets it up, then chats build, test and sign on it', h('button', { class: 'btn sm primary', onclick: e => open(e.currentTarget, paint) }, 'Connect')));
    }
    paint().catch(e => toast(e.message, 'err'));
    return [head];
  }

  async function offer(el) {
    const s = await api('mac').catch(() => null);
    el.replaceChildren(...(s && s.available && !s.host ? [h('div', { class: 'pr-offer' }, ico('laptop', 20),
      h('div', { class: 'pr-offer-t' }, h('b', null, 'Use your Mac from this machine'), h('span', null, 'Chats build, test and sign iOS and macOS apps on it. An agent sets it up.')),
      h('button', { class: 'btn sm primary', onclick: e => open(e.currentTarget, () => offer(el)) }, TITLE))] : []));
  }

  return { rows, offer, panelOpen: () => !!st.panel?.isConnected };
})();
