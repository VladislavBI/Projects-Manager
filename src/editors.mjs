import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const list = dir => { try { return readdirSync(dir); } catch { return []; } };
// In the order they are suggested. `dirs` are folder names under the usual install places.
const EDITORS = [
  { id: 'vscode', name: 'VS Code', dirs: /^Microsoft VS Code$/i, exe: 'Code.exe' },
  { id: 'vscode-insiders', name: 'VS Code Insiders', dirs: /^Microsoft VS Code Insiders$/i, exe: 'Code - Insiders.exe' },
  { id: 'cursor', name: 'Cursor', dirs: /^cursor$/i, exe: 'Cursor.exe' },
  { id: 'rider', name: 'Rider', dirs: /^(JetBrains )?Rider( [\d.]+)?$/i, exe: 'bin\\rider64.exe' },
  { id: 'webstorm', name: 'WebStorm', dirs: /^(JetBrains )?WebStorm( [\d.]+)?$/i, exe: 'bin\\webstorm64.exe' },
  { id: 'idea', name: 'IntelliJ IDEA', dirs: /^(JetBrains )?IntelliJ IDEA( [\w ]*?Edition)?( [\d.]+)?$/i, exe: 'bin\\idea64.exe' },
  { id: 'pycharm', name: 'PyCharm', dirs: /^(JetBrains )?PyCharm( [\w ]*?Edition)?( [\d.]+)?$/i, exe: 'bin\\pycharm64.exe' },
];

/** Editors installed on this PC. Only Windows for now. */
export function findEditors({ platform = process.platform, env = process.env, exists = existsSync, list: read = list } = {}) {
  if (platform !== 'win32') return [];
  const { join } = path.win32;
  const places = [env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles, env.ProgramFiles && join(env.ProgramFiles, 'JetBrains')].filter(Boolean);
  const names = places.map(p => [p, read(p)]);
  return EDITORS.flatMap(e => {
    // Of several versions in one place, the newest wins.
    const exe = names.flatMap(([place, found]) => found.filter(n => e.dirs.test(n)).sort().reverse().map(n => join(place, n, e.exe))).find(f => exists(f));
    return exe ? [{ id: e.id, name: e.name, exe }] : [];
  });
}
