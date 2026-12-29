import test from 'node:test';
import assert from 'node:assert/strict';
import { put, world } from './helpers.mjs';

test('description and technologies come from the project’s own metadata, also after archiving', async t => {
  const w = await world(t, { lazy: true });
  await put(w.root, {
    'web/package.json': JSON.stringify({ description: 'Shop front', dependencies: { react: '1', next: '1' }, devDependencies: { typescript: '5' } }),
    'web/api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><Description>The API &amp; jobs</Description></PropertyGroup></Project>',
    'tool/pyproject.toml': '[project]\nname = "t"\ndescription = "Counts words"\ndependencies = ["fastapi>=1"]\n',
    'bare/package.json': 'not json', 'bare/a.txt': 'a',
  });
  const e = await w.make(), get = async id => (await e.getState()).projects.find(p => p.id === id);
  assert.equal((await get('web')).description, 'Shop front');
  assert.deepEqual((await get('web')).tech, ['Node.js', 'TypeScript', 'React', 'Next.js', '.NET', 'ASP.NET']);
  assert.equal((await get('tool')).description, 'Counts words');
  assert.deepEqual((await get('tool')).tech, ['Python', 'FastAPI']);
  assert.equal((await get('bare')).description, '');
  await e.run('tool', 'local');
  assert.equal((await get('tool')).description, 'Counts words');
});
