const { contextBridge, ipcRenderer, webUtils } = require('electron');
// Electron wraps every failure in "Error invoking remote method …". Keep only our own sentence.
const invoke = (channel, ...args) =>
  ipcRenderer.invoke(channel, ...args).catch((e) => {
    throw Error(e.message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''));
  });
contextBridge.exposeInMainWorld('desktop', {
  textures: (game, ids) => invoke('textures', game, ids),
  zip: (files) => invoke('zip', files),
  circuitPack: (plan, pack) => invoke('circuit-pack', plan, pack),
  layoutLibrary: (request) => invoke('layout-library', request),
  sample: (action, value) => invoke('sample', action, value),
  community: (action, payload) => invoke('community', action, payload),
  platform: process.platform,
  desktopSession: (reply) => invoke('desktop-session', reply),
  onDesktopRequest: (fn) => ipcRenderer.on('desktop-request', () => fn()),
  repository: () => invoke('repository'),
  feedback: (action, value) => invoke('feedback', action, value),
  preferences: (action, value) => invoke('preferences', action, value),
  onUpdate: (fn) => ipcRenderer.on('update-state', (_, state) => fn(state)),
  remember: (id, file) => invoke('remember', id, webUtils.getPathForFile(file)),
  locate: (id) => invoke('locate', id),
  assets: (action, id, request) => invoke('assets', action, id, request),
  onAssetProgress: (fn) => {
    ipcRenderer.on('asset-progress', (_, request, progress) => fn(request, progress));
  },
  skill: (target, action, name) => invoke('skill', target, action, name),
  theme: (mode) => ipcRenderer.send('theme', mode),
  media: (game) => invoke('media', game),
  draft: (data) => invoke('draft', data),
  read: (id) => invoke('read', id),
  onProjects: (fn) => ipcRenderer.on('projects-changed', (_, open) => fn(open)),
  reveal: (id) => invoke('reveal', id),
  discard: (id) => invoke('discard', id),
  history: (action, id, entry) => invoke('history', action, id, entry),
  forget: (id, restore = false) => invoke('forget', id, restore),
  cliVersion: (id, since, session) => invoke('cli-version', id, since, session),
  cliActivity: (id) => invoke('cli-activity', id),
  changes: (id) => invoke('changes', id),
  accept: (id, digest) => invoke('accept', id, digest),
  recent: (removed = false) => invoke('recent', removed),
  save: (data, as) => invoke('save', data, as),
  output: (name, data, credits) => invoke('output', name, data, credits),
  onClose: (fn) => {
    ipcRenderer.on('flush', () => fn());
    ipcRenderer.send('ready');
  },
  finish: (ok) => ipcRenderer.send('flushed', ok),
});
