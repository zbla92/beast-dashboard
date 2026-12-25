'use strict';
FEAT.pair = (() => {
  const ASK_EVERY = 3000;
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

  const HOW = 'Get a code on a paired device under Settings, Connection, Pair another device, or run bin/bd-pair in the dashboard’s folder on its machine.';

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

  function rows(row) {
    const head = row('Paired devices', 'loading…', null, 'pr-head');
    head.tabIndex = -1;
    let shown = [];
    const act = fn => () => Promise.resolve().then(fn).then(paint).then(() => head.focus()).catch(e => toast(e.message, 'err'));

    function pairRow(me) {
      if (!me) { const f = form(); return row('Pair this device', HOW, f.el, 'pr-row'); }
      const out = h('span', { class: 'pr-shown', role: 'status' });
      return row('Pair another device', 'the code works once, for 5 minutes', h('span', { class: 'qh' }, out, h('button', { class: 'btn sm primary', onclick: () => api('pair/code', {}).then(r => { out.textContent = r.code; setTimeout(() => { if (out.textContent === r.code) out.textContent = ''; }, r.expiresAt - Date.now()); }).catch(e => toast(e.message, 'err')) }, 'Show a code')));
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
        pairRow(s.me),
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
