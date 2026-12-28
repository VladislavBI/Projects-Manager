import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mustMatch } from '../src/archive.mjs';
import { git, keep, put, richRepo, staged, stale, world } from './helpers.mjs';

for (const op of ['local', 'github', 'git']) test(`${op}: everything comes back exactly`, async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'app one'), e = await w.make();
  const status = r.status(), refs = r.refs(), before = await keep(r.dir), index = staged(r.dir), changed = stale(r.dir), opts = { repo: { name: 'arch' }, okUncommitted: true };
  await e.setWork('app one', false);
  await e.run('app one', op, opts);
  assert.deepEqual((await fs.readdir(r.dir)).sort(), [...op === 'git' ? ['.git'] : [], 'ARCHIVED.txt', 'restore.cmd']);
  assert.equal((await fs.readdir(w.root)).some(n => n.includes('.pm-')), false);
  const p = (await e.getState()).projects[0]; assert.equal(p.status, 'unloaded'); assert.equal(p.place, op);
  if (op === 'github') { assert.equal(await fs.readFile(path.join(w.root, '_archive-store/secrets', w.github.uploads[0], '.env'), 'utf8'), 'KEY=1'); }
  await e.run('app one', 'load');
  mustMatch(before, await keep(r.dir), 'differs'); assert.equal(staged(r.dir), index);
  assert.deepEqual(stale(r.dir), changed); // before git status, which would hide the problem
  assert.equal(r.status(), status); assert.equal(r.refs(), refs); git(r.dir, 'fsck', '--full');
  assert.equal((await e.getState()).projects[0].packagesMissing, true);
  assert.equal((await fs.readdir(w.root)).some(n => n.includes('.pm-')), false);
  const again = await keep(r.dir); // git status above may have refreshed the index
  await e.run('app one', op, opts); await e.run('app one', 'load');
  mustMatch(again, await keep(r.dir), 'differs the second time');
});
