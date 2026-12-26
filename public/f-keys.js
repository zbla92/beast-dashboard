'use strict';
FEAT.keys = (() => {
  const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
  const MAX = 12;
  const asText = new Set(), slots = new Map(), raw = new Map();

  const fresh = text => KEY_SHAPES.find(text).filter(k => !asText.has(k.value));
  const hide = text => KEY_SHAPES.swap(text, k => asText.has(k.value) ? null : '[hidden]');
  const keep = (id, text) => { const safe = hide(text); if (safe === text) raw.delete(id); else raw.set(id, text); return safe; };
  const back = (id, stored) => { const text = raw.get(id); return text !== undefined && hide(text) === stored ? text : stored; };
  const holds = () => raw.size > 0 || [...slots.values()].some(s => s.card?.held || s.card?.busy() || s.late.length);
  const masked = value => KEY_SHAPES.isBlock(value) ? value.slice(0, value.indexOf('-----', 5) + 5) + ' ••••••' : value.slice(0, 4) + '••••••' + (value.length >= 24 ? value.slice(-4) : '');

  function namesFor(keys) {
    const names = new Map();
    for (const k of keys) {
      if (names.has(k.value)) continue;
      const taken = [...names.values()];
      let name = k.name;
      for (let n = 2; taken.includes(name); n++) name = `${k.name}_${n}`;
      names.set(k.value, name);
    }
    return names;
  }

  function guard(id, session, box) {
    const slot = slots.get(id) || { card: null, late: [] };
    slot.box = box;
    slots.set(id, slot);
    const close = () => { slot.card?.el.remove(); slot.card = null; };

    function open({ text, held, how }) {
      const typed = new Map(slot.card ? slot.card.rows.map(r => [r.value, r.input.value]) : []);
      close();
      const names = namesFor(fresh(text));
      const many = names.size > MAX;
      const rows = many ? [] : [...names].map(([value, name]) => {
        const input = h('input', { class: 'txt kc-name', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-label': 'Name for ' + masked(value) });
        input.value = typed.get(value) ?? name;
        input.addEventListener('input', () => ask([]));
        return { value, input, el: h('div', { class: 'kc-row' }, h('code', { class: 'kc-val' }, masked(value)), input) };
      });
      const note = h('div', { class: 'kc-note', role: 'alert' });
      const saveBtn = many ? null : h('button', { class: 'btn sm primary', type: 'button', onclick: () => save() });
      const textBtn = h('button', { class: 'btn sm', type: 'button', onclick: () => leave() }, held ? 'Paste as text' : 'Send as text');
      const closeBtn = h('button', { class: 'btn sm ghost icon', type: 'button', title: held ? 'leave it out' : 'back to the message', 'aria-label': held ? 'Leave the paste out' : 'Back to the message', onclick: () => { close(); slot.box.focus(); } }, ico('x', 14));
      const one = names.size === 1;
      let replace = [], busy = false;

      const ask = exists => {
        replace = exists;
        note.textContent = exists.length ? `${exists.join(', ')} ${exists.length === 1 ? 'is' : 'are'} already in .env with another value.` : '';
        if (saveBtn) saveBtn.textContent = exists.length ? 'Replace in .env' : 'Save to .env';
      };
      const lock = on => { busy = on; for (const el of [saveBtn, textBtn, closeBtn, ...rows.map(r => r.input)]) if (el) el.disabled = on; };
      const put = now => { if (el.isConnected) { close(); slot.box.insert(now); } else { close(); slot.late.push(now); } };
      const leave = () => {
        if (busy) return;
        for (const value of names.keys()) asText.add(value);
        if (held) return put(text);
        close();
        slot.box.again(how);
      };
      const save = async () => {
        if (busy) return;
        const items = rows.map(r => ({ name: r.input.value.trim(), value: r.value }));
        const bad = items.findIndex(i => !NAME.test(i.name));
        const twice = items.findIndex((i, n) => items.findIndex(x => x.name === i.name) !== n);
        if (bad >= 0 || twice >= 0) {
          note.textContent = bad >= 0 ? 'A name is letters, digits and _, and does not start with a digit.' : 'Every key needs its own name.';
          rows[bad >= 0 ? bad : twice].input.focus();
          return;
        }
        lock(true);
        try {
          const r = await api('secret/save', { session, items, replace });
          if (r.exists) { lock(false); ask(r.exists); return; }
          const saved = new Map(items.map(i => [i.value, i.name]));
          const swapped = now => KEY_SHAPES.swap(now, k => saved.has(k.value) ? `${saved.get(k.value)} is saved in .env` : null);
          if (held) put(swapped(text)); else { close(); slot.box.change(swapped); slot.box.focus(); }
          toast('Saved to .env', 'ok');
        } catch (e) { lock(false); note.textContent = e.message; if (!el.isConnected) toast('The key was not saved: ' + e.message, 'err'); }
      };

      ask([]);
      const el = h('div', { class: 'kcard' },
        h('div', { class: 'kc-head' }, ico('lock', 14), h('b', null, one ? 'This looks like a key' : `These look like ${names.size} keys`), h('span', { class: 'sp' }), closeBtn),
        h('div', { class: 'dim kc-why' }, many ? `At most ${MAX} keys can be saved at once.` : `Save ${one ? 'it' : 'them'} to .env in this chat's folder to keep ${one ? 'it' : 'them'} out of the conversation.`),
        rows.length ? h('div', { class: 'kc-rows' }, rows.map(r => r.el)) : null,
        note,
        h('div', { class: 'kc-acts' }, saveBtn, textBtn));
      el.addEventListener('keydown', ev => {
        ev.stopPropagation();
        if (ev.key === 'Escape' && !busy) { ev.preventDefault(); close(); slot.box.focus(); }
        if (ev.key === 'Enter' && ev.target.tagName === 'INPUT' && !ev.isComposing) { ev.preventDefault(); save(); }
      });
      slot.card = { el, rows, held, text, busy: () => busy, focus: () => (rows[0]?.input || textBtn).focus() };
      slot.box.place(el);
      slot.card.focus();
    }

    function paste(text) {
      if (!fresh(text).length) return false;
      const card = slot.card;
      if (card?.busy()) { toast('Still saving the last key — paste again in a moment'); return true; }
      open({ text: card?.held ? card.text + '\n' + text : text, held: true });
      return true;
    }

    function stops(text, how) {
      const card = slot.card;
      if (card?.held || card?.busy()) { card.focus(); return true; }
      if (!fresh(text).length) { close(); return false; }
      open({ text, held: false, how });
      return true;
    }

    function shown() {
      if (slot.card?.held || slot.card?.busy()) box.place(slot.card.el); else close();
      for (const text of slot.late.splice(0)) box.insert(text);
    }

    return { paste, stops, shown };
  }

  return { guard, hide, keep, back, holds };
})();
