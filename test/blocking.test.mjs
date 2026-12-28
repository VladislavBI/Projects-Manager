import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isMine, isSecret, parseRemote } from '../src/rules.mjs';
import { GitHub } from '../src/github.mjs';
import { commandsFor } from '../src/rebuild.mjs';
import { git, put, richRepo, world } from './helpers.mjs';

test('blocking and upload rules hold in the engine', async t => {
  const w = await world(t, { lazy: true }), mine = await richRepo(w, 'mine'), other = await richRepo(w, 'other'); git(other.dir, 'remote', 'set-url', 'origin', 'https://github.com/someone/x.git');
  const az = await richRepo(w, 'az'); git(az.dir, 'remote', 'set-url', 'origin', 'https://dev.azure.com/org/p/_git/r'); await put(w.root, { 'company/tool/package.json': '{}', 'company/tool/node_modules/a': '1' });
  const fork = await richRepo(w, 'fork'); git(fork.dir, 'remote', 'set-url', 'origin', 'https://github.com/me/x.git'); git(fork.dir, 'remote', 'add', 'upstream', 'https://github.com/someone/x.git');
  const e = await w.make(), get = async id => (await e.getState()).projects.find(p => p.id === id), before = await fs.readdir(other.dir);
  for (const id of ['other', 'az', 'company/tool']) { assert.equal((await get(id)).blocked, true, id); for (const op of ['clean', 'git', 'github', 'local', 'rebuild']) await assert.rejects(e.run(id, op, { repo: { name: 'x' } }), /blocked/); }
  assert.deepEqual([(await get('fork')).blocked, (await get('fork')).foreign, (await get('fork')).work], [false, false, false]);
  assert.deepEqual(await fs.readdir(other.dir), before);
  await e.setLock('company/tool', 'open'); await assert.rejects(e.run('company/tool', 'github', { repo: { name: 'x' } }), /No GitHub upload/); await e.setLock('az', 'open'); await assert.rejects(e.run('az', 'github', { repo: { name: 'x' } }), /No GitHub upload/);
  assert.equal(w.github.uploads.length, 0);
  await e.setWork('mine', false); await e.run('mine', 'local'); await e.setLock('mine', 'blocked'); await assert.rejects(e.run('mine', 'load'), /blocked/); await e.setLock('mine', 'open'); await e.run('mine', 'load');
  assert.ok((await fs.readdir(mine.dir)).includes('src'));
});
test('key in git history: private only, and only when confirmed', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'); git(r.dir, 'add', '-f', '.env'); git(r.dir, 'commit', '-qm', 'oops'); const e = await w.make(), repo = { name: 'x' }; await e.setWork('a', false);
  await assert.rejects(e.run('a', 'github', { repo: { ...repo, public: true }, okLeak: true }), /public repo/); await assert.rejects(e.run('a', 'github', { repo }), /Confirm/); assert.equal(w.github.uploads.length, 0); await e.run('a', 'github', { repo, okLeak: true });
});
test('worktrees outside the project', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'); git(r.dir, 'worktree', 'add', '-q', path.join(w.root, 'a-tree'), 'feature'); const e = await w.make();
  for (const id of ['a', 'a-tree']) for (const op of ['local', 'git']) await assert.rejects(e.run(id, op), /shares git data/);
});
