import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isMine, isSecret, parseRemote } from '../src/rules.mjs';
import { GitHub } from '../src/github.mjs';
import { commandsFor } from '../src/rebuild.mjs';
import { git, put, richRepo, world } from './helpers.mjs';

test('rebuild runs, reports failure, and can be stopped', async t => {
  const w = await world(t, { lazy: true }), pkg = s => JSON.stringify({ name: 'x', version: '1.0.0', scripts: { install: s } });
  await put(w.root, { 'ok/package.json': pkg('node -e 0'), 'ok/node_modules/a': '1', 'bad/package.json': pkg('node -e "console.log(12345);process.exit(3)"'), 'bad/node_modules/a': '1', 'slow/package.json': pkg('node -e "setTimeout(()=>{},60000)"'), 'slow/node_modules/a': '1' });
  const e = await w.make(); for (const id of ['ok', 'bad', 'slow']) await e.run(id, 'clean');
  await e.run('ok', 'rebuild'); assert.equal(e.view('ok').packagesMissing, false);
  await assert.rejects(e.run('bad', 'rebuild'), x => /did not finish/.test(x.message) && /12345|code 3/.test(x.log));
  const started = Date.now(), job = e.run('slow', 'rebuild'); setTimeout(() => e.stop('slow'), 2500); await assert.rejects(job, /Stopped/); assert.ok(Date.now() - started < 20000); assert.equal(e.view('slow').packagesMissing, true);
});

