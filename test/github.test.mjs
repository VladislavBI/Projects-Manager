import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GitHub } from '../src/github.mjs';
import { exec } from '../src/util.mjs';
import { mustMatch, snapshot } from '../src/archive.mjs';
import { keep, put, richRepo, world } from './helpers.mjs';

const hub = answer => { const calls = [], g = new GitHub(async a => { calls.push(a.join(' ')); if (a[0] === 'api') return Buffer.from('me'); if (a[1] === 'list') return Buffer.from('[]'); const r = answer(a); if (r instanceof Error) throw r; return Buffer.from(JSON.stringify(r)); }); g.calls = calls; return g; };
const fail = x => Object.assign(new Error('x'), x);
test('a repo that can’t be used stops before any work, and says why', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), before = await snapshot(r.dir);
  for (const [answer, says] of [
    [() => fail({ stderr: 'GraphQL: Could not resolve to a Repository' }), /was not found on GitHub/],
    [() => ({ visibility: 'PRIVATE', isArchived: true }), /read-only/],
    [() => ({ visibility: 'PRIVATE', isEmpty: true }), /has no files yet/],
    [() => fail({ stderr: 'dial tcp: lookup api.github.com: no such host' }), /can’t be reached/],
    [() => fail({ timedOut: true, stderr: '' }), /did not answer/]]) {
    const github = hub(answer), e = await w.make({ github }), steps = []; await e.setWork('a', false);
    await assert.rejects(e.run('a', 'github', { repo: { name: 'gone', public: false } }, s => steps.push(s)), says);
    assert.deepEqual(steps, ['Checking the GitHub repo']); assert.ok(!github.calls.some(c => /release|create/.test(c))); assert.deepEqual(e.reg.pending, []); mustMatch(before, await snapshot(r.dir), 'changed');
  }
});
test('the default repo is remembered with the archives, not with the settings', async t => {
  const w = await world(t, { lazy: true }); for (const id of ['a', 'b', 'c']) await put(path.join(w.root, id), { 'package.json': '{}' });
  w.github.repos = async () => [{ name: 'one', public: false }, { name: 'two', public: false }];
  const now = async e => (await e.getState()).settings.repo, go = (e, id, name, more) => e.run(id, 'github', { repo: { name, public: false }, ...more });
  let e = await w.make(); assert.equal(await now(e), null); await go(e, 'a', 'one'); assert.equal(await now(e), 'one');
  await fs.writeFile(w.settingsFile, JSON.stringify({ root: w.root, myGits: ['github.com/me'] })); e = await w.make(); assert.equal(await now(e), 'one');
  await go(e, 'b', 'two'); assert.equal(await now(e), 'one'); await go(e, 'c', 'two', { makeDefault: true }); assert.equal(await now(e), 'two');
  await e.saveSettings({ repo: null }); assert.equal(await now(await w.make()), null);
});
test('restoring removes the archive from GitHub, but only after the project is back', async t => {
  const w = await world(t, { lazy: true }), r = await richRepo(w, 'a'), before = await keep(r.dir), hubFiles = () => fs.readdir(w.github.dir); await put(path.join(w.root, 'b'), { 'package.json': '{}' });
  let e = await w.make(); await e.setWork('a', false); const up = id => e.run(id, 'github', { repo: { name: 'x', public: false } });
  await up('a'); await up('b'); const [archive] = (await hubFiles()).filter(f => f.startsWith('a-')), file = path.join(w.github.dir, archive), good = await fs.readFile(file);
  await fs.appendFile(file, 'x'); await assert.rejects(e.run('a', 'load'), /damaged/); assert.equal(w.github.removed, undefined); await fs.writeFile(file, good);
  assert.equal((await e.run('a', 'load')).cleaned, true); mustMatch(before, await keep(r.dir), 'differs');
  assert.deepEqual(w.github.removed, ['me/x ' + archive.replace('.tar.zst', '')]); assert.deepEqual((await hubFiles()).map(f => f[0]), ['b']); assert.deepEqual(e.reg.leftovers, []);
  w.github.down = true; const x = await e.run('b', 'load'); assert.match(x.left, /can’t be reached/); assert.equal(x.cleaned, false); assert.equal((await e.getState()).projects.find(p => p.id === 'b').status, 'loaded'); assert.equal((await hubFiles()).length, 1);
  w.github.down = false; e = await w.make(); assert.deepEqual(await hubFiles(), []); assert.deepEqual(e.reg.leftovers, []);
});
test('removing an archive: already gone is fine, another account is not', async () => {
  const ask = stderr => { const g = new GitHub(async a => { if (a[0] === 'api') return Buffer.from('me'); (g.calls ??= []).push(a.join(' ')); if (stderr) throw fail({ stderr }); return Buffer.from(''); }); return g; };
  const ok = ask(); await ok.remove('me/x', 't1'); assert.deepEqual(ok.calls, ['release delete t1 --repo me/x --yes --cleanup-tag']);
  await ask('release not found').remove('me/x', 't1'); await assert.rejects(ask('HTTP 403: forbidden').remove('me/x', 't1'), /did not accept/);
  const other = ask(); await assert.rejects(other.remove('someone/x', 't1'), /signed in as me/); assert.equal(other.calls, undefined);
});
test('a program that never answers is stopped', async () => {
  await assert.rejects(exec(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeout: 500 }), e => e.timedOut === true);
});

test('every archive has its own GUID, also for projects with similar names', async t => {
  const w = await world(t, { lazy: true }), guid = /-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const ids = ['my app', 'my-app', 'x/my-app']; for (const id of ids) await put(path.join(w.root, id), { 'package.json': '{}' });
  const e = await w.make(); for (const id of ids) await e.setWork(id, false);
  for (const id of ids) await e.run(id, 'github', { repo: { name: 'x' } });
  const { uploads, titles } = w.github; assert.equal(uploads.length, 3);
  for (const u of uploads) { assert.match(u, guid); assert.ok(u.length <= 100); }
  assert.equal(new Set(uploads.map(u => u.match(guid)[0])).size, 3); assert.equal(new Set(titles).size, 3);
  titles.forEach((x, i) => assert.equal(x, `${ids[i]} (${uploads[i].match(guid)[0].slice(1, 9)})`));
  await e.run(ids[0], 'load'); await e.run(ids[0], 'local', {}); assert.match(path.basename(e.rec(ids[0]).entry.file, '.tar.zst'), guid);
});
