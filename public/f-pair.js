'use strict';
FEAT.pair = (() => {
  const ASK_EVERY = 3000, LOOK_EVERY = 1000, PAIRED_MS = 2500;
  const HERE = /^(localhost|127\.[\d.]+|\[::1\])$/;
  const st = { refused: false, asked: 0 };
  const day = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const time = t => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const post = (path, body) => fetch('/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async r => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  });

  function deviceName() {
    const ua = navigator.userAgent;
    const what = (/iPhone|iPad|Android|Macintosh|Windows|Linux/.exec(ua) || ['Device'])[0].replace('Macintosh', 'Mac');
    if (FEAT.native?.inApp) return `${what} · app`;
    const browser = (/Edg|Firefox|CriOS|Chrome|Safari/.exec(ua) || ['browser'])[0].replace('Edg', 'Edge').replace('CriOS', 'Chrome');
    return `${what} · ${browser}`;
  }

  async function pair(code) {
    await post('pair', { code, label: deviceName(), kind: FEAT.native?.inApp ? 'app' : 'web' });
    const sub = await pushStatus();
    if (sub) await post('push-subscribe', { subscription: sub.toJSON(), label: navigator.userAgent.slice(0, 80) }).catch(() => {});
    location.reload();
  }

  function form() {
    const input = h('input', { class: 'txt pr-code', name: 'code', placeholder: 'XXXX-XXXX', maxlength: '12', autocomplete: 'one-time-code', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Pairing code' });
    const error = h('p', { class: 'pr-err', role: 'alert' });
    const go = h('button', { class: 'btn primary', type: 'submit' }, 'Pair');
    const el = h('form', { class: 'pr-form', onsubmit: e => {
      e.preventDefault();
      if (go.disabled || !input.value.trim()) return;
      go.disabled = true; error.textContent = '';
      pair(input.value).catch(err => { error.textContent = err.message; go.disabled = false; input.select(); });
    } }, h('div', { class: 'pr-line' }, input, go), error);
    return { el, input };
  }

  const HOW = 'Get a code on a paired device under Settings, Connection, Connect a phone, or run bin/bd-pair in the dashboard’s folder on its machine.';

  function refused() {
    if (st.refused) return;
    st.refused = true;
    const f = form();
    document.body.append(h('div', { class: 'modal pr-lock', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Pair this device' }, h('div', { class: 'box' }, h('h3', null, 'Pair this device'), h('p', { class: 'hint' }, 'This dashboard answers only to paired devices. ' + HOW), f.el)));
    f.input.focus();
    clearDevice().catch(() => {});
    for (const k of Object.keys(localStorage)) if (k.startsWith('bd.draft.')) localStorage.removeItem(k);
    document.addEventListener('visibilitychange', async () => {
      if (!document.hidden && (await ask().catch(() => ({}))).paired) location.reload();
    });
  }

  const ask = () => fetch('/api/pair', { cache: 'no-store' }).then(r => r.json());
  async function liveDown() {
    if (st.refused || Date.now() - st.asked < ASK_EVERY) return;
    st.asked = Date.now();
    try { const { mode, paired } = await ask(); if (mode === 'on' && !paired) refused(); } catch {}
  }

  const mayMakeCode = s => !!s.me || s.mode === 'off';
  const phoneAddress = known => location.protocol === 'https:' && !HERE.test(location.hostname) ? location.origin : known;
  const clock = ms => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  function connect(repaint, opener, head) {
    let cur = null, timer = 0;
    const body = h('div', { class: 'pr-body' });
    const x = h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', 'aria-label': 'close', onclick: () => close() }, ico('x', 15));
    const layer = h('div', { class: 'modal', onclick: e => { if (e.target === layer) close(); } },
      h('div', { class: 'box pr-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Connect a phone' }, h('div', { class: 'sh' }, h('h3', null, 'Connect a phone'), h('span', { class: 'sp' }), x), body));
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const close = () => {
      if (!layer.isConnected) return;
      cur = null; clearInterval(timer);
      layer.remove(); document.removeEventListener('keydown', onKey, true);
      (opener.isConnected ? opener : head).focus();
    };
    const say = (text, button) => body.replaceChildren(h('p', { class: 'pr-say', role: 'status' }, text), button ? h('button', { class: 'btn primary', onclick: make }, button) : '');
    const line = (label, text, cls = '') => h('div', { class: 'pr-copy' }, h('span', { class: 'pr-k' }, label), h('span', { class: 'pr-shown' + cls }, text),
      h('button', { class: 'btn sm', 'aria-label': `Copy the ${label.toLowerCase()}`, onclick: async () => { const ok = await FEAT.preview.copyText(text); toast(ok ? 'copied' : 'copy failed', ok ? 'ok' : 'err'); } }, 'Copy'));

    async function look(mine) {
      const s = await api('pair/devices').catch(() => null);
      if (!s || cur !== mine) return;
      const added = s.devices.find(d => !mine.known.includes(d.id));
      if (added) {
        cur = null; clearInterval(timer);
        say(`${added.label || added.kind} is paired.`);
        repaint().catch(e => toast(e.message, 'err'));
        setTimeout(close, PAIRED_MS);
      } else if (!mine.over && s.codeUntil !== mine.expiresAt) {
        cur = null; clearInterval(timer);
        say(s.codeUntil ? 'A newer code was made somewhere else, so this one no longer works.' : 'This code no longer works.', 'New code');
      }
    }

    async function make() {
      clearInterval(timer); cur = null;
      say('Making a code…');
      try {
        const { devices } = await api('pair/devices');
        if (!layer.isConnected) return;
        const r = await api('pair/code', {});
        if (!layer.isConnected) return;
        const mine = cur = { known: devices.map(d => d.id), expiresAt: r.expiresAt, over: false }, ends = Date.now() + r.lastsMs;
        const address = phoneAddress(r.address), left = h('span', { class: 'pr-left' }, clock(r.lastsMs));
        body.replaceChildren(
          address ? h('div', { class: 'pr-qr', role: 'img', 'aria-label': 'QR code with the address and the code', html: FEAT.qr.svg(`beastdash://pair?address=${encodeURIComponent(address)}&code=${r.code}`) }) : '',
          h('p', { class: 'pr-say' }, address ? 'Scan it with the camera of a phone that has the app. Or open the address and type the code.' : 'There is no QR code, because this dashboard has no HTTPS address that a phone can open. Run bin/enable-https.sh in the dashboard’s folder on its machine, then make a new code.'),
          address ? line('Address', address, ' pr-url') : '', line('Code', r.code),
          h('p', { class: 'pr-say' }, 'Works once · ', left, ' left'),
          address ? '' : h('button', { class: 'btn', onclick: make }, 'New code'));
        timer = setInterval(() => {
          const ms = ends - Date.now();
          if (ms > 0) left.textContent = clock(ms);
          else { mine.over = true; clearInterval(timer); say('This code has expired.', 'New code'); }
          look(mine);
        }, LOOK_EVERY);
      } catch (e) { say(e.message, 'Try again'); }
    }

    document.body.append(layer);
    document.addEventListener('keydown', onKey, true);
    x.focus();
    return make();
  }

  function rows(row) {
    const head = row('Paired devices', 'loading…', null, 'pr-head');
    head.tabIndex = -1;
    let shown = [];
    const act = fn => () => Promise.resolve().then(fn).then(paint).then(() => head.focus()).catch(e => toast(e.message, 'err'));

    function firstRow() {
      const go = h('button', { class: 'btn sm primary', onclick: act(async () => {
        go.disabled = true;
        await api('pair/code', {}).then(r => pair(r.code)).catch(e => toast(e.message, 'err'));
      }) }, 'Pair this device');
      return row('Pair this device', 'pair the computer first · a paired device makes the codes for the others', go);
    }

    function pairRows(s) {
      const phone = () => row('Connect a phone', 'or another computer · the code works once, for 5 minutes', h('button', { class: 'btn sm' + (s.me ? ' primary' : ''), onclick: e => connect(paint, e.currentTarget, head) }, 'Show QR code'));
      if (s.me) return [phone()];
      if (mayMakeCode(s)) return [firstRow(), phone(), row('Pair this device with a code', 'from the screen that shows the QR code, or from bin/bd-pair', form().el, 'pr-row')];
      return [row('Pair this device', HOW, form().el, 'pr-row')];
    }

    function deviceRow(d, { me, mode }) {
      const here = d.id === me;
      const remove = async () => {
        if (!confirm(`Remove ${d.label || d.kind}${here ? ' (this device)' : ''}? ` + (mode === 'on' ? 'It has to pair again' + (d.push ? ' and gets no more notifications.' : '.') : 'It still gets in, because what is not paired is not refused yet. Turn that on below to lock it out.'))) return;
        await api('pair/remove', { id: d.id });
        if (here) location.reload();
      };
      return row((d.label || d.kind) + (here ? ' · this device' : ''), `paired ${day(d.addedAt)} · last seen ${time(d.seenAt)}` + (d.push ? ' · gets notifications' : ''), h('button', { class: 'btn sm', 'aria-label': `Remove ${d.label || d.kind}, paired ${day(d.addedAt)}`, onclick: act(remove) }, 'Remove'));
    }

    function requireRow({ mode, me, callers, loosePush }) {
      if (mode === 'off') return null;
      const turn = async () => {
        const lost = [...callers.map(c => `${c.who} (${c.ip})`), ...(loosePush ? [`notifications on ${loosePush} device${loosePush > 1 ? 's' : ''} that ${loosePush > 1 ? 'are' : 'is'} not paired`] : [])];
        if (mode === 'warn' && !confirm('Refuse everything that is not paired?' + (lost.length ? '\n\nThis stops working:\n' + lost.join('\n') : ''))) return;
        await api('pair/require', { on: mode === 'warn' });
      };
      return row('Refuse everything that is not paired', mode === 'on' ? 'on' : me ? 'off · what is not paired still gets in and is listed below' : 'off · pair this device first, then you can turn it on here',
        me ? h('button', { class: 'btn sm' + (mode === 'on' ? '' : ' primary'), onclick: act(turn) }, mode === 'on' ? 'Turn off' : 'Turn on') : null);
    }

    async function paint() {
      const s = await api('pair/devices');
      head.querySelector('.sr-h').textContent = s.devices.length ? 'devices that proved once that they are yours' : 'none yet · every device that reaches this dashboard gets in';
      for (const el of shown) el.remove();
      shown = [
        ...s.devices.map(d => deviceRow(d, s)),
        ...pairRows(s),
        requireRow(s),
        ...s.callers.map(c => row(`Not paired: ${c.who}`, `${c.ip} · ${c.count} call${c.count > 1 ? 's' : ''}, last ${time(c.last)}` + (s.mode === 'on' ? ' · refused' : ''), null)),
      ].filter(Boolean);
      head.after(...shown);
    }
    paint().catch(e => { head.querySelector('.sr-h').textContent = e.message; });
    return [head];
  }

  return { refused, liveDown, rows };
})();
