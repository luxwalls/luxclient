// Lux Client — main process bootstrap.
import { app, BrowserWindow, ipcMain } from 'electron';
import * as path from 'path';
import { Launcher, setRendererPush } from '../core/Launcher';
import { LUX_IPC } from '../shared/ipc-types';

// Single-instance lock — refuse to open twice.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  void app.whenReady().then(() => {
    const launcher = new Launcher();
    launcher.initialize();
    const win = createWindow();
    bindIpc(launcher, win);

    app.on('second-instance', () => {
      win.focus();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#05070a',
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  win.once('ready-to-show', () => win.show());
  void win.loadFile(path.join(__dirname, '../renderer/index.html'));
  return win;
}

function bindIpc(launcher: Launcher, win: BrowserWindow): void {
  // Main -> renderer event push (live game logs, exit notices).
  setRendererPush((channel, payload) => {
    if (!win.isDestroyed()) win.webContents.send('lux:push', { channel, payload });
  });

  // Every IPC route is explicit, typed and whitelisted in shared/ipc-types.
  for (const channel of LUX_IPC) {
    ipcMain.handle(channel, async (_ev, payload: unknown) => {
      try {
        return { ok: true, data: await launcher.handle(channel, payload) };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });
  }
}
