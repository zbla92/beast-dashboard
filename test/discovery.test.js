const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const settings = require('../lib/settings');
const { scan } = require('../lib/discovery');

function setup(t, files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-scan-')));
  const s = settings.get(), old = s.devRoot;
  s.devRoot = root;
  t.after(() => { s.devRoot = old; fs.rmSync(root, { recursive: true, force: true }); });
  for (const [rel, body] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body));
  }
  return root;
}
const scripts = (...names) => ({ scripts: Object.fromEntries(names.map(n => [n, 'x'])) });
const rels = async () => (await scan()).map(p => p.rel);

test('repos and folders with a manifest are projects; skipped folders and linked worktrees are not', async t => {
  setup(t, {
    'org/repo/.git/HEAD': '', 'org/group/tool/go.mod': '', 'org/stack/docker-compose.yml': '', 'org/ios/Package.swift': '',
    'org/notes/readme.md': '', 'org/node_modules/dep/package.json': {}, 'org/.hidden/package.json': {},
    'org/tree/.git': 'gitdir: /x/repo/.git/worktrees/tree\n',
  });
  assert.deepStrictEqual(await rels(), ['org/group/tool', 'org/ios', 'org/repo', 'org/stack']);
});

test('a folder inside a project is listed when it can be run', async t => {
  setup(t, {
    'org/mono/package.json': {},
    'org/mono/dev/package.json': scripts('dev'),
    'org/mono/devweb/package.json': scripts('dev:web'),
    'org/mono/mocks/package.json': scripts('mock-api'),
    'org/mono/preview/package.json': scripts('preview'),
    'org/mono/apps/phone/package.json': scripts('ios'),
    'org/mono/packages/book/package.json': scripts('storybook'),
    'org/mono/services/box/package.json': {}, 'org/mono/services/box/compose.dev.yml': '',
    'org/mono/libs/made/package.json': {}, 'org/mono/libs/made/Makefile': 'build:\n\trun-server: x\nrun-server: build\n',
    'org/mono/django/pyproject.toml': '', 'org/mono/django/manage.py': '',
    'org/mono/celery/pyproject.toml': '', 'org/mono/celery/make_celery.py': '',
    'org/mono/poetry/pyproject.toml': '[tool.poetry.scripts]\nserve = "a:b"\n\n[other]\n',
  });
  assert.deepStrictEqual(await rels(), ['org/mono', 'org/mono/apps/phone', 'org/mono/celery', 'org/mono/dev', 'org/mono/devweb', 'org/mono/django',
    'org/mono/libs/made', 'org/mono/mocks', 'org/mono/packages/book', 'org/mono/poetry', 'org/mono/preview', 'org/mono/services/box']);
});

test('a folder inside a project that cannot be run is left out, unless it is a repo of its own', async t => {
  setup(t, {
    'org/mono/package.json': {},
    'org/mono/lib/package.json': scripts('build', 'test', 'lint', 'device', 'webpack', 'predev', 'poststart', 'preview:all'),
    'org/mono/bare/package.json': {},
    'org/mono/broken/package.json': '{',
    'org/mono/made/package.json': {}, 'org/mono/made/Makefile': 'build:\n\nDEV := 1\n.up:\n',
    'org/mono/py/pyproject.toml': '[tool.poetry]\nname = "py"\n\n[tool.poetry.scripts]\n\n[tool.black]\nline = 1\n',
    'org/mono/both/package.json': {}, 'org/mono/both/pyproject.toml': '', 'org/mono/both/manage.py': '',
    'org/mono/deep/apps/inner/package.json': scripts('dev'),
    'org/mono/repo/.git/HEAD': '',
  });
  assert.deepStrictEqual(await rels(), ['org/mono', 'org/mono/repo']);
});

test('a project says what it is built with and where it belongs', async t => {
  setup(t, {
    'org/web/package.json': { name: '@org/web', dependencies: { next: '1' } },
    'org/api/pyproject.toml': 'dependencies = ["fastapi"]',
    'org/infra/compose.yaml': '',
    'org/mono/package.json': { workspaces: ['apps/*'] },
    'org/mono/apps/app/package.json': { ...scripts('start'), dependencies: { expo: '1' } },
  });
  const seen = (await scan()).map(p => [p.id, p.parent, p.stack, p.primary, p.framework, p.pkgName]);
  assert.deepStrictEqual(seen, [
    ['org--api', null, 'python', 'backend', 'fastapi', null],
    ['org--infra', null, 'docker', 'infra', null, null],
    ['org--mono', null, 'node', 'monorepo', null, null],
    ['org--mono--apps--app', 'org--mono', 'node', 'mobile', 'expo', null],
    ['org--web', null, 'node', 'frontend', 'next', '@org/web'],
  ]);
});
