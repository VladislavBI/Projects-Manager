import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mustMatch, snapshot } from '../src/archive.mjs';
import { exists } from '../src/util.mjs';
import { put, world } from './helpers.mjs';

const project = async (w, id = 'box/a') => { const dir = path.join(w.root, id); await put(dir, { 'package.json': '{}', 'src/a.txt': 'a', 'node_modules/x.js': '1' }); return dir; };
const yes = { confirmDelete: 'a' };
test('delete: only with the typed name, never when blocked, links are not followed', async t => {
  const w = await world(t, { lazy: true }), dir = await project(w), outside = path.join(w.base, 'outside'); await put(outside, { 'keep.txt': 'k' }); await fs.symlink(outside, path.join(dir, 'link'), 'junction');
  const e = await w.make(), before = await snapshot(dir);
  for (const o of [{}, { confirmDelete: 'A' }, { confirmDelete: 'box/a' }]) await assert.rejects(e.run('box/a', 'delete', o), /Type the project name/);
  await e.setLock('box/a', 'blocked'); await assert.rejects(e.run('box/a', 'delete', yes), /blocked/); await e.setLock('box/a', 'open');
  mustMatch(before, await snapshot(dir), 'changed'); assert.equal(await e.folder('box/a'), dir);
  await e.run('box/a', 'delete', yes);
  assert.deepEqual(await fs.readdir(path.join(w.root, 'box')), []); assert.equal(await fs.readFile(path.join(outside, 'keep.txt'), 'utf8'), 'k');
  assert.deepEqual((await e.getState()).projects, []); assert.deepEqual(e.reg.pending, []); assert.equal(e.reg.projects['box/a'], undefined);
  await assert.rejects(e.folder('box/a'), /no longer exists/); await assert.rejects(e.folder('../outside'), /no longer exists/);
});
test('delete: a failure or crash before the decision is saved undoes it, after it finishes it', async t => {
  const w = await world(t, { lazy: true }), dir = await project(w), before = await snapshot(dir);
  for (const stage of ['rename', 'commit']) { const e = await w.make({ fault: s => { if (s === stage) throw new Error('boom'); } }); await assert.rejects(e.run('box/a', 'delete', yes), /boom/); mustMatch(before, await snapshot(dir), 'changed'); assert.deepEqual(e.reg.pending, []); }
  const crash = async stage => { let e; const at = new Promise(r => { e = w.make({ fault: s => s === stage ? (r(), new Promise(() => {})) : undefined }); }); const x = await e; await Promise.race([at, x.run('box/a', 'delete', yes).then(() => { throw new Error('never reached ' + stage); })]); return w.make(); };
  await crash('commit'); mustMatch(before, await snapshot(dir), 'changed');
  const e = await crash('delete'); assert.equal(await exists(dir), false); assert.equal(await exists(dir + '.pm-removing'), false); assert.deepEqual((await e.getState()).projects, []);
});
test('delete: refused when new work appeared since the list was loaded', async t => {
  const { richRepo } = await import('./helpers.mjs'), w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), e = await w.make();
  await put(r.dir, { 'new work.txt': 'n' }); await assert.rejects(e.run('a', 'delete', yes), /new work/); assert.ok(await exists(path.join(r.dir, 'new work.txt')));
  await e.run('a', 'delete', yes); assert.equal(await exists(r.dir), false); assert.ok(await exists(r.origin));
});
