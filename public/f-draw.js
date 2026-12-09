'use strict';
FEAT.draw = (() => {
  const MAX_EDGE = 1568;
  const COLORS = ['#fa5f5a', '#f5d442', '#40c977', '#4f9dff', '#ffffff', '#000000'];
  const TOOLS = [['pen', 'Pen'], ['arrow', 'Arrow'], ['box', 'Box'], ['text', 'Text']];

  const loadImage = src => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('could not read the image'));
    img.src = typeof src === 'string' ? src : URL.createObjectURL(src);
  });

  const strokeOf = size => Math.max(3, Math.round(size / 200));

  const paint = (ctx, shape, size) => {
    const { tool, color, a, b, pts, text } = shape;
    const width = strokeOf(size);
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = ctx.lineJoin = 'round';
    if (tool === 'pen') {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (const p of pts) ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else if (tool === 'box') {
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    } else if (tool === 'arrow') {
      const angle = Math.atan2(b.y - a.y, b.x - a.x), head = width * 5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      for (const turn of [-0.45, 0.45]) { ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - head * Math.cos(angle + turn), b.y - head * Math.sin(angle + turn)); }
      ctx.stroke();
    } else {
      ctx.font = `600 ${width * 6}px ${getComputedStyle(document.body).fontFamily}`;
      ctx.textBaseline = 'top';
      ctx.fillText(text, a.x, a.y);
    }
  };

  const edit = async src => {
    const img = await loadImage(src).catch(e => { toast(e.message, 'err'); return null; });
    if (!img) return null;
    if (typeof src !== 'string') URL.revokeObjectURL(img.src);
    const k = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const W = Math.round(img.naturalWidth * k), H = Math.round(img.naturalHeight * k), size = Math.max(W, H);
    const canvas = h('canvas', { class: 'drawx-canvas', width: W, height: H }), ctx = canvas.getContext('2d');
    const stage = h('div', { class: 'drawx-stage' }, canvas);
    const shapes = [];
    const pen = { tool: 'pen', color: COLORS[0], draft: null };

    const render = () => {
      ctx.drawImage(img, 0, 0, W, H);
      for (const s of pen.draft ? [...shapes, pen.draft] : shapes) paint(ctx, s, size);
    };
    const at = ev => { const r = canvas.getBoundingClientRect(); return { x: (ev.clientX - r.left) * W / r.width, y: (ev.clientY - r.top) * H / r.height }; };

    return new Promise(resolve => {
      const finish = result => { document.removeEventListener('keydown', onKey, true); overlay.remove(); resolve(result); };
      const undo = () => { shapes.pop(); render(); };
      const onKey = ev => {
        if (ev.target.matches?.('input')) return;
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(null); }
        else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); undo(); }
      };

      const placeText = ev => {
        const p = at(ev), s = canvas.getBoundingClientRect().width / W;
        const commit = keep => {
          if (!input.isConnected) return;
          const text = input.value.trim();
          input.remove();
          if (keep && text) { shapes.push({ tool: 'text', color: pen.color, a: p, text }); render(); }
        };
        const input = h('input', {
          class: 'drawx-text', style: `left:${canvas.offsetLeft + p.x * s}px;top:${canvas.offsetTop + p.y * s}px;font-size:${strokeOf(size) * 6 * s}px;color:${pen.color}`,
          onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') commit(true); else if (e.key === 'Escape') commit(false); },
          onblur: () => commit(true)
        });
        stage.append(input);
        input.focus();
      };

      canvas.addEventListener('pointerdown', ev => {
        if (ev.button > 0 || pen.draft) return;
        ev.preventDefault();
        canvas.setPointerCapture(ev.pointerId);
        const p = at(ev);
        if (pen.tool === 'text') { pen.draft = { tool: 'text-wait' }; return; }
        pen.draft = { tool: pen.tool, color: pen.color, a: p, b: p, pts: [p] };
        render();
      });
      canvas.addEventListener('pointermove', ev => {
        if (!pen.draft || pen.tool === 'text') return;
        const p = at(ev);
        pen.draft.b = p;
        pen.draft.pts.push(p);
        render();
      });
      const lift = ev => {
        if (!pen.draft) return;
        const draft = pen.draft;
        pen.draft = null;
        if (draft.tool === 'text-wait') { if (ev.type === 'pointerup') placeText(ev); return; }
        if (ev.type === 'pointerup') shapes.push(draft);
        render();
      };
      canvas.addEventListener('pointerup', lift);
      canvas.addEventListener('pointercancel', lift);

      const toolBtns = TOOLS.map(([tool, label]) => h('button', { class: 'segb' + (tool === pen.tool ? ' on' : ''), 'data-tool': tool, onclick: () => { pen.tool = tool; for (const b of toolBtns) b.classList.toggle('on', b.dataset.tool === tool); } }, label));
      const swatches = COLORS.map(color => h('button', { class: 'drawx-sw' + (color === pen.color ? ' on' : ''), style: `background:${color}`, title: color, 'aria-label': color, onclick: () => { pen.color = color; for (const b of swatches) b.classList.toggle('on', b.title === color); } }));

      const overlay = h('div', { class: 'modal drawx' },
        h('div', { class: 'box drawx-box' },
          h('div', { class: 'sh' },
            h('h3', {}, 'Draw on the image'),
            h('span', { class: 'sp' }),
            h('button', { class: 'btn sm ghost', onclick: () => finish(null) }, 'Cancel'),
            h('button', { class: 'btn sm primary', onclick: () => { pen.draft = null; render(); canvas.toBlob(finish, 'image/png'); } }, ico('check', 15), 'Save')),
          stage,
          h('div', { class: 'drawx-bar' },
            h('div', { class: 'seg' }, toolBtns),
            h('div', { class: 'drawx-colors' }, swatches),
            h('span', { class: 'sp' }),
            h('button', { class: 'btn sm ghost icon', title: 'undo (Ctrl+Z)', 'aria-label': 'undo', onclick: undo }, ico('undo', 15)),
            h('button', { class: 'btn sm ghost icon', title: 'clear all', 'aria-label': 'clear all', onclick: () => { shapes.length = 0; render(); } }, ico('trash', 15)))));
      document.body.append(overlay);
      document.addEventListener('keydown', onKey, true);
      render();
    });
  };

  return { edit };
})();
