'use strict';
const crypto = require('crypto');
const { readJson, writeJson, readBody } = require('./util');

const KINDS = ['missing-file', 'credential', 'tool', 'task', 'login', 'other'];
const ID = /^[A-Za-z0-9_-]{16}$/;
const TEXT_MAX = 2000, KEEP = 200, BODY_MAX = 64 * 1024;

function reportOf(b) {
  if (typeof b.text !== 'string' || !b.text.trim()) return { error: 'say what is wrong' };
  const kind = b.kind === undefined || b.kind === null ? 'other' : b.kind;
  if (!KINDS.includes(kind)) return { error: `kind must be one of ${KINDS.join(', ')}` };
  return { kind, text: b.text.trim().slice(0, TEXT_MAX) };
}

function createProblems(opts) {
  const o = { caller: async () => null, fromChat: async () => false, now: Date.now, onChange: () => {}, onReport: () => {}, ...opts };
  let list = null;

  const load = () => { if (!list) { const l = readJson(o.file, []); list = Array.isArray(l) ? l : []; } return list; };
  const save = () => writeJson(o.file, list);
  const changed = () => { try { o.onChange(); } catch {} };
  const all = () => load();
  const unseen = () => load().filter(p => !p.seen);
  const read = async req => {
    try { const b = await readBody(req, BODY_MAX); return b && typeof b === 'object' && !Array.isArray(b) ? b : null; } catch { return null; }
  };

  async function report(req) {
    const b = await read(req);
    if (!b) return { status: 400, body: { ok: false, error: 'bad request body' } };
    const r = reportOf(b);
    if (r.error) return { status: 400, body: { ok: false, error: r.error } };
    const who = await o.caller(req);
    if (!who) return { status: 403, body: { ok: false, error: 'run this from a chat the dashboard runs' } };
    return { status: 200, body: { ok: true, id: raise({ session: who.session, cwd: who.folder, ...r }) } };
  }

  function raise({ session, cwd, kind, text, login }) {
    const p = { id: crypto.randomBytes(12).toString('base64url'), at: o.now(), session, cwd, kind, text: text.slice(0, TEXT_MAX), seen: false, ...(login ? { login } : {}) };
    list = [p, ...load()].slice(0, KEEP);
    save();
    changed();
    try { o.onReport(p); } catch {}
    return p.id;
  }

  function seen(id) {
    const p = ID.test(id) ? load().find(x => x.id === id) : null;
    if (!p) return { status: 404, body: { ok: false, error: 'no such report' } };
    if (!p.seen) { p.seen = true; save(); changed(); }
    return { status: 200, body: { ok: true } };
  }

  async function handle(req, res, parts, json) {
    if (parts[0] === 'problems' && parts.length === 1) {
      if (req.method !== 'GET') { req.resume(); json(res, 405, { ok: false, error: 'GET only' }); return true; }
      json(res, 200, { ok: true, problems: all() });
      return true;
    }
    if (parts[0] !== 'problem') return false;
    if (req.method !== 'POST') { req.resume(); json(res, 405, { ok: false, error: 'POST only' }); return true; }
    if (parts.length === 1) { const r = await report(req); json(res, r.status, r.body); return true; }
    req.resume();
    if (parts.length === 3 && parts[2] === 'seen') { const r = await o.fromChat(req) ? { status: 403, body: { ok: false, error: 'mark it seen in the dashboard' } } : seen(parts[1]); json(res, r.status, r.body); return true; }
    json(res, 404, { ok: false, error: 'not found' });
    return true;
  }

  return { all, unseen, raise, handle };
}

module.exports = { createProblems, KINDS };
