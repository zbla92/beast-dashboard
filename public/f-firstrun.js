'use strict';
FEAT.firstrun = (() => {
  const INSTALL = 'curl -fsSL https://claude.ai/install.sh | bash';
  const D = { key: '', asked: false, phoneSent: false, change: false, busy: false, err: '' };
  const run = () => S.host?.firstRun || null;
  const active = () => !!run();
  const tilde = p => p === S.host.home ? '~' : p.startsWith(S.host.home + '/') ? '~' + p.slice(S.host.home.length) : p;
  const isPhone = () => IS_PHONE && matchMedia('(pointer: coarse)').matches;
  const logins = () => Object.values(S.claude?.auth || {}).filter(x => x.provider !== 'codex');
  const projects = () => S.projects.filter(p => !p.hidden).length;
  const address = () => location.protocol === 'https:' ? location.origin : S.host.tsIp ? `http://${S.host.tsIp}:${S.settings.port}` : null;

  async function post(op, body = {}) {
    if (D.busy) return false;
    D.busy = true; D.err = ''; paint();
    try { await api('first-run/' + op, body); } catch (e) { D.err = e.message; }
    D.busy = false; paint();
    return !D.err;
  }

  async function finish() {
    if (await post('finish') || !D.err) return;
    toast(D.err, 'err');
    D.err = ''; paint();
  }

  async function recheck() {
    try {
      const r = await api('auth/check', { account: 'personal' });
      if (r.auth.loggedIn === null) toast('Claude Code still does not answer', 'err');
    } catch (e) { toast(e.message, 'err'); }
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Copied', 'ok'); } catch { toast('Copy failed, select the text', 'err'); }
  }

  const button = (label, onclick, cls = 'btn primary') => h('button', { type: 'button', class: cls, disabled: D.busy, onclick }, label);
  const code = text => h('div', { class: 'fr-code' }, h('code', null, text), h('button', { type: 'button', class: 'btn sm ghost icon', title: 'Copy', 'aria-label': 'Copy', onclick: () => copy(text) }, ico('copy', 14)));
  const say = (...kids) => h('p', { class: 'fr-say' }, ...kids);

  function signIn() {
    const r = S.claude?.auth?.personal;
    const missing = r && r.checkedAt && r.loggedIn === null;
    return {
      title: 'Sign in to Claude', done: logins().some(x => x.loggedIn === true), result: 'Signed in',
      body: () => missing
        ? [say('Claude Code did not answer on this server. Install it there, then check again.'), code(INSTALL), h('div', { class: 'fr-row' }, button('Check again', recheck))]
        : [say('Use your own Claude account. The login stays on this server.'), h('div', { class: 'fr-row' }, button('Sign in', () => FEAT.auth.open('personal')))],
    };
  }

  function folder() {
    const missing = S.host.devRootIssue === 'missing', n = projects();
    const input = h('input', { class: 'txt fr-path', value: tilde(run().suggest), 'aria-label': 'Projects folder', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' });
    const use = async () => { if (await post('folder', { path: input.value })) { D.change = false; paint(); } };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); use(); } });
    return {
      title: 'Projects folder', done: !missing, change: true,
      result: `${tilde(S.host.devRoot)} · ${n ? n + (n === 1 ? ' project' : ' projects') : 'no projects yet'}`,
      body: () => [say('The folder your code lives in. If it does not exist yet, it is made for you.'),
        h('div', { class: 'fr-row' }, input, button('Use this folder', use)), D.err ? h('p', { class: 'fr-err', role: 'alert' }, D.err) : null],
    };
  }

  const chat = () => ({
    title: 'First chat', done: run().chat, result: 'Started',
    body: () => [say('Pick a project, open the chat and say what you want done, in your own words.'), h('div', { class: 'fr-row' }, button('New chat', () => newSessionModal('new')))],
  });

  function phone() {
    const url = address();
    return {
      title: 'Your phone', done: run().phone, result: isPhone() ? 'Share → Add to Home Screen' : 'Connected',
      body: () => url
        ? [say('Install Tailscale on the phone, sign in with the account this server uses, then open this address there:'), code(url),
          location.protocol === 'https:' ? null : say('For notifications on the phone, run ', h('code', null, './bin/enable-https.sh'), ' on the server first and open the https address it prints instead.'),
          say('This step ticks itself when the phone opens the page or connects in the app.'),
          h('div', { class: 'fr-row' }, button('Get the iPhone app', e => FEAT.pair.getApp(e.currentTarget)))]
        : [say('Your phone reaches this server through Tailscale, and Tailscale is not running here. Install it on the server and on the phone, and the address to open shows up here.')],
    };
  }

  function row(s, i, open) {
    const change = s.done && s.change && !open ? h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { D.change = true; paint(); } }, 'Change') : null;
    return h('li', { class: 'fr-step' + (s.done ? ' done' : '') + (open ? ' open' : ''), 'aria-current': open ? 'step' : null },
      h('span', { class: 'fr-n' }, s.done ? ico('check', 14) : String(i + 1)),
      h('div', { class: 'fr-main' },
        h('div', { class: 'fr-h' }, h('b', null, s.title), s.done ? h('span', { class: 'fr-res' }, s.result) : null, h('span', { class: 'sp' }), change),
        open ? h('div', { class: 'fr-body' }, ...s.body()) : null));
  }

  function card(steps) {
    const all = steps.every(s => s.done), at = D.change ? 1 : steps.findIndex(s => !s.done);
    return h('section', { class: 'fr-card' },
      h('div', { class: 'fr-top' }, h('h2', null, all ? 'All set' : 'Set up Beast Code'), h('span', { class: 'sp' }), all ? null : button('Skip setup', finish, 'btn sm ghost')),
      h('ol', { class: 'fr-list' }, ...steps.map((s, i) => row(s, i, i === at))),
      all ? h('div', { class: 'fr-row fr-end' }, button('Open Mission Control', finish)) : null);
  }

  function paint() {
    const el = $('#first-run'); if (!el) return;
    document.body.classList.toggle('first-run', active());
    if (!active()) { if (D.key) { D.key = ''; el.replaceChildren(); } return; }
    const steps = [signIn(), folder(), chat(), phone()];
    const key = JSON.stringify([steps.map(s => [s.done, s.result]), run().suggest, S.claude?.auth?.personal?.loggedIn, S.claude?.auth?.personal?.checkedAt && 1, address(), D.change, D.busy, D.err]);
    if (key === D.key) return;
    D.key = key;
    const typed = $('.fr-path', el)?.value;
    el.replaceChildren(card(steps));
    const input = $('.fr-path', el);
    if (input && typed !== undefined) input.value = typed;
  }

  function onState() {
    paint();
    if (!active()) return;
    if (S.claude?.auth?.personal?.checkedAt) D.asked = false;
    else if (!D.asked) { D.asked = true; api('auth/check', { account: 'personal' }).catch(() => { D.asked = false; }); }
    if (!D.phoneSent && isPhone() && !run().phone) { D.phoneSent = true; api('first-run/phone', {}).catch(() => { D.phoneSent = false; }); }
  }

  return { onState, active };
})();
