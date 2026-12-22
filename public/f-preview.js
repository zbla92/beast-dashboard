'use strict';
FEAT.preview = (() => {
  const rawUrl = (where, inline) => `/api/download/${where.id}?path=${encodeURIComponent(where.rel)}${inline ? '&inline=1' : ''}`;
  const copyWithoutClipboardApi = text => {
    const ta = h('textarea', { class: 'fpv-copybuf', readonly: true }); ta.value = text; document.body.append(ta); ta.select(); ta.setSelectionRange(0, text.length);
    try { return document.execCommand('copy'); } catch { return false; } finally { ta.remove(); }
  };
  const copyText = async text => {
    if (navigator.clipboard && window.isSecureContext) { try { await navigator.clipboard.writeText(text); return true; } catch {} }
    return copyWithoutClipboardApi(text);
  };

  async function copyBlock(btn) {
    const ok = await copyText(btn.parentElement.querySelector('pre').textContent);
    if (!ok) { toast('copy failed', 'err'); return; }
    btn.replaceChildren(ico('check', 14)); btn.classList.add('ok');
    setTimeout(() => { btn.replaceChildren(ico('copy', 14)); btn.classList.remove('ok'); }, 1400);
  }

  const truncatedNote = () => h('div', { class: 'dim' }, '… truncated (2 MB shown) — download for the whole file');
  const textView = (read, name, line) => {
    return h('div', { class: 'fpv-text' }, FEAT.code.lines(read.text, langOf(name), { line }), read.truncated ? truncatedNote() : null);
  };
  const sandboxedFrame = (url, title) => { const frame = h('iframe', { class: 'fmedia pdf', title }); frame.setAttribute('sandbox', ''); frame.src = url; return keysStayOnPage(frame); };
  const shortPath = abs => abs.replace(S.host.home + '/', '~/');
  const isMarkdown = name => /\.(md|markdown)$/i.test(name);
  const isHtml = name => /\.html?$/i.test(name);

  async function fillBody(body, where, line, showCopy) {
    const url = rawUrl(where, true), media = mediaOf(where.name);
    if (media === 'img') { body.replaceChildren(h('div', { class: 'fmedia' }, h('img', { src: url, alt: where.name }))); return; }
    if (media === 'pdf') { body.replaceChildren(keysStayOnPage(h('iframe', { class: 'fmedia pdf', src: url, title: where.name }))); return; }
    if (media === 'video') { body.replaceChildren(h('div', { class: 'fmedia' }, h('video', { src: url, controls: true }))); return; }
    if (isHtml(where.name)) { body.replaceChildren(sandboxedFrame(url, where.name)); return; }
    body.replaceChildren(h('div', { class: 'dim fpv-note' }, 'loading…'));
    const read = await api(`read/${where.id}?path=${encodeURIComponent(where.rel)}`).catch(e => ({ error: e.message }));
    if (read.error) { body.replaceChildren(h('div', { class: 'dim fpv-note' }, read.error)); return; }
    if (read.binary) { body.replaceChildren(h('div', { class: 'dim fpv-note' }, 'no preview for this file type — use download')); return; }
    if (!read.truncated) showCopy(read.text);
    if (isMarkdown(where.name) && !line) { body.replaceChildren(h('div', { class: 'ttext fpv-md', html: mdLite(read.text) }), read.truncated ? truncatedNote() : ''); return; }
    body.replaceChildren(textView(read, where.name, line));
    body.querySelector('.hit')?.scrollIntoView({ block: 'center' });
  }

  const current = { request: 0, close: null };

  async function drawOn(where) {
    const blob = await FEAT.draw.edit(rawUrl(where, true));
    if (!blob) return;
    const name = where.name.replace(/\.\w+$/, '') + '-drawn.png';
    const composer = [...document.querySelectorAll('.cbox2')].find(el => el._c && el.getClientRects().length)?._c;
    if (composer) { composer.attachFiles([new File([blob], name, { type: 'image/png' })]); return; }
    const link = h('a', { href: URL.createObjectURL(blob), download: name });
    link.click(); URL.revokeObjectURL(link.href);
    toast('no chat is open — downloaded the drawing instead', 'ok');
  }

  const beside = (gallery, abs, step) => gallery[(gallery.indexOf(abs) + step + gallery.length) % gallery.length];

  async function open(abs, line, gallery = [], step = 0) {
    const request = ++current.request;
    const where = await api('locate-file?p=' + encodeURIComponent(abs)).catch(e => ({ error: e.message }));
    if (request !== current.request) return;
    if (where.error) {
      if (step && gallery.length > 1) open(beside(gallery, abs, step), 0, gallery.filter(p => p !== abs), step);
      else toast(where.error, 'err');
      return;
    }
    current.close?.();
    const m = $('#modal'); m.classList.remove('hidden');
    const stopListening = () => { document.removeEventListener('keydown', onKey, true); current.close = null; };
    const close = () => { stopListening(); m.replaceChildren(); m.classList.add('hidden'); };
    const canBrowse = gallery.includes(abs) && gallery.length > 1;
    const move = by => open(beside(gallery, abs, by), 0, gallery, by);
    const onKey = e => {
      if (!box.isConnected || m.classList.contains('hidden')) { stopListening(); return; }
      if (document.querySelector('.drawx')) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step || !canBrowse || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest?.('video, iframe')) return;
      e.preventDefault(); e.stopPropagation();
      move(step);
    };
    document.addEventListener('keydown', onKey, true);
    current.close = close;
    const copyBtn = h('button', { class: 'btn sm ghost icon hidden', title: 'copy the whole file', 'aria-label': 'copy the whole file' }, ico('copy', 15));
    const showCopy = text => {
      copyBtn.classList.remove('hidden');
      copyBtn.onclick = async () => { const ok = await copyText(text); toast(ok ? 'copied' : 'copy failed', ok ? 'ok' : 'err'); };
    };
    const drawBtn = FEAT.draw && isPicture(where.name) ? h('button', { class: 'btn sm ghost icon', title: 'draw on this image and attach it to the chat', 'aria-label': 'draw on this image', onclick: () => drawOn(where) }, ico('pencil', 15)) : null;
    const body = h('div', { class: 'fpv-body' });
    const box = h('div', { class: 'box dlx fpv' },
      h('div', { class: 'sh' },
        fileIcon(where.name),
        h('div', { class: 'fpv-title' }, h('b', { title: where.name }, where.name), h('span', { class: 'dim', title: abs }, shortPath(abs) + ' · ' + fmtB(where.size))),
        canBrowse ? h('button', { class: 'btn sm icon fpv-prev', title: 'previous image', 'aria-label': 'Previous image', onclick: () => move(-1) }, '←') : null,
        canBrowse ? h('button', { class: 'btn sm icon fpv-next', title: 'next image', 'aria-label': 'Next image', onclick: () => move(1) }, '→') : null,
        drawBtn,
        copyBtn,
        navigator.standalone ? null : h('a', { class: 'btn sm ghost icon', href: rawUrl(where, true), target: '_blank', rel: 'noopener', title: 'open in a new tab', 'aria-label': 'open in a new tab' }, gico('↗', 15)),
        h('a', { class: 'btn sm ghost icon', href: rawUrl(where, false), download: where.name, title: 'download', 'aria-label': 'download' }, ico('download', 15)),
        h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', 'aria-label': 'close', onclick: close }, ico('x', 15))),
      body,
      h('button', { class: 'fpv-close', title: 'close', 'aria-label': 'close', onclick: close }, ico('x', 22)));
    body.onclick = e => { if (e.target.matches('div.fmedia')) close(); };
    m.replaceChildren(box); m.onclick = e => { if (e.target === m) close(); };
    await fillBody(body, where, line, showCopy);
  }

  document.addEventListener('click', ev => {
    const hit = ev.target.closest?.('.mcopy, .mpath'); if (!hit) return;
    ev.preventDefault(); ev.stopPropagation();
    if (hit.classList.contains('mcopy')) { copyBlock(hit); return; }
    const path = hit.dataset.path, line = +hit.dataset.line || 0;
    if (!mediaOf(path) && !isHtml(path) && FEAT.peek.open(path, line)) return;
    open(path, line, imagesOf(hit));
  }, true);

  document.addEventListener('error', ev => { if (ev.target.matches?.('.chat-shot > img')) ev.target.parentElement.remove(); }, true);

  const isPicture = path => /\.(png|jpe?g|gif|webp)$/i.test(path);
  const imagesOf = hit => {
    const tool = hit.classList.contains('timg');
    if (!tool && !hit.querySelector('.chat-image')) return [];
    const scope = tool ? hit.closest('.conv') || document : hit.closest('.ttext') || hit.parentElement;
    return [...new Set([...scope.querySelectorAll(tool ? '.timg' : '.mpath:has(> .chat-image)')].map(x => x.dataset.path))];
  };
  const thumbs = new IntersectionObserver(entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      thumbs.unobserve(en.target);
      api('locate-file?p=' + encodeURIComponent(en.target.dataset.path)).then(where => { en.target.append(h('img', { src: rawUrl(where, true), alt: where.name, loading: 'lazy' })); }).catch(() => en.target.remove());
    }
  }, { rootMargin: '200px' });

  function toolImage(t) {
    if (t.name !== 'Read' || !t.file || !t.done || t.error || !isPicture(t.file)) return null;
    const thumb = h('button', { class: 'timg mpath', 'data-path': t.file, title: 'open ' + t.file.split('/').pop() });
    thumbs.observe(thumb);
    return thumb;
  }

  return { toolImage, copyText };

})();
