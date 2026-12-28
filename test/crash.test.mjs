import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mustMatch } from '../src/archive.mjs';
import { snapshot } from '../src/archive.mjs';
import { keep, put, richRepo, world } from './helpers.mjs';

// A crash: the engine stops dead, and a new one starts on the same folder.
const crash = async (w, stage, id, op, nth = 1) => { let n = 0; const e = await w.make({ fault: s => s === stage && ++n === nth ? new Promise(() => {}) : undefined }); const hung = new Promise(r => { const f = e.fault; e.fault = s => { const x = f(s); if (x) r(); return x; }; }); await Promise.race([hung, e.run(id, op, { okUncommitted: true }).then(() => { throw new Error(`never reached "${stage}"`); })]); return w.make(); };
test('crash before the registry is saved: undone', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), before = await snapshot(r.dir), e = await crash(w, 'commit', 'a', 'local');
  mustMatch(before, await snapshot(r.dir), 'changed'); assert.equal((await e.getState()).projects[0].status, 'loaded'); assert.deepEqual(e.reg.pending, []);
});
test('crash while deleting: finished, and it can be restored', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), before = await keep(r.dir), e = await crash(w, 'delete', 'a', 'local');
  assert.deepEqual((await fs.readdir(w.root)).sort(), ['_archive-store', 'a']); await e.run('a', 'load'); mustMatch(before, await keep(r.dir), 'changed');
});
test('crash in the middle of a restore: finished', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), before = await keep(r.dir), first = await w.make(); await first.run('a', 'local');
  const e = await crash(w, 'move', 'a', 'load', 3); mustMatch(before, await keep(r.dir), 'changed'); assert.equal((await e.getState()).projects[0].status, 'loaded'); assert.deepEqual((await fs.readdir(w.root)).sort(), ['_archive-store', 'a']);
});
test('crash while cleaning: undone', async t => {
  const w = await world(t, { lazy: true }), dir = path.join(w.root, 'a'); await put(dir, { 'package.json': '{}', 'node_modules/x.js': '1', 'web/package.json': '{}', 'web/node_modules/y.js': '1' });
  const before = await snapshot(dir); await crash(w, 'clean', 'a', 'clean', 2); mustMatch(before, await snapshot(dir), 'changed');
});
for (const at of ['switched', 'commit']) test(`own git: crash at "${at}" is undone`, async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), look = () => snapshot(r.dir, new Set(['.git/objects'])), before = await look(), refs = r.refs(), e = await crash(w, at, 'a', 'git');
  mustMatch(before, await look(), 'changed'); assert.equal(r.refs(), refs); assert.equal((await e.getState()).projects[0].status, 'loaded');
});
test('own git: crash while deleting, moving files or switching back is finished', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), before = await keep(r.dir), refs = r.refs(), status = r.status();
  await crash(w, 'delete', 'a', 'git'); assert.deepEqual((await fs.readdir(r.dir)).sort(), ['.git', 'ARCHIVED.txt', 'restore.cmd']); assert.ok(!(await fs.readdir(path.join(r.dir, '.git'))).some(n => n.startsWith('pm-')));
  await crash(w, 'move', 'a', 'load', 3); mustMatch(before, await keep(r.dir), 'changed'); assert.equal(r.refs(), refs); assert.equal(r.status(), status);
  await (await w.make()).run('a', 'git', { okUncommitted: true }); await crash(w, 'back', 'a', 'load'); mustMatch(before, await keep(r.dir), 'changed'); assert.equal(r.refs(), refs); assert.equal(r.status(), status);
});
