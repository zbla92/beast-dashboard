'use strict';
FEAT.when = (() => {
  const pad = n => String(n).padStart(2, '0');
  const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  const dayOf = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
  const dayLabel = t => {
    const today = dayOf(Date.now()), d = dayOf(t);
    if (d === today) return 'Today';
    if (d === addDays(today, 1)) return 'Tomorrow';
    return new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  };

  function picker(initial, onChange) {
    let at = initial;
    const view = new Date(at); view.setDate(1);
    const dateL = h('span', { class: 'wp-d' }), timeL = h('span', { class: 'wp-t' });
    const field = h('button', { type: 'button', class: 'wp-field', onclick: () => toggle() }, ico('calendar', 15), dateL, h('i', { class: 'wp-sep' }), timeL, h('span', { class: 'wp-chev' }, ico('chevronDown', 13)));
    const head = h('div', { class: 'wp-head' }), grid = h('div', { class: 'wp-grid' });
    const hours = h('div', { class: 'wp-col' }), mins = h('div', { class: 'wp-col' });
    const pop = h('div', { class: 'wp-pop hidden' },
      h('div', { class: 'wp-cal' }, head, grid),
      h('div', { class: 'wp-time' }, h('div', { class: 'wp-tl' }, 'Time'), h('div', { class: 'wp-cols' }, hours, mins)));

    const paintField = () => { dateL.textContent = dayLabel(at); timeL.textContent = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); };
    const emit = t => { at = t; paintField(); draw(); onChange(at); };
    const withDay = (y, m, d) => { const n = new Date(at); n.setFullYear(y, m, d); return n.getTime(); };
    const withTime = (hh, mm) => { const n = new Date(at); n.setHours(hh, mm, 0, 0); return n.getTime(); };

    function draw() {
      const today = dayOf(Date.now()), sel = dayOf(at);
      const y = view.getFullYear(), m = view.getMonth();
      const canPrev = new Date(y, m, 1).getTime() > today;
      head.replaceChildren(
        h('button', { type: 'button', class: 'wp-nav prev', title: 'previous month', disabled: !canPrev, onclick: () => { view.setMonth(m - 1); draw(); } }, ico('chevronRight', 15)),
        h('span', { class: 'wp-m' }, view.toLocaleDateString([], { month: 'long', year: 'numeric' })),
        h('button', { type: 'button', class: 'wp-nav', title: 'next month', onclick: () => { view.setMonth(m + 1); draw(); } }, ico('chevronRight', 15)));
      const cells = DOW.map(d => h('span', { class: 'wp-dow' }, d));
      for (let i = (new Date(y, m, 1).getDay() + 6) % 7; i > 0; i--) cells.push(h('span'));
      const days = new Date(y, m + 1, 0).getDate();
      for (let d = 1; d <= days; d++) {
        const t = new Date(y, m, d).getTime();
        cells.push(h('button', { type: 'button', class: 'wp-day' + (t === today ? ' today' : '') + (t === sel ? ' on' : ''), disabled: t < today, onclick: () => emit(withDay(y, m, d)) }, String(d)));
      }
      grid.replaceChildren(...cells);
      const cur = new Date(at), now = new Date(), isToday = sel === today;
      hours.replaceChildren(...Array.from({ length: 24 }, (_, hh) => h('button', { type: 'button', class: 'wp-tm' + (hh === cur.getHours() ? ' on' : ''), disabled: isToday && hh < now.getHours(), onclick: () => emit(withTime(hh, cur.getMinutes())) }, pad(hh))));
      const steps = [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), cur.getMinutes()])].sort((a, b) => a - b);
      mins.replaceChildren(...steps.map(mm => h('button', { type: 'button', class: 'wp-tm' + (mm === cur.getMinutes() ? ' on' : ''), disabled: isToday && cur.getHours() === now.getHours() && mm < now.getMinutes(), onclick: () => emit(withTime(cur.getHours(), mm)) }, pad(mm))));
    }
    const scrollTimes = () => requestAnimationFrame(() => { for (const col of [hours, mins]) { const on = col.querySelector('.on'); if (on) col.scrollTop = on.offsetTop - col.clientHeight / 2 + on.offsetHeight / 2; } });
    const toggle = open => {
      const on = open ?? pop.classList.contains('hidden');
      pop.classList.toggle('hidden', !on); field.classList.toggle('on', on);
      if (on) { view.setTime(new Date(at).getTime()); view.setDate(1); draw(); scrollTimes(); }
    };
    const set = t => { at = t; paintField(); if (!pop.classList.contains('hidden')) { draw(); scrollTimes(); } };
    paintField();
    return { field, pop, set, close: () => toggle(false) };
  }

  const KINDS = [['', 'Never'], ['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Every week']];
  const DAYS = [['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday'], ['0', 'Sunday']];
  const MODELS = [['', 'Default model'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku'], ['fable', 'Fable']];
  const EFFORTS = [['', 'Default effort'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high'], ['max', 'Max']];
  const BUDGETS = [[15, '15 min'], [30, '30 min'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours']];
  const select = list => h('select', { class: 'txt' }, list.map(([v, l]) => h('option', { value: v }, l)));

  function repeatFields(getAt) {
    const kind = select(KINDS), day = select(DAYS), mode = select([['continue', 'Continue this chat'], ['fresh', 'Start a fresh chat in the project']]), model = select(MODELS), effort = select(EFFORTS);
    let touched = false;
    const row = h('div', { class: 'srep-run' }, mode, model, effort);
    const sync = () => {
      if (kind.value === 'weekly' && !touched) day.value = String(new Date(getAt()).getDay());
      day.classList.toggle('hidden', kind.value !== 'weekly');
      row.classList.toggle('hidden', !kind.value);
      model.classList.toggle('hidden', mode.value !== 'fresh'); effort.classList.toggle('hidden', mode.value !== 'fresh');
    };
    day.addEventListener('change', () => { touched = true; });
    kind.addEventListener('change', sync); mode.addEventListener('change', sync);
    sync();
    const el = h('div', { class: 'sg' }, h('div', { class: 'sg-t' }, 'Repeat'), h('div', { class: 'srep' }, kind, day), row,
      h('div', { class: 'hint' }, 'Repeats at the time chosen above, in the server\'s local time. A run that is due while the chat is busy waits until it is free, and runs missed while the dashboard was down happen once.'));
    const value = () => ({ repeat: kind.value ? { kind: kind.value, dow: +day.value } : null, fresh: kind.value && mode.value === 'fresh' ? { model: model.value, effort: effort.value } : null });
    return { el, value };
  }

  function budgetField() {
    const budget = select(BUDGETS);
    budget.value = '60';
    const el = h('div', { class: 'sg' }, h('div', { class: 'sg-t' }, 'Time budget'), budget,
      h('div', { class: 'hint' }, 'Claude is told the time and this budget and nobody is watching. A run still going well after it is stopped and shows as over time budget.'));
    return { el, value: () => ({ budgetMin: +budget.value }) };
  }

  const budgetLabel = j => BUDGETS.find(b => b[0] === (j.budgetMin || 60))[1] + ' budget';
  const repeatLabel = j => j.repeat.kind === 'weekly' ? 'Every ' + DAYS.find(d => +d[0] === j.repeat.dow)[1] : KINDS.find(k => k[0] === j.repeat.kind)[1];
  const lastResult = j => !j.lastResult ? 'not run yet' : (j.lastResult.ok ? 'last run ok, ' : 'last run failed' + (j.lastResult.error ? ' (' + j.lastResult.error + ')' : '') + ', ') + new Date(j.lastResult.at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });

  return { picker, repeatFields, budgetField, budgetLabel, repeatLabel, lastResult };
})();
