'use strict';
FEAT.installs = (() => {
  const I = { node: null, sig: '' };
  const nice = day => new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const cell = (label, n) => h('div', { class: 'ins-c' }, h('span', { class: 'dim' }, label), h('b', null, n.toLocaleString('en-US')));

  function bars(days) {
    const top = Math.max(1, ...days.map(d => d.n));
    return h('div', { class: 'ins-bars', role: 'img', 'aria-label': `Installs in use per day, the last ${days.length} days, at most ${top}` },
      days.map(d => h('span', { title: `${nice(d.day)}: ${plural(d.n, 'install')}` }, h('i', { style: `height:${d.n ? Math.max(6, d.n / top * 100) : 0}%` }))));
  }

  function homeTiles() {
    const d = S.host?.installs;
    if (!d) return null;
    const sig = JSON.stringify(d);
    if (sig !== I.sig) {
      I.sig = sig;
      I.node ||= h('section', { class: 'tile ins' });
      I.node.replaceChildren(
        h('div', { class: 'ins-h' }, h('h2', null, 'Beast Code in use'), h('span', { class: 'dim', title: 'Every dashboard counts itself once a day, without an ID. Settings → Sessions → Count this install.' }, 'installs, everywhere')),
        h('div', { class: 'ins-b' },
          h('div', { class: 'ins-n' }, cell('Today', d.today), cell('This week', d.week), cell('This month', d.month)),
          h('div', { class: 'ins-g' }, bars(d.days), h('div', { class: 'ins-ax' }, h('span', null, nice(d.days[0].day)), h('span', null, 'today')))));
    }
    return I.node;
  }

  return { homeTiles };
})();
