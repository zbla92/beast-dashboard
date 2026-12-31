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

  const copy = async text => { const ok = await copyText(text); toast(ok ? 'copied' : 'copy failed', ok ? 'ok' : 'err'); };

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
    if (media === 'pdf') { body.replaceChildren(keysStayOnPage(h('iframe', { class: 'fmedia pdf', src: url, title: where.name }))); return; }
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

  function showBox(head, body) {
    const m = $('#modal'); m.classList.remove('hidden');
    const stopListening = () => { document.removeEventListener('keydown', onKey, true); current.close = null; };
    const close = () => { current.request++; stopListening(); m.replaceChildren(); m.classList.add('hidden'); };
    const onKey = e => {
      if (!box.isConnected || m.classList.contains('hidden')) { stopListening(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    };
    document.addEventListener('keydown', onKey, true);
    current.close = close;
    const box = h('div', { class: 'box dlx fpv' },
      h('div', { class: 'sh' },
        ...head,
        h('button', { class: 'btn sm ghost icon', title: 'close (Esc)', 'aria-label': 'close', onclick: close }, ico('x', 15))),
      body,
      h('button', { class: 'fpv-close', title: 'close', 'aria-label': 'close', onclick: close }, ico('x', 22)));
    m.replaceChildren(box); m.onclick = e => { if (e.target === m) close(); };
    return close;
  }

  async function open(abs, line, gallery = [], opener = null) {
    const request = ++current.request;
    const where = await api('locate-file?p=' + encodeURIComponent(abs)).catch(e => ({ error: e.message }));
    if (request !== current.request) return;
    if (where.error) { toast(where.error, 'err'); return; }
    current.close?.();
    if (['img', 'video'].includes(mediaOf(where.name))) { FEAT.pictures.viewPicture(where, abs, gallery, opener); return; }
    const copyBtn = h('button', { class: 'btn sm ghost icon hidden', title: 'copy the whole file', 'aria-label': 'copy the whole file' }, ico('copy', 15));
    const showCopy = text => {
      copyBtn.classList.remove('hidden');
      copyBtn.onclick = () => copy(text);
    };
    const title = h('div', { class: 'fpv-title' });
    const tabLink = navigator.standalone ? null : h('a', { class: 'btn sm ghost icon', target: '_blank', rel: 'noopener', title: 'open in a new tab', 'aria-label': 'open in a new tab' }, gico('↗', 15));
    const saveLink = h('a', { class: 'btn sm ghost icon', title: 'download', 'aria-label': 'download' }, ico('download', 15));
    const describe = () => {
      title.replaceChildren(h('b', { title: where.name }, where.name), h('span', { class: 'dim', title: abs }, shortPath(abs) + ' · ' + fmtB(where.size)));
      if (tabLink) tabLink.href = rawUrl(where, true);
      saveLink.href = rawUrl(where, false); saveLink.download = where.name;
    };
    describe();
    const body = h('div', { class: 'fpv-body' });
    const close = showBox([fileIcon(where.name), title, copyBtn, tabLink, saveLink], body);
    body.onclick = e => { if (e.target.matches('div.fmedia')) close(); };
    await fillBody(body, where, line, showCopy);
  }

  async function openFolder(abs) {
    const request = ++current.request;
    const ask = extra => api('locate-file?p=' + encodeURIComponent(abs) + extra).catch(() => null);
    const [file, folder] = await Promise.all([ask(''), ask('&folder=1')]);
    if (request !== current.request) return;
    if (file) { openPath(abs); return; }
    current.close?.();
    const tree = h('div', { class: 'ftree fpv-tree' });
    const title = h('div', { class: 'fpv-title' }, h('b', { title: abs }, abs.split('/').pop()), h('span', { class: 'dim', title: abs }, shortPath(abs)));
    const close = showBox([ico('folderOpen', 16), title], h('div', { class: 'fpv-body' }, tree));
    if (folder) {
      const base = folder.rel ? abs.slice(0, -folder.rel.length) : abs + '/';
      const onFile = e => { close(); openPath(base + e.path); };
      FEAT.code.tree({ id: folder.id }, { st: { open: new Set() }, key: 'bd.preview.fopen', onFile }, folder.rel, tree, 0);
      return;
    }
    const inside = S.projects.filter(p => p.path.startsWith(abs + '/'));
    tree.append(...inside.filter(p => !inside.some(o => p.path.startsWith(o.path + '/'))).map(p =>
      h('div', { class: 'frow dir', title: p.path, onclick: () => openFolder(p.path) }, h('span', { class: 'fcaret' }, ico('chevronRight', 12)), h('span', { class: 'fico' }, ico('folder', 15)), h('span', { class: 'fname' }, p.path.slice(abs.length + 1)))));
  }

  const openPath = (path, line, gallery, opener) => {
    if (!mediaOf(path) && !isHtml(path) && FEAT.peek.open(path, line)) return;
    open(path, line, gallery, opener);
  };

  function openLink(href) {
    const { path, line } = SHARED_CHAT.fileOf(href), abs = chatFilePath(path);
    if (abs) openPath(abs, line || 0);
    else toast('not in a project, Downloads or uploads', 'err');
  }

  async function download(path) {
    const where = await api('locate-file?p=' + encodeURIComponent(path)).catch(e => ({ error: e.message }));
    if (where.error) { toast(where.error, 'err'); return; }
    h('a', { href: rawUrl(where, false), download: where.name }).click();
  }

  function linkMenu(link, at) {
    const { path, pull, folder } = link.dataset, line = +link.dataset.line || 0, card = pull && FEAT.pulls.card(pull);
    openMenu({ type: 'contextmenu', clientX: at.clientX, clientY: at.clientY }, folder ? [
      { label: 'Open', icon: 'folderOpen', onclick: () => openFolder(path) },
      { label: 'Copy path', icon: 'copy', onclick: () => copy(path) },
    ] : path ? [
      { label: 'Open', icon: 'ext', onclick: () => openPath(path, line) },
      { label: 'Copy path', icon: 'copy', onclick: () => copy(path) },
      { label: 'Copy link', icon: 'link', onclick: () => copy(location.origin + SHARED_CHAT.fileAddress(path, line)) },
      { label: 'Download', icon: 'download', onclick: () => download(path) },
    ] : [
      ...(card ? [{ el: card }] : []),
      { label: 'Open', icon: 'ext', onclick: () => link.click() },
      { label: 'Copy link', icon: 'link', onclick: () => copy(link.getAttribute('href')) },
    ]);
  }

  document.addEventListener('click', ev => {
    const hit = ev.target.closest?.('.mcopy, .mpath'); if (!hit) return;
    ev.preventDefault(); ev.stopPropagation();
    if (hit.classList.contains('mcopy')) { copyBlock(hit); return; }
    if (hit.dataset.folder) { openFolder(hit.dataset.path); return; }
    openPath(hit.dataset.path, +hit.dataset.line || 0, imagesOf(hit), hit);
  }, true);

  document.addEventListener('contextmenu', ev => {
    const link = ev.target.closest?.('a.mlink'); if (!link) return;
    ev.preventDefault();
    linkMenu(link, ev);
  });

  const isPicture = path => /\.(png|jpe?g|gif|webp)$/i.test(path);
  const imagesOf = hit => {
    const tool = hit.classList.contains('timg');
    const scope = tool ? hit.closest('.conv') || document : hit.closest('.turn, .ttext') || hit.parentElement;
    const found = [...new Set([...scope.querySelectorAll(tool ? '.timg' : '.cpic')].map(x => x.dataset.path))];
    return found.includes(hit.dataset.path) ? found : [];
  };
  const thumbs = new IntersectionObserver(entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      thumbs.unobserve(en.target);
      const path = en.target.dataset.path;
      en.target.append(h('img', { src: '/api/locate-file?image=1&thumb=1&p=' + encodeURIComponent(path), alt: path.split('/').pop(), onerror: () => en.target.remove() }));
    }
  }, { rootMargin: '200px' });

  function toolImage(t) {
    if (t.name !== 'Read' || !t.file || !t.done || t.error || !isPicture(t.file)) return null;
    const thumb = h('button', { class: 'timg mpath', 'data-path': t.file, title: 'open ' + t.file.split('/').pop() });
    thumbs.observe(thumb);
    return thumb;
  }

  return { toolImage, copyText, copy, rawUrl, download, drawOn, openLink, linkMenu };

})();
