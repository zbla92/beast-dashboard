'use strict';
FEAT.machine = (() => {
  const SPAN = 180;
  const M = { el: null, sig: '', cells: {}, heat: null, tip: null, mark: null, at: null };
  const COLOUR = { mem: '165,151,199', gpu: '79,178,134', net: '217,160,91' };
  const HEAT = Array.from({ length: 101 }, (_, v) => { const t = (v / 100) ** .65; return `hsl(${204 - 8 * t} ${62 + 26 * t}% ${46 + 38 * t}% / ${(.07 + .93 * t).toFixed(3)})`; });
  const level = (v, warn, hot) => v > hot ? 'hot' : v > warn ? 'warn' : '';

  function cells(s) {
    const memPct = s.mem.used / s.mem.total * 100; const d = s.disks?.[0]; const b = s.battery; const diskPct = d ? d.used / d.size * 100 : 0;
    return [
      { k: 'cpu', label: 'CPU', v: (s.cpuBy?.used ?? s.cpu.pct).toFixed(0), unit: '%', cls: level(s.cpuBy?.used ?? s.cpu.pct, 60, 85), chip: tempChip(s.cpu.temp, 'CPU (Tctl)'), sub: `load ${s.load[0].toFixed(2)} · ${plural(s.cpu.count, 'core')} · up ${fmtUp(s.uptime)}`, title: `load ${s.load.map(x => x.toFixed(2)).join(' ')}` },
      { k: 'mem', label: 'Memory', v: fmtB(s.mem.used), unit: '/ ' + fmtB(s.mem.total), cls: level(memPct, 75, 90), sub: memPct.toFixed(0) + '% used', title: `cache ${fmtB(s.mem.cached)}${s.mem.swapUsed > 50e6 ? ' · swap ' + fmtB(s.mem.swapUsed) : ''}` },
      s.gpu ? { k: 'gpu', label: 'GPU', v: s.gpu.util, unit: '%', cls: s.gpu.util > 85 ? 'warn' : '', chip: tempChip(s.gpu.temp, 'GPU'), sub: fmtB(s.gpu.memUsed) + ' VRAM', title: `${s.gpu.name.replace('NVIDIA GeForce ', '')} · ${fmtB(s.gpu.memUsed)}/${fmtB(s.gpu.memTotal)}${s.gpu.power ? ' · ' + s.gpu.power.toFixed(0) + 'W' : ''}` } : null,
      { k: 'net', label: 'Network', v: fmtRate(s.net.rxRate), unit: '↓', chip: tempChip(s.temps?.nic, 'ethernet controller'), sub: '↑ ' + fmtRate(s.net.txRate), title: Object.keys(s.net.ifaces).join(', ') },
      d ? { k: 'disk', label: 'Disk ' + d.mount, v: fmtB(d.used), unit: '/ ' + fmtB(d.size), cls: level(diskPct, 75, 90), chip: tempChip(s.temps?.nvme, 'hottest NVMe drive'), sub: fmtB(d.avail) + ' free', title: `${fmtB(d.avail)} free · ${d.fs}`, pct: diskPct } : null,
      b ? { k: 'bat', label: 'Battery', v: b.pct, unit: '%', cls: !batDrain(b) ? '' : b.pct <= 10 ? 'hot' : b.pct <= 25 ? 'warn' : '', chip: batChip(b), sub: b.minsLeft ? fmtDur(b.minsLeft * 60000) : '', title: batLine(b), pct: b.pct } : null,
    ].filter(Boolean);
  }

  function heatmap() {
    M.tip = h('div', { class: 'hm-tip' }); M.mark = h('i', { class: 'hm-hx' });
    M.heat = h('canvas');
    const box = h('div', { class: 'hm-heat' }, M.heat, M.mark, M.tip);
    let hideAt = 0;
    const at = e => { clearTimeout(hideAt); const r = M.heat.getBoundingClientRect(); M.at = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; hover(); };
    box.addEventListener('pointermove', at);
    box.addEventListener('pointerdown', at);
    box.addEventListener('pointerleave', e => { hideAt = setTimeout(() => { M.at = null; hover(); }, e.pointerType === 'touch' ? 2200 : 0); });
    box.addEventListener('click', e => { if (e.pointerType === 'touch') e.stopPropagation(); });
    return box;
  }
  function hover() {
    const box = M.heat.parentElement; const rows = S.hist.cores || []; const n = rows.at(-1)?.length || 0;
    if (!M.at || !n) { box.classList.remove('hov'); return; }
    const col = Math.min(SPAN - 1, Math.max(0, Math.floor(M.at[0] * SPAN))), core = Math.min(n - 1, Math.max(0, Math.floor(M.at[1] * n)));
    const i = rows.length - SPAN + col; const v = rows[i]?.[core];
    if (v == null) { box.classList.remove('hov'); return; }
    const t = S.hist.t[S.hist.t.length - rows.length + i];
    box.classList.add('hov');
    M.mark.style.cssText = `left:${col / SPAN * 100}%;top:${core / n * 100}%;width:${100 / SPAN}%;height:${100 / n}%`;
    M.tip.style.left = (col + .5) / SPAN * 100 + '%'; M.tip.classList.toggle('flip', col > SPAN / 2);
    M.tip.replaceChildren(h('span', { class: 'hm-tt' }, `Core ${core + 1}${i === rows.length - 1 || !t ? '' : ' · ' + ago(t) + ' ago'}`), h('b', { class: 'hm-tv' }, v + '%'));
  }

  const B = { el: null, sig: '', rows: [] };
  function loadRows(by) {
    if (!by) return [];
    const { used, chats, other } = by;
    const rows = chats.map((c, i) => ({ tone: i % 2 ? 'bg' : 'work', chat: c.name, name: c.title, what: c.top && c.top + (c.n > 1 ? ` ×${c.n}` : ''), pct: c.pct }));
    if (other.pct > 0) rows.push({ tone: 'idle', name: 'Not a chat', what: chats.length ? other.top?.replace(/ \d+%/g, '') : other.top || 'many small processes', pct: other.pct });
    if (!chats.length && used > other.pct) rows.push({ tone: 'work', name: 'All chats', pct: used - other.pct });
    return rows;
  }
  function loadBlock(by) {
    const rows = loadRows(by); const sig = rows.map(r => `${r.tone} ${r.chat || r.name}`).join();
    if (sig !== B.sig) {
      B.sig = sig;
      B.rows = rows.map(r => {
        const colour = `background:var(--st-${r.tone})`; const e = { seg: h('i', { style: colour }), name: h('span'), what: h('em'), pct: h('b') };
        e.line = h(r.chat ? 'button' : 'div', { class: 'hm-byl', type: r.chat ? 'button' : null, onclick: r.chat ? ev => { ev.stopPropagation(); openTerm(r.chat); } : null }, h('u', { style: colour }), e.name, e.what, e.pct);
        return e;
      });
      B.el.replaceChildren(...(rows.length ? [h('div', { class: 'hm-stack' }, B.rows.map(e => e.seg)), ...B.rows.map(e => e.line)] : []));
    }
    rows.forEach((r, i) => {
      const e = B.rows[i]; e.seg.style.width = r.pct + '%';
      e.name.textContent = r.name; e.what.textContent = e.what.title = r.what || ''; e.pct.textContent = r.pct + '%';
    });
  }

  function build(list) {
    M.cells = {}; B.sig = '';
    const make = c => {
      const e = { chip: h('span'), v: h('div', { class: 'hm-mv' }), sub: h('div', { class: 'hm-ms' }) };
      e.box = h('div', { class: 'hm-mc', 'data-k': c.k, onclick: c.k === 'net' ? null : () => sysModal(c.k) },
        h('div', { class: 'hm-mk' }, h('span', null, c.label), e.chip), e.v, e.sub,
        c.k === 'cpu' ? [B.el = h('div', { class: 'hm-by' }), heatmap()] : COLOUR[c.k] ? (e.canvas = h('canvas')) : c.pct != null ? h('i', { class: 'hm-bar' }, e.bar = h('b')) : null);
      M.cells[c.k] = e;
      return e.box;
    };
    const [cpu, ...rest] = list;
    M.el ||= h('div', { class: 'hm-mach' });
    M.el.replaceChildren(make(cpu), h('div', { class: 'hm-side' }, rest.map(make)));
  }
  function card(s) {
    const list = cells(s); const sig = list.map(c => c.k + c.label).join();
    if (sig !== M.sig) { M.sig = sig; build(list); }
    for (const c of list) {
      const e = M.cells[c.k]; const open = c.k !== 'net';
      e.box.className = `hm-mc ${c.k} ${c.cls || ''}${open ? ' clickable' : ''}`; e.box.title = c.k === 'cpu' ? '' : c.title + (open ? '\nclick: 24 h history' : '');
      e.chip.replaceChildren(...[c.chip].filter(Boolean)); e.v.replaceChildren(String(c.v), h('small', null, c.unit)); e.sub.textContent = c.sub; e.sub.title = c.title;
      if (e.bar) e.bar.style.width = Math.min(100, c.pct) + '%';
    }
    loadBlock(s.cpuBy);
    return M.el;
  }

  function surface(canvas) {
    const dpr = window.devicePixelRatio || 1; const W = Math.round(canvas.clientWidth * dpr), H = Math.round(canvas.clientHeight * dpr); if (!W || !H) return null;
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, W, H);
    return { ctx, W, H, dpr };
  }
  function drawHeat() {
    const f = surface(M.heat); if (!f) return; const { ctx, W, H, dpr } = f;
    const rows = S.hist.cores || []; const n = rows.at(-1)?.length || S.stats.cpu.count || 1; const gap = H / n >= 4 * dpr ? Math.round(dpr) : 0;
    const y = Array.from({ length: n + 1 }, (_, c) => Math.round(c * (H + gap) / n));
    const tall = c => Math.max(1, y[c + 1] - y[c] - gap);
    ctx.fillStyle = HEAT[0]; for (let c = 0; c < n; c++) ctx.fillRect(0, y[c], W, tall(c));
    rows.forEach((r, i) => {
      const x = Math.round((SPAN - rows.length + i) * W / SPAN), w = Math.round((SPAN - rows.length + i + 1) * W / SPAN) - x;
      r.forEach((v, c) => { if (!(v > 0)) return; ctx.fillStyle = HEAT[Math.min(100, Math.round(v))]; ctx.fillRect(x, y[c], w, tall(c)); });
    });
  }
  function drawLine(canvas, data, rgb, max) {
    const f = surface(canvas); if (!f || data.length < 2) return; const { ctx, W, H, dpr } = f;
    const right = W - 7 * dpr, step = right / (SPAN - 1);
    const soft = data.map((_, i) => { const near = data.slice(Math.max(0, i - 2), i + 3); return near.reduce((a, b) => a + b, 0) / near.length; });
    const xs = soft.map((_, i) => right - (soft.length - 1 - i) * step), ys = soft.map(v => H - 4 * dpr - Math.min(1, v / max) * (H - 11 * dpr));
    const d = FEAT.home.curve(xs, ys); const glow = ctx.createLinearGradient(0, Math.min(...ys), 0, H);
    glow.addColorStop(0, `rgba(${rgb},.3)`); glow.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = glow; ctx.fill(new Path2D(`${d}L${right},${H}L${xs[0]},${H}Z`));
    ctx.strokeStyle = `rgb(${rgb})`; ctx.lineWidth = 1.75 * dpr; ctx.lineJoin = ctx.lineCap = 'round'; ctx.stroke(new Path2D(d));
    const dot = (r, a) => { ctx.beginPath(); ctx.arc(right, ys.at(-1), r * dpr, 0, 7); ctx.fillStyle = `rgba(${rgb},${a})`; ctx.fill(); };
    dot(5.5, .25); dot(2.75, 1);
  }
  function draw() {
    if (!M.el?.isConnected) return;
    const H = S.hist; const net = H.net.map(x => x[0] + x[1]);
    const line = (k, data, max) => { const c = M.cells[k]?.canvas; if (c) drawLine(c, data, COLOUR[k], max); };
    drawHeat(); hover();
    line('mem', H.mem, 100); line('gpu', H.gpu, Math.max(20, ...H.gpu.map(v => v * 1.2))); line('net', net, Math.max(1e5, ...net));
  }
  const P = { el: null, kind: null, by: null, list: null, at: 0, loading: false };
  const SORT = { cpu: 'cpu', mem: 'rss', gpu: 'gpu' };
  function procs(kind) {
    if (!SORT[kind]) return null;
    if (P.kind !== kind) { P.kind = kind; P.by = SORT[kind]; }
    P.el ||= h('div', { class: 'procs' });
    drawProcs(); loadProcs();
    return P.el;
  }
  function loadProcs() {
    if (P.loading || Date.now() - P.at < 3000) return;
    P.loading = true;
    api('procs').then(list => { P.list = list; drawProcs(); }).catch(() => {}).finally(() => { P.loading = false; P.at = Date.now(); });
  }
  function drawProcs() {
    const s = S.stats; const full = { cpu: 100 * (s.cpu.count || 1), rss: s.mem.total, gpu: 100 };
    const cols = [['cpu', 'CPU', x => x.cpu + '%'], ['rss', 'RAM', x => fmtB(x.rss)], s.gpu ? ['gpu', 'GPU', x => x.gpu ? x.gpu + '%' : '–'] : null].filter(Boolean);
    const rows = (P.list || []).filter(x => x[P.by] > 0).sort((a, b) => b[P.by] - a[P.by]).slice(0, 10);
    P.el.replaceChildren(
      h('div', { class: 'pr-r pr-h' }, h('span', { class: 'pr-n' }, 'Processes'), cols.map(([k, label]) => h('button', { type: 'button', class: 'pr-v' + (k === P.by ? ' on' : ''), 'aria-pressed': String(k === P.by), title: 'sort by ' + label, onclick: () => { P.by = k; drawProcs(); } }, label))),
      ...rows.map(x => h('div', { class: 'pr-r' },
        h('i', { class: 'pr-bar ' + P.by, style: `width:${Math.min(100, x[P.by] / full[P.by] * 100)}%` }),
        h('span', { class: 'pr-n', title: x.name }, h('span', { class: 'pr-t' }, x.name), x.count > 1 ? h('small', null, '×' + x.count) : null, x.container ? h('span', { class: 'badge tag' }, 'docker') : null),
        cols.map(([k, , text]) => h('span', { class: 'pr-v' + (k === P.by ? ' on' : ''), title: k === 'gpu' && x.gpuShared ? 'load of the whole GPU: the driver does not say which process uses how much' : null }, text(x))))),
      rows.length ? h('div', { class: 'hint' }, 'CPU: 100% = one core · same programs are added up') : h('div', { class: 'hint' }, P.list ? 'Nothing is using it right now' : 'Loading…'));
  }
  return { card, draw, procs, loadProcs };
})();
