'use strict';
FEAT.pictures = (() => {
  const MAX_ZOOM = 8, STEP = 1.5, TAP = 8, DOUBLE_MS = 300, HOLD_MS = 500, SWIPE = 60, DISMISS = 110, GONE_MS = 5000, MOVE_MS = 240;
  const sizes = new Map(), failed = new Map();
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  const urlOf = path => '/api/locate-file?image=1&p=' + encodeURIComponent(path);
  const nameOf = path => path.split('/').pop();

  const fitScale = (natural, stage) => Math.min(1, stage.width / natural.width, stage.height / natural.height);
  const clampAxis = (offset, size, room) => size <= room ? 0 : Math.max((room - size) / 2, Math.min((size - room) / 2, offset));
  function zoomAt(view, scale, point, natural, stage) {
    const next = Math.max(fitScale(natural, stage), Math.min(MAX_ZOOM, scale)), k = next / view.scale;
    return { scale: next, x: clampAxis(point.x - (point.x - view.x) * k, natural.width * next, stage.width), y: clampAxis(point.y - (point.y - view.y) * k, natural.height * next, stage.height) };
  }
  const panBy = (view, dx, dy, natural, stage) => zoomAt({ ...view, x: view.x + dx, y: view.y + dy }, view.scale, { x: 0, y: 0 }, natural, stage);
  const zoomed = (view, natural, stage) => view.scale > fitScale(natural, stage) * 1.001;

  async function asPng(url) {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = h('canvas', { width: img.naturalWidth, height: img.naturalHeight });
    canvas.getContext('2d').drawImage(img, 0, 0);
    return new Promise((done, refuse) => canvas.toBlob(blob => blob ? done(blob) : refuse(new Error('no picture')), 'image/png'));
  }

  async function copyPicture(url) {
    try {
      if (!window.isSecureContext) throw new Error('not a secure page');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': asPng(url) })]);
      toast('picture copied', 'ok');
    } catch { toast('Could not copy the picture here, use Download. Copying needs https or localhost and clipboard permission.', 'err'); }
  }

  const menu = (path, url, at, open) => openMenu({ type: 'contextmenu', clientX: at.clientX, clientY: at.clientY }, [
    { label: 'Open', icon: 'ext', onclick: open },
    ...(SHARED_CHAT.isVideo(path) ? [] : [{ label: 'Copy picture', icon: 'image', onclick: () => copyPicture(url) }]),
    { label: 'Copy link', icon: 'link', onclick: () => FEAT.preview.copy(location.origin + SHARED_CHAT.fileAddress(path)) },
    { label: 'Copy path', icon: 'copy', onclick: () => FEAT.preview.copy(path) },
    { label: 'Download', icon: 'download', onclick: () => FEAT.preview.download(path) },
  ]);
  const tileMenu = (tile, at) => menu(tile.dataset.path, urlOf(tile.dataset.path), at, () => tile.click());

  function keepPlace(el, change) {
    const sc = el.closest('.cscroll');
    if (!sc || CSS.supports('overflow-anchor', 'auto') || sc._scroll.following) { change(); return; }
    const height = sc.scrollHeight, above = el.getBoundingClientRect().top < sc.getBoundingClientRect().top;
    change();
    if (above) sc._scroll.by(sc.scrollHeight - height);
  }

  const px = value => value + 'px';
  const boxed = (el, width, height) => { el.style.width = px(width); el.style.height = px(height); };

  function note(fig, state) {
    if (fig.dataset.state === state) return;
    fig.dataset.state = state;
    fig.querySelector('.cnote')?.remove();
    const link = fig.querySelector('.cpic'), path = link.dataset.path;
    if (state === 'gone') fig.append(h('span', { class: 'cnote' }, SHARED_CHAT.visibleText(path)));
    if (state === 'failed') fig.append(h('span', { class: 'cnote' }, h('span', null, 'Could not load ' + SHARED_CHAT.visibleText(nameOf(path))),
      h('button', { type: 'button', class: 'btn sm ghost', onclick: () => { failed.delete(path); const img = link.firstElementChild; img.src = img.getAttribute('src'); layAll(); } }, 'Try again')));
  }

  function lay(box) {
    box.style.width = '';
    const room = box.clientWidth;
    if (!room) return;
    const figs = [...box.children];
    for (const fig of figs) note(fig, failed.get(fig.querySelector('.cpic').dataset.path)?.state || '');
    const present = figs.filter(fig => fig.dataset.state !== 'gone');
    const grid = present.length > 1 ? SHARED_CHAT.pictureGrid(present.length, room) : null;
    box.classList.toggle('grid', !!grid);
    box.style.gridTemplateColumns = grid ? `repeat(${grid.columns}, ${px(grid.width)})` : '';
    let width = grid ? grid.columns * grid.width + grid.gap * (grid.columns - 1) : 0;
    for (const fig of figs) {
      const link = fig.querySelector('.cpic'), img = link.firstElementChild, size = sizes.get(link.dataset.path), at = present.indexOf(fig);
      const wide = !!grid && grid.wideFirst && at === 0, more = grid && at === grid.shown - 1 ? grid.more : 0;
      fig.style.gridColumn = grid && (wide || at < 0) ? '1 / -1' : '';
      fig.classList.toggle('over', !!grid && at >= grid.shown);
      if (more) link.dataset.more = '+' + more; else delete link.dataset.more;
      link.setAttribute('aria-label', (SHARED_CHAT.isVideo(link.dataset.path) ? 'Video: ' : 'Picture: ') + img.alt + (more ? `, and ${more} more` : ''));
      if (size) img.loading = 'eager';
      img.style.cssText = '';
      if (grid) { boxed(link, wide ? width : grid.width, grid.height); continue; }
      const tile = SHARED_CHAT.pictureTile(size || null, room);
      boxed(link, tile.width, tile.height);
      if (tile.picture) { boxed(img, tile.picture.width, tile.picture.height); img.style.marginTop = px(Math.max(0, (tile.height - tile.picture.height) / 2)); }
      if (at === 0) width = ['gone', 'failed'].includes(fig.dataset.state) ? room : Math.max(tile.width, fig.querySelector('figcaption') ? Math.min(room, 220) : 0);
    }
    box.style.width = px(width || room);
  }
  const layAll = () => { for (const box of document.querySelectorAll('bd-pics')) keepPlace(box, () => lay(box)); };

  class PictureRow extends HTMLElement {
    connectedCallback() {
      for (const link of this.querySelectorAll('.cpic')) if (Date.now() - failed.get(link.dataset.path)?.at > GONE_MS) failed.delete(link.dataset.path);
      lay(this);
      const widths = new Map();
      this.watch = new ResizeObserver(entries => {
        let changed = false;
        for (const { target, contentRect } of entries) if (widths.get(target) !== contentRect.width) { widths.set(target, contentRect.width); changed = true; }
        if (changed) requestAnimationFrame(() => keepPlace(this, () => lay(this)));
      });
      this.watch.observe(this);
      this.watch.observe(this.closest('.conv') || this.parentElement);
    }
    disconnectedCallback() { this.watch.disconnect(); }
  }
  customElements.define('bd-pics', PictureRow);

  document.addEventListener('load', ev => {
    if (!ev.target.matches?.('.cpic > img')) return;
    const path = ev.target.parentElement.dataset.path, box = ev.target.closest('bd-pics');
    failed.delete(path);
    sizes.set(path, { width: ev.target.naturalWidth, height: ev.target.naturalHeight });
    keepPlace(box, () => lay(box));
  }, true);

  document.addEventListener('error', async ev => {
    if (!ev.target.matches?.('.cpic > img')) return;
    const path = ev.target.parentElement.dataset.path;
    const gone = await fetch('/api/locate-file?p=' + encodeURIComponent(path)).then(r => r.status === 404, () => false);
    failed.set(path, { state: gone ? 'gone' : SHARED_CHAT.isVideo(path) ? 'plain' : 'failed', at: Date.now() });
    layAll();
  }, true);

  document.addEventListener('contextmenu', ev => {
    const tile = ev.target.closest?.('.cpic, .timg'); if (!tile) return;
    ev.preventDefault();
    const box = tile.getBoundingClientRect();
    tileMenu(tile, ev.clientX ? ev : { clientX: box.left, clientY: box.bottom });
  });

  let closeOpen = null;

  async function viewPicture(first, path, gallery, opener) {
    closeOpen?.(false);
    const m = $('#modal'), from = document.activeElement, scope = opener?.closest('.turn, .ttext');
    let list = gallery.includes(path) ? gallery : [path], shown = path, where = first, img = null, clip = null, natural = null, view = { scale: 1, x: 0, y: 0 }, request = 0, gesture = null, tapped = null, held = false;
    const points = new Map();
    const tileOf = p => [...(scope || document).querySelectorAll('.cpic, .timg')].find(tile => tile.dataset.path === p);
    const captionOf = p => tileOf(p)?.dataset.alt || '';
    const stage = h('div', { class: 'pvx-stage' });
    const name = h('b'), count = h('span');
    const button = (label, icon, onclick, cls = '') => h('button', { type: 'button', class: 'pvx-btn ' + cls, title: label, 'aria-label': label, onclick }, ico(icon, 18));
    const tabLink = navigator.standalone ? null : h('a', { class: 'pvx-btn', target: '_blank', rel: 'noopener', title: 'open in a new tab', 'aria-label': 'open in a new tab' }, ico('ext', 18));
    const saveLink = h('a', { class: 'pvx-btn', title: 'download', 'aria-label': 'download' }, ico('download', 18));
    const rawUrl = inline => FEAT.preview.rawUrl(where, inline);
    const prev = button('previous picture', 'chevronLeft', () => move(-1), 'pvx-arrow pvx-prev');
    const next = button('next picture', 'chevronRight', () => move(1), 'pvx-arrow pvx-next');
    const closer = button('close (Esc)', 'x', () => close());
    const box = h('div', { class: 'pvx', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'picture viewer', tabindex: '-1' }, stage,
      h('div', { class: 'pvx-top' }, h('div', { class: 'pvx-name' }, name, count),
        h('div', { class: 'pvx-tools' },
          button('copy picture', 'image', () => copyPicture(rawUrl(true)), 'pvx-still'),
          button('copy link', 'link', () => FEAT.preview.copy(location.origin + SHARED_CHAT.fileAddress(shown))),
          saveLink,
          FEAT.draw ? button('draw on this picture and attach it', 'pencil', () => FEAT.preview.drawOn(where), 'pvx-still') : null,
          tabLink, closer)),
      prev, next);

    const room = () => ({ width: stage.clientWidth, height: stage.clientHeight });
    const transform = v => `translate(-50%, -50%) translate(${v.x}px, ${v.y}px) scale(${v.scale})`;
    const show = v => {
      view = v;
      if (!img) return;
      img.style.transform = transform(view);
      img.style.opacity = '';
      stage.classList.toggle('zoomed', zoomed(view, natural, room()));
    };
    const fit = () => show({ scale: fitScale(natural, room()), x: 0, y: 0 });
    const zoom = (scale, point = { x: 0, y: 0 }) => { if (img) show(zoomAt(view, scale, point, natural, room())); };
    const toggle = point => { if (img) zoom(zoomed(view, natural, room()) ? 0 : 1, point); };
    const local = ev => { const r = stage.getBoundingClientRect(); return { x: ev.clientX - r.left - r.width / 2, y: ev.clientY - r.top - r.height / 2 }; };
    const toTile = (rect, size) => {
      const middle = stage.getBoundingClientRect();
      return transform({ scale: rect.width / size.width, x: rect.left + rect.width / 2 - middle.left - middle.width / 2, y: rect.top + rect.height / 2 - middle.top - middle.height / 2 });
    };

    function describe() {
      const caption = captionOf(shown), at = list.indexOf(shown);
      name.textContent = caption || SHARED_CHAT.visibleText(where.name);
      name.title = SHARED_CHAT.visibleText(shown);
      count.textContent = list.length > 1 ? `${at + 1} of ${list.length}` : '';
      for (const el of [prev, next]) el.classList.toggle('hidden', list.length < 2);
      if (tabLink) tabLink.href = rawUrl(true);
      saveLink.href = rawUrl(false); saveLink.download = where.name;
    }

    function dropClip() {
      if (!clip) return;
      const old = clip;
      clip = null;
      old.pause(); old.removeAttribute('src'); old.load();
    }
    function fitClip() {
      const size = clip.videoWidth ? { width: clip.videoWidth, height: clip.videoHeight } : sizes.get(shown) || { width: 16, height: 9 };
      const scale = Math.min(room().width / size.width, room().height / size.height);
      boxed(clip, size.width * scale, size.height * scale);
    }
    function play() {
      const video = clip = h('video', { controls: true, autoplay: true, playsinline: true, poster: urlOf(shown), 'aria-label': captionOf(shown) || where.name });
      const refuse = () => {
        if (clip !== video) return;
        dropClip();
        stage.replaceChildren(h('div', { class: 'pvx-note' }, h('span', null, 'This browser cannot play this video. ', h('a', { href: rawUrl(false), download: where.name }, 'Download it'))));
      };
      video.addEventListener('loadedmetadata', () => { if (clip !== video) return; if (video.videoWidth) fitClip(); else refuse(); });
      video.addEventListener('error', refuse);
      video.src = rawUrl(true);
      stage.classList.remove('wait', 'zoomed');
      stage.replaceChildren(video);
      fitClip();
      video.focus({ preventScroll: true });
    }

    async function load(step) {
      const run = ++request, pic = new Image();
      dropClip();
      describe();
      box.classList.toggle('clip', SHARED_CHAT.isVideo(where.name));
      if (SHARED_CHAT.isVideo(where.name)) { play(); return; }
      pic.draggable = false; pic.alt = captionOf(shown) || where.name;
      stage.classList.add('wait');
      const ok = await new Promise(done => { pic.onload = () => done(true); pic.onerror = () => done(false); pic.src = rawUrl(true); });
      if (run !== request || !box.isConnected) return;
      stage.classList.remove('wait', 'zoomed');
      if (!ok) { img = null; stage.replaceChildren(h('div', { class: 'pvx-note' }, 'could not load this picture')); return; }
      img = pic;
      natural = { width: img.naturalWidth || 512, height: img.naturalHeight || 512 };
      img.style.width = px(natural.width); img.style.height = px(natural.height);
      stage.replaceChildren(img);
      fit();
      if (calm.matches) return;
      const rect = step ? null : tileOf(shown)?.getBoundingClientRect();
      const start = step ? transform({ ...view, x: view.x + 40 * step }) : rect?.width ? toTile(rect, natural) : transform({ ...view, scale: view.scale * .96 });
      img.animate([{ transform: start, opacity: .3 }, { transform: transform(view), opacity: 1 }], { duration: MOVE_MS, easing: EASE });
    }

    async function move(step) {
      if (list.length < 2) return;
      const run = ++request, target = list[(list.indexOf(shown) + step + list.length) % list.length];
      stage.classList.add('wait');
      const found = await api('locate-file?p=' + encodeURIComponent(target)).catch(e => ({ error: e.message, gone: e.status === 404 }));
      if (run !== request || !box.isConnected) return;
      if (found.error) {
        show(view);
        if (!found.gone) { stage.classList.remove('wait'); toast('Could not load the picture: ' + found.error, 'err'); return; }
        list = list.filter(p => p !== target);
        describe();
        stage.classList.remove('wait');
        move(step);
        return;
      }
      shown = target; where = found; img = null;
      load(step);
    }

    function stop() {
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      clearTimeout(gesture?.timer);
      closeOpen = null;
    }
    function close(animate = true) {
      request++;
      stop();
      dropClip();
      if (UI.menuOpen) closeMenu();
      const tile = tileOf(shown), back = tile?.getClientRects().length ? tile : opener?.isConnected ? opener : from;
      const start = img?.getBoundingClientRect(), end = back === tile ? tile.getBoundingClientRect() : null;
      m.replaceChildren(); m.classList.add('hidden');
      back?.focus?.({ preventScroll: true });
      if (!animate || calm.matches || !start || !end) return;
      const ghost = h('img', { class: 'pvx-ghost', alt: '', src: img.src });
      ghost.style.left = px(start.left); ghost.style.top = px(start.top); boxed(ghost, start.width, start.height);
      document.body.append(ghost);
      ghost.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${end.left - start.left}px, ${end.top - start.top}px) scale(${end.width / start.width}, ${end.height / start.height})`, opacity: .2 }], { duration: MOVE_MS, easing: EASE }).onfinish = () => ghost.remove();
    }

    function onKey(e) {
      if (!box.isConnected || m.classList.contains('hidden')) { stop(); return; }
      if (document.querySelector('.drawx')) return;
      const take = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.key === 'Escape') { take(); if (UI.menuOpen) closeMenu(); else close(); return; }
      if (e.key === 'Tab') {
        const stops = [...box.querySelectorAll('a[href], button, video')].filter(el => el.getClientRects().length), at = stops.indexOf(document.activeElement);
        take();
        stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || (clip && list.length < 2)) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { take(); move(e.key === 'ArrowRight' ? 1 : -1); }
      else if (e.key === '+' || e.key === '=') { take(); zoom(view.scale * STEP); }
      else if (e.key === '-') { take(); zoom(view.scale / STEP); }
      else if (e.key === '0') { take(); if (img) fit(); }
    }
    function onResize() { if (clip) fitClip(); else if (img) show(zoomed(view, natural, room()) ? zoomAt(view, view.scale, { x: 0, y: 0 }, natural, room()) : { scale: fitScale(natural, room()), x: 0, y: 0 }); }

    const spread = () => {
      const [a, b] = [...points.values()];
      return { length: Math.hypot(a.x - b.x, a.y - b.y) || 1, middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    const openMenuAt = ev => menu(shown, rawUrl(true), ev, () => window.open(rawUrl(true), '_blank', 'noopener'));
    stage.addEventListener('pointerdown', ev => {
      if (ev.button !== 0 || ev.target.closest('video, a')) return;
      if (UI.menuOpen) { closeMenu(); return; }
      try { stage.setPointerCapture(ev.pointerId); } catch {}
      points.set(ev.pointerId, local(ev));
      clearTimeout(gesture?.timer);
      if (points.size === 2) { gesture = { pinch: spread(), view, moved: true }; show(view); return; }
      held = false;
      const g = gesture = { start: local(ev), view, moved: false, onPicture: ev.target === img, axis: '' };
      if (ev.pointerType !== 'mouse') g.timer = setTimeout(() => { held = g.moved = g.held = true; openMenuAt(ev); }, HOLD_MS);
    });
    stage.addEventListener('touchend', ev => { if (held && ev.cancelable) ev.preventDefault(); });
    stage.addEventListener('pointermove', ev => {
      if (!points.has(ev.pointerId) || !gesture || !img) return;
      points.set(ev.pointerId, local(ev));
      if (gesture.pinch) {
        if (points.size < 2) return;
        const now = spread(), from = gesture.pinch;
        const scaled = zoomAt(gesture.view, gesture.view.scale * now.length / from.length, from.middle, natural, room());
        show(panBy(scaled, now.middle.x - from.middle.x, now.middle.y - from.middle.y, natural, room()));
        return;
      }
      const at = local(ev), dx = at.x - gesture.start.x, dy = at.y - gesture.start.y;
      if (gesture.held || (!gesture.moved && Math.hypot(dx, dy) < TAP)) return;
      gesture.moved = true;
      clearTimeout(gesture.timer);
      if (zoomed(gesture.view, natural, room())) { show(panBy(gesture.view, dx, dy, natural, room())); return; }
      if (ev.pointerType === 'mouse' || gesture.done) return;
      gesture.axis ||= Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      gesture.dx = dx; gesture.dy = dy;
      if (gesture.axis === 'x' && list.length > 1) img.style.transform = transform({ ...view, x: view.x + dx });
      else if (gesture.axis === 'y' && dy > 0) { img.style.transform = transform({ ...view, y: view.y + dy }); img.style.opacity = String(Math.max(.3, 1 - dy / 400)); }
    });
    const lift = (ev, cancelled) => {
      if (!points.delete(ev.pointerId) || !gesture) return;
      const g = gesture;
      clearTimeout(g.timer);
      if (points.size) { const [rest] = points.values(); gesture = { start: rest, view, moved: true, done: true, axis: '' }; return; }
      gesture = null;
      if (cancelled || g.held) { show(view); return; }
      if (!g.moved) {
        if (ev.pointerType === 'mouse') { if (g.onPicture) toggle(local(ev)); else close(); return; }
        const at = local(ev), again = tapped && ev.timeStamp - tapped.time < DOUBLE_MS && Math.hypot(at.x - tapped.at.x, at.y - tapped.at.y) < TAP * 4;
        tapped = again ? null : { time: ev.timeStamp, at };
        if (again) toggle(at);
      } else if (g.axis === 'x' && Math.abs(g.dx) >= SWIPE && list.length > 1) move(g.dx < 0 ? 1 : -1);
      else if (g.axis === 'y' && g.dy >= DISMISS) close();
      else show(view);
    };
    stage.addEventListener('pointerup', ev => lift(ev, false));
    stage.addEventListener('pointercancel', ev => lift(ev, true));
    stage.addEventListener('wheel', ev => {
      ev.preventDefault();
      zoom(view.scale * Math.exp(-ev.deltaY * (ev.deltaMode ? 16 : 1) * (ev.ctrlKey ? .01 : .0015)), local(ev));
    }, { passive: false });
    stage.addEventListener('contextmenu', ev => {
      ev.preventDefault();
      clearTimeout(gesture?.timer);
      if (gesture) held = gesture.moved = gesture.held = true;
      openMenuAt(ev);
    });

    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    closeOpen = close;
    m.replaceChildren(box); m.onclick = null; m.classList.remove('hidden');
    closer.focus({ preventScroll: true });
    load(0);
  }

  return { viewPicture, tileMenu, copyPicture, fitScale, zoomAt, panBy };
})();
