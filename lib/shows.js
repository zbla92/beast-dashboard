'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { SHOW_WIDTHS, showLine } = require('../public/shared-chat');

const MAX_HTML = 512000;
const MAX_TITLE = 120;
const KEEP_DAYS = 90;
const KEEP_COUNT = 1000;
const ID = /^[a-z0-9]{16}$/;
const MEASURE_MS = 15000;
const SETTLE_MS = 350;
const SHOT_WIDTH = 728;
const SHOT_MAX = 3000;
const MAX_NOTES = 12;
const PAGE_URL = 'http://show.invalid/';
const SURFACE = { r: 10, g: 11, b: 14, a: 1 };

const PAGE_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";
const CSP = `sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; ${PAGE_CSP}; frame-ancestors 'self'`;

const THEME = `:root{color-scheme:dark;--background:#0c0c0d;--foreground:#f2f3f5;--card:#171718;--muted:#212122;--muted-foreground:#979ba4;--border:rgba(255,255,255,.11);--primary:#4f9dff;--success:#40c977;--warning:#f5b342;--destructive:#fa5f5a;--chart-1:#338ced;--chart-2:#e76624;--chart-3:#00a888;--chart-4:#d28e05;--chart-5:#e24d8b;--chart-6:#0aac23;--radius:12px;--font-sans:-apple-system,BlinkMacSystemFont,'SF Pro Text','Inter','Segoe UI',Roboto,sans-serif;--font-mono:ui-monospace,'SF Mono',Menlo,'JetBrains Mono',monospace}
*,::before,::after{box-sizing:border-box}
html{background:transparent;-webkit-text-size-adjust:100%}
html,body{height:auto!important;min-height:0!important}
body{margin:0;background:transparent;color:var(--foreground);font:14px/1.5 var(--font-sans);overflow-wrap:break-word}
a{color:var(--primary)}
img,svg,canvas,video{max-width:100%}`;

const HEIGHT = 'root=>{const box=root.getBoundingClientRect().height;return Math.ceil(root.scrollHeight>root.clientHeight?Math.max(root.scrollHeight,box):box)}';
const NO_CALLS = "for(const n of ['RTCPeerConnection','webkitRTCPeerConnection'])Object.defineProperty(window,n,{value:undefined})";
const BRIDGE = `(()=>{${NO_CALLS};const heightOf=${HEIGHT};const root=document.documentElement;let last=0;
const tell=()=>{const h=heightOf(root);if(!h||h===last)return;last=h;
if(window.webkit?.messageHandlers?.bdShow)webkit.messageHandlers.bdShow.postMessage(h);
else if(window.BDShow)BDShow.postMessage(String(h));
else if(parent!==window)parent.postMessage({bdShow:h},'*')};
new ResizeObserver(tell).observe(root);
addEventListener('DOMContentLoaded',()=>{new ResizeObserver(tell).observe(document.body);tell()});
addEventListener('load',tell)})()`;

const HEAD = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank"><style>${THEME}</style><script>${BRIDGE}</script>\n`;

const wrap = html => HEAD + html;

const refuse = (status, message) => { throw Object.assign(new Error(message), { status }); };

const STYLE_ATTRIBUTE = /\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/g;
const VIEWPORT_UNIT = /[\d.](?:[sld]?v(?:h|b|max))\b/i;

function stylesOf(html) {
  const text = html.toLowerCase(), found = text.match(STYLE_ATTRIBUTE) || [];
  for (let at = text.indexOf('<style'); at >= 0;) {
    const end = text.indexOf('</style', at);
    found.push(text.slice(at, end < 0 ? undefined : end));
    at = end < 0 ? -1 : text.indexOf('<style', end);
  }
  return found;
}

function checked(b) {
  const { html, title } = b && typeof b === 'object' ? b : {};
  if (typeof html !== 'string' || !html.trim()) refuse(400, 'the page is empty');
  if (Buffer.byteLength(html) > MAX_HTML) refuse(413, `the page is larger than ${MAX_HTML / 1000} KB`);
  const name = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  if (!name) refuse(400, 'give the page a title');
  if (name.length > MAX_TITLE) refuse(400, `the title is longer than ${MAX_TITLE} characters`);
  if (stylesOf(html).some(s => VIEWPORT_UNIT.test(s))) refuse(400, 'the page uses vh units, which never settle in a frame that follows the content: use px');
  return { html: html.replace(/^\uFEFF/, ''), title: name };
}

const CHROMES = process.platform === 'darwin'
  ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
  : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].flatMap(n => [...new Set([...(process.env.PATH || '').split(':'), '/usr/bin'])].filter(path.isAbsolute).map(d => path.join(d, n)));
const findChrome = () => CHROMES.find(f => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } }) || null;

function connect(child) {
  const waiting = new Map(), listeners = [];
  let n = 0, rest = '';
  const [, , , input, output] = child.stdio;
  input.on('error', () => {});
  output.setEncoding('utf8');
  output.on('data', chunk => {
    const parts = (rest + chunk).split('\0');
    rest = parts.pop();
    for (const part of parts) {
      const msg = JSON.parse(part), wait = waiting.get(msg.id);
      if (wait) { waiting.delete(msg.id); if (msg.error) wait.reject(new Error(msg.error.message)); else wait.resolve(msg.result); } else for (const l of listeners) l(msg);
    }
  });
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++n, { resolve, reject });
    input.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
  return { call, on: fn => listeners.push(fn) };
}

