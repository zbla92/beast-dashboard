'use strict';
FEAT.phonelist = (() => {
  const AUTO = /^\s*<task-notification>/;
  const MAX = 120;

  function plain(text) {
    const t = String(text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!?\[([^\]]*)\]\([^)]*\)?/g, '$1')
      .replace(/(^|\n|[.:!?]\s)(?:\s*(?:>|[-*+]|\d+\.)(?=\s))+/g, '$1')
      .replace(/(^|\s)#{1,6}(?=\s)/g, '$1')
      .replace(/\*\*|__|`/g, '')
      .replace(/\|/g, ' ')
      .replace(/(^|\s):?-{3,}:?(?=\s|$)/g, '$1')
      .replace(/\s+/g, ' ').trim();
    return t.length > MAX ? t.slice(0, MAX - 1) + '…' : t;
  }

  const asked = prompt => {
    const text = prompt && !AUTO.test(prompt) ? plain(FEAT.problems ? FEAT.problems.previewOf(prompt) : prompt) : '';
    return text ? 'You: ' + text : '';
  };

  function preview(it, kind) {
    const where = FEAT.railflat.names(it, kind).where;
    if (kind !== 'claude') return { word: '', css: '', text: where };
    const cl = it.claude;
    const key = statusKey(cl);
    const quiet = key === 'idle' || key === 'unknown';
    const plan = quiet && !!FEAT.plan2?.planOf(it.name)?.waiting.length;
    const own = key === 'permission' ? cl.ask?.what
      : key === 'question' ? plain(cl.ask?.questions?.[0]?.question)
      : key === 'limit' ? plain(cl.limitText)
      : key === 'working' ? quietText(cl) || asked(cl.lastPrompt) || plain(cl.lastMessage)
      : plain(cl?.lastMessage);
    const word = plan ? 'Plan question' : quiet ? '' : statusWord(cl, true);
    return { word, css: plan ? 'rst rplan' : 'rst', text: own || asked(cl?.lastPrompt) || where };
  }

  function lines(it, kind) {
    const n = FEAT.railflat.names(it, kind);
    const p = preview(it, kind);
    const cl = it.claude;
    const age = statusKey(cl) !== 'unknown' && cl.since ? ago(cl.since).replace(/\.\d+/, '') : '';
    const name = kind === 'claude' && n.name === it.project && n.where ? `${n.name} ${n.where}` : n.name;
    return [
      h('div', { class: 'tl' }, h('div', { class: 'tn' }, name), age ? h('span', { class: 'rage' }, age) : null),
      h('div', { class: 'ts' }, p.word ? h('span', { class: p.css }, p.word) : null, p.text ? h('em', null, p.text) : null),
    ];
  }

  const key = S3 => JSON.stringify(S3.claude.map(it => {
    const p = preview(it, 'claude');
    return [p.word, p.text];
  }));

  return { plain, preview, lines, key };
})();
