import test from 'node:test';
import assert from 'node:assert/strict';
import { put, world } from './helpers.mjs';

test('the list of projects is known before they are read, and the ones asked for are read first', async t => {
  const w = await world(t, { lazy: true });
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) await put(w.root, { [`group/${n}/package.json`]: '{}', [`group/${n}/x.txt`]: n });
  const e = await w.make(); // make() already read everything once
  e.scanning = null;
  const first = await e.snapshot();
  assert.equal(first.projects.length, 8, 'every folder is listed at once');
  assert.ok(first.pending > 0 && first.projects.some(p => p.pending), 'some are still being read');
  assert.ok(first.projects.filter(p => p.pending).every(p => p.blocked && p.code === 0 && p.path.startsWith('group/')));
  e.prioritize(['group/h']);
  assert.equal(e.queue[0], 'group/h', 'a project that is looked at moves to the front of the queue');
  const done = await e.getState();
  assert.equal(done.pending, 0);
  assert.ok(done.projects.every(p => !p.pending && p.code > 0 || p.code >= 0));
});
