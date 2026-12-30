'use strict';
FEAT.files = (() => {
  const running = new Map();
  const isPicture = path => /\.(png|jpe?g|gif|webp)$/i.test(path);
  const urlOf = (path, small) => `/api/locate-file?image=1${small ? '&thumb=1' : ''}&p=` + encodeURIComponent(path);
  const attached = name => FEAT.quotes.load(name).filter(c => c.file);
  const waits = new Map();
  const listOf = name => running.get(name) || [];
  const uploading = name => listOf(name).some(u => !u.failed);
  const failed = name => listOf(name).some(u => u.failed);
  const holds = () => [...running].some(([name, list]) => list.some(u => !u.failed || (u.canRetry && claudeOf(name))));
  const waiting = name => waits.has(name);
  const lastPicture = name => attached(name).map(c => c.file).filter(isPicture).pop() || null;
  const typeOf = label => label.includes('.') ? label.split('.').pop().toUpperCase().slice(0, 5) : 'File';

  const card = label => h('span', { class: 'cfile-card' }, fileIcon(label), h('span', { class: 'cfile-t' }, h('b', null, label), h('span', null, typeOf(label))));
  const dropBtn = (label, onclick) => h('button', { class: 'cfile-x', type: 'button', title: 'remove', 'aria-label': 'Remove ' + label, onmousedown: ev => ev.preventDefault(), onclick }, ico('x', 12));

  function tile(name, chip) {
    const open = h('button', { class: 'cfile-open mpath', type: 'button', 'data-path': chip.file, title: 'open ' + chip.quote, onmousedown: ev => ev.preventDefault() });
    open.append(isPicture(chip.file) ? h('img', { src: urlOf(chip.file, true), alt: chip.quote, onerror: () => open.replaceChildren(card(chip.quote)) }) : card(chip.quote));
    return h('div', { class: 'cfile' }, open, dropBtn(chip.quote, () => { cancelSend(name); FEAT.quotes.remove(name, chip.id); }));
  }
  const loader = u => u.part > 0 && u.part < 1 ? h('span', { class: 'cfile-pct' }, Math.floor(u.part * 100) + '%') : h('span', { class: 'spin' });
  function runningTile(name, u) {
    return h('div', { class: 'cfile up' + (u.url ? '' : ' doc'), title: 'uploading ' + u.label }, h('span', { class: 'cfile-open' }, u.url ? h('img', { src: u.url, alt: u.label }) : card(u.label)), h('span', { class: 'cfile-load' }, loader(u)), h('span', { class: 'cfile-bar' }, h('i', { class: 'cfile-fill', style: `width:${u.part * 100}%` })), dropBtn(u.label, () => { cancelSend(name); finish(name, u); u.stop.abort(); }));
  }
  function failedTile(name, u) {
    return h('div', { class: 'cfile failed' }, h('div', { class: 'cfile-open' }, u.url ? h('img', { src: u.url, alt: u.label }) : null,
      h('span', { class: 'cfile-card' }, u.url ? null : fileIcon(u.label), h('span', { class: 'cfile-t' }, h('b', null, u.label), h('span', { class: 'cfile-err', title: u.failed }, u.failed)),
        u.canRetry ? h('button', { class: 'btn sm cfile-again', type: 'button', 'aria-label': 'Try again: ' + u.label, onmousedown: ev => ev.preventDefault(), onclick: () => retry(name, u) }, 'Try again') : null)),
    dropBtn(u.label, () => finish(name, u)));
  }

  function fill(el, name) {
    const items = [...attached(name).map(c => [c.id + c.file, () => tile(name, c)]), ...listOf(name).map(u => u.failed ? [u.id + 'failed', () => failedTile(name, u)] : [u.id, () => runningTile(name, u)])];
    const grew = items.length > el._els.size;
    const els = new Map(items.map(([key, make]) => [key, el._els.get(key) || make()]));
    el._els = els;
    syncChildren(el, [...els.values()]);
    el.classList.toggle('hidden', !els.size);
    if (grew) el.scrollTo?.(el.scrollWidth, el.scrollHeight);
  }
  const traysOf = name => [...document.querySelectorAll('.cfiles')].filter(el => el.dataset.files === name);
  const paint = name => traysOf(name).forEach(el => { fill(el, name); el.closest('.cbox2')?._c?.sync(); });
  function advance(name, u, part) {
    u.part = part;
    for (const el of traysOf(name)) {
      const up = el._els.get(u.id);
      if (!up) continue;
      up.querySelector('.cfile-load').replaceChildren(loader(u));
      up.querySelector('.cfile-fill').style.width = part * 100 + '%';
    }
  }
  function tray(name) {
    const el = h('div', { class: 'cfiles', 'data-files': name });
    el._els = new Map();
    fill(el, name);
    return el;
  }

  function sendWhenIn(name, go) {
    waits.set(name, go);
    paint(name);
  }
  function cancelSend(name) {
    if (waits.delete(name)) paint(name);
  }

  function finish(name, u) {
    if (u.ended) return;
    u.ended = true;
    running.set(name, listOf(name).filter(x => x !== u));
    if (u.url) URL.revokeObjectURL(u.url);
    const go = uploading(name) ? null : waits.get(name);
    if (go) waits.delete(name);
    paint(name);
    if (go) go();
  }
  function fail(name, u, message) {
    if (u.ended) return;
    const held = waits.delete(name);
    Object.assign(u, { failed: message, canRetry: !tooBigToUpload(u.file) });
    toast('upload failed: ' + message + (held ? '. Your message was not sent' : ''), 'err');
    paint(name);
  }
  async function start(name, u) {
    if (u.ended || u.failed) return;
    try {
      const path = await uploadFile(u.file, { session: name, onProgress: part => advance(name, u, part), signal: u.stop.signal });
      if (!u.ended && !FEAT.quotes.swapFile(name, u.instead, path)) FEAT.quotes.addFile(name, path, u.label);
      finish(name, u);
    } catch (e) { fail(name, u, e.message); }
  }
  function retry(name, u) {
    Object.assign(u, { failed: null, part: 0 });
    paint(name);
    return start(name, u);
  }
  async function upload(name, files, instead) {
    const started = files.map(file => ({ id: 'up' + Math.random().toString(36).slice(2), file, instead, label: file.name || 'image', url: /^image\/(png|jpeg|gif|webp)$/.test(file.type) ? URL.createObjectURL(file) : null, part: 0, failed: null, canRetry: false, ended: false, stop: new AbortController() }));
    running.set(name, [...listOf(name), ...started]);
    paint(name);
    for (const u of started) if (tooBigToUpload(u.file)) fail(name, u, tooBigToUpload(u.file));
    for (const u of started) await start(name, u);
  }

  return { tray, paint, upload, uploading, failed, waiting, sendWhenIn, cancelSend, holds, lastPicture, urlOf };
})();
