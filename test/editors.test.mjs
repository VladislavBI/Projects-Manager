import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { findEditors } from '../src/editors.mjs';
import { world } from './helpers.mjs';

const env = { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', ProgramFiles: 'C:\\Program Files' };
const find = (files, dirs = {}) => findEditors({ platform: 'win32', env, exists: f => files.includes(f), list: d => dirs[d] ?? [] });

test('finds editors in their usual folders, VS Code first', () => {
  const code = path.win32.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe');
  const jetbrains = path.win32.join(env.ProgramFiles, 'JetBrains');
  const rider = path.win32.join(jetbrains, 'JetBrains Rider 2026.2', 'bin', 'rider64.exe');
  const older = path.win32.join(jetbrains, 'JetBrains Rider 2025.1', 'bin', 'rider64.exe');
  const found = find([code, rider, older], { [path.win32.join(env.LOCALAPPDATA, 'Programs')]: ['Microsoft VS Code', 'Python'], [jetbrains]: ['JetBrains Rider 2025.1', 'JetBrains Rider 2026.2'] });
  assert.deepEqual(found, [{ id: 'vscode', name: 'VS Code', exe: code }, { id: 'rider', name: 'Rider', exe: rider }]);
  assert.deepEqual(find([]), []);
  assert.deepEqual(findEditors({ platform: 'linux', env, exists: () => true, list: () => [] }), []);
});

test('the chosen editor is kept, and only a found one is accepted', async t => {
  let found = [{ id: 'vscode', name: 'VS Code', exe: 'code' }, { id: 'rider', name: 'Rider', exe: 'rider' }];
  const w = await world(t, { editors: () => found }), e = w.engine;
  let s = await e.getState();
  assert.deepEqual(s.editors, [{ id: 'vscode', name: 'VS Code' }, { id: 'rider', name: 'Rider' }]);
  assert.equal(s.settings.editor, 'vscode');
  await assert.rejects(e.saveSettings({ editor: 'C:\\evil.exe' }), /not found/);
  await e.saveSettings({ editor: 'rider' });
  const again = await w.make({ editors: () => found });
  assert.equal((await again.getState()).settings.editor, 'rider');
  assert.equal(again.editor().exe, 'rider');
  found = [found[0]]; // the chosen one was uninstalled
  assert.equal(again.editor().exe, 'code');
  found = [];
  assert.equal((await again.getState()).settings.editor, null);
  assert.throws(() => again.editor(), /No editor/);
});
