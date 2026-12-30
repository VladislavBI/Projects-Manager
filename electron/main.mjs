import { app, BrowserWindow, dialog, ipcMain, shell, utilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), base = path.dirname(here);
if (process.env.PM_USER_DATA) app.setPath('userData', process.env.PM_USER_DATA); // separate data for tests
// "npm start" opens like a first start every time, away from the installed program's settings.
// Each run gets its own settings file. Old ones stay, because restore scripts made in that run point to them.
const fresh = !app.isPackaged && process.argv.includes('--fresh');
if (fresh && !process.env.PM_USER_DATA) app.setPath('userData', path.join(app.getPath('appData'), 'Projects Manager Dev'));
const settingsName = fresh ? `settings-${Date.now()}.json` : 'settings.json';
// Zoom is kept here, so the keys, the mouse wheel and the buttons in the page all agree, and it is the same at the next start.
const ZOOM = 0.8; let zoom = ZOOM;
const zoomFile = () => path.join(app.getPath('userData'), 'zoom.json');
function setZoom(f) {
  zoom = Math.round(Math.min(1.5, Math.max(0.5, f)) * 10) / 10;
  if (win && !win.isDestroyed()) { win.webContents.setZoomFactor(zoom); win.webContents.send('zoom', zoom); }
  try { fs.writeFileSync(zoomFile(), JSON.stringify({ zoom })); } catch { /* the zoom still works, it just isn't remembered */ }
  return zoom;
}
let win, host, next = 0, dead = null; const waiting = new Map();

function startHost() {
  const file = path.join(app.getPath('userData'), settingsName);
  host = utilityProcess.fork(path.join(base, 'electron', 'host.mjs'), [file, process.execPath, path.join(base, 'src', 'cli.mjs'), base], { serviceName: 'Projects Manager engine', env: { ...process.env, UV_THREADPOOL_SIZE: '16' } });
  host.on('message', m => {
    if (m.step) { if (win && !win.isDestroyed()) win.webContents.send('step', ...m.step); return; }
    waiting.get(m.id)?.(m); waiting.delete(m.id);
  });
  host.on('exit', () => { dead = { ok: false, message: 'The engine stopped unexpectedly. Restart Projects Manager. Anything unfinished is completed or undone at the start.' }; for (const f of waiting.values()) f(dead); waiting.clear(); });
}
const ask = (method, args) => new Promise(resolve => { if (dead) return resolve(dead); const id = ++next; waiting.set(id, resolve); host.postMessage({ id, method, args }); });

/** Starts the editor on its own, without a shell, so it stays open when this program closes. */
function startEditor({ exe, dir, name }) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; // editors built on Electron would start as Node
  return new Promise(resolve => {
    const child = spawn(exe, [dir], { detached: true, stdio: 'ignore', env });
    child.once('error', e => resolve({ ok: false, message: `${name} could not be started: ${e.message}` }));
    child.once('spawn', () => { child.unref(); resolve({ ok: true }); });
  });
}

const fromPage = new Set(['getState', 'snapshot', 'prioritize', 'rescan', 'check', 'addFolder', 'saveSettings', 'setWork', 'setLock', 'stop', 'run']);
ipcMain.handle('call', async (e, method, args) => {
  if (e.sender !== win?.webContents || !Array.isArray(args)) return { ok: false, message: 'Not allowed.' };
  if (method === 'zoom') return { ok: true, value: args[0] === 'in' ? setZoom(zoom + 0.1) : args[0] === 'out' ? setZoom(zoom - 0.1) : args[0] === 'reset' ? setZoom(ZOOM) : zoom };
  if (method === 'openStore') { const r = await ask('storePath', []); if (r.ok) await shell.openPath(r.value); return r.ok ? { ok: true } : r; }
  if (method === 'openProject') { const r = await ask('folder', [args[0]]); return r.ok ? { ok: true, value: await shell.openPath(r.value) } : r; }
  if (method === 'openEditor') { const r = await ask('editorFor', [args[0]]); return r.ok ? startEditor(r.value) : r; }
  if (method === 'openRemote') { const r = await ask('remote', [args[0]]); if (!r.ok) return r; if (!/^github\.com\/[\w.-]+\/[\w.-]+$/i.test(r.value)) return { ok: true, value: 'This project has no GitHub page.' }; await shell.openExternal('https://' + r.value); return { ok: true }; }
  if (method === 'openArchive' || method === 'openRepo') { const r = await ask(method === 'openRepo' ? 'repoUrl' : 'archiveUrl', [args[0]]); if (!r.ok) return r; if (!r.value.startsWith('https://github.com/')) return { ok: false, message: 'Not allowed.' }; await shell.openExternal(r.value); return { ok: true }; }
  if (method === 'changeRoot') {
    if ((await ask('busy', [])).value) return { ok: false, message: 'Wait until the current work has finished.' };
    const r = await dialog.showOpenDialog(win, { title: 'Choose the folder that holds your projects', properties: ['openDirectory'] });
    if (r.canceled) return { ok: true, value: false };
    const x = await ask('setRoot', [r.filePaths[0]]); return x.ok ? { ok: true, value: true } : x;
  }
  return fromPage.has(method) ? ask(method, args) : { ok: false, message: 'Not allowed.' };
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  app.whenReady().then(() => {
    try { const z = JSON.parse(fs.readFileSync(zoomFile(), 'utf8')).zoom; if (z >= 0.5 && z <= 1.5) zoom = z; } catch { /* first start: the smaller default */ }
    startHost();
    win = new BrowserWindow({ width: 1240, height: 900, minWidth: 420, minHeight: 500, title: 'Projects Manager', icon: path.join(base, 'assets', 'app-icon.png'), autoHideMenuBar: true, webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    win.removeMenu(); // the default menu has its own zoom keys, which would not match ours
    win.webContents.on('did-finish-load', () => { win.webContents.setZoomFactor(zoom); win.webContents.send('zoom', zoom); });
    win.webContents.on('zoom-changed', (e, dir) => setZoom(zoom + (dir === 'in' ? 0.1 : -0.1)));
    win.webContents.on('before-input-event', (e, i) => {
      if (i.type !== 'keyDown' || !(i.control || i.meta) || i.alt) return;
      if (i.key === '+' || i.key === '=') { setZoom(zoom + 0.1); e.preventDefault(); } else if (i.key === '-' || i.key === '_') { setZoom(zoom - 0.1); e.preventDefault(); } else if (i.key === '0') { setZoom(ZOOM); e.preventDefault(); }
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_, permission, done) => done(permission === 'clipboard-sanitized-write'));
    win.on('close', async e => {
      if (win.allowClose) return;
      e.preventDefault();
      if (!dead && (await ask('busy', [])).value) {
        const r = await dialog.showMessageBox(win, { type: 'question', message: 'Work is still in progress', detail: 'If you close now, the unfinished project is completed or undone the next time you open Projects Manager.', buttons: ['Keep working', 'Close anyway'], cancelId: 0, defaultId: 0 });
        if (r.response === 0) return;
      }
      win.allowClose = true; win.close();
    });
    win.loadFile(path.join(base, 'public', 'index.html'));
  });
  app.on('window-all-closed', () => app.quit());
}
