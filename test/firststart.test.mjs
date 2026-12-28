import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Engine } from '../src/engine.mjs';
import { exists } from '../src/util.mjs';
import { put, world } from './helpers.mjs';

test('first start: no folder yet, then one is chosen and remembered', async t => {
  const w = await world(t, { lazy: true }), settingsFile = path.join(w.base, 'new', 'settings.json'); await put(w.root, { 'a/package.json': '{}' });
  const make = async () => { const e = new Engine({ settingsFile, github: w.github }); await e.open(); return e; };
  let e = await make(), s = await e.getState(); assert.equal(s.root, null); assert.equal(s.missingRoot, undefined); assert.equal(await exists(settingsFile), false);
  await e.setRoot(w.root); assert.equal((await e.getState()).projects.length, 1);
  e = await make(); assert.equal((await e.getState()).root, w.root);
});
test('a saved folder that is gone is asked for again, not created', async t => {
  const w = await world(t, { lazy: true }), away = w.root + '-away'; await put(w.root, { 'a/package.json': '{}' }); await fs.rename(w.root, away);
  const e = new Engine({ settingsFile: w.settingsFile, github: w.github }); await e.open(); const s = await e.getState();
  assert.deepEqual([s.root, s.missingRoot], [null, w.root]); assert.equal(await exists(w.root), false); assert.equal(JSON.parse(await fs.readFile(w.settingsFile, 'utf8')).root, w.root);
  await fs.rename(away, w.root); const again = await w.make(); assert.equal((await again.getState()).root, w.root);
});
