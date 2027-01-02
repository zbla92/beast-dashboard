'use strict';
const MAX = 120;

function prose(text) {
  let fence = null;
  return String(text ?? '').split(/\r?\n/).filter(line => {
    const [, mark, rest] = line.match(/^\s*(`{3,}|~{3,})(.*)$/) || [];
    if (fence) { if (mark && mark.startsWith(fence) && !rest.trim()) fence = null; return false; }
    if (mark) { fence = mark; return false; }
    return line.trim() && !/^\s*>/.test(line);
  });
}

const bare = line => line.trimEnd().slice(-1000).replace(/[\s*_`)]+$/, '').replace(/^\s*(?:(?:[-*+]|\d+[.)]|#{1,6})\s+)?[*_`]*/, '');

function asksOf(text) {
  const line = prose(text).slice(-3).map(bare).filter(l => /[?？؟]$/.test(l)).pop();
  if (!line) return null;
  const ask = line.split(/(?<=[.!?…][*_`)]*)\s+(?=[*_`(]*\p{Lu})/u).pop().replace(/^[*_`]+/, '').replace(/\s+/g, ' ');
  return ask.length > MAX ? ask.slice(0, MAX - 1) + '…' : ask;
}

module.exports = { asksOf };
