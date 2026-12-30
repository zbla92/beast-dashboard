'use strict';
FEAT.clearing = (() => {
  const current = jobs => jobs.find(j => j.state === 'running' && j.prompts[0] === '/clear' && j.idx === 1);

  function row(conv, job, agent) {
    const had = [...conv.children].find(x => x.dataset.clearing === job.id); if (had) return had;
    const cancel = ev => {
      const button = ev.currentTarget; button.disabled = true;
      api('schedule-remove', { id: job.id }).catch(e => { button.disabled = false; toast(e.message, 'err'); });
    };
    return h('div', { class: 'clearing', role: 'status', 'data-clearing': job.id },
      h('div', { class: 'clr-orb ' + agent[0], 'aria-hidden': 'true' }, h('span', { class: 'clr-arc' }), h('span', { class: 'lmark ' + agent[0] }, agent[0] === 'claude' ? FEAT.dots.mark() : ico(agent[0], 18))),
      h('div', { class: 'clr-b' }, h('div', { class: 'clr-t' }, 'Clearing the chat'),
        h('div', { class: 'clr-n', title: job.prompts.slice(1).join('\n\n') }, 'Then: ' + job.prompts.slice(1).join(' '))),
      job.key ? null : h('button', { class: 'btn sm ghost', title: "clear the chat, but don't send the rest", onclick: cancel }, "Don't continue"));
  }

  return { current, row };
})();
