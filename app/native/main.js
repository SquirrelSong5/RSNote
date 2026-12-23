import { shell, nativeTheme, app, BrowserWindow, ipcMain, dialog, Menu, session } from 'electron';
import { creditsPath } from '../domain/project-credits.ts';
import { join, extname, dirname } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Updates } from './updates.js';
import { layoutLibrary } from './layout-library.ts';
import { desktopInbox } from './desktop-session.ts';
import { readCliActivity } from './cli-activity.ts';
import { Library, registerProject } from './library.js';
import { listVersions, readVersion, recordVersion } from './project-history.ts';
import { Preferences } from './preferences.js';

import { pathToFileURL } from 'node:url';
import { Drafts, atomic, serialize, hash } from './storage.js';
import {
  archive,
  readPack,
  makeCue,
  makeSample,
  gamePack,
  recordingPack,
  installPack,
  sampleStatus,
  cacheSample,
} from './samples.ts';
import { assets, mediaAt, textures, packVersion } from './minecraft.js';
import { readSkill, manageSkill } from './skills.js';
import { feedbackReport, isFeedbackKind } from '../domain/feedback.ts';
import { readErrors, recordError } from './feedback-log.ts';
app.setName('RSNote');
if (process.platform === 'win32') app.setAppUserModelId('RSNote.Desktop');
const root = join(import.meta.dirname, '..'),
  page = pathToFileURL(join(root, 'ui/index.html')).href;
