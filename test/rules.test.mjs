import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isMine, isSecret, parseRemote } from '../src/rules.mjs';
import { GitHub } from '../src/github.mjs';
import { inspect } from '../src/inspect.mjs';
import { commandsFor } from '../src/rebuild.mjs';
import { git, put, richRepo, world } from './helpers.mjs';

test('git addresses', () => {
  for (const [u, r, a] of [['https://user:tok@github.com/Me/App.git', 'github.com/Me/App', 'github.com/Me'], ['git@github.com:Me/App.git', 'github.com/Me/App', 'github.com/Me'], ['ssh://git@gitlab.com:22/me/app', 'gitlab.com/me/app', 'gitlab.com/me'],
    ['https://org@dev.azure.com/org/One%20Point/_git/P', 'dev.azure.com/org/One Point/_git/P', 'dev.azure.com/org'], ['git@ssh.dev.azure.com:v3/org/Proj/P', 'dev.azure.com/org/Proj/P', 'dev.azure.com/org']]) assert.deepEqual(parseRemote(u), { remote: r, account: a });
  assert.ok(isMine('github.com/Ann/x', ['github.com/ann'])); assert.ok(!isMine('github.com/anna/x', ['github.com/ann']));
  assert.ok(isSecret('.env.local') && isSecret('A.PEM') && !isSecret('.env.example') && !isSecret('environment.ts'));
});
test('what is found and what may be removed', async t => {
  const w = await world(t, { lazy: true });
  await put(w.root, { 'net/App.csproj': '', 'net/bin/a.dll': '1', 'net/obj/b': '1', 'net/tools/bin/keep.sh': '1', 'keyed/K.csproj': '', 'keyed/bin/only.pem': 'secret', 'copied/C.csproj': '', 'copied/k.pem': 's', 'copied/bin/k.pem': 's',
    'mono/package.json': '{}', 'mono/packages/lib/index.js': '1', 'mono/dist/out.js': '1', 'py/requirements.txt': '', 'py/.venv/pyvenv.cfg': '', 'py/.venv/x': '1', 'bare/main.py': '1', 'deep/er/go.mod': '', 'box/package.json': '{}', 'box/loose/package.json': '{}' }); await fs.mkdir(path.join(w.root, 'box/repo'), { recursive: true }); git(path.join(w.root, 'box/repo'), 'init', '-q');
  const tr = path.join(w.root, 'tracked'); await put(tr, { 'T.csproj': '', 'bin/kept.dll': '1', 'obj/x': '1', 'dist/a': '1', '.gitignore': 'dist/\nobj/\n' }); git(tr, 'init', '-q'); git(tr, 'add', '-A'); git(tr, 'commit', '-qm', 'x');
  const e = await w.make(), st = await e.getState(), air = Object.fromEntries(st.projects.map(p => [p.id, p.air.map(a => a[0]).sort()]));
  assert.deepEqual(air, { net: ['bin', 'obj'], keyed: [], copied: ['bin'], mono: [], py: ['.venv'], 'deep/er': [], 'box/loose': [], 'box/repo': [], tracked: ['dist', 'obj'] });
  assert.deepEqual(st.projects.find(p => p.id === 'keyed').kept, ['bin']);
});
test('node_modules without a package.json is kept, and found again when the file is back', async t => {
  const w = await world(t, { lazy: true }), dir = path.join(w.root, 'a'); await put(dir, { 'README.md': 'x', 'node_modules/p/package.json': '{}', 'node_modules/p/node_modules/q/index.js': '1', 'node_modules/p/dist/x.js': '1' }); git(dir, 'init', '-q');
  let i = await inspect(dir); assert.deepEqual(i.air, []); assert.deepEqual(i.orphans.map(o => o[0]), ['node_modules']); assert.deepEqual(i.parts, []);
  await put(dir, { 'package.json': '{}' }); i = await inspect(dir); assert.deepEqual(i.air.map(a => a[0]), ['node_modules']); assert.deepEqual(i.orphans, []);
});
test('repo visibility is checked before anything is uploaded', async () => {
  const calls = [], hub = vis => new GitHub(async a => { calls.push(a.join(' ')); if (a[0] === 'api') return Buffer.from('me'); if (a[1] === 'view') { const v = vis(); if (!v) throw Object.assign(new Error(), { stderr: 'Could not resolve to a Repository' }); return Buffer.from(JSON.stringify({ visibility: v })); } return Buffer.from(''); });
  await assert.rejects(hub(() => 'PUBLIC').ensure({ name: 'x' }), /is public/); await assert.rejects(hub(() => null).ensure({ name: 'x' }), /not found/); await assert.rejects(hub(() => 'PRIVATE').ensure({ name: 'x', create: true }), /already have/); await assert.rejects(hub(() => 'PRIVATE').ensure({ name: '../x' }), /Choose/);
  let made = false; const h = hub(() => made ? 'PRIVATE' : null), old = h.run; h.run = async a => { if (a[1] === 'create') { made = true; assert.ok(a.includes('--private')); } return old(a); };
  assert.equal(await h.ensure({ name: 'x', create: true }), 'me/x'); assert.equal(await h.ensure({ name: 'x', create: true }), 'me/x');
});
test('install commands', async t => {
  const w = await world(t); await put(w.root, { 'p/package-lock.json': '', 'p/web/yarn.lock': '', 'p/py/requirements.txt': '', 'p/net/All.sln': '', 'p/net/a/A.csproj': '', 'p/net/b/B.csproj': '' });
  const c = await commandsFor(path.join(w.root, 'p'), [['node_modules', 1, 'npm'], ['web/node_modules', 1, 'npm'], ['py/.venv', 1, 'venv'], ['net/a/bin', 1, 'dotnet'], ['net/b/obj', 1, 'dotnet'], ['dist', 1, 'output']], ['net/All.sln', 'net/a/A.csproj', 'net/b/B.csproj']);
  assert.deepEqual(c.map(x => [x.cwd, x.label]), [['', 'npm ci'], ['web', 'yarn install'], ['py', 'python -m venv .venv'], ['py', 'pip install -r requirements.txt'], ['net', 'dotnet restore All.sln']]);
});
