// Loaded instead of the electron import only in a disposable copy of compiled native/main.js.
import { app, BrowserWindow as Window, dialog, shell, Menu } from 'electron';
export { app, dialog, shell, Menu };
export { ipcMain, nativeTheme, session } from 'electron';

process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
const blocked = () => {
  throw Error('Unexpected native UI in a hidden test. Provide a fixture before the action.');
};
Object.assign(dialog, {
  showErrorBox: blocked,
  showMessageBox: blocked,
  showMessageBoxSync: blocked,
  showOpenDialog: blocked,
  showOpenDialogSync: blocked,
  showSaveDialog: blocked,
  showSaveDialogSync: blocked,
});
Object.assign(shell, {
  openPath: blocked,
  openExternal: blocked,
  showItemInFolder: blocked,
  beep: blocked,
});
Menu.prototype.popup = blocked;
app.setPath('documents', app.getPath('userData'));
app.on('web-contents-created', (_, contents) => contents.setAudioMuted(true));

export const BrowserWindow = new Proxy(Window, {
  construct(target, [options]) {
    const win = new target({
      ...options,
      show: false,
      skipTaskbar: true,
      webPreferences: { ...options.webPreferences, offscreen: true },
    });
    // Covers ready-to-show handlers and the restore/focus pair on second-instance.
    // Leave webContents focus, DOM focus, painting and input handling intact.
    const stayHidden = () => {};
    Object.assign(win, {
      show: stayHidden,
      showInactive: stayHidden,
      restore: stayHidden,
      focus: () => win.webContents.focus(),
      maximize: stayHidden,
      setFullScreen: blocked,
      moveTop: blocked,
    });
    win.on('show', () => app.exit(1));
    return win;
  },
});
