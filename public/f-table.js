'use strict';
FEAT.table = (() => {
  const FONT = 14, LINE = 20, PAD_X = 10, PAD_Y = 6, MARGIN = 16, MAX_COL = 320;
  const MAX_AREA = 16e6, MAX_SIDE = 16384, MIN_SCALE = .5;
  const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}\p{Emoji_Presentation}\ufe0f]/u;
  const ZERO = /^[\p{Mn}\p{Me}\p{Cf}]+$/u;

  const clusters = text => window.Intl?.Segmenter ? Array.from(new Intl.Segmenter().segment(text), x => x.segment) : Array.from(text);
  const widthOf = text => clusters(text).reduce((n, c) => n + (WIDE.test(c) ? 2 : ZERO.test(c) ? 0 : 1), 0);

  function runsOf(node, style = {}) {
    if (node.nodeType === 3) return [{ ...style, text: style.code ? node.textContent : node.textContent.replace(/<br\s*\/?>/gi, ' ') }];
    const tag = node.tagName.toUpperCase();
    if (tag === 'SVG' || node.classList.contains('fi')) return [];
    if (tag === 'BR') return [{ ...style, text: ' ' }];
    if (tag === 'IMG') return [{ ...style, text: node.getAttribute('alt') || '' }];
    const inner = { ...style, ...(tag === 'B' && { b: true }), ...(tag === 'CODE' && { code: true }), ...(tag === 'A' && { link: true }) };
    const runs = [...node.childNodes].flatMap(child => runsOf(child, inner));
    const url = tag === 'A' ? node.getAttribute('data-path') || node.getAttribute('href') : '';
    if (/^(?:https?:|\/)/.test(url) && runs.map(r => r.text).join('').trim() !== url) runs.push({ ...style, text: ` (${url})`, url: true });
    return runs;
  }
  const rowsOf = table => [...table.rows].map(row => [...row.cells].map(cell => runsOf(cell)));
  const columnsOf = rows => Array.from({ length: Math.max(...rows.map(r => r.length)) }, (_, i) => i);

  function textOf(rows) {
    const columns = columnsOf(rows);
    const cells = rows.map(row => columns.map(i => (row[i] || []).map(r => r.text).join('').replace(/\s+/g, ' ').trim()));
    const widths = columns.map(i => Math.max(3, ...cells.map(row => widthOf(row[i]))));
    const line = row => row.map((c, i) => c + ' '.repeat(widths[i] - widthOf(c))).join('  ').trimEnd();
    return [line(cells[0]), widths.map(w => '-'.repeat(w)).join('  '), ...cells.slice(1).map(line)].join('\n');
  }

  function wrap(runs, measure) {
    const lines = [[]];
    let x = 0, gap = null;
    const put = (run, text, width) => {
      if (x && x + (gap ? gap.width : 0) + width > MAX_COL) { lines.push([]); x = 0; gap = null; }
      if (gap && x) { lines.at(-1).push({ ...gap, x }); x += gap.width; }
      gap = null;
      lines.at(-1).push({ ...run, text, width, x }); x += width;
    };
    for (const run of runs) {
      if (run.url) continue;
      for (const token of run.text.split(/(\s+)/).filter(Boolean)) {
        if (!token.trim()) { gap = { ...run, text: ' ', width: measure(' ', run) }; continue; }
        const width = measure(token, run);
        if (width <= MAX_COL) { put(run, token, width); continue; }
        for (const c of clusters(token)) put(run, c, measure(c, run));
      }
    }
    return lines;
  }

  function layoutOf(rows, measure) {
    const columns = columnsOf(rows);
    const cells = rows.map((row, at) => columns.map(i => wrap(at ? row[i] || [] : (row[i] || []).map(r => ({ ...r, b: true })), measure)));
    const widths = columns.map(i => Math.ceil(Math.max(FONT, ...cells.map(row => Math.max(...row[i].map(l => l.reduce((n, p) => n + p.width, 0)))))) + PAD_X * 2);
    const heights = cells.map(row => Math.max(...row.map(lines => lines.length)) * LINE + PAD_Y * 2);
    const sum = list => list.reduce((n, v) => n + v, 0);
    return { cells, widths, heights, width: sum(widths) + MARGIN * 2, height: sum(heights) + MARGIN * 2 };
  }

  const scaleOf = (width, height) => {
    const scale = Math.min(2, Math.sqrt(MAX_AREA / (width * height)), MAX_SIDE / width, MAX_SIDE / height);
    return scale < MIN_SCALE ? 0 : scale;
  };

  function draw(rows) {
    const css = getComputedStyle(document.documentElement), theme = name => css.getPropertyValue(name).trim();
    const fontOf = run => `${run.b ? 700 : 400} ${run.code ? FONT - 1 : FONT}px ${theme(run.code ? '--mono' : '--sans')}`;
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
    const layout = layoutOf(rows, (text, run) => { ctx.font = fontOf(run); return ctx.measureText(text).width; });
    const scale = scaleOf(layout.width, layout.height);
    if (!scale) return null;
    canvas.width = Math.floor(layout.width * scale); canvas.height = Math.floor(layout.height * scale);
    ctx.scale(scale, scale);
    ctx.fillStyle = theme('--bg'); ctx.fillRect(0, 0, layout.width, layout.height);
    ctx.fillStyle = theme('--fill'); ctx.fillRect(MARGIN, MARGIN, layout.width - MARGIN * 2, layout.heights[0]);
    ctx.textBaseline = 'middle'; ctx.strokeStyle = theme('--line2'); ctx.lineWidth = 1;
    let y = MARGIN;
    layout.cells.forEach((row, at) => {
      let x = MARGIN;
      row.forEach((lines, i) => {
        ctx.strokeRect(x + .5, y + .5, layout.widths[i], layout.heights[at]);
        lines.forEach((line, n) => {
          const middle = y + PAD_Y + n * LINE + LINE / 2;
          for (const p of line) {
            const left = x + PAD_X + p.x;
            if (p.code) { ctx.fillStyle = theme('--fill2'); ctx.fillRect(left, middle - 9, p.width, 18); }
            ctx.font = fontOf(p); ctx.fillStyle = theme(p.link ? '--blue' : '--text'); ctx.fillText(p.text, left, middle);
            if (p.link) ctx.fillRect(left, middle + 8, p.width, 1);
          }
        });
        x += layout.widths[i];
      });
      y += layout.heights[at];
    });
    return canvas;
  }

  async function copyText(table) {
    const ok = await FEAT.preview.copyText(textOf(rowsOf(table)));
    toast(ok ? 'copied' : 'copy failed', ok ? 'ok' : 'err');
  }

  function save(blob) {
    const link = h('a', { href: URL.createObjectURL(blob), download: 'table.png' });
    link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  async function copyImage(table) {
    const canvas = draw(rowsOf(table));
    if (!canvas) { toast('This table is too large for an image', 'err'); return; }
    const blob = new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('no image')), 'image/png'));
    if (window.isSecureContext && navigator.clipboard?.write && window.ClipboardItem) {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('copied', 'ok'); return; } catch {}
    }
    try { save(await blob); toast('Images cannot be copied here, saved as table.png'); } catch { toast('Could not make the image', 'err'); }
  }

  document.addEventListener('click', ev => {
    const btn = ev.target.closest?.('.mtcopy'); if (!btn) return;
    ev.preventDefault(); ev.stopPropagation();
    const table = btn.parentElement.querySelector('table');
    openMenu({ currentTarget: btn }, [
      { label: 'Copy as text', icon: ico('copy', 15), onclick: () => copyText(table) },
      { label: 'Copy as image', icon: ico('image', 15), onclick: () => copyImage(table) },
    ]);
  }, true);

  return { widthOf, runsOf, textOf, layoutOf, scaleOf, copyImage };
})();
