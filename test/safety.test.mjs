import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mustMatch } from '../src/archive.mjs';
import { snapshot } from '../src/archive.mjs';
import { keep, put, richRepo, world } from './helpers.mjs';

test('files changed during the copy stop the operation', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), e = await w.make({ fault: s => s === 'rename' ? fs.writeFile(path.join(r.dir, 'src/a.txt'), 'late edit') : undefined });
  await assert.rejects(e.run('a', 'local'), /Files changed/); assert.equal(await fs.readFile(path.join(r.dir, 'src/a.txt'), 'utf8'), 'late edit');
});
test('a program working in the folder stops the operation', { skip: process.platform !== 'win32' }, async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), e = await w.make(), before = await snapshot(r.dir);
  const child = spawn(process.execPath, ['-e', 'console.log(1);setInterval(()=>{},1000)'], { cwd: path.join(r.dir, 'src') }); await new Promise(ok => child.stdout.once('data', ok));
  try { await assert.rejects(e.run('a', 'local'), /has a file open/); mustMatch(before, await snapshot(r.dir), 'changed'); } finally { child.kill(); await new Promise(ok => child.once('close', ok)); }
  await e.run('a', 'local');
});
test('damaged copies are noticed', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), e = await w.make(), before = await snapshot(r.dir);
  await e.setWork('a', false); w.github.corrupt = true; await assert.rejects(e.run('a', 'github', { repo: { name: 'x' } }), /does not match/); mustMatch(before, await snapshot(r.dir), 'changed');
  await e.run('a', 'local'); const f = path.join(e.store, e.reg.projects.a.entry.file); await fs.appendFile(f, 'x'); await assert.rejects(e.run('a', 'load'), /damaged/); assert.equal((await e.getState()).projects[0].status, 'unloaded');
});
test('restore never overwrites new files', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), e = await w.make(); await e.run('a', 'local');
  await put(r.dir, { 'notes.txt': 'new' }); await assert.rejects(e.run('a', 'load'), /new files/); assert.equal(await fs.readFile(path.join(r.dir, 'notes.txt'), 'utf8'), 'new');
});
test('a second program is kept out while one is working', async t => {
  const w = await world(t, { lazy: true }); await richRepo(w, 'a'); const e = await w.make();
  await fs.writeFile(path.join(e.store, 'lock'), String(process.ppid)); await assert.rejects(e.run('a', 'local'), /working right now/); await fs.access(path.join(e.store, 'lock'));
  await fs.writeFile(path.join(e.store, 'lock'), '999999'); await e.run('a', 'local');
});

