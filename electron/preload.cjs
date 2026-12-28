const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bridge', {
  call: (method, args) => ipcRenderer.invoke('call', String(method), args),
  onStep: fn => ipcRenderer.on('step', (_, job, text, at) => fn(job, text, at)),
});
