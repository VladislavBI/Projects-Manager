import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mustMatch } from '../src/archive.mjs';
import { git, keep, put, richRepo, staged, stale, world } from './helpers.mjs';

const EMPTY = 'emptied-by-projects-manager';
const working = k => ({ ...k, files: k.files.filter(f => !f.p.startsWith('.git/')), dirs: k.dirs.filter(d => !d.startsWith('.git/')) });
test('own git: an empty branch that names the previous one, and nothing shown as changed', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), e = await w.make(), before = await keep(r.dir), refs = r.refs(), status = r.status(), main = git(r.dir, 'rev-parse', 'main');
  await fs.rm(r.origin, { recursive: true }); // the online copy is not needed
  await e.run('a', 'git', { okUncommitted: true });
  assert.equal(git(r.dir, 'branch', '--show-current'), EMPTY); assert.equal(git(r.dir, 'status', '--porcelain'), ''); assert.deepEqual(stale(r.dir), []);
  assert.equal(git(r.dir, 'rev-list', '--count', EMPTY), '1'); assert.deepEqual(git(r.dir, 'ls-files').split('\n'), ['ARCHIVED.txt', 'restore.cmd']);
  assert.match(git(r.dir, 'log', '-1', '--format=%B'), /branch main/); assert.match(await fs.readFile(path.join(r.dir, 'ARCHIVED.txt'), 'utf8'), /branch main/);
  assert.equal(git(r.dir, 'rev-parse', 'main'), main); assert.equal((await e.getState()).projects[0].from, 'branch main');
  git(r.dir, 'gc', '-q', '--prune=now'); // must not lose staged files
  await e.run('a', 'load'); mustMatch(working(before), working(await keep(r.dir)), 'differs'); // gc rearranged .git itself
  assert.equal(r.status(), status); assert.equal(r.refs(), refs); git(r.dir, 'fsck', '--full');
});
test('own git: only uncommitted files need a confirmation, and no remote is needed', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'); git(r.dir, 'remote', 'remove', 'origin'); const e = await w.make(), before = await keep(r.dir); await e.setLock('a', 'open');
  await assert.rejects(e.run('a', 'git'), /not in its git yet/); mustMatch(before, await keep(r.dir), 'changed');
  git(r.dir, 'add', '-A'); git(r.dir, 'commit', '-qm', 'all'); const clean = await keep(r.dir), index = staged(r.dir), p = (await e.getState()).projects[0]; assert.ok(p.history > 0);
  await e.run('a', 'git'); await e.run('a', 'load'); mustMatch(clean, await keep(r.dir), 'differs'); assert.equal(staged(r.dir), index); assert.deepEqual(stale(r.dir), []);
});
test('own git: a commit without a branch, other line endings, and a taken branch name', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'); git(r.dir, 'branch', EMPTY); git(r.dir, 'add', '-A'); git(r.dir, 'commit', '-qm', 'x'); git(r.dir, 'checkout', '-q', '--detach'); await put(r.dir, { 'more.txt': 'm' }); git(r.dir, 'add', '-A'); git(r.dir, 'commit', '-qm', 'loose');
  const e = await w.make(), before = await keep(r.dir), refs = r.refs(); await e.run('a', 'git');
  assert.equal(git(r.dir, 'branch', '--show-current'), EMPTY + '-2'); git(r.dir, 'config', 'core.autocrlf', 'input');
  await e.run('a', 'load'); mustMatch({ files: before.files.filter(f => f.p !== '.git/config'), dirs: before.dirs, links: [] }, await keep(r.dir).then(k => ({ ...k, files: k.files.filter(f => f.p !== '.git/config') })), 'differs'); assert.equal(r.refs(), refs);
});
test('own git: a changed folder or an unfinished merge stops with a clear message', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), e = await w.make(); await e.run('a', 'git', { okUncommitted: true });
  git(r.dir, 'checkout', '-q', 'main'); await assert.rejects(e.run('a', 'load'), /switched to another branch \(main\)/);
  git(r.dir, 'checkout', '-q', EMPTY); await put(r.dir, { 'new.txt': 'n' }); await assert.rejects(e.run('a', 'load'), /new files/); await fs.rm(path.join(r.dir, 'new.txt')); await e.run('a', 'load');
  git(r.dir, 'add', '-A'); git(r.dir, 'commit', '-qm', 'one'); git(r.dir, 'checkout', '-q', '-b', 'side', 'HEAD~1'); await put(r.dir, { 'src/a.txt': 'other' }); git(r.dir, 'add', '-A'); git(r.dir, 'commit', '-qm', 'two'); assert.throws(() => git(r.dir, 'merge', 'main'));
  const before = await keep(r.dir); await assert.rejects(e.run('a', 'git', { okUncommitted: true }), /merge with conflicts/); mustMatch(before, await keep(r.dir), 'changed');
});
