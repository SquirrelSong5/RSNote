import { shell, nativeTheme, app, BrowserWindow, ipcMain, dialog, Menu, session } from 'electron';
import { join, extname } from 'node:path';

import { pathToFileURL } from 'node:url';
import { Drafts, atomic, serialize, hash } from './storage.js';
import { assets, mediaAt } from './minecraft.js';
import { readSkill, manageSkill } from './skills.js';
app.setName('RSNote');
if (process.platform === 'win32') app.setAppUserModelId('RSNote.Desktop');
const root = app.getAppPath(),
  page = pathToFileURL(join(root, 'ui/index.html')).href;
const profile = app.getPath('userData');
const drafts = new Drafts(join(profile, 'drafts')),
  saved = new Map();
let win,
  ready = false,
  closing = false,
  queue = Promise.resolve();
function trusted(event) {
  return (
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    event.senderFrame.url === page
  );
}
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trusted(event)) throw Error('请求来源无效');
    const task = queue.then(() => fn(...args));
    queue = task.catch(() => {});
    return task;
  });
}
handle('skill', (target, action) => manageSkill(readSkill(root), target, action));
const legacy = app.isPackaged ? profile : join(root, '.local');
handle('media', (game) => mediaAt(profile, legacy, game));
handle('assets', (action, id) => assets(profile, action, id, legacy));
handle('draft', (data) => drafts.write(data));
handle('recent', () => drafts.recent());
handle('read', (id) => drafts.read(id));
async function choose(name, ext) {
  const result = await dialog.showSaveDialog(win, {
    defaultPath: name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  if (result.canceled) return;
  if (extname(result.filePath).toLowerCase() !== '.' + ext) throw Error('扩展名应为 .' + ext);
  return result.filePath;
}
handle('save', async (data, as) => {
  const text = serialize(data),
    { id, name } = data.project,
    previous = !as && saved.get(id);
  const path = previous?.path || (await choose(name + '.rsn', 'rsn'));
  if (!path) return false;
  await atomic(path, text, { backup: true, expected: previous?.digest });
  saved.set(id, { path, digest: hash(text) });
  return true;
});
handle('output', async (name, data) => {
  const ext = extname(name).slice(1);
  if (
    !(data instanceof Uint8Array) ||
    data.length > 134217728 ||
    !['mid', 'wav', 'nbs'].includes(ext)
  )
    throw Error('导出数据无效');
  const path = await choose(name, ext);
  if (!path) return false;
  await atomic(path, data);
  return true;
});
ipcMain.on('ready', (event) => {
  if (trusted(event)) ready = true;
});
ipcMain.on('flushed', (event, ok) => {
  if (trusted(event) && closing) {
    closing = false;
    if (ok === true) win.destroy();
  }
});
const overlay = (light) => ({
  height: 46,
  color: '#00000000',
  symbolColor: light ? '#27292f' : '#dedede',
});
ipcMain.on('theme', (event, mode) => {
  if (!trusted(event) || !['light', 'dark'].includes(mode)) return;
  nativeTheme.themeSource = mode;
  if (process.platform === 'win32') win.setTitleBarOverlay(overlay(mode === 'light'));
  win.setBackgroundColor(mode === 'light' ? '#fafafa' : '#171717');
});
function createWindow() {
  win = new BrowserWindow({
    ...(app.isPackaged && process.platform === 'win32'
      ? { icon: join(process.resourcesPath, 'RSNote.png') }
      : {}),
    width: 1440,
    height: 900,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 16, y: 16 } }
      : { titleBarOverlay: overlay(false) }),
    minWidth: 1020,
    minHeight: 714,
    backgroundColor: '#171717',
    useContentSize: true,
    webPreferences: {
      preload: join(root, 'native/preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.webContents.on('did-start-loading', () => (ready = false));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== page) e.preventDefault();
  });
  win.on('close', (e) => {
    if (!ready || win.webContents.isCrashed() || !win.webContents.getURL()) return;
    if (closing) {
      if (
        dialog.showMessageBoxSync(win, {
          message: '尚未完成草稿保存，强制退出可能丢失最近修改。',
          buttons: ['继续等待', '强制退出'],
        }) === 1
      )
        return;
      e.preventDefault();
      return;
    }
    e.preventDefault();
    closing = true;
    win.webContents.send('flush');
  });
  win.loadURL(page);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      win.restore();
      win.focus();
    }
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(
      process.platform === 'darwin'
        ? Menu.buildFromTemplate([
            { role: 'appMenu' },
            {
              label: '编辑',
              submenu: [
                { role: 'cut' },
                { role: 'copy' },
                { role: 'paste' },
                { role: 'selectAll' },
              ],
            },
          ])
        : null,
    );
    session.defaultSession.setPermissionRequestHandler((_, __, cb) => cb(false));
    if (app.isPackaged && process.platform === 'win32') {
      const link = join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs/RSNote.lnk');
      try {
        const current = shell.readShortcutLink(link);
        if (
          current.target.toLowerCase() === process.execPath.toLowerCase() &&
          current.appUserModelId !== 'RSNote.Desktop'
        ) {
          shell.writeShortcutLink(link, 'update', {
            appUserModelId: 'RSNote.Desktop',
            icon: join(process.resourcesPath, 'RSNote-' + app.getVersion() + '.ico'),
            iconIndex: 0,
          });
        }
      } catch {
        /* Portable builds need no shortcut. */
      }
    }
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
