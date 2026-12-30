// The engine runs in its own process, so the window stays responsive during heavy work.
import fs from 'node:fs/promises';
import path from 'node:path';
import { Engine } from '../src/engine.mjs';

const [, , settingsFile, exe, cli, ...skip] = process.argv;
const engine = new Engine({ settingsFile, skip });
const opened = engine.open().then(writeTool);

/** Restore scripts call this file, so they keep working when the program moves or updates. */
async function writeTool() {
  if (!engine.root) return;
  await fs.mkdir(engine.store, { recursive: true });
  const q = s => s.replaceAll('%', '%%');
  if (process.platform === 'win32') await fs.writeFile(path.join(engine.store, 'restore-tool.cmd'), `@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${q(exe)}" "${q(cli)}" "${q(settingsFile)}" restore "%~1"\r\nset PM_CODE=%errorlevel%\r\nif not defined PM_NO_PAUSE pause\r\nexit /b %PM_CODE%\r\n`);
  else await fs.writeFile(path.join(engine.store, 'restore-tool.sh'), `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${exe}" "${cli}" "${settingsFile}" restore "$1"\n`, { mode: 0o755 });
}
const methods = {
  getState: () => engine.getState(),
  snapshot: () => engine.snapshot(),
  prioritize: ids => engine.prioritize(Array.isArray(ids) ? ids.map(String) : []),
  rescan: async () => { engine.scanning = null; await engine.snapshot(); },
  check: async id => { if (!engine.running) await engine.look(id); },
  addFolder: p => engine.addFolder(String(p)),
  saveSettings: async s => { await engine.saveSettings(s); await writeTool(); },
  setWork: (id, v) => engine.setWork(id, v),
  setLock: (id, v) => engine.setLock(id, v),
  setRoot: async p => { await engine.setRoot(p); await writeTool(); },
  storePath: async () => { await fs.mkdir(engine.store, { recursive: true }); return engine.store; },
  archiveUrl: id => engine.archiveUrl(id),
  repoUrl: name => engine.repoUrl(name),
  folder: id => engine.folder(id),
  editorFor: async id => ({ dir: await engine.folder(id), ...engine.editor() }),
  remote: async id => (await engine.snapshot()).projects.find(p => p.id === id)?.remote ?? '',
  stop: id => engine.stop(id),
  busy: () => engine.running > 0,
  run: (id, op, opts, job) => engine.run(id, op, opts, (text, at) => process.parentPort.postMessage({ step: [job, text, at] })),
};
process.parentPort.on('message', async ({ data: { id, method, args } }) => {
  try {
    await opened;
    if (!Object.hasOwn(methods, method)) throw new Error('Unknown request.');
    process.parentPort.postMessage({ id, ok: true, value: await methods[method](...args) });
  } catch (e) { process.parentPort.postMessage({ id, ok: false, message: e.user ? e.message : `Something unexpected went wrong: ${e.message}`, log: e.log ?? e.stderr ?? (e.user ? undefined : e.stack) }); }
});
