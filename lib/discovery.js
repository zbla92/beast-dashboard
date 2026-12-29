'use strict';
// Scans devRoot for projects and classifies them (stack, kind, framework).
const fs = require('fs');
const path = require('path');
const { readSmall, readSmallJson, exists, slugify, run } = require('./util');
const settings = require('./settings');

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.venv', 'venv', '__pycache__', '.cache', 'coverage', '.expo', '.turbo', '.idea', '.vscode', 'target', 'Pods', 'DerivedData']);
const MARKERS = ['package.json', 'pyproject.toml', 'docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml', 'Cargo.toml', 'go.mod', 'pubspec.yaml', 'requirements.txt', 'Package.swift'];
const COMPOSE_RE = /^(docker-)?compose[.\w-]*\.ya?ml$/;

function isProjectDir(dir) {
  if (exists(path.join(dir, '.git'))) return true;
  return MARKERS.some(m => exists(path.join(dir, m)));
}

function isLinkedWorktree(dir) {
  const g = path.join(dir, '.git');
  try { return /^gitdir:.*[\\/]worktrees[\\/]/m.test(readSmall(g) || ''); } catch { return false; }
}

async function linkedWorktrees(dir) {
  const r = await run('git', ['-C', dir, 'worktree', 'list', '--porcelain'], { timeout: 4000 });
  if (!r.ok) return [];
  return r.stdout.split('\n').filter(l => l.startsWith('worktree ')).map(l => l.slice(9)).slice(1).filter(w => path.resolve(w) !== path.resolve(dir));
}

function walk(dir, depth, maxDepth, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.') || SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (isLinkedWorktree(full)) continue;
    if (isProjectDir(full)) out.push(full);
    else if (depth + 1 < maxDepth) walk(full, depth + 1, maxDepth, out);
  }
}

function classify(dir, pkg, pyproject, hasCompose) {
  let stack = 'other', framework = null, primary = null;
  const deps = pkg ? { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}), ...(pkg.peerDependencies || {}) } : {};
  const has = (...names) => names.some(n => n in deps);
  const base = path.basename(dir);

  if (pkg) {
    stack = 'node';
    if (has('expo', 'react-native')) { primary = 'mobile'; framework = has('expo') ? 'expo' : 'react-native'; }
    else if (has('next')) { primary = 'frontend'; framework = 'next'; }
    else if (has('nuxt')) { primary = 'frontend'; framework = 'nuxt'; }
    else if (has('@angular/core')) { primary = 'frontend'; framework = 'angular'; }
    else if (has('@nestjs/core')) { primary = 'backend'; framework = 'nest'; }
    else if (has('fastify')) { primary = 'backend'; framework = 'fastify'; }
    else if (has('express')) { primary = 'backend'; framework = 'express'; }
    else if (has('koa', 'hono', '@hapi/hapi')) { primary = 'backend'; framework = has('koa') ? 'koa' : has('hono') ? 'hono' : 'hapi'; }
    else if (has('vite') && has('react', 'vue', 'svelte', 'preact', 'solid-js')) { primary = 'frontend'; framework = 'vite'; }
    else if (has('react-scripts')) { primary = 'frontend'; framework = 'cra'; }
    else if (has('vite')) { primary = 'frontend'; framework = 'vite'; }
    if (!primary && (has('turbo') || pkg.workspaces || exists(path.join(dir, 'pnpm-workspace.yaml')))) primary = 'monorepo';
    if (!primary) {
      if (/sdk|client-sdk|shared|commons|standards|models/.test(base) || (pkg.main || pkg.exports) && !pkg.scripts?.start && !pkg.scripts?.dev) primary = 'lib';
      else if (pkg.scripts?.start || pkg.scripts?.dev) primary = 'backend';
      else primary = 'node';
    }
  } else if (pyproject !== null) {
    stack = 'python'; primary = 'backend';
    const py = pyproject || '';
    if (/django/i.test(py)) framework = 'django';
    else if (/fastapi/i.test(py)) framework = 'fastapi';
    else if (/flask/i.test(py)) framework = 'flask';
    if (/commons|shared|models/.test(base) && !framework) primary = 'lib';
  } else if (hasCompose) { stack = 'docker'; primary = 'infra'; }
  else if (exists(path.join(dir, 'Cargo.toml'))) { stack = 'rust'; primary = 'backend'; }
  else if (exists(path.join(dir, 'go.mod'))) { stack = 'go'; primary = 'backend'; }
  else if (exists(path.join(dir, 'Package.swift')) || /-ios$/.test(base)) { stack = 'swift'; primary = 'mobile'; framework = 'ios'; }
  else if (exists(path.join(dir, 'pubspec.yaml'))) { stack = 'dart'; primary = 'mobile'; framework = 'flutter'; }
  else if (/mobile|ios|android/.test(base)) { primary = 'mobile'; }
  else if (/web|frontend|panel|app/.test(base)) { primary = 'frontend'; }
  else primary = 'repo';
  return { stack, primary, framework };
}

