import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { mustMatch } from '../src/archive.mjs';
import { snapshot } from '../src/archive.mjs';
import { keep, put, richRepo, world } from './helpers.mjs';

for (const at of ['store', 'rename', 'switched', 'commit']) for (const op of ['local', 'git']) if (at !== 'switched' || op === 'git') test(`${op}: failure at "${at}" leaves the project untouched`, async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), e = await w.make({ fault: s => { if (s === at) throw new Error('boom'); } });
  const look = () => snapshot(r.dir, new Set(op === 'git' ? ['.git/objects'] : [])), before = await look(), refs = r.refs(); await assert.rejects(e.run('a', op, { okUncommitted: true }), /boom/);
  mustMatch(before, await look(), 'changed'); assert.equal(r.refs(), refs); assert.equal(e.reg.pending.length, 0); assert.equal((await e.getState()).projects[0].status, 'loaded');
});
