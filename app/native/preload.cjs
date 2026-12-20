const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  textures: (game, ids) => ipcRenderer.invoke('textures', game, ids),
  zip: (files) => ipcRenderer.invoke('zip', files),
  circuitPack: (plan, pack) => ipcRenderer.invoke('circuit-pack', plan, pack),
  layoutLibrary: (request) => ipcRenderer.invoke('layout-library', request),
  sample: (action, value) => ipcRenderer.invoke('sample', action, value),
  community: (action, payload) => ipcRenderer.invoke('community', action, payload),
  platform: process.platform,
  desktopSession: (reply) => ipcRenderer.invoke('desktop-session', reply),
  onDesktopRequest: (fn) => ipcRenderer.on('desktop-request', () => fn()),
  repository: () => ipcRenderer.invoke('repository'),
  feedback: (action, value) => ipcRenderer.invoke('feedback', action, value),
  preferences: (action, value) => ipcRenderer.invoke('preferences', action, value),
  onUpdate: (fn) => ipcRenderer.on('update-state', (_, state) => fn(state)),
  remember: (id, file) => ipcRenderer.invoke('remember', id, webUtils.getPathForFile(file)),
  locate: (id) => ipcRenderer.invoke('locate', id),
  assets: (action, id, request) => ipcRenderer.invoke('assets', action, id, request),
  onAssetProgress: (fn) => {
    ipcRenderer.on('asset-progress', (_, request, progress) => fn(request, progress));
  },
  skill: (target, action, name) => ipcRenderer.invoke('skill', target, action, name),
  theme: (mode) => ipcRenderer.send('theme', mode),
  media: (game) => ipcRenderer.invoke('media', game),
  draft: (data) => ipcRenderer.invoke('draft', data),
  read: (id) => ipcRenderer.invoke('read', id),
  onProjects: (fn) => ipcRenderer.on('projects-changed', (_, open) => fn(open)),
  reveal: (id) => ipcRenderer.invoke('reveal', id),
  discard: (id) => ipcRenderer.invoke('discard', id),
  history: (action, id, entry) => ipcRenderer.invoke('history', action, id, entry),
  forget: (id, restore = false) => ipcRenderer.invoke('forget', id, restore),
  cliVersion: (id, since, session) => ipcRenderer.invoke('cli-version', id, since, session),
  cliActivity: (id) => ipcRenderer.invoke('cli-activity', id),
  changes: (id) => ipcRenderer.invoke('changes', id),
  accept: (id, digest) => ipcRenderer.invoke('accept', id, digest),
  recent: (removed = false) => ipcRenderer.invoke('recent', removed),
  save: (data, as) => ipcRenderer.invoke('save', data, as),
  output: (name, data, credits) => ipcRenderer.invoke('output', name, data, credits),
  onClose: (fn) => {
    ipcRenderer.on('flush', () => fn());
    ipcRenderer.send('ready');
  },
  finish: (ok) => ipcRenderer.send('flushed', ok),
});
