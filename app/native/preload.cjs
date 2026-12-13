const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  theme: (mode) => ipcRenderer.send('theme', mode),
  media: () => ipcRenderer.invoke('media'),
  draft: (data) => ipcRenderer.invoke('draft', data),
  read: (id) => ipcRenderer.invoke('read', id),
  recent: () => ipcRenderer.invoke('recent'),
  save: (data, as) => ipcRenderer.invoke('save', data, as),
  output: (name, data) => ipcRenderer.invoke('output', name, data),
  onClose: (fn) => {
    ipcRenderer.on('flush', () => fn());
    ipcRenderer.send('ready');
  },
  finish: (ok) => ipcRenderer.send('flushed', ok),
});