function makefileTargets(dir) {
  const txt = readSmall(path.join(dir, 'Makefile'));
  if (!txt) return [];
  const t = new Set();
  for (const line of txt.split('\n')) { const m = line.match(/^([a-zA-Z0-9_][a-zA-Z0-9_.-]*):(?!=)/); if (m && !m[1].startsWith('.')) t.add(m[1]); }
  return [...t].slice(0, 20);
}
function poetryScripts(py) {
  const m = py && py.match(/\[tool\.poetry\.scripts\]([\s\S]*?)(\n\[|$)/);
  if (!m) return [];
  return m[1].split('\n').map(l => l.match(/^\s*([\w-]+)\s*=/)).filter(Boolean).map(x => x[1]);
}

function runnable(dir, pkg, pyproject, hasCompose) {
  if (hasCompose) return true;
  if (pkg && Object.keys(pkg.scripts || {}).some(s => s === 'preview' || /^(dev|start|serve|storybook|android|ios|web|mock)([:-]|$)/.test(s))) return true;
  if (!pkg && pyproject !== null && (exists(path.join(dir, 'manage.py')) || exists(path.join(dir, 'make_celery.py')) || poetryScripts(pyproject).length)) return true;
  return makefileTargets(dir).some(t => /run|dev|serve|start|up/.test(t));
}

async function scan() {
  const s = settings.get();
  const root = s.devRoot;
  const dirs = [];
  walk(root, 0, s.scanDepth, dirs);
  dirs.sort();
  // sub-projects inside a repo: direct children + apps/*, packages/*, services/* that have their own manifest
  const subs = [];
  for (const dir of dirs) {
    const cands = [];
    const push = d => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name)) cands.push(path.join(d, e.name)); } catch {} };
    push(dir); for (const g of ['apps', 'packages', 'services', 'libs']) if (exists(path.join(dir, g))) push(path.join(dir, g));
    for (const c of cands) if (exists(path.join(c, 'package.json')) || exists(path.join(c, 'pyproject.toml')) || exists(path.join(c, '.git')) && !isLinkedWorktree(c)) subs.push({ dir: c, parent: dir });
  }
  const parentOf = Object.fromEntries(subs.map(x => [x.dir, x.parent]));
  const projects = [];
  for (const dir of [...dirs, ...subs.map(x => x.dir)].sort()) {
    const rel = path.relative(root, dir);
    const parentDir = parentOf[dir] || null;
    const parts = (parentDir ? path.relative(root, parentDir) : rel).split(path.sep);
    const id = slugify(rel);
    const pkg = readSmallJson(path.join(dir, 'package.json'));
    const pyproject = exists(path.join(dir, 'pyproject.toml')) ? readSmall(path.join(dir, 'pyproject.toml')) : null;
    let hasCompose = false;
    try { hasCompose = fs.readdirSync(dir).some(f => COMPOSE_RE.test(f)); } catch {}
    const cls = classify(dir, pkg, pyproject, hasCompose);
    const isGit = exists(path.join(dir, '.git'));
    const worktreePaths = isGit && !parentDir ? await linkedWorktrees(dir) : [];
    if (parentDir && !isGit && !runnable(dir, pkg, pyproject, hasCompose)) continue; // sub-projects only if runnable
    const ov = settings.projectOverride(id);
    projects.push({
      id, name: ov.label || path.basename(dir), dirName: path.basename(dir), path: dir, rel,
      parent: parentDir ? slugify(path.relative(root, parentDir)) : null,
      org: parts[0], group: parts.length > 2 ? parts.slice(1, -1).join('/') : null,
      ...cls, pkgName: pkg?.name || null,
      isGit, worktreePaths,
      hidden: !!ov.hidden, pinned: !!ov.pin,
    });
  }
  assignSets(projects, root);
  return projects;
}

function assignSets(projects, root) {
  const byId = new Map(projects.map(p => [p.id, p]));
  const gitKids = new Map();
  const containerOf = p => {
    const par = p.parent && byId.get(p.parent);
    if (par && !par.isGit) return { id: par.id, name: par.name };
    if (!p.parent && p.group) return { id: slugify(path.join(p.org, p.group)), name: path.basename(p.group) };
    return null;
  };
  for (const p of projects) { const c = p.isGit && containerOf(p); if (c) gitKids.set(c.id, (gitKids.get(c.id) || 0) + 1); }
  for (const p of projects) {
    const par = p.parent && byId.get(p.parent);
    if (par && par.isGit) continue;
    const c = containerOf(p);
    if (c && gitKids.get(c.id) >= 2) { p.set = c.id; p.setName = c.name; }
    else if (gitKids.get(p.id) >= 2) { p.set = p.id; p.setName = p.name; }
    else { p.set = p.id; p.setName = p.name; }
  }
  for (const p of projects) { const par = p.parent && byId.get(p.parent); if (par && par.isGit) { p.set = par.set; p.setName = par.setName; } }
  return projects;
}

function devRootIssue(root, count) {
  try { if (!fs.statSync(root).isDirectory()) return 'missing'; } catch { return 'missing'; }
  return count ? null : 'empty';
}

module.exports = { scan, assignSets, isProjectDir, devRootIssue, SKIP };
