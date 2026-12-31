'use strict';
const fs = require('fs');
const path = require('path');
const { readBody, inside } = require('./util');

const USUAL = ['dev', 'projects', 'Projects', 'code', 'Code', 'src', 'repos', 'work', 'Developer'];
const MARKS = ['chat', 'phone'];
const BODY_MAX = 8192;
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const fail = (status, error) => ({ status, body: { ok: false, error } });
const done = () => ({ status: 200, body: { ok: true } });

function createFirstRun(o) {
  const run = () => o.settings().firstRun || null;

  function status() {
    if (!run()) return null;
    const { devRoot } = o.settings();
    const usual = USUAL.map(d => path.join(o.home, d));
    return { chat: !!run().chat, phone: !!run().phone, suggest: isDir(devRoot) ? devRoot : usual.find(isDir) || devRoot };
  }

  async function mark(step) {
    if (!run() || run()[step]) return;
    await o.save({ firstRun: { ...run(), [step]: true } });
  }

  async function folder(raw) {
    const p = typeof raw === 'string' ? raw.trim() : '';
    const full = p === '~' ? o.home : p.startsWith('~/') ? path.join(o.home, p.slice(2)) : p;
    if (!path.isAbsolute(full)) return fail(400, 'Write the whole path, like ~/dev');
    const dir = path.resolve(full);
    if (fs.existsSync(dir)) { if (!isDir(dir)) return fail(400, `${p} is a file, not a folder`); }
    else {
      if (!inside(dir, o.home)) return fail(400, `${p} does not exist, and a new folder is only made inside your home folder`);
      try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return fail(400, `Could not make ${p} (${e.code})`); }
    }
    const r = await o.save({ devRoot: dir });
    return r.error ? fail(400, r.error) : done();
  }

  async function handle(req, res, parts, json) {
    if (parts[0] !== 'first-run' || parts.length !== 2) return false;
    if (req.method !== 'POST') { req.resume(); json(res, 405, { error: 'POST only' }); return true; }
    const b = await readBody(req, BODY_MAX).catch(() => null);
    const r = !b || typeof b !== 'object' ? fail(400, 'bad request body')
      : !run() ? fail(409, 'The setup is already finished')
      : parts[1] === 'folder' ? await folder(b.path)
      : parts[1] === 'phone' ? (await mark('phone'), done())
      : parts[1] === 'finish' ? (await o.save({ firstRun: null, seenVersion: o.version() }), done())
      : fail(404, 'not found');
    json(res, r.status, r.body);
    return true;
  }

  return { status, mark, handle };
}

const begin = () => Object.fromEntries(MARKS.map(m => [m, false]));

module.exports = { createFirstRun, begin };