const profile = app.getPath('userData');
const prefs = new Preferences(profile, app.getPath('documents'));
const updates = new Updates({
  current: app.getVersion(),
  dir: join(profile, 'updates'),
  notify: (state) => {
    if (win && !win.isDestroyed()) win.webContents.send('update-state', state);
  },
});
let installing = false;
function autoCheck() {
  if (app.isPackaged && prefs.settings.auto && updates.status.phase !== 'ready')
    void updates.check();
}
async function launchUpdate(path) {
  if (
    process.platform === 'win32' &&
    existsSync(join(dirname(process.execPath), 'Uninstall.exe'))
  ) {
    const child = spawn(path, ['/S', '/UPDATE=' + process.pid], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    await once(child, 'spawn');
    child.unref();
  } else if (await shell.openPath(path)) throw Error('无法打开安装包');
  win.destroy();
}
const drafts = new Drafts(join(profile, 'drafts')),
  library = new Library(profile, drafts, prefs);
let win,
  ready = false,
  closing = false,
  pendingProject,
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
handle('repository', () => shell.openExternal('https://github.com/SquirrelSong5/RSNote'));
handle('feedback', (action, value) => {
  if (action === 'record')
    return recordError(profile, '桌面', String(value?.where ?? ''), String(value?.message ?? ''));
  const kind = isFeedbackKind(value?.kind) ? value.kind : undefined;
  const report = feedbackReport({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    system: process.getSystemVersion(),
    source: '桌面',
    kind,
    errors: value?.log ? readErrors(profile) : [],
  });
  if (action === 'report') return { ...report, errors: readErrors(profile).length };
  if (action === 'open') return shell.openExternal(report.url);
  throw Error('未知的反馈操作');
});
handle('skill', (target, action, name) =>
  manageSkill(readSkill(app.getAppPath(), name), target, action, name),
);
const legacy = app.isPackaged ? profile : join(app.getAppPath(), '.local');
handle('textures', (game, ids) => textures(profile, game, ids));
handle('zip', archive);
handle('circuit-pack', async (plan, pack) =>
  (await import('./circuit-pack.ts')).writeCircuitPack(plan, pack),
);
handle('layout-library', layoutLibrary);
handle('community', async (action, payload) =>
  (await import('./community.ts')).community(action, payload),
);
handle('sample', async (action, value) => {
  if (action === 'cue') return makeCue(value);
  if (action === 'status') return sampleStatus(profile, value);
  if (action === 'cache') return cacheSample(profile, value);
  if (action === 'add') return makeSample(value, profile);
  if (action === 'instrument') return (await import('./public-instrument.ts')).makePublicInstrument(value, profile);
  if (action === 'import') return readPack(value);
  if (action === 'export') return value.samples?.some((s) => s.layer)
    ? recordingPack(value)
    : gamePack(value, await packVersion(profile, value.gameVersion));
  if (action === 'install') {
    const { filePaths, canceled } = await dialog.showOpenDialog(win, {
      title: '选择 Java 存档文件夹 · 将新增 resources.zip',
      properties: ['openDirectory'],
    });
    if (canceled) return false;
    return installPack(filePaths[0], value, await packVersion(profile, value.gameVersion));
  }
  throw Error('未知音色操作');
});
handle('media', (game) => mediaAt(profile, legacy, game));
// Network transfers must not block cache reads, drafts or unrelated versions.
ipcMain.handle('assets', (event, action, id, request) => {
  if (!trusted(event)) throw Error('请求来源无效');
  return assets(
    profile,
    action,
    id,
    legacy,
    request &&
      ((progress) => {
        if (!event.sender.isDestroyed() && trusted(event))
          event.sender.send('asset-progress', request, progress);
      }),
  );
});
handle('draft', (data) => drafts.write(data));
handle('recent', (removed) => library.list(removed === true));
handle('read', (id) => library.open(id));
handle('remember', (id, path) => library.attach(id, path));
handle('desktop-session', desktopInbox(profile, () => {
  if (ready && !win.isDestroyed()) win.webContents.send('desktop-request');
}));
handle('cli-version', (id, since, session) => library.followVersion(id, since, session));
handle('cli-activity', (id) => readCliActivity(profile, library.links.get(id)?.path));
handle('changes', (id) => library.changes(id));
handle('accept', (id, digest) => library.accept(id, digest));
handle('reveal', async (id) => shell.showItemInFolder(await library.reveal(id)));
handle('discard', (id) => library.discard(id));
handle('history', async (action, id, entry) => {
  const scope = library.versionScope(id);
  if (action === 'list') return listVersions(scope);
  const { raw, doc } = await readVersion(scope, entry);
  if (action === 'read') return doc;
  if (action !== 'copy') throw Error('历史版本操作无效');
  // 另存为新文件：不改当前工程的保存位置。
  const path = await choose(doc.project.name + '.rsn', 'rsn');
  if (!path) return false;
  await atomic(path, raw);
  await registerProject(profile, path, doc.project.name);
  return true;
});
handle('forget', (id, restore) => restore === true ? library.restoreDraft(id) : library.forget(id));
handle('locate', async (id) => {
  const path = await prefs.locate(id);
  if (!path) return false;
  shell.showItemInFolder(path);
  return true;
});
handle('preferences', async (action, value) => {
  switch (action) {
    case 'configure': {
      const patch = {};
      if (value.directory !== undefined) {
        const path = value.directory === null ? prefs.documents : value.directory;
        if (typeof path !== 'string' || !(await stat(path)).isDirectory()) throw Error('保存目录不存在');
        patch.directory = path;
      }
      if (typeof value.autoUpdate === 'boolean') patch.auto = value.autoUpdate;
      if (typeof value.buildDetails === 'boolean') patch.buildDetails = value.buildDetails;
      if (value.railWidth !== undefined) patch.railWidth = value.railWidth;
      if (value.velocityHeight !== undefined) patch.velocityHeight = value.velocityHeight;
      if (typeof value.velocityShown === 'boolean') patch.velocityShown = value.velocityShown;
      await prefs.change(patch);
      if (patch.auto === false) updates.cancel();
      if (patch.auto === true) autoCheck();
      break;
    }
    case 'choose': {
      const result = await dialog.showOpenDialog(win, {
        title: '默认工程保存目录',
        defaultPath: prefs.settings.directory,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (!result.canceled) await prefs.change({ directory: result.filePaths[0] });
      break;
    }
    case 'reset':
      await prefs.change({ directory: prefs.documents });
      break;
    case 'folder':
      if (
        !(await stat(prefs.settings.directory)).isDirectory() ||
        (await shell.openPath(prefs.settings.directory))
      )
        throw Error('无法打开目录，请重新选择');
      break;
    case 'auto':
      await prefs.change({ auto: value });
      if (value) autoCheck();
      else updates.cancel();
      break;
    case 'check':
      void updates.check();
      break;
    case 'install':
      if (updates.status.phase === 'ready' && !closing && ready) {
        installing = true;
        win.close();
      }
      break;
    case 'get':
      break;
    default:
      throw Error('设置操作无效');
  }
  return { ...prefs.settings, update: updates.status };
});
async function choose(name, ext) {
  const result = await dialog.showSaveDialog(win, {
    defaultPath: join(prefs.settings.directory, name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  if (result.canceled) return;
  if (extname(result.filePath).toLowerCase() !== '.' + ext) throw Error('扩展名应为 .' + ext);
  return result.filePath;
}
handle('save', async (data, as) => {
  const { id, name } = data.project,
    link = library.links.get(id),
    previous = !as && link?.writable === true && link;
  if (link) data.project.id = link.fileId;
  const text = serialize(data);
  const path = previous?.path || (await choose(name + '.rsn', 'rsn'));
  if (!path) return false;
  const same =
    link &&
    (process.platform === 'win32'
      ? link.path.toLowerCase() === path.toLowerCase()
      : link.path === path);
  const prior = await stat(path)
    .then(async (info) => info.isFile() && { at: info.mtimeMs, raw: await readFile(path) })
    .catch(() => undefined);
  await atomic(path, text, {
    backup: true,
    expected: same && (!as || existsSync(path)) ? link.digest : undefined,
  });
  await library.bind(id, path, data.project, hash(text));
  // 每次保存都进「历史版本」。快照存在应用目录，失败不影响保存本身。
  const scope = { profile, path };
  if (prior) await recordVersion(scope, 'file', prior.raw, Math.round(prior.at)).catch(() => {});
  await recordVersion(scope, 'save', text).catch(() => {});
  return true;
});
handle('output', async (name, data, credits) => {
  const ext = extname(name).slice(1);
  if (
    !(data instanceof Uint8Array) ||
    data.length > 134217728 ||
    ![
      'mid',
      'wav',
      'nbs',
      'ogg',
      'mp3',
      'flac',
      'zip',
      'litematic',
      'nbt',
      'csv',
      'json',
      'schem',
      'mcfunction',
    ].includes(ext)
  )
    throw Error('导出数据无效');
  if (credits !== undefined && (ext !== 'wav' || typeof credits !== 'string' || credits.length > 1048576))
    throw Error('署名数据无效');
  const path = await choose(name, ext);
  if (!path) return false;
  await atomic(path, data);
  // WAV 里有工程的录音时，旁边同名写一份署名。
  if (credits) await atomic(creditsPath(path), Buffer.from(credits));
  return true;
});
ipcMain.on('ready', (event) => {
  if (!trusted(event)) return;
  ready = true;
  if (pendingProject) {
    win.webContents.send('projects-changed', pendingProject);
    pendingProject = undefined;
  }
});
ipcMain.on('flushed', (event, ok) => {
  if (trusted(event) && closing) {
    closing = false;
    const install = installing;
    installing = false;
    if (ok === true) {
      if (install) void updates.install(launchUpdate);
      else win.destroy();
    }
  }
});
const overlay = (light) => ({
  height: 36,
  color: '#00000000',
  symbolColor: light ? '#292929' : '#dedede',
});
ipcMain.on('theme', (event, mode) => {
  if (!trusted(event) || !['light', 'dark'].includes(mode)) return;
  nativeTheme.themeSource = mode;
  if (process.platform === 'win32') win.setTitleBarOverlay(overlay(mode === 'light'));
  win.setBackgroundColor(mode === 'light' ? '#e9e9e9' : '#171717');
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
      ? { trafficLightPosition: { x: 16, y: 11 } }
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
    library
      .observe((open) => {
        if (!ready && open) pendingProject = open;
        if (ready && !win.isDestroyed()) win.webContents.send('projects-changed', open);
      })
      .catch(() => {});
    setTimeout(autoCheck, 3000).unref();
    setInterval(autoCheck, 6 * 3600000).unref();
  });
  app.on('window-all-closed', () => app.quit());
}
