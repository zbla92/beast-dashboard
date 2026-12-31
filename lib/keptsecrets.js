'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeJson, STATE } = require('./util');
const { checkoutOf } = require('./roots');

const ALL = '*';
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : null);
const OTHERS_MAX = 3;
const bare = v => v.trim().replace(/^(["'])(.*)\1$/, '$2');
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
  const find = (folder, name) => {
    const all = load();
    return [projectOf(folder), ALL].map(project => ({ project, kept: own(own(all, project) || {}, name) })).find(x => x.kept) || null;
  };
  const get = (folder, name) => find(folder, name)?.kept.value ?? null;
  const missing = (folder, name) => { try { return find(folder, name) === null; } catch { return false; } };
  const forAll = (folder, name) => find(folder, name)?.project === ALL;
  const drop = (all, project, name) => {
    if (!own(own(all, project) || {}, name)) return false;
    delete all[project][name];
    if (!Object.keys(all[project]).length) delete all[project];
    return true;
  };

  function others(folder, name, refused = []) {
    const all = load(), here = projectOf(folder), bad = refused.map(bare);
    const found = Object.keys(all).filter(p => p !== here && own(all[p], name)).map(p => ({ project: p, ...all[p][name] }))
      .filter(x => !bad.includes(bare(x.value)))
      .sort((a, b) => (b.project === ALL) - (a.project === ALL) || b.at - a.at)
      .filter((x, i, list) => list.findIndex(y => y.value === x.value) === i)
      .slice(0, OTHERS_MAX);
    const base = p => path.basename(p);
    return found.map(({ project }) => ({ project, name: project === ALL ? 'all projects' : found.some(x => x.project !== project && base(x.project) === base(project)) ? path.join(base(path.dirname(project)), base(project)) : base(project) }));
  }

  function getFrom(project, name) {
    const all = load();
    const has = Object.keys(all).filter(p => p === project || path.basename(p) === project).filter(p => own(all[p], name));
    if (has.length > 1) throw new Error(`more than one project is called ${project}, give the full path: ${has.join(', ')}`);
    return has.length ? all[has[0]][name].value : null;
  }

  function keep(folder, pairs, note = null, everywhere = false) {
    const all = load(), here = projectOf(folder), project = everywhere ? ALL : here, at = Date.now();
    const mine = own(all, project) || {};
    if (everywhere) for (const p of pairs) drop(all, here, p.name);
    writeJson(file, { ...all, [project]: { ...mine, ...Object.fromEntries(pairs.map(p => [p.name, { value: p.value, note: note || own(mine, p.name)?.note || null, at }])) } });
  }

  function forget(folder, name, everywhere = false) {
    const all = load();
    if (!drop(all, everywhere ? ALL : projectOf(folder), name)) return false;
    writeJson(file, all);
    return true;
  }

  function list(folder) {
    const here = projectOf(folder);
    return Object.entries(load())
      .map(([project, names]) => ({ project, here: project === here, all: project === ALL, names: Object.entries(names).map(([name, { note, at }]) => ({ name, note, at })) }))
      .sort((a, b) => b.here - a.here || b.all - a.all || a.project.localeCompare(b.project));
  }

  return { get, getFrom, missing, forAll, others, keep, forget, list };
}

module.exports = { ALL, createKeptSecrets, projectOf, storeFile };
