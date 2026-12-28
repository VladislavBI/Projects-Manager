const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bridge', {
  call: (method, args) => ipcRenderer.invoke('call', String(method), args),
  onZoom: fn => ipcRenderer.on('zoom', (_, z) => fn(z)),
  onStep: fn => ipcRenderer.on('step', (_, job, text, at) => fn(job, text, at)),
});
