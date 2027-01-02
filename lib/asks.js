'use strict';
const MAX = 120;
const TAIL = 220;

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

const sentences = line => line.split(/(?<=[.!?…][*_`)]{0,4})\s+(?=[*_`(]{0,4}\p{Lu})/u);
const asking = s => /[?？؟][\s*_`)]{0,4}$/.test(s);
const EXPLAINS = /^[*_`(]*(?:why|what|how|zašto|zasto|šta|sta|što|sto|kako)(?!\p{L})/iu;

function beforeTail(line) {
  const all = sentences(line), i = all.findLastIndex(asking);
  return i >= 0 && !EXPLAINS.test(all[i]) && all.slice(i + 1).join(' ').length <= TAIL ? all[i] : null;
}

function asksOf(text) {
  const lines = prose(text).slice(-3).map(bare);
  const line = lines.filter(asking).pop();
  const found = line ? sentences(line).pop() : lines.length ? beforeTail(lines[lines.length - 1]) : null;
  if (!found) return null;
  const ask = found.replace(/^[*_`]+/, '').replace(/[*_`]+$/, '').replace(/\s+/g, ' ');
  return ask.length > MAX ? ask.slice(0, MAX - 1) + '…' : ask;
}

module.exports = { asksOf };
