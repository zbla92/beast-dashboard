'use strict';
FEAT.show = (() => {
  const { showHeight, fitShow } = SHARED_CHAT;
  const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
  const live = new Map();
  const near = new IntersectionObserver(entries => { for (const en of entries) if (en.isIntersecting) { near.unobserve(en.target); en.target.load(); } }, { rootMargin: '800px' });

  function page(id, title) {
    const frame = h('iframe', { title });
    frame.setAttribute('sandbox', SANDBOX);
    frame.src = '/api/show/' + id;
    return keysStayOnPage(frame);
  }

  addEventListener('message', ev => {
    const height = ev.data?.bdShow;
    if (typeof height !== 'number' || !Number.isFinite(height)) return;
    for (const [frame, box] of live) {
      if (!frame.isConnected) live.delete(frame);
      else if (frame.contentWindow === ev.source) box.style.height = fitShow(height) + 'px';
    }
  });

  function full(id, title) {
    const frame = page(id, title), m = $('#modal'), close = () => { m.classList.add('hidden'); m.replaceChildren(); };
    live.set(frame, frame);
    m.replaceChildren(h('div', { class: 'box dlx fpv show-full' },
      h('div', { class: 'sh' }, h('h3', null, title), h('span', { class: 'sp' }), h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', 'aria-label': 'close', onclick: close }, ico('x', 15))),
      h('div', { class: 'show-body' }, frame),
      h('button', { class: 'fpv-close', title: 'close', 'aria-label': 'close', onclick: close }, ico('x', 22))));
    m.onclick = e => { if (e.target === m) close(); };
    m.classList.remove('hidden');
  }

  class ShowBox extends HTMLElement {
    connectedCallback() {
      this.showId = this.getAttribute('show');
      this.label = this.getAttribute('name') || 'Chart';
      this.heights = (this.getAttribute('heights') || '').split(',').filter(Boolean).map(Number);
      this.style.height = showHeight(this.heights, this.clientWidth || 728) + 'px';
      if (this.closest('.ltail')) return;
      near.observe(this);
    }

    disconnectedCallback() {
      near.unobserve(this);
      if (this.frame) { live.delete(this.frame); this.frame = null; }
      this.replaceChildren();
    }

    async load() {
      this.classList.remove('gone');
      const status = await fetch('/api/show/' + this.showId).then(r => r.status, () => 0);
      if (!this.isConnected || this.frame) return;
      if (status !== 200) return this.missing(status);
      this.frame = page(this.showId, this.label);
      live.set(this.frame, this);
      this.frame.setAttribute('scrolling', 'no');
      this.replaceChildren(this.frame, h('button', { class: 'show-open', title: 'open full screen', 'aria-label': `Open ${this.label} full screen`, onclick: () => full(this.showId, this.label) }, ico('full', 14)));
    }

    missing(status) {
      this.classList.add('gone');
      this.style.height = '';
      this.replaceChildren(h('b', null, this.label), h('span', { class: 'dim' }, status === 404 ? 'This chart is no longer kept' : 'The chart did not load'),
        ...(status === 404 ? [] : [h('button', { class: 'btn sm', onclick: () => this.load() }, 'Try again')]));
    }
  }
  customElements.define('bd-show', ShowBox);

  return { full };
})();
