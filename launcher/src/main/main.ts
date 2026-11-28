// Lux Client — main process bootstrap
import { app, BrowserWindow, ipcMain } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { Launcher } from '../core/Launcher';
import { LUX_IPC, type IpcRequest, type IpcResponse } from '../shared/ipc-types';

// Single-instance lock — refuse to open twice.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  main();
}

function main(): void {
  const isDev = !app.isPackaged;
  let launcher: Launcher;
 
  app.whenReady().then(() => {
    launcher = new Launcher();
    launcher.initialize();

    const win = createWindow(isDev);
    bindIpc(launcher, win);

    app.on('second-instance', () => {
      if (win) win.focus();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}

function createWindow(isDev: boolean): BrowserWindow {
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
  const indexHtml = isDev
    ? path.join(__dirname, '../renderer/index.html')
    : path.join(__dirname, '../../renderer/index.html');
  void win.loadFile(indexHtml);
  return win;
}

function bindIpc(launcher: Launcher, win: BrowserWindow): void {
  // Every IPC handler is an explicit, typed, whitelisted route.
  // The renderer never touches Node APIs directly.
  for (const channel of LUX_IPC) {
    ipcMain.handle(channel, async (_ev, req: IpcRequest): Promise<IpcResponse> => {
      try {
        const result = await launcher.handle(channel, req);
        return { ok: true, data: result };
      } catch (err) {
        return { ok: false, error: String(err?.message ?? err) };
      }
    });
  }

  // Fire-and-forget log/event push from main → renderer (used for live game logs).
  ipcMain.on('lux:push', (ev, payload) => {
    if (win && !win.isDestroyed()) win.webContents.send('lux:push', payload);
  });
}
