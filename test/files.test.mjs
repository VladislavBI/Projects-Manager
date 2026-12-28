import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mustMatch } from '../src/archive.mjs';
import { git, keep, put, richRepo, world } from './helpers.mjs';

test('github archives never contain key files', async t => {
  const { unpack } = await import('../src/archive.mjs');
  const w = await world(t, { lazy: true }); await richRepo(w, 'a'); const e = await w.make(); await e.setWork('a', false);
  await e.run('a', 'github', { repo: { name: 'arch' } });
  const out = path.join(w.base, 'look'); await unpack(path.join(w.github.dir, w.github.uploads[0] + '.tar.zst'), out);
  await assert.rejects(fs.access(path.join(out, 'files/.env'))); await fs.access(path.join(out, 'files/local.txt'));
});
test('no git: archive and restore, links are kept but not followed', async t => {
  const w = await world(t, { lazy: true }), dir = path.join(w.root, 'plain'), out = path.join(w.base, 'outside');
  await put(out, { 'precious.txt': 'keep me' }); await put(dir, { 'package.json': '{}', 'x/y.txt': '1', 'node_modules/a.js': '1' });
  await fs.symlink(out, path.join(dir, 'link'), 'junction'); await fs.symlink(out, path.join(dir, 'node_modules/dep'), 'junction');
  const e = await w.make(); await e.run('plain', 'local');
  assert.equal(await fs.readFile(path.join(out, 'precious.txt'), 'utf8'), 'keep me');
  await e.run('plain', 'load'); assert.equal(await fs.readFile(path.join(dir, 'link/precious.txt'), 'utf8'), 'keep me');
  await put(dir, { 'node_modules/a.js': '1' }); await fs.symlink(out, path.join(dir, 'node_modules/dep'), 'junction');
  await e.run('plain', 'clean'); assert.equal(await fs.readFile(path.join(out, 'precious.txt'), 'utf8'), 'keep me');
});

