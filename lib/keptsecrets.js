'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeJson, STATE } = require('./util');
const { checkoutOf } = require('./roots');

const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : null);
const isMap = x => !!x && typeof x === 'object' && !Array.isArray(x);

function storeFile(env = process.env) {
  if (env.BD_SECRETS_FILE) return path.resolve(env.BD_SECRETS_FILE);
  return env.BD_TEST === '1' ? path.join(STATE, 'secrets.json') : path.join(env.HOME || os.homedir(), '.beast', 'secrets.json');
}

function projectOf(folder) {
  const dir = (() => { try { return fs.realpathSync(folder); } catch { return path.resolve(folder); } })();
  return checkoutOf(dir)?.main || dir;
}

function createKeptSecrets(file = storeFile()) {
  const load = () => {
    const text = (() => { try { return fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return '{}'; throw e; } })();
    const all = (() => { try { return JSON.parse(text); } catch { return null; } })();
    if (!isMap(all) || !Object.values(all).every(isMap)) throw new Error(`${file} is not valid, fix or remove it`);
    return all;
  };
  const get = (folder, name) => own(own(load(), projectOf(folder)) || {}, name)?.value ?? null;
  const missing = (folder, name) => { try { return get(folder, name) === null; } catch { return false; } };

  function getFrom(project, name) {
    const all = load();
    const has = Object.keys(all).filter(p => p === project || path.basename(p) === project).filter(p => own(all[p], name));
    if (has.length > 1) throw new Error(`more than one project is called ${project}, give the full path: ${has.join(', ')}`);
    return has.length ? all[has[0]][name].value : null;
  }

  function keep(folder, pairs, note = null) {
    const all = load(), project = projectOf(folder), at = Date.now();
    const mine = own(all, project) || {};
    writeJson(file, { ...all, [project]: { ...mine, ...Object.fromEntries(pairs.map(p => [p.name, { value: p.value, note: note || own(mine, p.name)?.note || null, at }])) } });
  }

  function forget(folder, name) {
    const all = load(), project = projectOf(folder);
    if (!own(own(all, project) || {}, name)) return false;
    delete all[project][name];
    if (!Object.keys(all[project]).length) delete all[project];
    writeJson(file, all);
    return true;
  }

  function list(folder) {
    const here = projectOf(folder);
    return Object.entries(load())
      .map(([project, names]) => ({ project, here: project === here, names: Object.entries(names).map(([name, { note, at }]) => ({ name, note, at })) }))
      .sort((a, b) => b.here - a.here || a.project.localeCompare(b.project));
  }

  return { get, getFrom, missing, keep, forget, list };
}

module.exports = { createKeptSecrets, projectOf, storeFile };
