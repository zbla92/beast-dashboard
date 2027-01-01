'use strict';
FEAT.pair = (() => {
  const ASK_EVERY = 3000, LOOK_EVERY = 1000, PAIRED_MS = 2500;
  const HERE = /^(localhost|127\.[\d.]+|\[::1\])$/;
  const st = { refused: false, asked: 0, panel: null };
  const day = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  const time = t => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const post = (path, body) => fetch('/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(e => { throw cutOff(e); }).then(async r => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw cutOff(Object.assign(new Error(j.error || r.statusText), { status: r.status, said: !!j.error }));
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
    for (const k of Object.keys(localStorage)) if (/^bd\.(draft|unsent)\./.test(k)) localStorage.removeItem(k);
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

  const phoneAddress = known => location.protocol === 'https:' && !HERE.test(location.hostname) ? location.origin : known;
  const APPS = {
    ios: { name: 'iPhone', url: 'https://testflight.apple.com/join/wHmVn8dr', store: 'TestFlight', how: 'The app installs through TestFlight, Apple’s app for test versions.' },
    android: { name: 'Android', url: 'https://beastcode.farmablaz.com/android', store: 'Google Play', how: 'Sign in with the Google account of the phone, join the test, then install the app from Google Play.' },
  };
  const onPhone = () => IS_PHONE && matchMedia('(pointer: coarse)').matches;
  const clock = ms => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  function connect(repaint, opener, first = 'code') {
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
      opener.focus();
    };
    const say = (text, button) => body.replaceChildren(h('p', { class: 'pr-say', role: 'status' }, text), button ? h('button', { class: 'btn primary', onclick: make }, button) : '');
    const line = (label, text, cls = '') => h('div', { class: 'pr-copy' }, h('span', { class: 'pr-k' }, label), h('span', { class: 'pr-shown' + cls }, text),
      h('button', { class: 'btn sm', 'aria-label': `Copy the ${label.toLowerCase()}`, onclick: async () => { const ok = await FEAT.preview.copyText(text); toast(ok ? 'copied' : 'copy failed', ok ? 'ok' : 'err'); } }, 'Copy'));

    function install(os = /Android/.test(navigator.userAgent) ? 'android' : 'ios') {
      clearInterval(timer); cur = null;
      const here = onPhone(), app = APPS[os];
      body.replaceChildren(
        here ? '' : h('span', { class: 'seg' }, Object.entries(APPS).map(([id, a]) => h('button', { class: 'segb' + (id === os ? ' on' : ''), 'aria-pressed': String(id === os), onclick: () => install(id) }, a.name))),
        here ? '' : h('div', { class: 'pr-qr', role: 'img', 'aria-label': `QR code with the ${app.store} link`, html: FEAT.qr.svg(app.url) }),
        h('p', { class: 'pr-say' }, (here ? 'Open the link.' : `Scan it with the camera of the ${os === 'ios' ? 'iPhone' : 'Android phone'}.`) + ' ' + app.how),
        h('p', { class: 'pr-say' }, 'The phone also needs Tailscale, signed in with the account this server uses.'),
        here ? h('a', { class: 'btn primary', href: app.url, target: '_blank', rel: 'noopener' }, 'Open ' + app.store) : line('Link', app.url, ' pr-url'),
        h('button', { class: here ? 'btn' : 'btn primary', onclick: make }, 'I have the app, connect it'));
    }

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
        const link = address && `beastdash://pair?address=${encodeURIComponent(address)}&code=${r.code}`;
        body.replaceChildren(
          address ? h('div', { class: 'pr-qr', role: 'img', 'aria-label': 'QR code with the address and the code', html: FEAT.qr.svg(link) }) : '',
          h('p', { class: 'pr-say' }, address ? 'Scan it with the camera of a phone that has the app.' : 'There is no QR code, because this dashboard has no HTTPS address that a phone can open. Run bin/enable-https.sh in the dashboard’s folder on its machine, then make a new code.'),
          h('p', { class: 'pr-say' }, 'Works once · ', left, ' left'),
          address ? h('details', { class: 'pr-type' }, h('summary', null, 'No camera? Type it'), line('Address', address, ' pr-url'), line('Code', r.code)) : line('Code', r.code),
          link && onPhone() ? h('a', { class: 'btn primary', href: link }, 'Open in the app') : '',
          h('button', { class: 'btn', onclick: () => install() }, 'No app yet? Get it'),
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
    st.panel = layer;
    document.addEventListener('keydown', onKey, true);
    x.focus();
    return first === 'app' ? install() : make();
  }

  async function offer(el) {
    const s = FEAT.native?.inApp ? null : await api('pair/devices').catch(() => null);
    el.replaceChildren(...(s && !s.devices.some(d => d.kind === 'app') ? [h('div', { class: 'pr-offer' }, ico('phone', 20),
      h('div', { class: 'pr-offer-t' }, h('b', null, 'Beast Dash on your phone'), h('span', null, 'Install the app, then connect it with a QR code.')),
      h('button', { class: 'btn sm primary', onclick: e => connect(() => offer(el), e.currentTarget, 'app') }, 'Get the app'))] : []));
  }
  const getApp = opener => connect(async () => {}, opener, 'app');

  function rows(row) {
    const head = row('Connect a phone', 'scan the QR code with its camera', h('button', { class: 'btn sm primary', onclick: e => connect(paint, e.currentTarget) }, 'Show QR code'), 'pr-head');
    head.tabIndex = -1;
    let shown = [];

    function deviceRow(d, { me, mode }) {
      const here = d.id === me;
      const remove = async () => {
        const text = mode === 'on' ? 'It has to pair again' + (d.push ? ' and gets no more notifications.' : '.') : 'It can still open the dashboard while it is on your network. To lock a lost device out, also run bin/bd-pair on in the dashboard’s folder on its machine.';
        if (!await confirmBox({ title: `Remove ${d.label || d.kind}${here ? ' (this device)' : ''}?`, text, ok: 'Remove', danger: true })) return;
        await api('pair/remove', { id: d.id });
        if (here) location.reload();
      };
      return row((d.label || d.kind) + (here ? ' · this device' : ''), `paired ${day(d.addedAt)} · last seen ${time(d.seenAt)}`,
        h('button', { class: 'btn sm', 'aria-label': `Remove ${d.label || d.kind}, paired ${day(d.addedAt)}`, onclick: () => remove().then(paint).then(() => head.focus()).catch(e => toast(e.message, 'err')) }, 'Remove'));
    }

    async function paint() {
      const s = await api('pair/devices');
      for (const el of shown) el.remove();
      shown = s.devices.map(d => deviceRow(d, s));
      head.after(...shown);
    }
    paint().catch(e => toast(e.message, 'err'));
    return [head];
  }

  return { refused, liveDown, rows, offer, getApp, panelOpen: () => !!st.panel?.isConnected };
})();
