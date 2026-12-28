// Used by the restore script in an archived folder. It can only list and restore.
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Engine } from './engine.mjs';

const [, , settingsFile, cmd, target] = process.argv;
try {
  const e = new Engine({ settingsFile }); await e.open();
  if (!e.root) throw new Error('Open Projects Manager once and choose your projects folder.');
  if (cmd === 'list') for (const [id, r] of Object.entries(e.reg.projects)) { if (r.entry) console.log(`${id}  (${r.entry.when}, ${r.entry.place})`); }
  else if (cmd === 'restore' && target) {
    const want = path.relative(e.root, path.resolve(target)).split(path.sep).join('/').toLowerCase();
    const id = Object.keys(e.reg.projects).find(k => k.toLowerCase() === want && e.reg.projects[k].entry);
    if (!id) throw new Error('This folder is not an archived project.');
    e.settings.myGits ??= [];
    console.log(`Restoring ${id}`);
    const say = s => console.log(`  ${s}...`), r = await e.run(id, 'load', {}, say);
    console.log(r.cleaned ? 'Restored. Its archive was removed from GitHub.' : 'Restored.');
    if (r.left) console.log(`Its archive could not be removed from GitHub: ${r.left} It is tried again when the program scans your projects.`);
    if (e.view(id).packagesMissing && r.rebuild) {
      console.log(`Its packages are not installed yet. Command: ${r.rebuild}`);
      if (process.stdin.isTTY) { const rl = createInterface({ input: process.stdin, output: process.stdout }); const a = await rl.question('Rebuild packages now? (Y/N) '); rl.close(); if (/^y/i.test(a.trim())) { await e.run(id, 'rebuild', {}, say); console.log('Packages rebuilt.'); } }
    }
  } else throw new Error('Usage: list | restore <folder>');
} catch (e) { console.error('\n' + e.message); if (e.log) console.error(e.log); process.exitCode = 1; }
