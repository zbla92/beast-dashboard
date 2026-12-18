'use strict';

const parts = v => String(v).split('.').map(n => parseInt(n, 10) || 0);

function compare(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

function itemOf(md) {
  const m = /^\*\*(.+?)\*\*/.exec(md);
  const lead = m ? m[1].replace(/[.:]$/, '') : null;
  return { lead, md, removed: !!lead && lead.startsWith('Removed') };
}

function parse(text) {
  const sections = [];
  let sec = null, open = null;
  for (const line of String(text).split('\n')) {
    const head = /^## (.+?)\s*$/.exec(line);
    if (head) {
      const [version, upTo] = head[1].split(/\s*[–-]\s*/);
      sec = { version, upTo: upTo || version, items: [], upgrading: null };
      sections.push(sec);
      open = null;
    } else if (!sec) {
      continue;
    } else if (line.startsWith('- ')) {
      open = { list: sec.items, at: sec.items.push(line.slice(2).trim()) - 1 };
    } else if (line.startsWith('Upgrading')) {
      sec.upgrading = line.trim();
      open = { upgrading: sec };
    } else if (open && open.upgrading && line.trim()) {
      sec.upgrading += ' ' + line.trim();
    } else if (open && !open.upgrading && /^\s+\S/.test(line)) {
      open.list[open.at] += ' ' + line.trim();
    } else {
      open = null;
    }
  }
  return sections.map(s => ({ ...s, items: s.items.map(itemOf) }));
}

function body(text, version, seenVersion) {
  const fresh = seenVersion === '';
  const seen = fresh ? null : seenVersion;
  const sections = parse(text).map(s => ({ version: s.version, upTo: s.upTo, isNew: !fresh && compare(s.upTo, seen) > 0, items: s.items, upgrading: s.upgrading }));
  return { version, seen, fresh, pending: fresh || compare(version, seen) > 0, sections };
}

module.exports = { compare, parse, body };
