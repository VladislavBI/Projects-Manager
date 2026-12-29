import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { git, put, richRepo, world } from './helpers.mjs';

const identity = dir => { git(dir, 'config', 'user.name', 'Ann'); git(dir, 'config', 'user.email', 'ann@example.com'); };
const view = async (e, id) => (await e.getState()).projects.find(p => p.id === id);

test('uncommitted files block emptying and archiving, but not cleaning or deleting', async t => {
  const w = await world(t, { lazy: true }); await richRepo(w, 'app'); const e = await w.make({ keepsUncommitted: false });
  await e.setWork('app', false);
  for (const op of ['git', 'github', 'local']) await assert.rejects(e.run('app', op, { repo: { name: 'arch' }, okUncommitted: true }), /Commit your changes first/);
  await e.run('app', 'clean');
  await e.run('app', 'delete', { confirmDelete: 'app' });
  assert.deepEqual((await e.getState()).projects, []);
});

test('commit all: modified, new and deleted files go in, key files and rebuildable folders stay out', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'app'); identity(r.dir);
  await put(r.dir, { '.gitignore': 'local.txt\n', 'new [1].txt': 'n', 'keys/server.pem': 'secret', 'inner/x.txt': 'x' });
  git(path.join(r.dir, 'inner'), 'init', '-q');
  git(r.dir, 'add', 'keys/server.pem'); // even a staged key is not committed
  const e = await w.make({ keepsUncommitted: false }), pushed = git(r.origin, 'rev-parse', 'main');
  const result = await e.run('app', 'commit', { message: 'wip: everything' });
  assert.equal(git(r.dir, 'log', '-1', '--format=%s %an'), 'wip: everything Ann');
  const files = git(r.dir, '-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', 'HEAD').split('\n');
  for (const f of ['new [1].txt', 'staged.txt', 'untracked ї 中.txt', 'src/a.txt']) assert.ok(files.includes(f), f);
  assert.ok(!files.includes('src/gone.txt'), 'deletions are committed');
  assert.ok(!files.some(f => f === '.env' || f.endsWith('.pem') || f.startsWith('node_modules') || f.startsWith('inner')), files.join());
  assert.deepEqual(result.left.sort(), ['.env', 'inner/', 'keys/server.pem']);
  assert.equal((await view(e, 'app')).dirty, 3);
  assert.equal(git(r.origin, 'rev-parse', 'main'), pushed, 'nothing is pushed');
});

test('commit all on a project without commits, then it can be archived', async t => {
  const w = await world(t, { lazy: true }), dir = path.join(w.root, 'fresh');
  await put(dir, { 'package.json': '{}', 'a.txt': 'a' }); git(dir, 'init', '-q', '-b', 'main'); identity(dir);
  const e = await w.make({ keepsUncommitted: false });
  assert.deepEqual((await e.run('fresh', 'commit', { message: 'first' })).left, []);
  assert.equal((await view(e, 'fresh')).dirty, 0);
  await e.run('fresh', 'local');
});

test('commit all is refused without a message, without a branch, with nothing to add, and when blocked', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'app'); identity(r.dir);
  const e = await w.make({ keepsUncommitted: false }), head = () => git(r.dir, 'rev-parse', 'HEAD'), before = head();
  await assert.rejects(e.run('app', 'commit', { message: '  ' }), /message/);
  git(r.dir, 'checkout', '-q', '--detach'); await assert.rejects(e.run('app', 'commit', { message: 'm' }), /not on a branch/); git(r.dir, 'checkout', '-q', 'main');
  await e.setLock('app', 'blocked'); await assert.rejects(e.run('app', 'commit', { message: 'm' }), /blocked/); await e.setLock('app', 'open');
  assert.equal(head(), before);
  await e.run('app', 'commit', { message: 'all' });
  await assert.rejects(e.run('app', 'commit', { message: 'again' }), /only|nothing/i); // .env is all that is left
});
