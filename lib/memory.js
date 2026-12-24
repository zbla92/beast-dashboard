'use strict';
// Quotes from old chats for a chat that asks with bd-recall, with keys hidden. The contract is in docs/guide/memory.md.
const { mask } = require('./mask');

const QUESTION_MAX = 1000;
const TERMS_MAX = 16;
const DAY = 86400e3;

function ownWords(q) {
  const words = [...new Set(q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_./-]*[\p{L}\p{N}]/gu) || [])].filter(w => w.length > 2);
  return words.flatMap(w => [{ t: w, w: 1 }, ...(w.length > 6 && /^\p{L}+$/u.test(w) ? [{ t: w.slice(0, -2), w: 0.5 }] : [])]).slice(0, TERMS_MAX);
}

const maskPassage = p => ({ ...p, title: p.title && mask(p.title), turns: p.turns.map(t => ({ ...t, text: mask(t.text) })) });

function createMemory({ recall, settings, now = Date.now }) {
  async function passages(b, account) {
    const terms = ownWords(typeof b.q === 'string' ? b.q.slice(0, QUESTION_MAX) : '');
    if (!terms.length) return { status: 400, error: 'give at least one word of 3 letters or more' };
    if (recall.status().mode === 'off') return { status: 503, error: 'the search program is not built or is off' };
    const days = Number(b.days) > 0 ? Number(b.days) : 0;
    await recall.sync();
    const r = await recall.query({
      terms, accounts: settings().memoryScope === 'all' ? null : [String(account || 'personal')], cwd: typeof b.cwd === 'string' ? b.cwd : null,
      since: days ? now() - days * DAY : null, limit: Math.min(20, Math.max(1, Math.floor(Number(b.limit)) || 6)),
    });
    return r ? { passages: r.passages.map(maskPassage) } : { status: 503, error: 'the search program does not answer' };
  }
  return { passages };
}

module.exports = { createMemory, ownWords };
