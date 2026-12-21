'use strict';
const rules = require('../bin/agent-rules');
const { readBody } = require('./util');

const FEATURES = [
  { id: 'plans', label: 'Plans' },
  { id: 'pastedGuard', label: 'Upload guard' },
  { id: 'autoResume', label: 'Continue after a usage limit' },
  { id: 'autoRestore', label: 'Bring chats back after a reboot' },
  { id: 'claudeAutoUpdate', label: 'Update Claude Code automatically' },
  { id: 'chatAutoUpgrade', label: 'Move chats to a new Claude Code' },
];
const SETS = Object.keys(rules.MARKS);
const SWITCHES = { on: true, off: false };
const RULES = { install: rules.install, remove: rules.remove };
const LINKS = { install: rules.linkInstall, remove: rules.linkRemove };
const BODY_MAX = 4096;

const idleScan = () => ({ state: 'idle', at: null, version: null, error: null, summary: null, items: [] });

function parseAction(action) {
  if (typeof action !== 'string') return null;
  const [kind, name, value, ...rest] = action.split(':');
  if (rest.length || value === undefined) return null;
  if (kind === 'feature' && FEATURES.some(f => f.id === name) && Object.hasOwn(SWITCHES, value)) return { kind, name, value: SWITCHES[value] };
  if (kind === 'rules' && SETS.includes(name) && Object.hasOwn(RULES, value)) return { kind, name, value };
  if (kind === 'links' && name === 'codex' && Object.hasOwn(LINKS, value)) return { kind, name, value };
  if (kind !== 'pref' || !Object.hasOwn(rules.PREF_CHOICES, name)) return null;
  const choice = rules.PREF_CHOICES[name].find(c => String(c) === value);
  return choice === undefined ? null : { kind, name, value: choice };
}

function createSetup(opts) {
  const o = { scan: idleScan, ...opts };

  function status() {
    const s = o.settings();
    return {
      features: FEATURES.map(f => ({ ...f, on: !!s[f.id] })),
      rules: rules.status({ home: o.home, settings: s, sets: SETS }),
      codex: rules.linkStatus({ home: o.home, settings: s }),
      prefs: rules.prefsOf(s.prefs),
      scan: o.scan(),
    };
  }

  async function apply(action) {
    const a = parseAction(action);
    if (!a) return { status: 400, body: { error: 'unknown action' } };
    const log = [];
    const target = () => ({ home: o.home, settings: o.settings(), log: m => log.push(m) });
    if (a.kind === 'feature') await o.save({ [a.name]: a.value });
    else if (a.kind === 'rules') RULES[a.value]({ ...target(), sets: [a.name] });
    else if (a.kind === 'links') LINKS[a.value](target());
    else {
      await o.save({ prefs: { ...rules.prefsOf(o.settings().prefs), [a.name]: a.value } });
      rules.update({ ...target(), sets: ['prefs'] });
    }
    return { status: 200, body: { ...status(), log } };
  }

  const read = async req => {
    try { const b = await readBody(req, BODY_MAX); return b && typeof b === 'object' && !Array.isArray(b) ? b : null; } catch { return null; }
  };

  async function handle(req, res, parts, json) {
    if (parts[0] !== 'setup') return false;
    if (parts.length === 1) {
      if (req.method !== 'GET') { req.resume(); json(res, 405, { error: 'GET only' }); return true; }
      json(res, 200, status());
      return true;
    }
    if (parts.length !== 2 || parts[1] !== 'apply') return false;
    if (req.method !== 'POST') { req.resume(); json(res, 405, { error: 'POST only' }); return true; }
    const b = await read(req);
    const r = b ? await apply(b.action) : { status: 400, body: { error: 'bad request body' } };
    json(res, r.status, r.body);
    return true;
  }

  return { status, apply, handle };
}

module.exports = { createSetup, parseAction, FEATURES };