const pause = ms => new Promise(r => setTimeout(r, ms));

async function look(chrome, html, notes) {
  const { call, on } = connect(chrome);
  const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => call(method, params, sessionId);
  const note = text => { const line = String(text).replace(/\s+/g, ' ').trim().slice(0, 300); if (line && notes.length < MAX_NOTES && !notes.includes(line)) notes.push(line); };
  let loaded;
  const load = new Promise(r => { loaded = r; });
  on(({ method, params: p }) => {
    if (method === 'Page.loadEventFired') loaded();
    if (method === 'Fetch.requestPaused') {
      const mine = p.request.url === PAGE_URL && p.resourceType === 'Document';
      (mine ? page('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }, { name: 'content-security-policy', value: CSP }], body: Buffer.from(wrap(html)).toString('base64') })
        : page('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' })).catch(() => {});
    }
    if (method === 'Runtime.exceptionThrown') note(`error: ${p.exceptionDetails.exception?.description?.split('\n')[0] || p.exceptionDetails.text}`);
    if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(p.type)) note(`${p.type}: ${p.args.map(a => a.value ?? a.description ?? '').join(' ')}`);
    if (method === 'Log.entryAdded' && p.entry.level === 'error') note(`error: ${p.entry.text}`);
  });
  await Promise.all([page('Page.enable'), page('Runtime.enable'), page('Log.enable'), page('Fetch.enable', { patterns: [{ urlPattern: '*' }] }), page('Emulation.setDefaultBackgroundColorOverride', { color: SURFACE }), page('Page.addScriptToEvaluateOnNewDocument', { source: NO_CALLS })]);
  const size = (width, height) => page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const height = async width => {
    await size(width, 600);
    await pause(60);
    const r = await page('Runtime.evaluate', { expression: `(${HEIGHT})(document.documentElement)`, returnByValue: true });
    return Number.isFinite(r.result.value) ? r.result.value : 0;
  };
  await size(SHOT_WIDTH, 600);
  await page('Page.navigate', { url: PAGE_URL });
  await load;
  await pause(SETTLE_MS);
  const heights = [];
  for (const width of SHOW_WIDTHS) heights.push(await height(width));
  if (heights.some(h => h < 1)) { note('the page has no height: nothing would show'); return { heights: [], png: null }; }
  const tall = Math.min(SHOT_MAX, Math.max(1, await height(SHOT_WIDTH)));
  await size(SHOT_WIDTH, tall);
  await pause(60);
  const { data } = await page('Page.captureScreenshot', { format: 'png' });
  return { heights, png: Buffer.from(data, 'base64') };
}

async function measure(html, { chromeBin = findChrome(), limitMs = MEASURE_MS } = {}) {
  const notes = [];
  if (!chromeBin) return { heights: [], png: null, notes: ['Chrome is not installed here, so the page was not checked and starts at a default height'] };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-show-'));
  const chrome = spawn(chromeBin, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--password-store=basic', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-extensions', '--disable-sync', '--mute-audio', '--hide-scrollbars', '--host-resolver-rules=MAP * ~NOTFOUND', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], detached: true });
  const ended = new Promise(r => { chrome.on('close', r); chrome.on('error', r); });
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('the page did not finish loading')), limitMs); });
  const died = ended.then(() => { throw new Error('Chrome did not start'); });
  died.catch(() => {});
  try {
    return { ...await Promise.race([look(chrome, html, notes), late, died]), notes };
  } catch (e) {
    return { heights: [], png: null, notes: [...notes, `${e.message}, so it starts at a default height`] };
  } finally {
    clearTimeout(timer);
    if (chrome.pid) try { process.kill(-chrome.pid, 'SIGKILL'); } catch {}
    await ended;
    fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }, () => {});
  }
}

function createShows({ dir, measureWith = measure, now = Date.now }) {
  const file = (id, ext) => path.join(dir, `${id}.${ext}`);
  let turn = Promise.resolve();

  function sweep() {
    const kept = fs.readdirSync(dir).filter(f => f.endsWith('.html')).map(f => ({ id: f.slice(0, -5), at: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.at - a.at);
    for (const [i, s] of kept.entries()) if (i >= KEEP_COUNT || now() - s.at > KEEP_DAYS * 86400e3) for (const ext of ['html', 'png']) fs.rmSync(file(s.id, ext), { force: true });
  }

  async function add(b) {
    const { html, title } = checked(b);
    const looked = turn.then(() => measureWith(html));
    turn = looked.catch(() => {});
    const { heights, png, notes } = await looked;
    const id = Array.from(crypto.randomBytes(16), n => (n % 36).toString(36)).join('');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (png) fs.writeFileSync(file(id, 'png'), png, { mode: 0o600 });
    fs.writeFileSync(file(id, 'html'), html, { mode: 0o600 });
    sweep();
    return { id, line: showLine(title, id, heights), heights, screenshot: png ? file(id, 'png') : null, notes };
  }

  function page(id) {
    if (!ID.test(id)) return null;
    try { return wrap(fs.readFileSync(file(id, 'html'), 'utf8')); } catch { return null; }
  }

  return { add, page };
}

module.exports = { createShows, measure, wrap, CSP, PAGE_CSP, MAX_HTML, KEEP_COUNT, KEEP_DAYS };
