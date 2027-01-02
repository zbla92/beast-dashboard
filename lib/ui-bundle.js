'use strict';
const fs = require('fs');
const path = require('path');

const STYLE = /<link rel="stylesheet" href="\/([\w./-]+\.css)">\n?/g;
const SCRIPT = /<script src="\/([\w./-]+\.js)"><\/script>\n?/g;
const LISTED = /<(?:link|script)\b[^>]*(?:href|src)="\/([\w./-]+\.(?:css|js))"/g;
const FILES = { '/f-all.css': STYLE, '/f-all.js': SCRIPT };

function createBundle(root) {
  const page = () => fs.readFileSync(path.join(root, 'index.html'), 'utf8');

  const html = v => page()
    .replace(STYLE, '').replace(SCRIPT, '')
    .replace('</head>', () => `<meta name="bd-ver" content="${v}"></head>`)
    .replace('<!-- styles -->', () => `<link rel="stylesheet" href="/f-all.css?v=${v}">`)
    .replace('</body>', () => `<script src="/f-all.js?v=${v}"></script>\n</body>`);

  const has = pathname => Object.hasOwn(FILES, pathname);
  const read = pathname => [...page().matchAll(FILES[pathname])].map(m => fs.readFileSync(path.join(root, m[1]), 'utf8')).join(pathname.endsWith('.js') ? '\n;\n' : '\n');

  const version = () => {
    let v = 0;
    try { for (const f of ['index.html', 'sw.js', ...[...page().matchAll(LISTED)].map(m => m[1])]) { try { v = Math.max(v, fs.statSync(path.join(root, f)).mtimeMs); } catch {} } } catch {}
    return Math.round(v).toString(36);
  };

  return { html, has, read, version, files: Object.keys(FILES) };
}

module.exports = { createBundle };
